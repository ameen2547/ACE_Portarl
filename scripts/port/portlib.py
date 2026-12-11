"""Shared helpers for porting a standalone Apps Script system into an ACE CENTRAL module.

Server side: drop functions, prefix every top-level function/var/const so modules
cannot collide in Apps Script's single global scope, and append a guarded
dispatcher <module>Call(token, method, args).
Client side: route every google.script.run call through that dispatcher.
"""
import re

TOP_LEVEL_DECL = re.compile(r'^(?:function ([A-Za-z0-9_$]+)\(|(?:var|const|let) ([A-Za-z0-9_$]+)\s*=)', re.M)


def drop_function(code, name):
    lines = code.split('\n')
    start = next(i for i, l in enumerate(lines) if re.match(r'function %s\(' % re.escape(name), l))
    end = next(i for i in range(start, len(lines)) if lines[i] == '}')
    # also drop a JSDoc block directly above
    while start > 0 and (lines[start - 1].startswith(' *') or lines[start - 1].startswith('/**')):
        start -= 1
        if lines[start].startswith('/**'):
            break
    return '\n'.join(lines[:start] + lines[end + 1:])


def prefixed_name(name, prefix):
    if re.fullmatch(r'[A-Z0-9_]+', name):
        return prefix.upper() + '_' + name
    base = name[:-1] if name.endswith('_') else name
    return prefix + base[0].upper() + base[1:] + '_'


def rename_top_level(code, prefix):
    names = [a or b for a, b in TOP_LEVEL_DECL.findall(code)]
    rename = {n: prefixed_name(n, prefix) for n in names}
    for old in sorted(rename, key=len, reverse=True):
        code = re.sub(r'(?<![\w.$])' + re.escape(old) + r'\b', rename[old], code)
    return code, rename


def client_calls(html):
    """Server functions the page calls: .name( right after a google.script.run chain."""
    names = set()
    for m in re.finditer(r'google\.script\.run', html):
        chunk = html[m.end():m.end() + 6000]
        # first chained call that is not a with* handler is the target;
        # handler arguments may contain nested calls, so skip balanced parens
        pos = 0
        while True:
            mm = re.compile(r'\s*\.\s*([A-Za-z0-9_$]+)\s*\(').match(chunk, pos)
            if not mm:
                break
            name = mm.group(1)
            if not name.startswith('with'):
                names.add(name)
                break
            # skip balanced parentheses of the handler argument
            depth, j = 1, mm.end()
            in_str = None
            while j < len(chunk) and depth:
                ch = chunk[j]
                if in_str:
                    if ch == '\\':
                        j += 1
                    elif ch == in_str:
                        in_str = None
                elif ch in '\'"`':
                    in_str = ch
                elif ch == '(':
                    depth += 1
                elif ch == ')':
                    depth -= 1
                j += 1
            pos = j
    return names


def dispatcher(module_id, prefix, call_name, api, injections):
    """injections: {publicName: [(argIndex, kind)]} kind = user|name|role|payload:<field>"""
    api_lines = ',\n'.join("    %s: '%s'" % (k, api[k]) for k in sorted(api))
    inj_lines = []
    for name in sorted(injections):
        for index, kind in injections[name]:
            if kind == 'user':
                expr = 'user'
            elif kind == 'name':
                expr = 'user.displayName'
            elif kind == 'role':
                expr = 'user.role'
            elif kind.startswith('payload:'):
                field = kind.split(':', 1)[1]
                inj_lines.append(
                    "  if (name === '%s') [].concat(callArgs[%d] || []).forEach(function(p) { if (p && typeof p === 'object') p.%s = user.displayName; });"
                    % (name, index, field))
                continue
            else:
                raise ValueError(kind)
            inj_lines.append("  if (name === '%s') { while (callArgs.length <= %d) callArgs.push(undefined); callArgs[%d] = %s; }"
                             % (name, index, index, expr))
    return '''

/** Public names the module page may call, mapped to the private implementations above. */
function %(prefix)sPublicApi_() {
  return {
%(api)s
  };
}

/** Single browser entry point for module "%(module)s": %(call)s(sessionToken, method, args). */
function %(call)s(sessionToken, method, args) {
  var check = aceCentralValidateSession(sessionToken, '%(module)s', '');
  if (!check.success) return { success: false, __aceCentralError: true, code: check.code || 'AUTH', message: check.message };
  var name = String(method || '');
  var api = %(prefix)sPublicApi_();
  if (!Object.prototype.hasOwnProperty.call(api, name)) return { success: false, __aceCentralError: true, code: 'NOT_FOUND', message: 'ไม่พบคำสั่ง ' + name };
  var callArgs = Array.isArray(args) ? args.slice(0, 10) : [];
  // The acting user always comes from the verified session, never from the browser.
  var user = { username: check.user.name, displayName: check.user.name, name: check.user.name, role: check.user.role };
%(inj)s
  return globalThis[api[name]].apply(null, callArgs);
}
''' % {'prefix': prefix, 'api': api_lines, 'module': module_id, 'call': call_name, 'inj': '\n'.join(inj_lines) or '  void user;'}


def bridge(module_id, run_name, call_name, status_fn):
    return '''  <div id="aceCentralAuthMessage" class="hidden" style="position:fixed;top:0;left:0;right:0;z-index:9999;background:#e11d48;color:#fff;font-weight:700;text-align:center;padding:12px;font-size:14px"></div>
  <script>
    window.ACE_CENTRAL_PAGE = { moduleId: '%(module)s', appUrl: <?!= JSON.stringify(appUrl) ?> };
  </script>
  <?!= aceCentralInclude_('core/module_auth') ?>
  <script>
    // ACE CENTRAL bridge: same chain API as google.script.run, but every call goes
    // through %(call)s(sessionToken, method, args) so the server checks the shared login.
    function %(run)s() {
      var onSuccess = null, onFailure = null, userObject;
      var base = {
        withSuccessHandler: function(fn) { onSuccess = fn; return runner; },
        withFailureHandler: function(fn) { onFailure = fn; return runner; },
        withUserObject: function(obj) { userObject = obj; return runner; }
      };
      var runner = new Proxy(base, { get: function(target, name) {
        if (name in target) return target[name];
        return function() {
          var args = Array.prototype.slice.call(arguments);
          google.script.run
            .withSuccessHandler(function(res) {
              if (res && res.__aceCentralError) {
                var err = new Error(res.message || 'ไม่มีสิทธิ์ใช้งาน');
                if (onFailure) onFailure(err, userObject);
                else %(status)s
                return;
              }
              if (onSuccess) onSuccess(res, userObject);
            })
            .withFailureHandler(function(err) { if (onFailure) onFailure(err, userObject); else console.error(err); })
            .%(call)s(AceCentral.token(), String(name), args);
        };
      }});
      return runner;
    }
  </script>
''' % {'module': module_id, 'run': run_name, 'call': call_name, 'status': status_fn}


class Html:
    def __init__(self, text):
        self.text = text

    def rep(self, old, new, count=1):
        n = self.text.count(old)
        assert n == count, (old[:80], n)
        self.text = self.text.replace(old, new)

    def sub(self, pattern, new, flags=re.S):
        self.text, n = re.subn(pattern, new, self.text, count=1, flags=flags)
        assert n == 1, pattern[:80]


def escape_newlines_in_strings(code):
    """Replace raw line breaks inside '...' / "..." literals with \\n escapes."""
    out, i, n = [], 0, len(code)
    quote = None
    while i < n:
        ch = code[i]
        if quote:
            if ch == '\\':
                out.append(code[i:i + 2]); i += 2; continue
            if ch == '\n' and quote in '\'"':
                out.append('\\n'); i += 1; continue
            if ch == quote:
                quote = None
            out.append(ch); i += 1; continue
        if code.startswith('//', i):
            j = code.find('\n', i); j = n if j < 0 else j
            out.append(code[i:j]); i = j; continue
        if code.startswith('/*', i):
            j = code.find('*/', i + 2); j = n if j < 0 else j + 2
            out.append(code[i:j]); i = j; continue
        if ch in '\'"`':
            quote = ch
        out.append(ch); i += 1
    return ''.join(out)

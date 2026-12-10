// Shrinks the assembled index.html before Apps Script serves it:
//   - inline <script> blocks: esbuild minify (top-level names are kept, so
//     onclick="..." handlers and window[name] lookups still work)
//   - inline <style> blocks: esbuild CSS minify
//   - markup: drop comments and indentation (not inside <pre>/<textarea>)
// Smaller file = faster first load and less "reading from storage" time.
import { transformSync } from 'esbuild';

const TAG = /<(script|style|pre|textarea)\b([^>]*)>([\s\S]*?)<\/\1>/gi;

function minifyMarkup(html) {
  return html
    .replace(/<!--(?!\[if)[\s\S]*?-->/g, '')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{2,}/g, '\n');
}

function minifyCode(code, loader) {
  if (!code.trim()) return code;
  const out = transformSync(code, { loader, minify: true, charset: 'utf8', legalComments: 'none' }).code.trim();
  // keep "</script" / "</style" from closing the tag early
  return loader === 'js' ? out.replace(/<\/script/gi, '<\\/script') : out;
}

export function minifyClient(html) {
  let result = '', last = 0;
  for (const match of html.matchAll(TAG)) {
    result += minifyMarkup(html.slice(last, match.index));
    const [whole, tag, attrs, body] = match;
    const name = tag.toLowerCase();
    if (name === 'script' && !/\bsrc\s*=/.test(attrs) && !/type\s*=\s*["'](?!text\/javascript)/i.test(attrs)) {
      result += '<' + tag + attrs + '>' + minifyCode(body, 'js') + '</' + tag + '>';
    } else if (name === 'style') {
      result += '<' + tag + attrs + '>' + minifyCode(body, 'css') + '</' + tag + '>';
    } else {
      result += whole;
    }
    last = match.index + whole.length;
  }
  return result + minifyMarkup(html.slice(last));
}

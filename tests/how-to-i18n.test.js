const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const client = path.resolve(__dirname, '..', 'src', 'client');
const read = name => fs.readFileSync(path.join(client, name), 'utf8');
const THAI = /[\u0E00-\u0E7F]/;

function loadEngine() {
  const core = read('20-app-core.js.html');
  const engine = core.slice(core.indexOf('var acePortalLanguage'), core.indexOf('function localizePortalNode'));
  const context = vm.createContext({ localStorage: { getItem: () => null }, window: {} });
  vm.runInContext(read('19-i18n-dictionary.js.html').replace(/<\/?script>/g, '') + '\n' + engine, context);
  return context.translatePortalText;
}
function loadHowTo(extra) {
  const script = read('42-how-to.js.html').match(/<script>([\s\S]*?)<\/script>/)[1];
  const context = vm.createContext(Object.assign({ document: { querySelector: () => null } }, extra));
  vm.runInContext(script, context);
  return context;
}

test('numbers, dates, units and export labels are translated', () => {
  const t = loadEngine();
  assert.equal(t('24 คน', 'en'), '24 people');
  assert.equal(t('88,195 เพชร', 'zh'), '88,195 钻石');
  assert.equal(t('20 ธ.ค. 2569', 'en'), '20 Dec 2026');
  assert.equal(t('20 ธ.ค. 2569', 'zh'), '2026年12月20日');
  assert.match(t('ส่งออกรายบุคคลเป็น PDF', 'en'), /^Export .+ as PDF$/);
  assert.equal(t('ทำงาน 6 · ลาออก 0', 'en').match(/[\u0E00-\u0E7F]/), null);
  assert.equal(t('ห้อง Room 2 · ทีม Bravo', 'en'), 'Room Room 2 · Team Bravo');
  assert.equal(THAI.test(t('ภาพรวม KPI และผลงาน VJ · กราฟและกล่องสรุปปรับตามคำค้นปัจจุบัน', 'en')), false);
  assert.equal(t('24 คน', 'th'), '24 คน');
});

test('names and whole-text-only words are left alone inside other text', () => {
  const t = loadEngine();
  assert.equal(t('น้ำเพชร', 'en'), 'น้ำเพชร');
  assert.equal(t('3 คนแรก', 'en').includes('people'), false);
  assert.equal(t('แก้วใส', 'zh'), 'แก้วใส');
  assert.equal(t('วิกฤต', 'en'), 'Critical');
});

test('every how-to topic has the same steps in Thai, English and Chinese', () => {
  const topics = loadHowTo().ACE_HOWTO_TOPICS_;
  assert.ok(topics.length >= 20);
  assert.equal(new Set(topics.map(x => x.id)).size, topics.length);
  for (const topic of topics) {
    for (const lang of ['th', 'en', 'zh']) {
      assert.ok(topic[lang].length >= 4, topic.id + ' ' + lang);
      assert.equal(topic[lang].length, topic.th.length, topic.id + ' ' + lang);
      assert.ok(topic[lang].every(x => x.trim()));
    }
    if (topic.id !== 'language') for (const lang of ['en', 'zh']) assert.equal(THAI.test(topic[lang].join('')), false, topic.id);
  }
});

test('how-to shows the topics of the account type and opens only pages in its menu', () => {
  const vj = loadHowTo({ currentSessionVJ: 'A', currentAdminUser: '', getAceMoreMenuItems: () => [{ view: 'perf' }, { action: 'pkSeason' }] });
  const ids = vj.aceHowtoVisible_('en').map(x => x.id);
  assert.ok(ids.includes('myresult') && ids.includes('signin'));
  assert.equal(ids.includes('permission') || ids.includes('leave'), false);
  assert.equal(vj.aceHowtoCanOpen_('perf'), true);
  assert.equal(vj.aceHowtoCanOpen_('pkSeason'), true);
  assert.equal(vj.aceHowtoCanOpen_('accessControl'), false);
  const admin = loadHowTo({ currentSessionVJ: '', currentAdminUser: 'B', currentAdminRole: 'ADMIN' });
  assert.equal(admin.aceHowtoVisible_('th').some(x => x.who === 'super' || x.who === 'vj'), false);
  const signedOut = loadHowTo({ getAceMoreMenuItems: () => [{ view: 'perf' }] });
  assert.equal(signedOut.aceHowtoCanOpen_('perf'), false);
  vj.aceHowto_.query = 'payslip';
  assert.deepEqual(Array.from(vj.aceHowtoVisible_('en'), x => x.id), ['hrdoc']);
});

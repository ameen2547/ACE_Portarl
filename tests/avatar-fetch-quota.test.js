'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');

// Every UrlFetch call counts towards a daily quota shared by all scripts of the owner account.
function setup(answer) {
  const calls = [];
  const sim = createSim({ extra: {
    UrlFetchApp: { fetch(url) {
      calls.push(url);
      const [code, type] = answer(url);
      return { getResponseCode: () => code, getHeaders: () => ({ 'Content-Type': type }), getBlob: () => blob(type) };
    } },
    DriveApp: {
      createFolder: () => folder, getFolderById: () => folder,
      getFileById: () => ({ getBlob: () => blob('image/png') })
    }
  } });
  const blob = type => ({ setContentType() { return this; }, setName() { return this; }, getContentType: () => type, getBytes: () => [1, 2, 3] });
  const folder = { getId: () => 'folder', createFile: () => ({ getId: () => 'file' }) };
  seedPortal(sim);
  const s = sim.context;
  s.Utilities.base64Encode = bytes => Buffer.from(bytes).toString('base64');
  s.getUserMappingDatabase_ = () => s.SpreadsheetApp.getActiveSpreadsheet();
  const sheet = s.getOrCreateUserMappingSheet_(s.getUserMappingDatabase_());
  ['aa1', 'bb2', 'cc3'].forEach(id => { const row = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(() => ''); row[0] = id; row[3] = 'VJ1'; sheet.appendRow(row); });
  const token = s.issueSession_('VJ', 'VJ1', 'mobile', '', 'T');
  return { calls, load: () => s.getUserMappingAvatarData(['aa1', 'bb2', 'cc3'], 'VJ1', 'VJ', token, '') };
}

test('a picture that does not exist is asked for once, not on every page view', () => {
  const { calls, load } = setup(url => (/aa1/.test(url) ? [200, 'image/png'] : [404, 'text/html']));
  const first = load();
  assert.equal(first.success, true, first.message);
  assert.deepEqual(Object.keys(first.avatars), ['aa1']);
  assert.equal(calls.length, 3);
  assert.deepEqual(Object.keys(load().avatars), ['aa1']);
  assert.equal(calls.length, 3);
});

test('a rate limit stops the rest of the pictures', () => {
  const { calls, load } = setup(() => [429, 'text/plain']);
  load(); load();
  assert.equal(calls.length, 1);
});

test('a used-up quota stops the rest and the page still gets an answer', () => {
  const { calls, load } = setup(() => { throw new Error('Service invoked too many times for one day: premium urlfetch.'); });
  assert.equal(load().success, true);
  load();
  assert.equal(calls.length, 1);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSim, seedPortal } = require('./helpers/gas-sim.js');
const IP = '1.1.1.1';

function setup() {
  const sim = createSim({ legalGate: true });
  seedPortal(sim, { vjCount: 3 });
  const login = payload => sim.context.verifyAndGetPersonalData('VJ1', '1001', 'DECEMBER 2026', IP, 'test', '', 'desktop', 'E0001', payload);
  const payload = () => ({ acknowledged: true, acceptedTerms: true, language: 'th', stamp: sim.context.aceLegalStamp_(sim.context.aceLegalState_()) });
  return { sim, login, payload };
}

test('correct password without an agreement gives a challenge, not a session', () => {
  const { login } = setup();
  const res = login();
  assert.equal(res.success, false);
  assert.equal(res.code, 'LEGAL_REQUIRED');
  assert.ok(res.challenge);
  assert.equal(res.sessionToken, undefined);
});

test('incomplete or outdated agreement is refused', () => {
  const { login, payload } = setup();
  assert.equal(login(Object.assign(payload(), { acceptedTerms: false })).code, 'LEGAL_REQUIRED');
  assert.equal(login(Object.assign(payload(), { stamp: 'live:0.9|0.9' })).code, 'LEGAL_REQUIRED');
});

test('accepting once is recorded for both documents and is not asked again', () => {
  const { sim, login, payload } = setup();
  const first = login(payload());
  assert.equal(first.success, true, first.message);
  assert.equal(sim.sheets.User_Agreements.rows.length, 3);
  assert.deepEqual(sim.sheets.User_Agreements.rows.slice(1).map(r => r[2]), ['ACE_PRIVACY', 'ACE_TERMS']);
  sim.newExecution();
  assert.equal(login().success, true);
  assert.equal(sim.sheets.User_Agreements.rows.length, 3);
});

test('public documents endpoint returns three languages and no agreement records', () => {
  const { sim, login, payload } = setup();
  login(payload());
  const res = sim.context.getAceLegalDocuments();
  assert.equal(res.success, true);
  assert.ok(!JSON.stringify(res).includes('E0001'));
  assert.match(JSON.stringify(res), /隐私/);
});

test('VJ login fails closed when the external roster cannot be opened', () => {
  const { sim, login, payload } = setup();
  sim.context.SpreadsheetApp.openById = () => { throw new Error('no access'); };
  sim.newExecution();
  assert.equal(login(payload()).success, false);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const SET = require('../src/settings.js');
const { NS } = require('./helpers.js');

test('defaults match the values that used to be hard-coded', () => {
  assert.deepEqual(SET.normalize(undefined), { sound: true, notifications: true, whaleUsd: 100, pollSec: 12, thinUsd: 300, dailyLossUsd: null, coolMin: 20 });
});

test('stored values are kept, clamped and rounded', () => {
  const s = SET.normalize({ sound: false, notifications: false, whaleUsd: '250.4', pollSec: 3, thinUsd: 1e9 });
  assert.deepEqual(s, { sound: false, notifications: false, whaleUsd: 250, pollSec: 8, thinUsd: 100000, dailyLossUsd: null, coolMin: 20 });
  assert.equal(SET.normalize({ pollSec: 500 }).pollSec, 60);
});

test('junk falls back to defaults', () => {
  assert.deepEqual(SET.normalize('x'), SET.DEFAULTS);
  assert.deepEqual(SET.normalize({ sound: 'no', whaleUsd: 'abc', pollSec: '', thinUsd: null }), SET.DEFAULTS);
});

test('the content scripts start from the defaults when chrome.storage is missing', () => {
  assert.deepEqual({ ...NS.settings }, SET.DEFAULTS);
});

test('cooling-off minutes are clamped to 1 to 240', () => {
  assert.equal(SET.normalize({ coolMin: '45' }).coolMin, 45);
  assert.equal(SET.normalize({ coolMin: 0 }).coolMin, 1);
  assert.equal(SET.normalize({ coolMin: 9999 }).coolMin, 240);
});

test('daily loss limit is off when empty and clamped when set', () => {
  assert.equal(SET.normalize({ dailyLossUsd: '' }).dailyLossUsd, null);
  assert.equal(SET.normalize({ dailyLossUsd: '500' }).dailyLossUsd, 500);
  assert.equal(SET.normalize({ dailyLossUsd: 0 }).dailyLossUsd, 1);
});

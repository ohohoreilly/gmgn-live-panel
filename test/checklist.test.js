const test = require('node:test');
const assert = require('node:assert/strict');
const { NS, candles, flat } = require('./helpers.js');

// crash to 55 from 100, then a recovery with one higher low (65) and volume that dries up; 22 candles in the window
function struct(len) {
  const after = [62, 63, 64, 66, 69, 72, 70, 67, 65, 67, 69, 71, 73, 75, 76, 77, 78, 79, 80, 81, 82].map(l => [l, l + 2, l + 1]);
  const vol = Array(12).fill(500).concat([900, 800, 700], [600, 500, 400, 300, 200, 150, 120, 100, 90, 80, 70, 60, 50, 50, 50, 50, 50, 50]);
  let c = candles([...flat(100, 12), [55, 100, 58], ...after], vol);
  if (len) c = c.slice(0, len);
  return NS.structure(c, c[c.length - 1].time);
}
const falling = [{ n: 5 }, { n: 4 }, { n: 3 }, { n: 2 }];
const rising = [{ n: 5 }, { n: 6 }, { n: 7 }, { n: 8 }];

test('no structural break means no checklist', () => {
  const c = candles(flat(100, 30));
  assert.equal(NS.checklistRaw(NS.structure(c, c[29].time), falling), null);
  assert.equal(NS.checklist(null, {}), null);
});

test('all three conditions met', () => {
  const r = NS.checklistRaw(struct(), falling);
  assert.equal(r.c1, 'ok'); // last 3 two-minute bars under half the peak, and fewer wallets selling
  assert.equal(r.c2, 'ok'); // range held 21m, 15m needed
  assert.equal(r.c3, 'ok'); // one higher low
  assert.equal(r.met, 3);
  assert.equal(r.part, 0);
  assert.equal(r.c2t, 'range held 21m of 15m');
  assert.equal(r.c3t, '1 after the break low $55: $65 (one, tentative)');
  assert.equal(r.c1t, 'last 3 bars 100 100 100 vs peak 1.5k (all below 50%) · sold 10m 2 vs 5 before (falling)');
});

test('selling slowing is partial when only one of volume and sellers improved', () => {
  const r = NS.checklistRaw(struct(), rising);
  assert.equal(r.c1, 'part');
  assert.equal(r.volOk, true);
  assert.equal(r.sFall, false);
  assert.equal(r.met, 2);
  assert.equal(r.part, 1);
});

test('selling slowing is not met when neither improved', () => {
  const r = NS.checklistRaw(struct(21), rising);
  assert.equal(r.volOk, false);
  assert.equal(r.c1, 'no');
});

test('no seller history yet: zero sellers counts as falling', () => {
  assert.equal(NS.checklistRaw(struct(), [{ n: 0 }]).sFall, true);
  assert.equal(NS.checklistRaw(struct(), []).sFall, false);
});

test('range held thresholds: under 5 minutes no, 5 to 15 partial, 15 or more ok', () => {
  assert.equal(NS.checklistRaw(struct(17), falling).c2, 'no'); // 4 minutes
  assert.equal(NS.checklistRaw(struct(21), falling).c2, 'part'); // 8 minutes
  assert.equal(NS.checklistRaw(struct(), falling).c2, 'ok');
});

test('higher low is partial while forming and no when there is none', () => {
  const r = NS.checklistRaw(struct(21), falling);
  assert.equal(r.c3, 'part');
  assert.equal(r.c3t, 'forming above $55, not yet a confirmed swing low');
});

test('checklist() counts conditions as last agreed by two refreshes (stab)', () => {
  const raw = NS.checklistRaw(struct(), falling);
  assert.equal(NS.checklist(raw, {}).met, 3);
  const held = { c1: { v: 'no' }, c2: { v: 'ok' }, c3: { v: 'part' }, volOk: { v: false } };
  const ck = NS.checklist(raw, held);
  assert.equal(ck.c1, 'no');
  assert.equal(ck.met, 1);
  assert.equal(ck.part, 1);
  assert.equal(ck.volOk, false);
});

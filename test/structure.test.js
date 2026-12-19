const test = require('node:test');
const assert = require('node:assert/strict');
const { NS, candles, flat } = require('./helpers.js');

// candles whose low is l, high l + 4, close l + 2
const byLows = lows => candles(lows.map(l => [l, l + 4, l + 2]));
const end = c => c[c.length - 1].time;

// 12 flat minutes at 100, a crash candle to 55, then a slow recovery with one higher low (65) and falling volume
function postBreak() {
  const after = [62, 63, 64, 66, 69, 72, 70, 67, 65, 67, 69, 71, 73, 75, 76, 77, 78, 79, 80, 81, 82].map(l => [l, l + 2, l + 1]);
  const vol = Array(12).fill(500).concat([900, 800, 700], [600, 500, 400, 300, 200, 150, 120, 100, 90, 80, 70, 60, 50, 50, 50, 50, 50, 50]);
  return candles([...flat(100, 12), [55, 100, 58], ...after], vol);
}

test('pivots finds swing lows and highs with 3 candles on each side', () => {
  const lows = [100, 95, 90, 85, 80, 85, 90, 95, 100, 95, 90, 95, 100, 105, 110, 108, 106, 104, 102, 100, 98, 96, 94, 92, 90, 88, 86, 84];
  const pv = NS.pivots(byLows(lows), 3);
  assert.deepEqual(pv.lo.map(x => [x.i, x.p]), [[4, 80], [10, 90]]);
  assert.deepEqual(pv.hi.map(x => [x.i, x.p]), [[8, 104], [14, 114]]);
});

test('pivots finds nothing on a flat chart', () => {
  const pv = NS.pivots(candles(flat(100, 30)), 3);
  assert.equal(pv.lo.length, 0);
  assert.equal(pv.hi.length, 0);
});

test('structure needs at least 10 candles', () => {
  const c = candles(flat(100, 9));
  assert.equal(NS.structure(c, end(c)), null);
});

test('two higher lows with price above them is an uptrend', () => {
  const lows = [100, 95, 90, 85, 80, 85, 90, 95, 100, 95, 90, 95, 100, 105, 110, 108, 106, 104, 102, 104, 106, 108, 110, 112, 114, 116, 118, 120, 122, 124, 126];
  const c = byLows(lows), s = NS.structure(c, end(c));
  assert.equal(s.state, 'up');
  assert.equal(s.text, 'uptrend: higher lows $90→$102');
  assert.equal(s.pb, undefined);
});

test('a close below the last higher low is a break', () => {
  const lows = [100, 95, 90, 85, 80, 85, 90, 95, 100, 95, 90, 95, 100, 105, 110, 108, 106, 104, 102, 100, 98, 96, 94, 92, 90, 88, 86, 84];
  const c = byLows(lows);
  assert.deepEqual(NS.findBreak(c), { kind: 'lost higher low', s: 27, level: 90 });
  const s = NS.structure(c, end(c));
  assert.equal(s.state, 'broken');
  assert.equal(s.text, 'broken: lost last higher low $90');
});

test('the break window starts where the down leg ends', () => {
  const lows = [100, 95, 90, 85, 80, 85, 90, 95, 100, 95, 90, 95, 100, 105, 110, 108, 106, 104, 102, 100, 98, 96, 94, 92, 90, 88, 86, 84, 82, 83, 84, 85, 86];
  const c = byLows(lows);
  assert.deepEqual(NS.findBreak(c), { kind: 'lost higher low', s: 28, level: 90 });
  const s = NS.structure(c, end(c));
  assert.equal(s.state, 'range');
  assert.equal(s.text, 'since break 4m: range $82–$90');
});

test('a 40% drop inside 10 minutes is a break', () => {
  const c = candles([...flat(100, 12), [55, 100, 58], ...flat(60, 12)]);
  assert.deepEqual(NS.findBreak(c), { kind: 'drop ≥40%', s: 12, level: 100 });
  const s = NS.structure(c, end(c));
  assert.equal(s.text, 'since break 12m: range $55–$100');
});

test('a 30% drop is not a break', () => {
  const c = candles([...flat(100, 12), [70, 100, 72], ...flat(72, 12)]);
  assert.equal(NS.findBreak(c), null);
});

test('a drop that recovers above the old high is not a break', () => {
  const c = candles([...flat(100, 12), [55, 100, 58], ...flat(105, 12)]);
  assert.equal(NS.findBreak(c), null);
});

test('post-break window: range, higher low and minutes held', () => {
  const c = postBreak(), s = NS.structure(c, end(c)), pb = s.pb;
  assert.equal(pb.kind, 'drop ≥40%');
  assert.equal(pb.level, 100);
  assert.equal(pb.rLow, 55);
  assert.equal(pb.rHigh, 100);
  assert.equal(pb.nC, 22);
  assert.equal(pb.heldMin, 21);
  assert.deepEqual(pb.hl.map(x => [x.i, x.p]), [[9, 65]]);
  assert.equal(pb.forming, false);
  assert.equal(s.state, 'range');
});

test('range held counts minutes since the range last got a new low', () => {
  const c = postBreak().slice(0, 21), pb = NS.structure(c, end(c)).pb;
  assert.equal(pb.nC, 9);
  assert.equal(pb.heldMin, 8);
});

test('a window with no confirmed swing low reports a higher low forming', () => {
  const c = postBreak().slice(0, 21), pb = NS.structure(c, end(c)).pb;
  assert.equal(pb.hl.length, 0);
  assert.equal(pb.forming, true);
});

test('a later new low resets the held clock', () => {
  const rows = [...flat(100, 12), [55, 100, 58], ...flat(60, 10), [50, 60, 52], ...flat(55, 6)];
  const c = candles(rows), pb = NS.structure(c, end(c)).pb;
  assert.equal(pb.rLow, 50);
  assert.equal(pb.heldMin, 6);
});

test('volume bars are 2-minute sums, newest last', () => {
  assert.deepEqual(NS.bars2([{ volume: 1 }, { volume: 2 }, { volume: 3 }, { volume: 4 }, { volume: 5 }]), [5, 9]);
});

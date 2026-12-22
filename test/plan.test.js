const test = require('node:test');
const assert = require('node:assert/strict');
const { NS, candles, flat } = require('./helpers.js');

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('round-trip tax of 2.4% is added to risk and taken off reward', () => {
  const r = NS.rrOf(100, 97, 106);
  near(r.risk, 3 + 2.4);
  near(r.reward, 6 - 2.4);
  near(r.rr, 3.6 / 5.4);
  assert.equal(NS.TAX, 2.4);
});

test('planCalc parses 87k / 1.2m style input', () => {
  const p = NS.planCalc({ entry: '100k', stop: '90k', target: '130k' }, 50000);
  near(p.risk, 12.4);
  near(p.reward, 27.6);
  near(p.rr, 27.6 / 12.4);
  assert.equal(p.now, false);
  assert.ok(NS.planCalc({ entry: '1m', stop: '900,000', target: '1.3m' }, 1).rr > 2);
});

test('planCalc uses the current market cap when entry is empty', () => {
  const p = NS.planCalc({ stop: '90k', target: '130k' }, 100000);
  near(p.rr, 27.6 / 12.4);
  assert.equal(p.now, true);
});

test('planCalc is null until stop and target are both set', () => {
  assert.equal(NS.planCalc({ stop: '90k' }, 100000), null);
  assert.equal(NS.planCalc({ target: '90k' }, 100000), null);
  assert.equal(NS.planCalc({}, 100000), null);
});

test('a stop above entry gives a NaN R:R', () => {
  const p = NS.planCalc({ entry: '100k', stop: '110k', target: '130k' }, 1);
  assert.ok(p.risk < 0);
  assert.ok(isNaN(p.rr));
});

test('parseMc', () => {
  assert.equal(NS.parseMc('87k'), 87000);
  assert.equal(NS.parseMc('1.2m'), 1200000);
  assert.equal(NS.parseMc('$87,000'), 87000);
  assert.equal(NS.parseMc('2B'), 2e9);
  assert.equal(NS.parseMc('abc'), null);
  assert.equal(NS.parseMc(''), null);
});

// same recovery as the structure tests: crash to 55 from 100, higher low 65, now at 73
function postBreakStruct() {
  const after = [62, 63, 64, 66, 69, 72, 70, 67, 65, 67, 69, 71, 73, 75, 76, 77, 78, 79, 80, 81, 82].map(l => [l, l + 2, l + 1]);
  const vol = Array(12).fill(500).concat([900, 800, 700], [600, 500, 400, 300, 200, 150, 120, 100, 90, 80, 70, 60, 50, 50, 50, 50, 50, 50]);
  const c = candles([...flat(100, 12), [55, 100, 58], ...after], vol);
  return NS.structure(c, c[c.length - 1].time);
}

test('chartLevels: entries, stops, targets and the best R:R off the chart', () => {
  const s = postBreakStruct(), L = NS.chartLevels(s, 83, {}, {});
  assert.equal(L.entry, 83);
  assert.deepEqual(L.entries.map(x => x.label), ['now', 'range low zone', 'breakout retest']);
  near(L.entries[1].v, 55 * 1.075);
  near(L.entries[2].v, s.brk);
  // with a break window: a stop under the range low and one under the last higher low
  assert.deepEqual(L.stops.map(x => x.label), ['under range low', 'under last higher low']);
  near(L.stops[0].v, 55 * 0.97);
  near(L.stops[1].v, 65 * 0.97);
  assert.deepEqual(L.targets.map(x => x.label), ['high (200m)']);
  assert.equal(L.targets[0].v, 100);
  // best combination: highest R:R over entries x stops x targets where stop < entry < target
  assert.equal(L.best.e.label, 'range low zone');
  assert.equal(L.best.s.label, 'under range low');
  assert.equal(L.best.g.label, 'high (200m)');
  near(L.best.rr, NS.rrOf(L.best.e.v, L.best.s.v, L.best.g.v).rr);
  // L.now buys at the current price: the R:R the light and reference line use, never a pullback entry
  assert.equal(L.now.e.v, 83);
  assert.equal(L.now.s.label, 'under last higher low');
  near(L.now.rr, NS.rrOf(83, 65 * 0.97, 100).rr);
  assert.ok(L.now.rr < L.best.rr);
});

test('chartLevels offers the post-break range high as a target', () => {
  const s = postBreakStruct(); s.pb = { ...s.pb, rHigh: 90 };
  const L = NS.chartLevels(s, 83, {}, {});
  assert.ok(L.targets.some(x => x.label === 'range high' && x.v === 90));
});

test('the reference R:R aims at the nearest target; the farthest is shown as upside', () => {
  const s = postBreakStruct(); s.pb = { ...s.pb, rHigh: 90 };
  const L = NS.chartLevels(s, 83, {}, { history_highest_market_cap: 150 });
  assert.deepEqual(L.targets.map(x => x.v), [...L.targets.map(x => x.v)].sort((a, b) => a - b));
  assert.equal(L.now.g.v, 90);
  assert.equal(L.now.g.label, 'range high');
  assert.equal(L.upside.v, L.targets[L.targets.length - 1].v);
  assert.ok(L.upside.v > 90);
});

test('a level under 5% above the price is resistance, not the reference target', () => {
  const s = postBreakStruct(); s.pb = { ...s.pb, rHigh: 100 }; s.brk = 84;
  const L = NS.chartLevels(s, 83, {}, {});
  assert.equal(L.wall.v, 84);
  assert.ok(L.now && L.now.g.v >= 83 * 1.05);
});

test('chartLevels uses the typed entry to filter stops and targets', () => {
  const s = postBreakStruct(), L = NS.chartLevels(s, 83, { entry: '60' }, {});
  assert.equal(L.entry, 60);
  assert.deepEqual(L.stops.map(x => x.label), ['under range low']); // 65 * 0.97 is above 60
  assert.ok(L.targets.every(x => x.v > 60));
});

test('chartLevels offers the ATH only when it is 10% to 150% above entry', () => {
  const s = postBreakStruct();
  const labels = (px, stats) => NS.chartLevels(s, px, {}, stats).targets.map(x => x.label).filter(x => x !== 'range high'); // range high has its own test
  assert.deepEqual(labels(83, { history_highest_market_cap: 100 }), ['ATH']);
  assert.deepEqual(labels(83, {}), ['high (200m)']); // no ATH from GMGN: the highest candle in the window
  assert.deepEqual(labels(83, { history_highest_market_cap: 500 }), []); // more than 2.5x entry is not offered
  assert.deepEqual(labels(95, {}), []); // under 10% above entry is not offered
});

test('chartLevels is null without structure or price', () => {
  assert.equal(NS.chartLevels(null, 83, {}, {}), null);
  assert.equal(NS.chartLevels(postBreakStruct(), null, {}, {}), null);
});

test('setup light: green needs 3 of 3 and an R:R now of at least 2', () => {
  const L = rr => ({ now: rr == null ? null : { rr } });
  assert.equal(NS.lightState({ met: 3 }, L(2)).k, 'green');
  assert.equal(NS.lightState({ met: 3 }, L(1.9)).k, 'amber');
  assert.equal(NS.lightState({ met: 3 }, L(null)).k, 'amber');
  assert.equal(NS.lightState({ met: 2 }, L(5)).k, 'amber');
  assert.equal(NS.lightState({ met: 1 }, L(5)).k, 'grey');
  assert.equal(NS.lightState(null, L(5)).k, 'grey');
  assert.equal(NS.lightState({ met: 2 }, L(3)).cap, 'conditions met: 2 of 3 · R:R now 3.0');
});

test('coolLeft counts the cooling-off window down, rounding minutes up', () => {
  const cool = { t0: 1000, until: 1000 + 20 * 60 };
  assert.deepEqual(NS.coolLeft(cool, 1000), { left: 1200, mins: 20 });
  assert.equal(NS.coolLeft(cool, 1000 + 19 * 60 + 1).mins, 1);
  assert.equal(NS.coolLeft(cool, 1000 + 1200), null);
  assert.equal(NS.coolLeft(null, 1000), null);
});

test('average entry is dollars in over tokens bought, falling back to the open mcap', () => {
  assert.equal(NS.avgEntryMcap({ om: 80000 }), 80000);
  assert.equal(NS.avgEntryMcap(null), null);
  let tr = { om: 100000, lastB: 100 };
  tr = { ...tr, ...NS.entryAdd(tr, 100, 50000) };
  near(NS.avgEntryMcap(tr), 200 / (100 / 100000 + 100 / 50000));
  tr = { ...tr, ...NS.entryAdd(tr, 200, 200000) };
  near(tr.cost, 400);
  assert.deepEqual(NS.entryAdd({ cost: 5, tok: 1 }, 0, 10), { cost: 5, tok: 1 });
});

test('adding below entry: under the average entry, or under the plan stop', () => {
  assert.deepEqual(NS.addBelow(87000, null, 62000), { why: 'entry', ref: 87000, now: 62000 });
  assert.equal(NS.addBelow(87000, null, 90000), null);
  assert.deepEqual(NS.addBelow(87000, 95000, 90000), { why: 'stop', ref: 95000, now: 90000 });
  assert.equal(NS.addBelow(null, 50000, 60000), null);
  assert.equal(NS.addBelow(87000, 50000, null), null);
});

test('dayPnl sums trades closed today and ignores open or older ones', () => {
  const d0 = 1000;
  const j = [{ x: 1500, pnlUsd: -300 }, { x: 2000, pnlUsd: -170 }, { x: 2500, pnlUsd: 50 }, { x: 900, pnlUsd: -999 }, { x: null }, { x: 1600, pnlUsd: null }];
  assert.equal(NS.dayPnl(j, d0), -420);
  assert.equal(NS.dayPnl([], d0), 0);
});

test('lossState: ok under 75% of the limit, warn from 75%, hit at 100%, off without a limit', () => {
  assert.equal(NS.lossState(-470, null), null);
  assert.equal(NS.lossState(-470, 0), null);
  assert.equal(NS.lossState(-300, 500).level, 'ok');
  assert.equal(NS.lossState(-375, 500).level, 'warn');
  assert.equal(NS.lossState(-470, 500).level, 'warn');
  assert.equal(NS.lossState(-500, 500).level, 'hit');
  assert.equal(NS.lossState(200, 500).pct, 0);
});

test('open GMGN orders fill the plan when the boxes are empty; typed boxes win', () => {
  const rows = [
    ['Wallet1', 'Sell Above', 'SWEENY', '93.78KSWEENY', '$1.01M', '--', 'Exp 719h 54m', '6m ago', 'Standard', 'Active', 'Close'],
    ['Wallet1', 'Sell Below', 'SWEENY', '93.78KSWEENY', '$514.99K', '--', 'Exp 719h 53m', '7m ago', 'Standard', 'Active', 'Close'],
    ['Wallet1', 'Sell Below', 'OTHER', '1KOTHER', '$9K', '--', 'Exp 1h', '1m ago', 'Standard', 'Active', 'Close'],
    ['Wallet1', 'Sell Below', 'SWEENY', '93.78KSWEENY', '$600K', '$600K', '--', '1h ago', 'Standard', 'Filled', '--']
  ];
  const o = NS.parseOrderRows(rows, 'SWEENY');
  assert.equal(o.stop, 514990);
  assert.equal(o.target, 1010000);
  const ep = NS.effPlan({}, o, 609000);
  assert.equal(ep.fromOrders, true);
  assert.equal(NS.parseMc(ep.entry), 609000);
  const p = NS.planCalc(ep, 700000);
  assert.ok(p && Math.abs(p.rr - 3.56) < 0.01, 'R:R from the average entry, not the current price');
  const typed = NS.effPlan({ stop: '550k', target: '1.2m' }, o, 609000);
  assert.equal(typed.stop, '550k');
  assert.equal(typed.target, '1.2m');
  assert.equal(typed.fromOrders, false);
  assert.deepEqual(NS.effPlan({}, null, 609000), { entry: '', stop: '', target: '', fromOrders: false });
});

test('entry from the fill: dollars spent over tokens held, times total supply', () => {
  // 0.7 SOL = $41 for 213.16K tokens of a 995.5M supply: about $191K, not the $250K a stale polled mcap gave
  const fe = NS.fillEntryMcap(41, 213160, 995.5e6);
  assert.ok(Math.abs(fe - 191486) < 50, String(fe));
  assert.equal(NS.fillEntryMcap(41, 0, 995.5e6), null);
  assert.equal(NS.fillEntryMcap(41, 213160, null), null);
  // a trade whose cost and tokens come from the fill reports that entry
  near(NS.avgEntryMcap({ om: 250000, cost: 41, tok: 41 / fe }), fe);
});

test('a position closed at a loss is still closed once the balance is gone', () => {
  // CLANKER: $58 in, sold $19 (0.32 SOL of 0.96), GMGN shows "Bal Sell All"
  assert.equal(NS.positionClosed({ sd: 19, ss: 0.32, bs: 0.96, bal: null, b: 58, empty: true }), true);
  assert.equal(NS.positionClosed({ sd: 19, ss: 0.32, bs: 0.96, bal: 1, b: 58, empty: false }), true);
  // part sold at a loss, most still held: open
  assert.equal(NS.positionClosed({ sd: 10, ss: 0.17, bs: 0.96, bal: 25, b: 58, empty: false }), false);
  // full exit at a profit
  assert.equal(NS.positionClosed({ sd: 70, ss: 1.1, bs: 1.0, bal: null, b: 58, empty: false }), true);
  // nothing sold yet
  assert.equal(NS.positionClosed({ sd: 0, ss: 0, bs: 1, bal: null, b: 58, empty: true }), false);
});

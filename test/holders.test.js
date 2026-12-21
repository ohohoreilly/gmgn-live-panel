const test = require('node:test');
const assert = require('node:assert/strict');
const { NS } = require('./helpers.js');

const NOW = 1700000000; // seconds
// a wallet holding 1% that bought $300+ about 1000 s ago and holds 1 SOL, never sold
const wallet = (i, over = {}) => ({
  address: 'w' + i, amount_percentage: 0.01, buy_volume_cur: 300 + i, sell_volume_cur: 0,
  start_holding_at: NOW - 1000 + i * 10, native_balance: String(1e9 + i * 1e6), ...over
});
const farm = n => Array.from({ length: n }, (_, i) => wallet(i));

test('farm: 4 or more fresh wallets with matching SOL balances and buy times', () => {
  assert.equal(NS.holderCheck(farm(3), NOW).farmN, 0);
  const r = NS.holderCheck(farm(4), NOW);
  assert.equal(r.farmN, 4);
  assert.equal(r.farm, 4); // percent of supply they hold
});

test('farm flag levels: ok under 6 wallets, flag at 6, operator at 10', () => {
  assert.equal(NS.holderCheck(farm(5), NOW).flag, 'ok');
  assert.equal(NS.holderCheck(farm(6), NOW).flag, 'flag');
  assert.equal(NS.holderCheck(farm(10), NOW).flag, 'operator');
});

test('farm ignores wallets that sold, and wallets that bought hours apart', () => {
  assert.equal(NS.holderCheck(farm(6).map(h => ({ ...h, sell_volume_cur: 5 })), NOW).farmN, 0);
  assert.equal(NS.holderCheck(farm(6).map((h, i) => ({ ...h, start_holding_at: NOW - 5000 - i * 400 })), NOW).farmN, 0);
});

test('size group: 3 wallets whose buys over $1000 are within about 1% of each other', () => {
  const size = [0, 1, 2].map(i => wallet(i, { buy_volume_cur: 2000 + i * 3, amount_percentage: 0.02, native_balance: String(i * 2e9), start_holding_at: NOW - 5000 - i * 5000 }));
  const r = NS.holderCheck(size, NOW);
  assert.equal(r.sizeN, 3);
  assert.equal(r.size, 6);
  assert.equal(r.flag, 'operator'); // size above 5% of supply
  assert.equal(NS.holderCheck(size.slice(0, 2), NOW).sizeN, 0);
});

test('the largest holder with no buys is treated as the pool and left out', () => {
  const list = [wallet(0, { amount_percentage: 0.5, buy_volume_cur: 0 }), wallet(1, { amount_percentage: 0.04, buy_volume_cur: 0 }), wallet(2, { native_balance: '0' })];
  const r = NS.holderCheck(list, NOW);
  assert.equal(r.bigNoBuy, 4); // only the 4% wallet; the 50% pool is excluded
  assert.equal(r.flag, 'flag');
});

test('fresh wallets: funded in the last 6 hours', () => {
  const h = wallet(0, { buy_volume_cur: 10, amount_percentage: 0.09, native_balance: '0', native_transfer: { timestamp: NOW - 100, from_address: 'zzz' } });
  const r = NS.holderCheck([h], NOW);
  assert.equal(r.fresh, 9);
  assert.equal(r.flag, 'flag'); // above 8% of supply
  assert.equal(NS.holderCheck([{ ...h, native_transfer: { timestamp: NOW - 7 * 3600, from_address: 'zzz' } }], NOW).fresh, 0);
});

test('pc sums holder percentages to one decimal', () => {
  assert.equal(NS.pc([{ amount_percentage: 0.0123 }, { amount_percentage: 0.0201 }]), 3.2);
  assert.equal(NS.pc([]), 0);
});

// holders that got tokens by transfer and never bought
const airdropped = i => wallet(i, { buy_volume_cur: 0, history_transfer_in_amount: 1000, amount_percentage: 0.005, start_holding_at: NOW - 100000 });

test('airdrop: half or more of the holders received tokens by transfer without buying', () => {
  const list = [...Array.from({ length: 5 }, (_, i) => airdropped(i)), ...Array.from({ length: 5 }, (_, i) => wallet(10 + i, { start_holding_at: NOW - 90000 - i * 7000, native_balance: String((i + 1) * 3e9) }))];
  const r = NS.holderCheck(list, NOW);
  assert.equal(r.airN, 5);
  assert.equal(r.airOf, 10);
  assert.equal(r.airdrop, true);
  assert.equal(r.flag, 'bad');
  assert.equal(NS.holderCheck(list.slice(1), NOW).airdrop, false); // 4 of 9
});

test('airdrop: 99 of 100 never bought is flagged, and the pool is not counted', () => {
  const pool = { address: 'pool', amount_percentage: 0.2, buy_volume_cur: 0 };
  const list = [pool, ...Array.from({ length: 99 }, (_, i) => airdropped(i)), wallet(200)];
  const a = NS.airdropCheck(list);
  assert.equal(a.of, 100);
  assert.equal(a.n, 99);
  assert.equal(a.bad, true);
});

test('airdrop: needs at least 10 holders, and a holder that bought is not an airdrop', () => {
  assert.equal(NS.airdropCheck(Array.from({ length: 9 }, (_, i) => airdropped(i))).bad, false);
  const bought = Array.from({ length: 20 }, (_, i) => wallet(i, { history_transfer_in_amount: 500 }));
  assert.equal(NS.airdropCheck(bought).n, 0);
  // USFF shape: each wallet has a token buy under $1 and the rest came by transfer
  const usff = Array.from({ length: 100 }, (_, i) => wallet(i, { buy_volume_cur: 0.92, amount_cur: 520748, accu_amount: 520748, history_transfer_in_amount: 520654 }));
  assert.equal(NS.airdropCheck(usff).bad, true);
  // a real buyer who also moved some tokens in from another wallet still counts as a buyer
  const mixed = Array.from({ length: 20 }, (_, i) => wallet(i, { amount_cur: 1000, history_transfer_in_amount: 200 }));
  assert.equal(NS.airdropCheck(mixed).n, 0);
});

test('phishRatio reads a GMGN share as 0 to 1 and ignores missing fields', () => {
  assert.equal(NS.phishRatio(null), null);
  assert.equal(NS.phishRatio({ symbol: 'X' }), null);
  assert.equal(NS.phishRatio({ top_entrapment_trader_percentage: '0.9895' }), 0.9895);
  assert.equal(NS.phishRatio({ top_entrapment_trader_percentage: '0' }), 0);
  assert.equal(NS.phishRatio({ top_rat_trader_percentage: '0.5' }), null);
});

test('volume too thin vs mcap: over $1M market cap and the last 2m bar under $500', () => {
  assert.equal(NS.volThinVsMcap(2e6, [900, 800, 120]), true);
  assert.equal(NS.volThinVsMcap(2e6, [900, 800, 700]), false);
  assert.equal(NS.volThinVsMcap(500000, [10]), false);
  assert.equal(NS.volThinVsMcap(2e6, []), false);
});

// bundlers exiting
const hist = (...pts) => pts.map(([m, r]) => ({ t: NOW - m * 60, r }));

test('bundler history keeps 30 minutes and skips repeated values', () => {
  let h = NS.bundlerPush([], 0.35, NOW - 2400);
  h = NS.bundlerPush(h, 0.35, NOW - 2390);       // same value, 10 s later: not added
  assert.equal(h.length, 1);
  h = NS.bundlerPush(h, 0.33, NOW - 500);         // the point from over 30 minutes earlier falls out
  assert.deepEqual(h.map(x => x.r), [0.33]);
  assert.deepEqual(NS.bundlerPush(h, null, NOW), h);
  assert.equal(NS.bundlerPush(h, 0.33, NOW - 150).length, 2); // 6 minutes later the same value is kept
});

test('bundlers exiting: a fall of 4 points from the 30 minute high', () => {
  const ex = NS.bundlerExit(hist([8, 0.35], [6, 0.34], [0, 0.29]), NOW);
  assert.deepEqual({ from: ex.from, to: ex.to, mins: ex.mins }, { from: 0.35, to: 0.29, mins: 8 });
  assert.equal(NS.bundlerExit(hist([8, 0.35], [0, 0.31]), NOW).to, 0.31); // exactly 4 points counts
  assert.equal(NS.bundlerExit(hist([8, 0.35], [0, 0.32]), NOW), null);
  assert.equal(NS.bundlerExit(hist([40, 0.5], [0, 0.3]), NOW), null);     // the high is older than 30 minutes and one point is left
  assert.equal(NS.bundlerExit(hist([0, 0.3]), NOW), null);
});

test('a bundler pass that came from a fall is not ok', () => {
  const small = { from: 0.2, to: 0.15, mins: 5 }, big = { from: 0.35, to: 0.29, mins: 6 };
  assert.equal(NS.withBundlerExit('ok', null), 'ok');
  assert.equal(NS.withBundlerExit('ok', small), 'flag');
  assert.equal(NS.withBundlerExit('ok', big), 'bad');
  assert.equal(NS.withBundlerExit('operator', small), 'operator');
});

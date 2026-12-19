// Loads every content script in manifest order inside a vm with a stub page, then pushes data through
// the panel once. This catches a name that moved between files and is no longer defined where it is used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { candles } = require('./helpers.js');

const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const files = manifest.content_scripts[0].js;

// an element that accepts any property or call
function el() {
  const classList = { add() { }, remove() { }, toggle() { }, contains: () => false };
  return new Proxy(function () { }, {
    get: (t, k) => {
      if (k === 'style' || k === 'dataset') return t[k] || (t[k] = {});
      if (k === 'classList') return classList;
      if (k === 'contains') return () => false;
      if (k === 'querySelector') return () => el();
      if (k === 'getBoundingClientRect') return () => ({ left: 0, top: 0 });
      if (k === 'tagName') return 'DIV';
      return k in t ? t[k] : () => el();
    },
    set: (t, k, v) => { t[k] = v; return true; },
    apply: () => el()
  });
}

function loadPage() {
  const mem = {};
  const ctx = {
    console, setTimeout: () => 0, clearTimeout() { }, setInterval: () => 0, URL, Promise,
    location: { origin: 'https://gmgn.ai', pathname: '/sol/token/ABCDmint1234' },
    localStorage: { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } },
    performance: { getEntriesByType: () => [] },
    document: { createElement: () => el(), documentElement: { appendChild() { } }, addEventListener() { }, querySelector: () => null, body: { innerText: '' }, hidden: true },
    innerWidth: 1000, innerHeight: 800, fetch: async () => ({ ok: false, status: 500 }), navigator: {}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
  return ctx;
}

test('the manifest lists the src files and every one exists', () => {
  assert.ok(files.length >= 4);
  files.forEach(f => assert.ok(fs.existsSync(path.join(root, f)), f));
});

test('all content scripts load and render with data', () => {
  const ctx = loadPage(), P = ctx.__gmgnPanel;
  assert.ok(P && P.S && typeof P.render === 'function');
  const c = candles(Array.from({ length: 120 }, (_, i) => { const p = 100000 + (i % 7) * 300 - (i > 60 ? (i - 60) * 500 : 0); return [p - 300, p + 300, p]; }));
  c.forEach((x, i) => { x.time = Date.now() - (120 - i) * 60000; });
  P.S.candles = c; P.S.mcap = c[119].close; P.S.struct = P.structure(c);
  P.S.stats = { symbol: 'X', liquidity: 5000, holder_count: 3, top_10_holder_rate: 0.2 };
  P.S.holders = [{ address: 'aaaaaaaa1', amount_percentage: 0.05, buy_volume_cur: 500, start_holding_at: Date.now() / 1000 - 100 }];
  P.S.hcheck = P.holderCheck(P.S.holders);
  P.applyTrades([], Date.now() / 1000);
  P.detect();
  P.callout('ok', 'test');
  P.whaleFlash({ addr: 'abcdef', delta: 200, from: 1, to: 0.5, mult: 2, tag: 'early' });
  P.render(true);
  assert.equal(P.S.co.length, 1);
  assert.ok(P.S.struct && P.S.struct.state);
});

test('a second load of the scripts in the same page does nothing', () => {
  const ctx = loadPage(), first = ctx.__gmgnPanel;
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
  assert.equal(ctx.__gmgnPanel, first);
});

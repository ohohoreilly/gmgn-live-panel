// Shared namespace, storage shim, endpoint discovery and small pure helpers. Loaded first.
// GMGN Live Panel: display only. Reads public token data from same-origin gmgn.ai endpoints the page already uses.
// Never places or prefills trades, never reads cookies/tokens/keys, sends nothing off the page.
(function (g) {
  // double-load guard: a second copy of the scripts in the same page does nothing
  if (g.__gmgnPanelLoaded) { g.__gmgnPanelSkip = true; return; }
  g.__gmgnPanelLoaded = true;
  const NS = g.__gmgnPanelNS = {};

  // ---------- state (one object shared by every file) ----------
  const S = { t0: Date.now(), mint: null, candleTpl: null, candles: [], mcap: null, struct: null, holders: [], prevSell: {}, sellAt: {}, alerts: [], hcheck: null, stats: null, pos: null,
    plan: {}, errN: 0, backoff: 0, lastHolders: 0, lastStats: 0, side: {}, lastStruct: null, err: '', timer: null, firstHolders: true,
    track: { e0: null, w: {} }, trackP: Promise.resolve(), soldHist: [], sellRec: undefined, bund: { first: null, hist: [] },
    tradesTpl: null, gauge: null, gaugeErr: '', prevPct: {}, whaleQ: [], co: [], coSeen: 0, cool: null, snap: {}, stab: {}, journal: [], jq: Promise.resolve(), ui: { co: false, j: false, e: true } };

  // ---------- storage (chrome.storage.local, localStorage fallback for tests) ----------
  // ---------- storage (chrome.storage.local, localStorage fallback for tests) ----------
  const hasChromeStore = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  // after the extension is reloaded, the old copy of this script keeps running in open tabs with a dead context: detect that and shut it down quietly
  const alive = () => !hasChromeStore || !!(chrome.runtime && chrome.runtime.id);
  let dead = false;
  const die = () => { if (dead) return; dead = true; try { clearTimeout(S.timer); } catch (e) { } try { const root = NS.getRoot && NS.getRoot(); root && root.remove(); } catch (e) { } };
  const store = {
    get: k => { if (!hasChromeStore) return Promise.resolve(JSON.parse(localStorage.getItem('gmgnp_' + k) || 'null') ?? undefined); if (!alive()) { die(); return new Promise(() => { }); } try { return new Promise(r => chrome.storage.local.get(k, o => r(o && o[k]))); } catch (e) { die(); return new Promise(() => { }); } },
    set: (k, v) => { if (!hasChromeStore) { localStorage.setItem('gmgnp_' + k, JSON.stringify(v)); return Promise.resolve(); } if (!alive()) { die(); return Promise.resolve(); } try { return new Promise(r => chrome.storage.local.set({ [k]: v }, r)); } catch (e) { die(); return Promise.resolve(); } }
  };
  // settings: defaults until the stored copy arrives, then live-updated when the options page saves
  const SET = g.GMGN_SETTINGS, settings = { ...SET.DEFAULTS };
  if (hasChromeStore) {
    store.get(SET.KEY).then(v => Object.assign(settings, SET.normalize(v)));
    try { chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch[SET.KEY]) Object.assign(settings, SET.normalize(ch[SET.KEY].newValue)); }); } catch (e) { /* no extension context */ }
  }
  const notify = (title, body) => { if (!alive()) return die(); if (!settings.notifications) return; try { chrome.runtime.sendMessage({ type: 'gmgn-notify', title, body }).catch(() => { }); } catch (e) { /* no extension context (test) */ } };

  // ---------- endpoint discovery: the resource-timing buffer is capped (250) and can fill before the page requests trades/candles ----------
  // Content scripts share the page's performance timeline, so raising the size here helps; the observer also caches same-origin API URLs as they happen (in memory only).
  const seen = { byPath: {}, recent: [] };
  const noteUrl = name => {
    try {
      const u = new URL(name, location.origin);
      if (u.origin !== location.origin || !(u.pathname.startsWith('/api/') || u.pathname.startsWith('/vas/api/'))) return;
      seen.byPath[u.pathname] = u.href;
      if (u.search) { seen.recent.push(u.href); if (seen.recent.length > 40) seen.recent.shift(); }
    } catch (e) { /* ignore */ }
  };
  if (typeof location !== 'undefined') {
    try { performance.setResourceTimingBufferSize(10000); } catch (e) { /* ignore */ }
    try { performance.getEntriesByType('resource').forEach(x => noteUrl(x.name)); } catch (e) { /* ignore */ }
    try { new PerformanceObserver(l => l.getEntries().forEach(x => noteUrl(x.name))).observe({ type: 'resource', buffered: true }); } catch (e) { /* ignore */ }
  }
  // find a request URL for `key` (e.g. 'token_trades_v2/sol/<mint>'); after 5 s without one, build it from the params of any other captured API request
  function findTpl(key, path, since) {
    const hit = Object.keys(seen.byPath).filter(k => k.includes(key)).map(k => seen.byPath[k]).pop();
    if (hit) return new URL(hit);
    let e = []; try { e = performance.getEntriesByType('resource').filter(x => x.name.includes(key)); } catch (x) { /* ignore */ }
    if (e.length) return new URL(e[e.length - 1].name, location.origin);
    if (Date.now() - since < 5000) return null;
    const donor = seen.recent[seen.recent.length - 1]; if (!donor) return null;
    const u = new URL(path, location.origin), d = new URL(donor);
    d.searchParams.forEach((v, k) => { if (!['limit', 'cursor', 'next', 'from', 'to', 'resolution', 'offset', 'orderby', 'direction', 'maker', 'event'].includes(k)) u.searchParams.set(k, v); });
    return u;
  }

  // ---------- helpers ----------
  // ---------- helpers ----------
  const now = () => Date.now() / 1000;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = n => n == null || isNaN(n) ? '-' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e5 ? 0 : 1) + 'k' : Math.round(n) + '';
  const short = a => a ? a.slice(0, 4) + '..' + a.slice(-4) : '?';
  const parseMc = s => { // "87k", "1.2m", "87,000"
    const m = String(s || '').trim().toLowerCase().replace(/[$,\s]/g, '').match(/^([\d.]+)([kmb]?)$/);
    if (!m) return null; const v = parseFloat(m[1]); if (isNaN(v)) return null;
    return v * ({ '': 1, k: 1e3, m: 1e6, b: 1e9 }[m[2]]);
  };
  const mintFromPath = () => {
    const m = location.pathname.match(/^\/sol\/token\/([^/?#]+)/); if (!m) return null;
    const seg = m[1]; return seg.includes('_') ? seg.split('_').pop() : seg;
  };
  const MIN = 60000;
  const getJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin' });
    if (r.status === 429) { const e = new Error('429'); e.rate = true; throw e; }
    if (!r.ok) throw new Error('http ' + r.status);
    return r.json();
  };
  const parseSigned = s => { const m = String(s || '').replace(/[,\s]/g, '').match(/^([-+]?)\$?([-+]?)([\d.]+)([kKmM]?)$/); if (!m) return null; const v = parseFloat(m[3]) * ({ '': 1, k: 1e3, m: 1e6 }[m[4].toLowerCase()]); return (m[1] === '-' || m[2] === '-') ? -v : v; };
  const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const hhmm = ts => { const d = new Date(ts * 1000); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const median = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const dayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() / 1000; };

  Object.assign(NS, { isDead: () => dead, settings, S, store, notify, alive, die, seen, noteUrl, findTpl, now, esc, fmt, short, parseMc, mintFromPath, getJson, parseSigned, csvCell, hhmm, median, dayStart, MIN });
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;
})(typeof window !== 'undefined' ? window : globalThis);

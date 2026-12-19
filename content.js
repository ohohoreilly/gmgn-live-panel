// GMGN Live Panel: display only. Reads public token data from same-origin gmgn.ai endpoints the page already uses.
// Never places or prefills trades, never reads cookies/tokens/keys, sends nothing off the page.
(() => {
  if (window.__gmgnPanelLoaded) return;
  window.__gmgnPanelLoaded = true;

  // ---------- storage (chrome.storage.local, localStorage fallback for tests) ----------
  const hasChromeStore = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  // after the extension is reloaded, the old copy of this script keeps running in open tabs with a dead context: detect that and shut it down quietly
  const alive = () => !hasChromeStore || !!(chrome.runtime && chrome.runtime.id);
  let dead = false;
  const die = () => { if (dead) return; dead = true; try { clearTimeout(S.timer); } catch (e) { } try { root && root.remove(); } catch (e) { } };
  const store = {
    get: k => { if (!hasChromeStore) return Promise.resolve(JSON.parse(localStorage.getItem('gmgnp_' + k) || 'null') ?? undefined); if (!alive()) { die(); return new Promise(() => { }); } try { return new Promise(r => chrome.storage.local.get(k, o => r(o && o[k]))); } catch (e) { die(); return new Promise(() => { }); } },
    set: (k, v) => { if (!hasChromeStore) { localStorage.setItem('gmgnp_' + k, JSON.stringify(v)); return Promise.resolve(); } if (!alive()) { die(); return Promise.resolve(); } try { return new Promise(r => chrome.storage.local.set({ [k]: v }, r)); } catch (e) { die(); return Promise.resolve(); } }
  };
  const notify = (title, body) => { if (!alive()) return die(); try { chrome.runtime.sendMessage({ type: 'gmgn-notify', title, body }).catch(() => { }); } catch (e) { /* no extension context (test) */ } };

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
  try { performance.setResourceTimingBufferSize(10000); } catch (e) { /* ignore */ }
  try { performance.getEntriesByType('resource').forEach(x => noteUrl(x.name)); } catch (e) { /* ignore */ }
  try { new PerformanceObserver(l => l.getEntries().forEach(x => noteUrl(x.name))).observe({ type: 'resource', buffered: true }); } catch (e) { /* ignore */ }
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
  const getJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin' });
    if (r.status === 429) { const e = new Error('429'); e.rate = true; throw e; }
    if (!r.ok) throw new Error('http ' + r.status);
    return r.json();
  };

  // ---------- holder checks (ported from gmgnlib.js, operator seeds dropped) ----------
  const EXCH = ['Cc3b', 'B48k', 'F7p3', '5tzF'];
  const pc = a => +(a.reduce((s, h) => s + h.amount_percentage, 0) * 100).toFixed(1);
  const sizeGroups = l => {
    const bk = {};
    l.forEach(h => { const b = h.buy_volume_cur || 0; if (b > 1000) { const k = Math.round(Math.log(b) / 0.006); (bk[k] = bk[k] || new Set()).add(h); (bk[k + 1] = bk[k + 1] || new Set()).add(h); } });
    const out = new Set(); Object.values(bk).filter(s => s.size >= 3).forEach(s => s.forEach(h => out.add(h))); return [...out];
  };
  const farmGroup = l => {
    const c = l.filter(h => (h.buy_volume_cur || 0) > 250 && !(h.sell_volume_cur > 0) && h.start_holding_at && (+h.native_balance / 1e9) >= 0.05);
    let best = [];
    for (const a of c) {
      const sa = +a.native_balance / 1e9;
      const g = c.filter(h => Math.abs(+h.native_balance / 1e9 - sa) <= 0.1 && h.start_holding_at >= a.start_holding_at && h.start_holding_at - a.start_holding_at <= 360);
      if (g.length > best.length) best = g;
    }
    return best.length >= 4 ? best : [];
  };
  function holderCheck(raw) {
    const poolIdx = raw.findIndex(h => h.amount_percentage > 0.08 && !(h.buy_volume_cur > 0));
    const l = raw.filter((h, i) => i !== poolIdx);
    const bigNoBuy = l.filter(h => h.amount_percentage > 0.03 && !(h.buy_volume_cur > 0));
    const t = now();
    const size = sizeGroups(l);
    const fresh = l.filter(h => h.native_transfer?.timestamp && t - h.native_transfer.timestamp < 6 * 3600);
    const xo = l.filter(h => (h.buy_volume_cur || 0) < 1 && h.history_transfer_in_amount > 0 && h.amount_percentage > 0.005);
    const fund = {}; l.forEach(h => { const f = h.native_transfer?.from_address, ts = h.native_transfer?.timestamp; if (f && ts && !EXCH.some(e => f.startsWith(e))) (fund[f] = fund[f] || []).push(h); });
    const tight = Object.values(fund).filter(v => v.length >= 2 && Math.max(...v.map(h => h.native_transfer.timestamp)) - Math.min(...v.map(h => h.native_transfer.timestamp)) < 6 * 3600).flat();
    const farm = farmGroup(l);
    const r = { size: pc(size), sizeN: size.length, fresh: pc(fresh), xo: pc(xo), xoN: xo.length, tight: pc(tight), bigNoBuy: pc(bigNoBuy), farm: pc(farm), farmN: farm.length };
    r.flag = (r.size > 5 || r.farmN >= 10 || r.farm > 8) ? 'operator' : (r.bigNoBuy > 0 || r.xo > 3 || r.fresh > 8 || r.tight > 10 || r.size > 10 || r.farmN >= 6) ? 'flag' : 'ok';
    return r;
  }


  // ---------- structure ----------
  const MIN = 60000;
  function pivots(c, k = 3) {
    const hi = [], lo = [];
    for (let i = k; i < c.length - k; i++) {
      let ph = true, pl = true;
      for (let j = 1; j <= k; j++) {
        if (!(c[i].high > c[i - j].high && c[i].high >= c[i + j].high)) ph = false;
        if (!(c[i].low < c[i - j].low && c[i].low <= c[i + j].low)) pl = false;
      }
      if (ph) hi.push({ i, p: c[i].high, t: c[i].time }); if (pl) lo.push({ i, p: c[i].low, t: c[i].time });
    }
    return { hi, lo };
  }
  // index of the last new low of a down leg that starts at `from` (leg ends after 3 candles without a new low)
  function legEnd(c, from) {
    let m = from, minLow = c[from].low, stall = 0;
    for (let i = from + 1; i < c.length; i++) { if (c[i].low < minLow) { minLow = c[i].low; m = i; stall = 0; } else if (++stall >= 3) break; }
    return m;
  }
  // most recent structural break: a >=40% drop from a high of the previous <=10 min, or a close below the last higher low
  function findBreak(c) {
    const n = c.length, px = c[n - 1].close, cands = [];
    const hiBefore = j => { let hi = 0; for (let i = j - 1; i >= 0 && c[j].time - c[i].time <= 10 * MIN; i--) hi = Math.max(hi, c[i].high); return hi; };
    const tripped = j => { const hi = hiBefore(j); return hi > 0 && (hi - c[j].low) / hi >= 0.4; };
    for (let j = n - 1; j >= 1; j--) {
      if (!tripped(j)) continue;
      while (j > 1 && tripped(j - 1)) j--; // first candle of the latest run, then walk down the leg to its bottom
      if (px < hiBefore(j)) cands.push({ kind: 'drop ≥40%', s: legEnd(c, j), level: hiBefore(j) });
      break;
    }
    const lo = pivots(c, 3).lo;
    for (let x = lo.length - 1; x >= 1; x--) {
      const l1 = lo[x - 1], l2 = lo[x];
      if (l2.p > l1.p) { const b = c.findIndex((q, i) => i > l2.i + 3 && q.close < l2.p); if (b >= 0 && px < l2.p) cands.push({ kind: 'lost higher low', s: legEnd(c, b), level: l2.p }); break; }
    }
    return cands.sort((a, b) => b.s - a.s)[0] || null;
  }
  const bars2 = a => { const o = []; for (let i = a.length - 2; i >= 0; i -= 2) o.unshift(a[i].volume + a[i + 1].volume); return o; };
  // everything since the break's leg ended: range, ordered swings, higher lows, minutes the range has held
  function windowStats(c, s) {
    const w = c.slice(s), tNow = w[w.length - 1].time;
    let iL = 0, iH = 0; w.forEach((x, i) => { if (x.low < w[iL].low) iL = i; if (x.high > w[iH].high) iH = i; });
    const rLow = w[iL].low, rHigh = w[iH].high;
    let lo = w[0].low, hi = w[0].high, ext = 0; // last time either bound moved (high only if >5% above the old high)
    w.forEach((x, i) => { if (!i) return; if (x.low < lo) { lo = x.low; ext = i; } if (x.high > hi * 1.05) { hi = x.high; ext = i; } else if (x.high > hi) hi = x.high; });
    const pv = pivots(w, 2), lows = pv.lo.slice(), highs = pv.hi.slice();
    if (!lows.length || lows[0].i > 1) lows.unshift({ i: 0, p: w[0].low, t: w[0].time });
    const hl = pv.lo.filter(x => x.i > iL && x.p > rLow);
    const forming = !hl.length && iL <= w.length - 5 && Math.min(...w.slice(-3).map(x => x.low)) > rLow;
    return { rLow, rHigh, tL: w[iL].time, iL, heldMin: (tNow - w[ext].time) / MIN, lows: lows.slice(-6), highs: highs.slice(-5), hl, forming, ageMin: (tNow - w[0].time) / MIN, nC: w.length };
  }
  function structure(all) {
    if (all.length < 10) return null;
    const last = all[all.length - 1], px = last.close, cut = last.time - 60 * MIN;
    let c = all.filter(x => x.time >= cut); if (c.length < 10) c = all.slice(-60);
    const { hi, lo } = pivots(c);
    const out = { px, lastT: last.time, hi: hi.slice(-3), lo: lo.slice(-3) };
    const l1 = lo[lo.length - 2], l2 = lo[lo.length - 1], h1 = hi[hi.length - 2], h2 = hi[hi.length - 1];
    if (l1 && l2 && l2.p > l1.p && px < l2.p) { out.state = 'broken'; out.text = `broken: lost last higher low $${fmt(l2.p)}`; }
    else if (l1 && l2 && l2.p > l1.p && (!h1 || !h2 || h2.p >= h1.p || px > h2.p)) { out.state = 'up'; out.text = `uptrend: higher lows $${fmt(l1.p)}→$${fmt(l2.p)}`; }
    else if (l1 && l2 && l2.p <= l1.p && px < l2.p) { out.state = 'broken'; out.text = `broken: below last low $${fmt(l2.p)} (lower lows $${fmt(l1.p)}→$${fmt(l2.p)})`; }
    else { const w = c.slice(-30), lows = w.map(x => x.low), highs = w.map(x => x.high); out.state = 'range'; out.text = `range $${fmt(Math.min(...lows))}–$${fmt(Math.max(...highs))}`; }
    // pivots over the whole loaded history: last breakout, nearest swing high above price, high of the window
    const ap = pivots(all, 3);
    for (let n = ap.hi.length - 1; n >= 0; n--) {
      if (all.slice(ap.hi[n].i + 1).findIndex(x => x.high > ap.hi[n].p) >= 0) { out.brk = ap.hi[n].p; out.above = px > ap.hi[n].p; break; }
    }
    const up = ap.hi.filter(x => x.p > px).sort((a, b) => a.p - b.p)[0]; out.swingUp = up ? up.p : null;
    out.maxHigh = Math.max(...all.map(x => x.high));
    // 2-minute volume bars (drop the still-forming 1m candle)
    const done = last.time > Date.now() - MIN ? all.slice(0, -1) : all;
    out.bars = bars2(done.slice(-20)).slice(-10);
    if (out.bars.length >= 6) {
      const a = out.bars.slice(-3).reduce((s, x) => s + x, 0), b = out.bars.slice(-6, -3).reduce((s, x) => s + x, 0);
      out.vtag = a > b * 1.2 ? 'rising' : a < b * 0.8 ? 'falling' : 'flat';
    }
    // post-break window: the label is based on it when a break exists
    const br = all.length >= 12 ? findBreak(all) : null;
    if (br && all.length - br.s >= 2) {
      const pb = windowStats(all, br.s); pb.kind = br.kind; pb.level = br.level;
      pb.bars = bars2(done.filter(x => x.time >= all[br.s].time));
      out.pb = pb;
      if (pb.iL >= pb.nC - 2) { out.state = 'broken'; out.text = `since break ${Math.round(pb.ageMin)}m (${br.kind}): still making new lows, low $${fmt(pb.rLow)}`; }
      else { out.state = 'range'; out.text = `since break ${Math.round(pb.ageMin)}m: range $${fmt(pb.rLow)}–$${fmt(pb.rHigh)}`; }
    }
    return out;
  }

  // ---------- state ----------
  const S = { t0: Date.now(), mint: null, candleTpl: null, candles: [], mcap: null, struct: null, holders: [], prevSell: {}, sellAt: {}, alerts: [], hcheck: null, stats: null, pos: null,
    plan: {}, errN: 0, backoff: 0, lastHolders: 0, lastStats: 0, side: {}, lastStruct: null, err: '', timer: null, firstHolders: true,
    track: { e0: null, w: {} }, trackP: Promise.resolve(), soldHist: [], sellRec: undefined,
    tradesTpl: null, gauge: null, gaugeErr: '', prevPct: {}, whaleQ: [], co: [], coSeen: 0, cool: null, snap: {}, stab: {}, journal: [], jq: Promise.resolve(), ui: { co: false, j: false, e: true } };

  function reset() {
    Object.assign(S, { t0: Date.now(), mint: mintFromPath(), candleTpl: null, candles: [], mcap: null, struct: null, holders: [], prevSell: {}, sellAt: {}, alerts: [], hcheck: null, stats: null, pos: null, plan: {}, errN: 0, backoff: 0, lastHolders: 0, lastStats: 0, side: {}, lastStruct: null, err: '', firstHolders: true,
      track: { e0: null, w: {} }, trackP: Promise.resolve(), soldHist: [], sellRec: undefined,
      tradesTpl: null, gauge: null, gaugeErr: '', prevPct: {}, whaleQ: [], co: [], coSeen: 0, cool: null, snap: {}, stab: {} });
    const mint = S.mint;
    if (mint) {
      store.get('co_' + mint).then(v => { if (S.mint === mint) { S.co = S.co.concat(v || []).sort((a, b) => b.t - a.t).slice(0, 50); renderCo(); } });
      store.get('coseen_' + mint).then(v => { if (S.mint === mint) { S.coSeen = v || 0; renderCo(); } });
      store.get('cool_' + mint).then(v => { if (S.mint === mint && v) { S.cool = v; updateCool(); } });
      store.get('plan_' + mint).then(p => { if (S.mint === mint) { S.plan = p || {}; render(true); } });
      S.trackP = store.get('early_' + mint).then(v => { if (S.mint === mint && v && v.w) S.track = v; });
      store.get('sell_' + mint).then(v => { if (S.mint === mint) S.sellRec = v || null; });
    }
  }

  // ---------- fetchers ----------
  function findCandleTpl() {
    const u = findTpl('token_mcap_candles/sol/' + S.mint, '/api/v1/token_mcap_candles/sol/' + S.mint, S.t0); // kept in memory only
    if (u) S.candleTpl = u;
  }
  async function pollCandles() {
    if (!S.candleTpl) findCandleTpl();
    if (!S.candleTpl) { S.err = 'waiting for the page to request candles'; return; }
    const u = new URL(S.candleTpl.href), to = Date.now(), from = to - 200 * 60000;
    u.searchParams.set('resolution', '1m'); u.searchParams.set('from', from); u.searchParams.set('to', to); u.searchParams.set('limit', 200);
    const j = await getJson(u.pathname + u.search);
    const list = (j.data?.list || []).map(x => ({ time: +x.time, open: +x.open, high: +x.high, low: +x.low, close: +x.close, volume: +x.volume })).filter(x => x.time).sort((a, b) => a.time - b.time);
    if (!list.length) return;
    const ms = list[list.length - 1].time > 1e12;
    S.candles = list.map(x => ({ ...x, time: ms ? x.time : x.time * 1000 }));
    S.mcap = S.candles[S.candles.length - 1].close;
    S.struct = structure(S.candles);
    S.err = '';
    checkAlerts();
  }

  // early holders = launch buyers: bought >$50 within 10 min of the earliest holder start seen (or earliest 10), plus top-10 wallets.
  // Tracked from first sighting (memory + chrome.storage.local) so a wallet that leaves the top 100 still shows.
  function trackEarly(list) {
    const tr = S.track, buyers = list.filter(h => h.start_holding_at && (h.buy_volume_cur || 0) > 50);
    if (buyers.length) { const m = Math.min(...buyers.map(h => h.start_holding_at)); if (tr.e0 == null || m < tr.e0) tr.e0 = m; }
    let early = buyers.filter(h => h.start_holding_at <= tr.e0 + 600);
    if (early.length < 5 && Object.values(tr.w).filter(x => x.k === 'e').length < 5) early = buyers.slice().sort((a, b) => a.start_holding_at - b.start_holding_at);
    early.sort((a, b) => a.start_holding_at - b.start_holding_at).slice(0, 10).forEach(h => { const w = tr.w[h.address] || (tr.w[h.address] = { st: h.start_holding_at }); w.k = 'e'; });
    list.slice(0, 10).forEach(h => { if ((h.buy_volume_cur || 0) > 0 && !tr.w[h.address]) tr.w[h.address] = { k: 't', st: h.start_holding_at || 0 }; });
    const keys = Object.keys(tr.w); // cap growth: drop the oldest top-10 entries that have left
    if (keys.length > 60) keys.filter(a => tr.w[a].k === 't' && tr.w[a].in === false).sort((a, b) => (tr.w[a].left || 0) - (tr.w[b].left || 0)).slice(0, keys.length - 60).forEach(a => delete tr.w[a]);
  }
  function addAlert(t, h, pct, delta, mult, tag) {
    const ex = S.alerts.find(a => a.addr === h.address && t - a.t < 120); // debounce: merge sales by the same wallet within 2 min
    if (ex) { ex.sold += delta; ex.t = t; ex.mult = mult; ex.pct = pct; return; }
    S.alerts.unshift({ t, addr: h.address, pct, sold: delta, mult, tag });
  }
  async function pollHolders() {
    const mint = S.mint;
    const j = await getJson(`/vas/api/v1/token_holders/sol/${mint}?limit=100&orderby=amount_percentage&direction=desc`);
    const list = j.data?.list || []; if (!list.length) return;
    await S.trackP; if (S.mint !== mint) return;
    const t = now(), dl = {};
    trackEarly(list);
    list.forEach((h, i) => {
      const prev = S.prevSell[h.address], sv = h.sell_volume_cur || 0;
      if (prev != null && sv > prev + 1) {
        const delta = sv - prev; dl[h.address] = delta; S.sellAt[h.address] = t;
        const buy = h.buy_volume_cur || 0, mult = buy > 0 ? 1 + (h.profit || 0) / buy : 0, w = S.track.w[h.address];
        const watched = i < 10 || (w && w.k === 'e'); // any early or top-10 wallet selling >= $100
        if (watched && delta >= 100) { const tag = w && w.k === 'e' ? 'early' : 'top10'; addAlert(t, h, h.amount_percentage * 100, delta, mult, tag); S.whaleQ.push({ addr: h.address, delta, from: S.prevPct[h.address], to: h.amount_percentage * 100, mult, tag }); }
        else if ((i < 10 || buy < 400) && mult > 3) addAlert(t, h, h.amount_percentage * 100, delta, mult, '');
      } else if (prev == null && S.firstHolders && sv > 0 && h.last_active_timestamp && t - h.last_active_timestamp < 600) S.sellAt[h.address] = h.last_active_timestamp;
      S.prevSell[h.address] = sv; S.prevPct[h.address] = h.amount_percentage * 100;
    });
    S.firstHolders = false;
    if (S.whaleQ.length) { // every watched sale is a callout; one flash/sound/banner per poll, for the largest
      S.whaleQ.forEach(w => callout('bad', `${w.addr.slice(0, 4)} (${w.tag === 'early' ? 'launch buyer' : 'top-10 holder'}, ${w.mult.toFixed(1)}x) sold $${fmt(w.delta)} — now ${w.to.toFixed(1)}%`));
      whaleFlash(S.whaleQ.slice().sort((a, b) => b.delta - a.delta)[0]); S.whaleQ = [];
    }
    S.alerts = S.alerts.filter(a => t - a.t < 900).slice(0, 8);
    const map = {}; list.forEach(h => { map[h.address] = h; });
    Object.entries(S.track.w).forEach(([a, w]) => {
      const h = map[a];
      if (h) {
        const buy = h.buy_volume_cur || 0;
        Object.assign(w, { pct: h.amount_percentage * 100, buy, sold: h.sell_volume_cur || 0, mult: buy > 0 ? 1 + (h.profit || 0) / buy : 0, in: true }); delete w.left;
        if (dl[a]) { w.sAmt = (t - (w.sT || 0) < 120 ? (w.sAmt || 0) : 0) + dl[a]; w.sT = t; }
      } else if (w.in !== false) { w.in = false; w.left = t; }
    });
    store.set('early_' + mint, S.track);
    S.holders = list; S.hcheck = holderCheck(list); S.lastHolders = Date.now();
    S.soldHist.push({ t, n: Object.values(S.sellAt).filter(x => t - x < 600).length }); S.soldHist = S.soldHist.slice(-30);
  }
  async function pollStats() {
    const combos = [['5m', 'swaps'], ['1h', 'swaps'], ['5m', 'volume'], ['1m', 'swaps'], ['1h', 'volume'], ['6h', 'swaps']];
    for (const [w, o] of combos) {
      const j = await getJson(`/defi/quotation/v1/rank/sol/swaps/${w}?orderby=${o}&direction=desc&limit=100`).catch(() => null);
      const t = (j?.data?.rank || []).find(x => x.address === S.mint);
      if (t) { S.stats = t; S.lastStats = Date.now(); return; }
    }
    S.lastStats = Date.now(); // not on any rank list; keep text fallback
  }
  const parseSigned = s => { const m = String(s || '').replace(/[,\s]/g, '').match(/^([-+]?)\$?([-+]?)([\d.]+)([kKmM]?)$/); if (!m) return null; const v = parseFloat(m[3]) * ({ '': 1, k: 1e3, m: 1e6 }[m[4].toLowerCase()]); return (m[1] === '-' || m[2] === '-') ? -v : v; };
  function parseText() {
    const main = document.querySelector('main'); // GMGN puts zero-width spaces between the labels and values, so strip them before matching
    const txt = (main ? main.innerText : document.body.innerText).replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/\s+/g, ' ');
    const re = /Bought\s*\$?([\d.,]+[KMkm]?)\s*([\d.,]+)\s*SOL.*?Sold\s*\$?([\d.,]+[KMkm]?)\s*([\d.,]+)\s*SOL.*?(-?\+?\$[\d.,]+[KMkm]?)\s*\(([-+]?[\d.,]+%)\)/;
    let i = -1, found = null, raw = null;
    while ((i = txt.indexOf('Bought', i + 1)) >= 0) {
      const m = txt.slice(i, i + 260).match(re);
      if (m && m.index === 0) { found = { i, m }; break; }
      if (raw == null) raw = txt.slice(i, i + 90);
    }
    if (!found) { S.pos = raw ? { raw } : null; if (!raw) trackJournal(); return; }
    const m = found.m, bal = txt.slice(Math.max(0, found.i - 70), found.i).match(/Bal\s*\$?([\d.,]+[KMkm]?)\s*\(/);
    S.pos = { bought: m[1], boughtSol: m[2], sold: m[3], soldSol: m[4], pnl: m[5], pnlPct: m[6], bal: bal ? bal[1] : null };
    trackSell(); trackJournal();
  }
  // remember when the position's "Sold $" last increased (per mint, chrome.storage.local); an increase also starts the 20 min cooling-off ring
  function trackSell() {
    if (!S.pos?.sold || S.sellRec === undefined) return;
    const cur = parseMc(S.pos.sold); if (cur == null) return;
    if (!S.sellRec) { S.sellRec = { sold: cur, t: null }; store.set('sell_' + S.mint, S.sellRec); }
    else if (cur > S.sellRec.sold + 0.5) { S.sellRec = { sold: cur, t: now() }; store.set('sell_' + S.mint, S.sellRec); startCool(); }
    else if (cur < S.sellRec.sold - 0.5) { S.sellRec.sold = cur; store.set('sell_' + S.mint, S.sellRec); }
  }

  // ---------- cooldown ring (20 min after the position's Sold $ increases) ----------
  const COOL = 1200;
  function startCool() {
    S.cool = { t0: now(), until: now() + COOL }; store.set('cool_' + S.mint, S.cool);
    callout('info', 'Cooling-off window started (20m) after Sold $ increased'); updateCool();
  }
  function updateCool() {
    const el = root && root.querySelector('.cdw'); if (!el) return;
    const c = S.cool, t = now();
    if (!c || t >= c.until) {
      if (c && !c.done) { c.done = true; store.set('cool_' + S.mint, c); callout('info', 'Cooling-off window ended for this coin'); }
      el.style.display = 'none'; return;
    }
    const left = c.until - t, R = 10, C = 2 * Math.PI * R, mm = Math.floor(left / 60), ss = Math.floor(left % 60);
    el.style.display = 'flex';
    el.innerHTML = `<svg width="26" height="26" viewBox="0 0 26 26"><circle cx="13" cy="13" r="${R}" fill="none" stroke="#2a313c" stroke-width="3"/><circle cx="13" cy="13" r="${R}" fill="none" stroke="#d29922" stroke-width="3" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - left / COOL)).toFixed(1)}" transform="rotate(-90 13 13)"/></svg><span>cooling off <b>${mm}:${String(ss).padStart(2, '0')}</b></span>`;
  }

  // ---------- trade journal (position open / adds / close, from the position line; per trade, chrome.storage.local) ----------
  const dayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() / 1000; };
  function planInfo() {
    const stop = parseMc(S.plan.stop), tgt = parseMc(S.plan.target), p = planCalc();
    return { has: !!(stop && tgt), rr: p && !isNaN(p.rr) ? +p.rr.toFixed(2) : null };
  }
  function trackJournal() {
    const p = S.pos, mint = S.mint, mc = S.mcap, sym = S.stats?.symbol || short(mint);
    const b = p && p.bought ? parseMc(p.bought) : null, bs = p && p.boughtSol ? parseFloat(p.boughtSol.replace(/,/g, '')) : null;
    const sd = p && p.sold ? parseMc(p.sold) : null, ss = p && p.soldSol ? parseFloat(p.soldSol.replace(/,/g, '')) : null;
    const pnl = p && p.pnl ? parseSigned(p.pnl) : null, bal = p && p.bal ? parseMc(p.bal) : null, pl = planInfo();
    S.jq = S.jq.then(() => store.get('journal')).then(list => {
      if (S.mint !== mint) return;
      list = Array.isArray(list) ? list : [];
      const open = list.find(x => x.mint === mint && x.x == null), last = list.filter(x => x.mint === mint).sort((x, y) => y.o - x.o)[0];
      let changed = false, evt = null;
      if (!p || b == null) {
        // no position line at all
      } else if (!open) {
        if ((last == null && sd < 0.5) || (last && b > (last.bEnd || 0) + 0.5 && sd != null)) {
          const tr = { id: mint + '_' + Math.round(now()), mint, sym, o: Math.round(now()), om: mc, adds: 0, b0: last ? last.bEnd || 0 : 0, pnl0: last ? pnl || 0 : 0, lastB: b, plan: pl.has, rr: pl.rr };
          list.push(tr); changed = true; evt = ['ok', `Position opened at mcap $${fmt(mc)} · ${pl.has ? 'plan set' + (pl.rr != null ? ', R:R ' + pl.rr.toFixed(1) : '') : 'no plan'}`];
        }
      } else {
        if (b > open.lastB + 0.5) { open.adds++; open.lastB = b; changed = true; evt = ['info', `Added to position (add #${open.adds}): bought now $${fmt(b)} in total`]; }
        const closed = sd != null && sd > 0.5 && ((ss != null && bs && ss >= 0.95 * bs) || (bal != null && bal <= 0.05 * b));
        if (closed) {
          const inv = b - (open.b0 || 0), dpnl = pnl != null ? pnl - (open.pnl0 || 0) : null;
          Object.assign(open, { x: Math.round(now()), xm: mc, bEnd: b, pnlUsd: dpnl, pnlPct: dpnl != null && inv > 0 ? +(dpnl / inv * 100).toFixed(1) : null }); changed = true;
          evt = ['info', `Position closed: PnL ${dpnl == null ? '?' : (dpnl < 0 ? '-' : '+') + '$' + fmt(Math.abs(dpnl))}${open.pnlPct != null ? ' (' + (open.pnlPct > 0 ? '+' : '') + open.pnlPct + '%)' : ''} · exit mcap $${fmt(mc)}`];
        }
      }
      if (list.length > 400) list = list.slice(-400);
      S.journal = list; if (changed) { store.set('journal', list); if (evt) callout(evt[0], evt[1]); renderBd(); }
    }).catch(() => { });
  }
  function todayTrades() { const d0 = dayStart(); return S.journal.filter(x => x.o >= d0).sort((a, b) => a.o - b.o); }
  const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  function journalCsv() {
    const iso = x => x ? new Date(x * 1000).toISOString() : '';
    const rows = [['mint', 'symbol', 'open_time', 'entry_mcap', 'adds', 'exit_time', 'exit_mcap', 'pnl_usd', 'pnl_pct', 'plan_at_open', 'plan_rr_at_open']];
    S.journal.slice().sort((a, b) => a.o - b.o).forEach(x => rows.push([x.mint, x.sym, iso(x.o), Math.round(x.om || 0), x.adds, iso(x.x), x.xm != null ? Math.round(x.xm) : '', x.pnlUsd != null ? x.pnlUsd : '', x.pnlPct != null ? x.pnlPct : '', x.plan ? 'yes' : 'no', x.rr != null ? x.rr : '']));
    return rows.map(r => r.map(csvCell).join(',')).join('\n');
  }

  // ---------- alerts ----------
  // Chrome only allows audio after a click or key press on the page, so the context is created on the first one and sounds before that are skipped
  let actx;
  const unlock = () => { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state !== 'running') actx.resume(); } catch (e) { } };
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, unlock, { capture: true, passive: true }));
  const audioOk = () => actx && actx.state === 'running';
  function beep() {
    if (!audioOk()) return;
    try { const o = actx.createOscillator(), g = actx.createGain(); o.connect(g); g.connect(actx.destination); o.frequency.value = 880; g.gain.value = 0.08; o.start(); o.stop(actx.currentTime + 0.25); } catch (e) { /* ignore */ }
  }
  function twoTone() { // distinct from the single 880 Hz level-cross beep: falling 660 -> 440 Hz pair, twice
    if (!audioOk()) return;
    try {
      [[660, 0], [440, 0.2], [660, 0.5], [440, 0.7]].forEach(([f, d]) => {
        const o = actx.createOscillator(), g = actx.createGain(); o.type = 'triangle'; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
        const t0 = actx.currentTime + d; g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.1, t0 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18); o.start(t0); o.stop(t0 + 0.2);
      });
    } catch (e) { /* ignore */ }
  }
  // early / top-10 wallet sale: red border flash (~2 s), two-tone sound, big banner (~10 s), desktop notification
  function whaleFlash(w) {
    const a4 = (w.addr || '').slice(0, 4), text = `${a4} sold $${fmt(w.delta)} (${w.from != null ? w.from.toFixed(1) : '?'}% → ${w.to.toFixed(1)}%)`;
    S.lastWhale = text; twoTone(); notify('GMGN ' + (S.stats?.symbol || short(S.mint)), text);
    if (!root) return;
    root.classList.remove('flash'); void root.offsetWidth; root.classList.add('flash'); clearTimeout(S.flashT); S.flashT = setTimeout(() => root.classList.remove('flash'), 2100);
    const ban = root.querySelector('.ban'); ban.textContent = text; ban.style.display = 'block'; clearTimeout(S.banT); S.banT = setTimeout(() => { ban.style.display = 'none'; }, 10000);
  }

  // ---------- callouts: plain-language factual one-liners, newest on top, 50 per mint ----------
  const hhmm = ts => { const d = new Date(ts * 1000); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  function callout(type, text) {
    const t = now();
    if (S.co.some(x => x.text === text && t - x.t < 600)) return; // same line within 10 min is one event
    S.co.unshift({ t, type, text }); if (S.co.length > 50) S.co.length = 50;
    if (S.mint) store.set('co_' + S.mint, S.co);
    renderCo();
  }
  function renderCo() {
    if (!root) return; const el = root.querySelector('.co'); if (!el) return;
    const open = S.ui.co, fresh = S.co.filter(x => x.t > S.coSeen).length;
    if (open && S.co.length && S.coSeen < S.co[0].t) { S.coSeen = S.co[0].t; store.set('coseen_' + S.mint, S.coSeen); }
    el.innerHTML = `<button class="cohd" data-tog="co">${open ? '▾' : '▸'} Callouts <span class="dim">(${S.co.length})</span>${!open && fresh ? ` <span class="newn">${fresh} new</span>` : ''}</button>` +
      (open ? `<div class="colist">${S.co.length ? S.co.map(x => `<div class="c-${x.type}"><span class="dim">${hhmm(x.t)}</span> ${esc(x.text)}</div>`).join('') : '<span class="dim">nothing yet; lines appear when something changes</span>'}</div>` : '');
  }

  // ---------- pressure gauge: buy vs sell USD volume over the last 60 s from GMGN's recent-trades feed ----------
  function findTradesTpl() {
    const u = findTpl('token_trades_v2/sol/' + S.mint, '/vas/api/mul-region/token_trades_v2/sol/' + S.mint, S.t0); // kept in memory only
    if (u) S.tradesTpl = u;
  }
  async function pollTrades() {
    if (!S.tradesTpl) findTradesTpl();
    if (!S.tradesTpl) { S.gaugeErr = 'waiting for the page to request trades'; return; }
    try {
      const u = new URL(S.tradesTpl.href); u.searchParams.set('limit', '100'); ['cursor', 'next'].forEach(k => u.searchParams.delete(k));
      const j = await getJson(u.pathname + u.search), list = j.data?.history || [], t = now();
      applyTrades(list, t); S.gaugeErr = '';
    } catch (e) { if (e.rate) throw e; S.gaugeErr = String(e.message || e); }
  }
  function applyTrades(list, t) {
    // the feed holds the newest 50 trades: use up to 3 minutes of them, or the whole span when 50 trades are younger than that
    const W = 180, oldest = list.length ? Math.min(...list.map(x => x.timestamp)) : t;
    const span = list.length >= 45 && t - oldest < W ? Math.max(1, Math.round(t - oldest)) : W;
    let buy = 0, sell = 0, n = 0;
    list.forEach(x => { if (t - x.timestamp > span || x.timestamp > t + 5) return; const v = +x.amount_usd || 0; if (x.event === 'buy') { buy += v; n++; } else if (x.event === 'sell') { sell += v; n++; } });
    // thin: too few dollars behind the ratio to mean much (under $300, or under 5% of liquidity)
    const liq = +(S.stats?.liquidity || 0), thinBar = Math.max(300, liq * 0.05);
    const tot = buy + sell, share = tot > 0 ? buy / tot : null, prev = S.gauge ? S.gauge.share : null;
    let pulse = null;
    const thin = tot < thinBar;
    if (share != null && prev != null && !thin) { if (prev < 0.55 && share > 0.7) pulse = 'buy'; else if (1 - prev < 0.55 && 1 - share > 0.7) pulse = 'sell'; }
    const ratio = tot === 0 ? 'no trades' : sell === 0 ? 'all buys' : buy === 0 ? 'all sells' : sell >= buy ? (sell / buy).toFixed(1) + '× sells' : (buy / sell).toFixed(1) + '× buys';
    S.gauge = { buy, sell, n, span, share, ratio, pulse, thin, thinBar, pulseT: pulse ? t : (S.gauge ? S.gauge.pulseT : 0) };
    if (pulse) callout(pulse === 'sell' ? 'bad' : 'ok', pulse === 'sell' ? `Sell pressure took over: ${ratio} in last ${span}s` : `Buy pressure took over: ${ratio} in last ${span}s`);
    updateTop();
  }
  // setup light: grey 0-1 of 3 conditions, amber 2, green when all 3 and the best chart-level R:R is at least 2
  function lightState() {
    const ck = checklist(), L = chartLevels(), rr = L && L.best ? L.best.rr : null, met = ck ? ck.met : 0;
    const k = met === 3 && rr != null && rr >= 2 ? 'green' : met >= 2 ? 'amber' : 'grey';
    return { k, met, rr, has: !!ck, cap: `conditions met: ${ck ? met + ' of 3' : 'n/a'} · chart R:R ${rr != null ? rr.toFixed(1) : 'n/a'}` };
  }
  // a reading only counts once two refreshes in a row agree, so values on the edge do not flap
  function stable(key, v) {
    const st = S.stab[key] || (S.stab[key] = { v, cand: v, n: 2 });
    if (v === st.v) { st.cand = v; st.n = 2; return st.v; }
    if (v === st.cand) { if (++st.n >= 2) st.v = v; } else { st.cand = v; st.n = 1; }
    return st.v;
  }
  function updateTop() {
    if (!root) return; const g = S.gauge, t = now();
    const gb = root.querySelector('.gb'), gs = root.querySelector('.gs'), gt = root.querySelector('.gt'), gsub = root.querySelector('.gsub'), gw = root.querySelector('.gauge');
    if (!g || g.share == null) { gb.style.width = '50%'; gs.style.width = '50%'; gb.className = 'gb idle'; gs.className = 'gs idle'; gt.textContent = g ? 'no trades 60s' : '…'; gt.className = 'gt dim'; gsub.textContent = g ? '' : esc(S.gaugeErr || 'loading trades'); }
    else {
      gb.className = 'gb'; gs.className = 'gs'; gb.style.width = (g.share * 100).toFixed(1) + '%'; gs.style.width = ((1 - g.share) * 100).toFixed(1) + '%';
      gt.textContent = g.thin ? g.ratio + ' · thin' : g.ratio; gt.className = 'gt ' + (g.thin ? 'dim' : g.sell > g.buy ? 'bad' : 'ok');
      const sp = g.span >= 120 ? Math.round(g.span / 60) + 'm' : g.span + 's';
      gsub.textContent = `buys $${fmt(g.buy)} · sells $${fmt(g.sell)} · ${sp} · ${g.n} trades${g.thin ? ` · under $${fmt(g.thinBar)}, too little to read` : ''}`;
    }
    if (g && g.pulse && t - g.pulseT < 6 && S.pulseShown !== g.pulseT) { S.pulseShown = g.pulseT; gw.classList.remove('p-buy', 'p-sell'); void gw.offsetWidth; gw.classList.add('p-' + g.pulse); clearTimeout(S.pulseT); S.pulseT = setTimeout(() => gw.classList.remove('p-buy', 'p-sell'), 2000); }
    const L = lightState(), lt = root.querySelector('.light');
    lt.className = 'light ' + (S.stab.light ? S.stab.light.v : L.k); root.querySelector('.lcap').textContent = L.cap; lt.title = 'setup light';
    return L;
  }
  // one callout per state change (the first snapshot after load is only a baseline)
  function detect() {
    const sn = S.snap, sc = S.struct, ck0 = checklistRaw(), L = { ...lightState() }, t = now();
    let ck = ck0;
    if (ck0) { ck = { ...ck0, c1: stable('c1', ck0.c1), c2: stable('c2', ck0.c2), c3: stable('c3', ck0.c3), volOk: stable('volOk', ck0.volOk) }; ck.met = [ck.c1, ck.c2, ck.c3].filter(x => x === 'ok').length; }
    { const rr = L.rr; L.met = ck ? ck.met : 0; L.k = stable('light', L.met === 3 && rr != null && rr >= 2 ? 'green' : L.met >= 2 ? 'amber' : 'grey'); }
    if (sn.init && sc) {
      if (sn.state && sn.state !== 'broken' && sc.state === 'broken') {
        const m = /lost last higher low (\$[\d.]+[kM]?)/.exec(sc.text);
        callout('bad', m ? `Price lost the last higher low ${m[1]} — uptrend broken` : `Structure broken: ${sc.text.replace(/^broken: /, '')}`);
      }
      if (sc.brk && sn.brk === sc.brk && sn.above === false && sc.above) callout(sc.vtag === 'rising' ? 'ok' : 'info', `Breakout above $${fmt(sc.brk)} on ${sc.vtag || 'flat'} volume`);
      const pb = sc.pb, nh = pb ? pb.hl.length : 0;
      if (pb && sn.rLow === Math.round(pb.rLow) && nh > sn.hlN) callout('ok', `New higher low $${fmt(pb.hl[nh - 1].p)} > $${fmt(pb.rLow)}`);
      if (ck && sn.ck) {
        const lab = { c1: 'Selling slowing', c2: ck.c2t.replace(/ of 15m$/, '').replace(/^range held/, 'Range since break held'), c3: 'Higher low present' };
        ['c1', 'c2', 'c3'].forEach(k => {
          if (ck[k] === 'ok' && sn.ck[k] !== 'ok') callout('ok', `${lab[k]} — condition met (${ck.met} of 3)`);
          else if (ck[k] !== 'ok' && sn.ck[k] === 'ok') callout('info', `${lab[k]} — no longer met (${ck.met} of 3)`);
        });
        if (ck.volOk && !sn.volOk) callout('ok', 'Volume falling: last 3 bars < 50% of peak');
      }
      if (sn.light && sn.light !== L.k) callout(L.k === 'green' ? 'ok' : 'info', `Setup light ${sn.light} → ${L.k} (${L.met} of 3, chart R:R ${L.rr != null ? L.rr.toFixed(1) : 'n/a'})`);
    }
    Object.assign(sn, { init: true, state: sc && sc.state, brk: sc && sc.brk, above: sc && sc.above, rLow: sc && sc.pb ? Math.round(sc.pb.rLow) : null, hlN: sc && sc.pb ? sc.pb.hl.length : 0, ck: ck ? { c1: ck.c1, c2: ck.c2, c3: ck.c3 } : null, volOk: ck ? ck.volOk : false, light: L.k });
  }
  function fire(key, msg) { if (S.side[key]) return; S.side[key] = 1; beep(); notify('GMGN ' + (S.stats?.symbol || short(S.mint)), msg); S.lastFired = msg; }
  function checkAlerts() {
    const px = S.mcap, stop = parseMc(S.plan.stop), tgt = parseMc(S.plan.target);
    if (stop) { if (px <= stop) { if (!S.side.stop) callout('bad', `Crossed your stop $${fmt(stop)}`); fire('stop', `mcap $${fmt(px)} at/below stop $${fmt(stop)}`); } else S.side.stop = 0; }
    if (tgt) { if (px >= tgt) { if (!S.side.tgt) callout('ok', `Crossed your target $${fmt(tgt)}`); fire('tgt', `mcap $${fmt(px)} at/above target $${fmt(tgt)}`); } else S.side.tgt = 0; }
    if (S.struct) {
      const was = S.lastStruct; S.lastStruct = S.struct.state;
      if (S.struct.state === 'broken') { if (was && was !== 'broken') fire('broken', S.struct.text); } else S.side.broken = 0;
    }
  }

  // ---------- plan math ----------
  const TAX = 2.4;
  const rrOf = (entry, stop, tgt) => { const risk = (entry - stop) / entry * 100 + TAX, reward = (tgt - entry) / entry * 100 - TAX; return { risk, reward, rr: risk > 0 ? reward / risk : NaN }; };
  function planCalc() {
    const entry = parseMc(S.plan.entry) || S.mcap, stop = parseMc(S.plan.stop), tgt = parseMc(S.plan.target);
    if (!entry || !stop || !tgt) return null;
    return { ...rrOf(entry, stop, tgt), now: !parseMc(S.plan.entry) };
  }
  // levels read off the chart, for the plan input chips (facts only: level, % distance)
  function chartLevels() {
    const sc = S.struct, px = S.mcap; if (!sc || !px) return null;
    const pb = sc.pb, entry = parseMc(S.plan.entry) || px, L = { entries: [], stops: [], targets: [] };
    L.entries.push({ k: 'now', label: 'now', v: px });
    if (pb) L.entries.push({ k: 'zone', label: 'range low zone', v: pb.rLow * 1.075, note: `$${fmt(pb.rLow * 1.05)}–$${fmt(pb.rLow * 1.1)}` });
    if (sc.brk && px > sc.brk) L.entries.push({ k: 'retest', label: 'breakout retest', v: sc.brk });
    if (pb) { L.stops.push({ label: 'under range low', v: pb.rLow * 0.97 }); const hl = pb.hl[pb.hl.length - 1]; if (hl) L.stops.push({ label: 'under last higher low', v: hl.p * 0.97 }); }
    else if (sc.lo.length) L.stops.push({ label: 'under last swing low', v: sc.lo[sc.lo.length - 1].p * 0.97 });
    if (sc.brk && sc.brk > entry) L.targets.push({ label: 'last breakout', v: sc.brk });
    if (sc.swingUp && sc.swingUp > entry && !L.targets.some(x => Math.abs(x.v / sc.swingUp - 1) < 0.02)) L.targets.push({ label: 'prior swing high', v: sc.swingUp });
    const ath = Math.max(S.stats?.history_highest_market_cap || 0, sc.maxHigh || 0);
    if (ath > entry * 1.1 && ath <= entry * 2.5 && !L.targets.some(x => Math.abs(x.v / ath - 1) < 0.02)) L.targets.push({ label: S.stats?.history_highest_market_cap ? 'ATH' : 'high (200m)', v: ath });
    L.stops = L.stops.filter(x => x.v < entry).slice(0, 3); L.targets = L.targets.slice(0, 3);
    L.entry = entry;
    // best combo across chart levels (only when the entry input is empty)
    let best = null;
    L.entries.forEach(e => L.stops.forEach(s => L.targets.forEach(g => {
      if (!(s.v < e.v && g.v > e.v)) return; const r = rrOf(e.v, s.v, g.v);
      if (r.reward > 0 && r.risk > 0 && (!best || r.rr > best.rr)) best = { e, s, g, ...r };
    })));
    L.best = best; return L;
  }

  // ---------- re-entry checklist ----------
  // what the panel shows: each condition as last agreed by two refreshes in a row (detect() advances that state)
  function checklist() {
    const c = checklistRaw(); if (!c) return c;
    const g = k => S.stab[k] ? S.stab[k].v : c[k], o = { ...c, c1: g('c1'), c2: g('c2'), c3: g('c3'), volOk: g('volOk') };
    o.met = [o.c1, o.c2, o.c3].filter(x => x === 'ok').length; o.part = [o.c1, o.c2, o.c3].filter(x => x === 'part').length; return o;
  }
  function checklistRaw() {
    const pb = S.struct?.pb; if (!pb) return null;
    const bars = pb.bars || [], peak = Math.max(0, ...bars), l3 = bars.slice(-3);
    const volOk = bars.length >= 4 && peak > 0 && l3.every(b => b < peak * 0.5);
    const H = S.soldHist, cur = H.length ? H[H.length - 1].n : null, prev = H.length >= 4 ? H[H.length - 4].n : (H.length >= 2 ? H[0].n : null);
    const sFall = cur != null && (cur === 0 || (prev != null && cur < prev));
    const c1 = volOk && sFall ? 'ok' : (volOk || sFall) ? 'part' : 'no';
    const c1t = bars.length < 4 ? `window too short (${bars.length} bars)` : `last 3 bars ${l3.map(fmt).join(' ')} vs peak ${fmt(peak)} (${volOk ? 'all below' : 'not all below'} 50%) · sold 10m ${cur == null ? '?' : cur} vs ${prev == null ? '?' : prev} before (${cur == null || prev == null ? 'no history yet' : cur < prev ? 'falling' : cur === prev ? 'flat' : 'rising'})`;
    const hm = Math.round(pb.heldMin), c2 = pb.heldMin >= 15 ? 'ok' : pb.heldMin >= 5 ? 'part' : 'no';
    const n = pb.hl.length, c3 = n ? 'ok' : pb.forming ? 'part' : 'no';
    const c3t = n ? `${n} after the break low $${fmt(pb.rLow)}: ${pb.hl.map(x => '$' + fmt(x.p)).join(', ')}${n > 1 ? ' (stronger)' : ' (one, tentative)'}` : pb.forming ? `forming above $${fmt(pb.rLow)}, not yet a confirmed swing low` : `none above break low $${fmt(pb.rLow)}`;
    const met = [c1, c2, c3].filter(x => x === 'ok').length, part = [c1, c2, c3].filter(x => x === 'part').length;
    return { c1, c1t, c2, c2t: `range held ${hm}m of 15m`, c3, c3t, met, part, volOk, sFall };
  }

  // ---------- panel ----------
  let root, pos = { right: 16, bottom: 16 };
  function build() {
    if (root) return;
    root = document.createElement('div'); root.id = 'gmgnp';
    root.innerHTML = '<div class="hd"><b>GMGN live</b><button data-a="min" title="collapse">▁</button></div><div class="ban"></div>' +
      '<div class="top"><div class="gauge"><div class="gbar"><i class="gb idle"></i><i class="gs idle"></i></div><div class="gt dim">…</div><div class="gsub dim"></div></div><div class="light grey"></div></div><div class="lcap dim"></div><div class="cdw"></div><div class="bd"></div><div class="co"></div>';
    document.documentElement.appendChild(root);
    store.get('pos').then(p => { if (p) { pos = p; applyPos(); } if (p && p.min) root.classList.add('min'); });
    const hd = root.querySelector('.hd');
    root.querySelector('[data-a=min]').onclick = () => { root.classList.toggle('min'); pos.min = root.classList.contains('min'); store.set('pos', pos); };
    hd.onmousedown = e => {
      if (e.target.tagName === 'BUTTON') return;
      const r = root.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      const mv = ev => { pos.left = Math.max(0, Math.min(innerWidth - 60, ev.clientX - dx)); pos.top = Math.max(0, Math.min(innerHeight - 30, ev.clientY - dy)); delete pos.right; delete pos.bottom; applyPos(); };
      const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); store.set('pos', pos); };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up); e.preventDefault();
    };
    store.get('ui').then(u => { if (u) { Object.assign(S.ui, u); renderCo(); render(true); } });
    store.get('journal').then(v => { S.journal = Array.isArray(v) ? v : []; render(); });
    setInterval(() => { if (!document.hidden) { updateCool(); updateTop(); } }, 1000);
    root.addEventListener('click', e => { // panel-only toggles; the copy button writes the journal CSV to the clipboard
      const tg = e.target.closest && e.target.closest('[data-tog]');
      if (tg) { const k = tg.dataset.tog; S.ui[k] = !S.ui[k]; store.set('ui', S.ui); if (k === 'co') renderCo(); else render(true); return; }
      const ac = e.target.closest && e.target.closest('[data-act=csv]');
      if (ac) { const txt = journalCsv(), done = ok => { ac.textContent = ok ? 'copied' : 'copy failed'; setTimeout(() => { ac.textContent = 'copy CSV'; }, 1500); }; try { navigator.clipboard.writeText(txt).then(() => done(true), () => done(false)); } catch (err) { done(false); } }
    });
    const bd = root.querySelector('.bd');
    bd.addEventListener('input', e => {
      const k = e.target.dataset.k; if (!k) return; S.plan[k] = e.target.value; store.set('plan_' + S.mint, S.plan); S.side.stop = S.side.tgt = 0; renderPlanOut();
    });
    bd.addEventListener('click', e => { // a chip only fills an input with a chart level; nothing is submitted or placed
      const b = e.target.closest && e.target.closest('.chip'); if (!b) return;
      S.plan[b.dataset.chip] = String(Math.round(+b.dataset.v)); store.set('plan_' + S.mint, S.plan); S.side.stop = S.side.tgt = 0; render(true);
    });
  }
  function renderBd() { if (root) render(); }
  function applyPos() {
    ['left', 'top', 'right', 'bottom'].forEach(k => root.style[k] = pos[k] != null ? pos[k] + 'px' : 'auto');
  }
  function renderPlanOut() { // result line plus a purely visual gate: dimmed "No plan" strip, or a green "Plan set" strip
    const el = root.querySelector('.planout'); if (!el) return; const p = planCalc(), stop = parseMc(S.plan.stop);
    const res = p ? `risk ${p.risk.toFixed(1)}% reward ${p.reward.toFixed(1)}% R:R <span class="${p.rr < 2 || isNaN(p.rr) ? 'bad' : 'ok'}">${isNaN(p.rr) ? 'n/a' : p.rr.toFixed(2)}</span>${p.now ? ' <span class="dim">(entry = now)</span>' : ''} <span class="dim">incl 2.4% tax</span>` : '<span class="dim">enter stop and target (e.g. 87k, 1.2m)</span>';
    if (stop && p && p.rr >= 2) el.innerHTML = `<div class="planset">Plan set: risk ${p.risk.toFixed(0)}%, reward ${p.reward.toFixed(0)}%, R:R ${p.rr.toFixed(1)}</div>`;
    else el.innerHTML = `<div class="plres">${res}</div><div class="gate">No plan${stop && p && p.rr < 2 ? ` · R:R ${isNaN(p.rr) ? 'n/a' : p.rr.toFixed(1)} is under 2` : ''}</div>`;
  }
  const TICK = { ok: '<span class="ok">✓</span>', part: '<span class="flag">partial</span>', no: '<span class="bad">✗</span>' };
  const median = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  function render(force) {
    build();
    if (!S.mint) { root.style.display = 'none'; return; } root.style.display = '';
    const bd = root.querySelector('.bd');
    if (!force && bd.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') { renderPlanOut(); return; } // do not steal focus while typing
    updateTop();
    const st = S.stats, h = S.hcheck, sc = S.struct, t = now();
    const name = st?.symbol || short(S.mint);
    root.querySelector('.hd b').textContent = `${name}  ${S.mcap ? '$' + fmt(S.mcap) : ''}`;
    let o = '';
    // 1 header
    const age = st?.open_timestamp ? (t - st.open_timestamp) / 60 : null;
    o += `<div class="sec"><h4>Token</h4>mcap <b>$${fmt(S.mcap)}</b>${st ? ` · liq $${fmt(st.liquidity)} · 5m ${Math.round(st.price_change_percent5m || 0)}% · ${age == null ? '' : age < 120 ? Math.round(age) + 'm' : Math.round(age / 60) + 'h'} old · h ${st.holder_count}` : ' <span class="dim">(stats: not on rank lists)</span>'}`;
    if (S.pos?.bought) o += `<br>pos: bought $${esc(S.pos.bought)} (${esc(S.pos.boughtSol)} SOL) sold $${esc(S.pos.sold)} · PnL <span class="${S.pos.pnl.startsWith('-') ? 'bad' : 'ok'}">${esc(S.pos.pnl)} (${esc(S.pos.pnlPct)})</span>`;
    else o += '<br><span class="dim">pos: none</span>';
    o += '</div>';
    // today's journal strip (collapsible list)
    { const T = todayTrades(), closed = T.filter(x => x.x != null), net = closed.reduce((a, x) => a + (x.pnlUsd || 0), 0), wp = T.filter(x => x.plan).length, ad = T.filter(x => x.adds > 0).length;
      o += `<div class="sec jr"><button class="tgl" data-tog="j">${S.ui.j ? '▾' : '▸'} journal</button> today: trades <b>${T.length}</b> · net PnL <span class="${net < 0 ? 'bad' : net > 0 ? 'ok' : 'dim'}">${net < 0 ? '-' : net > 0 ? '+' : ''}$${fmt(Math.abs(net))}</span> · with plan <b>${wp}/${T.length}</b> · added mid-trade <b>${ad}</b>`;
      if (S.ui.j) {
        o += ' <button class="tgl" data-act="csv">copy CSV</button>';
        o += T.length ? T.slice().reverse().map(x => `<div class="row">${hhmm(x.o)} ${esc(x.sym)} · in $${fmt(x.om)}${x.x != null ? ` → out $${fmt(x.xm)} · <span class="${x.pnlUsd < 0 ? 'bad' : 'ok'}">${x.pnlUsd == null ? '?' : (x.pnlUsd < 0 ? '-' : '+') + '$' + fmt(Math.abs(x.pnlUsd))}${x.pnlPct != null ? ' ' + x.pnlPct + '%' : ''}</span>` : ' · <span class="flag">open</span>'} · adds ${x.adds} · ${x.plan ? 'plan' + (x.rr != null ? ' R:R ' + x.rr.toFixed(1) : '') : 'no plan'}</div>`).join('') : '<div class="dim">no trades logged today</div>';
      }
      o += '</div>'; }
    // 2 structure
    o += '<div class="sec"><h4>Structure (1m)</h4>';
    if (sc) {
      const pb = sc.pb, fl = x => `$${fmt(x.p)} (${Math.round((sc.lastT - x.t) / MIN)}m)`;
      o += `<span class="${sc.state === 'up' ? 'ok' : sc.state === 'broken' ? 'bad' : 'flag'}">${esc(sc.text)}</span>`;
      if (pb) {
        o += `<br>lows ${pb.lows.map(fl).join(' → ') || '-'}`;
        o += `<br>highs ${pb.highs.map(fl).join(' → ') || '-'}`;
        const hlt = pb.hl.length > 1 ? `higher lows ${pb.hl.map(x => '$' + fmt(x.p)).join(', ')} > $${fmt(pb.rLow)}` : pb.hl.length ? `higher low forming ($${fmt(pb.hl[0].p)} > $${fmt(pb.rLow)})` : pb.forming ? `higher low unconfirmed above $${fmt(pb.rLow)}` : 'no higher low yet';
        o += `<br>range held ${Math.round(pb.heldMin)}m · ${hlt}`;
      } else o += `<br>swing highs ${sc.hi.map(fl).join(' → ') || '-'} · lows ${sc.lo.map(fl).join(' → ') || '-'}`;
      o += `<br>last breakout ${sc.brk ? `$${fmt(sc.brk)} · price ${sc.above ? '<span class="ok">above</span>' : '<span class="bad">below</span>'}` : '<span class="dim">none in window</span>'}`;
      const mx = Math.max(...sc.bars, 1);
      o += `<div class="spark">${sc.bars.map(b => `<i style="height:${Math.max(1, Math.round(b / mx * 22))}px" title="${fmt(b)}"></i>`).join('')}</div>2m vol ${sc.bars.slice(-5).map(fmt).join(' ')} · <span class="${sc.vtag === 'rising' ? 'ok' : sc.vtag === 'falling' ? 'flag' : 'dim'}">${sc.vtag || ''}</span>`;
    } else o += `<span class="dim">${esc(S.err || 'loading…')}</span>`;
    o += '</div>';
    // 3 holder flow
    o += '<div class="sec"><h4>Holder flow (top 100)</h4>';
    if (S.holders.length) {
      const sold = Object.values(S.sellAt).filter(x => t - x < 600).length;
      const nw = S.holders.filter(x => x.start_holding_at && t - x.start_holding_at < 900);
      o += `sold last 10m: <b>${sold}</b> wallets · new last 15m: <b>${nw.length}</b> wallets, ${pc(nw)}% held`;
      const rb = S.holders.filter(x => x.start_holding_at && t - x.start_holding_at < 1800), uw = rb.filter(x => (x.profit || 0) < 0);
      o += `<br>recent buyers underwater: <b>${uw.length}</b> wallets, ${pc(uw)}% held <span class="dim">(of ${rb.length} who bought in 30m, ${pc(rb)}% held)</span>`;
      const ent = rb.filter(x => x.buy_volume_cur > 0 && x.buy_amount_cur > 0 && x.amount_cur > 0 && x.amount_percentage > 0).map(x => x.buy_volume_cur / x.buy_amount_cur * (x.amount_cur / x.amount_percentage));
      if (ent.length >= 3) {
        const md = median(ent), c30 = (S.candles || []).filter(x => x.time >= (sc?.lastT || 0) - 30 * MIN), lo = Math.min(...c30.map(x => x.low)), hi = Math.max(...c30.map(x => x.high));
        const ok = c30.length && md >= lo * 0.5 && md <= hi * 1.5;
        o += `<br>median entry mcap of those ${ent.length}: ${ok ? `<b>$${fmt(md)}</b> (now ${S.mcap ? Math.round((S.mcap / md - 1) * 100) : '?'}% vs entry)` : `<span class="dim">$${fmt(md)}, outside the 30m price range so not reliable</span>`}`;
      } else o += '<br><span class="dim">median entry mcap: too few recent buyers</span>';
      S.alerts.forEach(a => o += `<div class="alert">${short(a.addr)}${a.tag ? ' [' + a.tag + ']' : ''} ${a.pct.toFixed(1)}% · ${a.mult.toFixed(1)}x · sold $${fmt(a.sold)} · ${Math.round((t - a.t) / 60)}m ago</div>`);
    } else o += '<span class="dim">loading…</span>';
    o += '</div>';
    // 3b early holders
    const tw = Object.entries(S.track.w).map(([a, w]) => ({ a, ...w }));
    if (tw.length) {
      const hot = w => w.sT && t - w.sT < 600, E = tw.filter(w => w.k === 'e');
      const rows = tw.slice().sort((x, y) => (hot(y) - hot(x)) || ((y.in === false) - (x.in === false)) || ((y.k === 'e') - (x.k === 'e')) || ((y.pct || 0) - (x.pct || 0))).slice(0, 8);
      o += `<div class="sec"><button class="tgl" data-tog="e">${S.ui.e ? '▾' : '▸'} early holders</button> <span class="dim">${E.length} launch buyers + top 10 tracked · ${E.filter(w => w.sold > 0).length}/${E.length} early have sold · ${E.filter(w => w.in === false).length} early left top 100</span>`;
      (S.ui.e ? rows : []).forEach(w => {
        o += `<div class="row${hot(w) ? ' hot' : ''}">${w.k === 'e' ? 'E' : 'T'} ${short(w.a)} ${w.in === false ? `<span class="bad">left top 100</span> <span class="dim">was ${(w.pct || 0).toFixed(1)}%</span>` : (w.pct || 0).toFixed(2) + '%'} · in $${fmt(w.buy)} out $${fmt(w.sold)} · ${(w.mult || 0).toFixed(1)}x${hot(w) ? ` <span class="bad">▼ sold $${fmt(w.sAmt)} ${Math.round((t - w.sT) / 60)}m</span>` : ''}</div>`;
      });
      o += '</div>';
    }
    // 4 safety
    o += '<div class="sec"><h4>Safety flags</h4>';
    if (h) o += `<span class="${h.flag === 'ok' ? 'ok' : h.flag === 'flag' ? 'flag' : 'bad'}">${h.flag.toUpperCase()}</span> farm ${h.farmN}/${h.farm}% · size ${h.sizeN}/${h.size}% · tight ${h.tight}% · fresh ${h.fresh}% · xo ${h.xoN}/${h.xo}% · bigNoBuy ${h.bigNoBuy}%` +
      (st ? ` · bund ${Math.round((st.bundler_rate || 0) * 100)}% · t10 ${Math.round(st.top_10_holder_rate * 100)}% · sm ${st.smart_degen_count ?? '-'} · snipers ${st.sniper_count ?? '-'}` : '');
    else o += '<span class="dim">loading…</span>';
    o += '</div>';
    // 5 re-entry checklist
    o += '<div class="sec"><h4>Re-entry checklist</h4>';
    const ck = checklist();
    if (ck) {
      o += `${TICK[ck.c1]} selling slowing: ${esc(ck.c1t)}<br>${TICK[ck.c2]} ${esc(ck.c2t)}<br>${TICK[ck.c3]} higher low: ${esc(ck.c3t)}`;
      o += `<br><b>${ck.met} of 3 conditions met</b>${ck.part ? ` <span class="dim">(+${ck.part} partial)</span>` : ''}`;
    } else o += `<span class="dim">${sc ? 'no structural break in the last 200 candles, so no post-break checks' : 'loading…'}</span>`;
    const rec = S.sellRec;
    if (!S.pos?.sold) o += '<br><span class="dim">last sell: no position data</span>';
    else if (rec === undefined) o += '<br><span class="dim">last sell: loading</span>';
    else if (rec && rec.t) { const m = Math.round((t - rec.t) / 60); o += `<br>last sell: ${m}m ago${m < 20 ? ' · <span class="flag">cooling-off window (under 20m)</span>' : ''}`; }
    else if (rec && rec.sold === 0) o += '<br><span class="dim">last sell: none recorded (sold $0)</span>';
    else o += '<br><span class="dim">last sell time unknown (shows once a change in Sold is seen)</span>';
    const L = chartLevels();
    if (L && !parseMc(S.plan.entry) && S.struct?.pb) {
      const pb = S.struct.pb, tg = S.struct.brk;
      if (tg && tg > S.mcap) { const r = rrOf(S.mcap, pb.rLow * 0.97, tg); o += `<br><span class="dim">reference: stop under range low, target last breakout</span> · entry now $${fmt(S.mcap)}, stop $${fmt(pb.rLow * 0.97)}, target $${fmt(tg)} · risk ${r.risk.toFixed(0)}% reward ${r.reward.toFixed(0)}% R:R <span class="${r.rr < 2 || isNaN(r.rr) ? 'bad' : 'ok'}">${isNaN(r.rr) ? 'n/a' : r.rr.toFixed(2)}</span>`; }
      else o += `<br><span class="dim">reference: stop under range low, target last breakout: ${tg ? 'price is above the last breakout $' + fmt(tg) : 'no breakout level in window'}</span>`;
    }
    o += '</div>';
    // 6 plan
    const chip = (k, x, extra) => `<button class="chip" data-chip="${k}" data-v="${Math.round(x.v)}" title="fills the ${k} input; nothing is placed">${esc(x.label)} $${fmt(x.v)}${extra ? ' ' + extra : ''}</button>`;
    o += `<div class="sec"><h4>Plan</h4><div class="plan"><div><label>entry mcap</label><input data-k="entry" value="${esc(S.plan.entry || '')}" placeholder="now"></div><div><label>stop mcap</label><input data-k="stop" value="${esc(S.plan.stop || '')}"></div><div><label>target mcap</label><input data-k="target" value="${esc(S.plan.target || '')}"></div></div><div class="planout"></div>`;
    if (L) {
      const en = L.entry;
      o += `<div class="lv"><h4>levels from the chart</h4>click a level to fill the input<div class="chips"><span class="dim">entry</span> ${L.entries.map(x => chip('entry', x, x.note || '')).join('')}</div>` +
        `<div class="chips"><span class="dim">stop</span> ${L.stops.map(x => chip('stop', x, `risk ${Math.max(0, (en - x.v) / en * 100).toFixed(0)}%`)).join('') || '<span class="dim">none</span>'}</div>` +
        `<div class="chips"><span class="dim">target</span> ${L.targets.map(x => chip('target', x, `+${((x.v - en) / en * 100).toFixed(0)}%`)).join('') || '<span class="dim">none above entry</span>'}</div>`;
      if (L.best && !parseMc(S.plan.entry)) o += `<div>best from chart levels: entry $${fmt(L.best.e.v)}, stop $${fmt(L.best.s.v)}, target $${fmt(L.best.g.v)} → R:R <span class="${L.best.rr < 2 ? 'bad' : 'ok'}">${L.best.rr.toFixed(2)}</span> <span class="dim">(incl 2.4% tax)</span></div>`;
      o += '</div>';
    }
    o += `${S.lastFired ? `<div class="dim">last alert: ${esc(S.lastFired)}</div>` : ''}</div>`;
    if (S.backoff) o += `<div class="err">errors, polling every ${S.backoff}s: ${esc(S.err)}</div>`;
    bd.innerHTML = o; renderPlanOut();
  }

  // ---------- loop ----------
  async function tick() {
    clearTimeout(S.timer);
    if (dead || !alive()) return die();
    const mint = S.mint;
    if (mint && !document.hidden) {
      try {
        await pollCandles();
        await pollTrades();
        if (Date.now() - S.lastHolders > 20000) await pollHolders();
        if (Date.now() - S.lastStats > 60000) await pollStats();
        parseText();
        if (S.mint !== mint) return; // navigated during fetch
        detect();
        S.errN = 0; S.backoff = 0;
      } catch (e) { S.errN++; S.err = e.rate ? 'rate limited (429)' : String(e.message || e); S.backoff = 60; }
      try { render(); } catch (e) { S.renderErr = String(e && e.stack || e); /* keep loop alive */ }
    }
    S.timer = setTimeout(tick, (S.backoff || 12) * 1000);
  }
  let lastPath = location.pathname;
  setInterval(() => {
    if (location.pathname !== lastPath) { lastPath = location.pathname; reset(); render(true); clearTimeout(S.timer); tick(); }
  }, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { clearTimeout(S.timer); tick(); } });

  window.__gmgnPanel = { S, parseMc, structure, holderCheck, planCalc, chartLevels, checklist, render, tick, whaleFlash, applyTrades, callout, startCool, updateCool, parseText, trackJournal, journalCsv, detect, renderPlanOut, updateTop }; // for local testing only
  reset(); build(); render(true); tick();
})();

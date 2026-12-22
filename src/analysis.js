// Pure analysis: holder checks, chart structure, plan math, chart levels and the re-entry checklist.
// Everything here takes data and returns results; nothing touches the page, the network or storage.
(function (g) {
  if (g.__gmgnPanelSkip) return;
  const NS = g.__gmgnPanelNS;
  const { fmt, parseMc, now, MIN } = NS;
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
  // airdrop heuristic: most of the top 100 got their tokens by transfer, not by buying (the usual shape of a phishing / airdrop coin).
  // Scam coins often give each wallet a token buy (USFF: $0.92 each), so a holder counts when buys are under $1,
  // or when transfers make up half or more of what it holds. The pool is left out. Needs at least 10 holders.
  const AIR_SHARE = 0.5, AIR_MIN = 10, PHISH_BAD = 0.3;
  const gotByTransfer = h => {
    const tin = +h.history_transfer_in_amount || 0; if (tin <= 0) return false;
    if ((+h.buy_volume_cur || 0) < 1) return true;
    const held = +h.accu_amount || +h.amount_cur || 0;
    return held > 0 && tin >= 0.5 * held;
  };
  function airdropCheck(raw) {
    const poolIdx = raw.findIndex(h => h.amount_percentage > 0.08 && !(h.buy_volume_cur > 0));
    const l = raw.filter((h, i) => i !== poolIdx);
    const n = l.filter(gotByTransfer).length;
    return { n, of: l.length, bad: l.length >= AIR_MIN && n / l.length >= AIR_SHARE };
  }
  // GMGN's "Phishing" share: top_entrapment_trader_percentage on /api/v1/token_stat (0 to 1, or null)
  function phishRatio(st) {
    if (!st) return null;
    for (const k of ['top_entrapment_trader_percentage']) { const v = +st[k]; if (st[k] != null && st[k] !== '' && isFinite(v) && v >= 0) return v > 1 ? v / 100 : v; }
    return null;
  }
  // 2-minute volume far below market cap: breakout and trend alerts mean nothing there
  const THIN_MCAP = 1e6, THIN_VOL2M = 500;
  function volThinVsMcap(mcap, bars) {
    if (!(mcap > THIN_MCAP) || !bars || !bars.length) return false;
    return bars[bars.length - 1] < THIN_VOL2M;
  }
  function holderCheck(raw, t = now()) {
    const poolIdx = raw.findIndex(h => h.amount_percentage > 0.08 && !(h.buy_volume_cur > 0));
    const l = raw.filter((h, i) => i !== poolIdx);
    const bigNoBuy = l.filter(h => h.amount_percentage > 0.03 && !(h.buy_volume_cur > 0));
    const size = sizeGroups(l);
    const fresh = l.filter(h => h.native_transfer?.timestamp && t - h.native_transfer.timestamp < 6 * 3600);
    const xo = l.filter(h => (h.buy_volume_cur || 0) < 1 && h.history_transfer_in_amount > 0 && h.amount_percentage > 0.005);
    const fund = {}; l.forEach(h => { const f = h.native_transfer?.from_address, ts = h.native_transfer?.timestamp; if (f && ts && !EXCH.some(e => f.startsWith(e))) (fund[f] = fund[f] || []).push(h); });
    const tight = Object.values(fund).filter(v => v.length >= 2 && Math.max(...v.map(h => h.native_transfer.timestamp)) - Math.min(...v.map(h => h.native_transfer.timestamp)) < 6 * 3600).flat();
    const farm = farmGroup(l);
    const r = { size: pc(size), sizeN: size.length, fresh: pc(fresh), xo: pc(xo), xoN: xo.length, tight: pc(tight), bigNoBuy: pc(bigNoBuy), farm: pc(farm), farmN: farm.length };
    const air = airdropCheck(raw);
    r.airN = air.n; r.airOf = air.of; r.airdrop = air.bad;
    r.flag = air.bad ? 'bad' : (r.size > 5 || r.farmN >= 10 || r.farm > 8) ? 'operator' : (r.bigNoBuy > 0 || r.xo > 3 || r.fresh > 8 || r.tight > 10 || r.size > 10 || r.farmN >= 6) ? 'flag' : 'ok';
    return r;
  }

  // ---------- cooling-off ----------
  // cool = { t0, until } in seconds; returns { left, mins } while the window is open (mins rounds up, so the last minute shows 1m), else null
  function coolLeft(cool, t) {
    if (!cool || !(cool.until > t)) return null;
    const left = cool.until - t; return { left, mins: Math.ceil(left / 60) };
  }

  // ---------- daily loss line ----------
  // realized PnL in dollars of the trades closed since d0 (start of the local day, seconds)
  const dayPnl = (journal, d0) => journal.reduce((a, x) => a + (x.x != null && x.x >= d0 && x.pnlUsd != null ? x.pnlUsd : 0), 0);
  // limit = dollars or null (off); level is ok, warn at 75% of the limit, hit at 100%
  function lossState(net, limit) {
    if (!(limit > 0)) return null;
    const loss = Math.max(0, -net), pct = loss / limit;
    return { net, limit, pct, level: pct >= 1 ? 'hit' : pct >= 0.75 ? 'warn' : 'ok' };
  }

  // ---------- adding below entry ----------
  // trade = a journal trade with cost (dollars put in) and tok (tokens, as dollars / mcap at each buy); older trades fall back to the open mcap
  const avgEntryMcap = tr => tr && tr.cost > 0 && tr.tok > 0 ? tr.cost / tr.tok : tr && tr.om > 0 ? tr.om : null;
  // the trade's cost and tokens after a buy of d dollars at mcap mc
  function entryAdd(tr, d, mc) {
    if (!(d > 0) || !(mc > 0)) return { cost: tr.cost, tok: tr.tok };
    let cost = tr.cost, tok = tr.tok;
    if (!(cost > 0 && tok > 0)) { const b = tr.lastB || 0; cost = b; tok = tr.om > 0 ? b / tr.om : 0; }
    return { cost: cost + d, tok: tok + d / mc };
  }
  // average entry mcap from the fill itself: dollars spent / tokens held x total supply (null unless all three are known)
  function fillEntryMcap(costUsd, tokens, supply) {
    return costUsd > 0 && tokens > 0 && supply > 0 ? costUsd / tokens * supply : null;
  }
  // a position is closed once something was sold and the balance is gone: GMGN shows no balance, the balance is
  // under 5% of what was bought, or more SOL came out than went in (a full exit at a profit)
  function positionClosed({ sd, ss, bs, bal, b, empty }) {
    if (!(sd > 0.5)) return false;
    return !!empty || (bal != null && b > 0 && bal <= 0.05 * b) || (ss != null && bs > 0 && ss >= 0.95 * bs);
  }
  // buying while mcap is under the average entry, or under the plan stop (parsed number or null)
  function addBelow(avg, stop, mc) {
    if (!(mc > 0)) return null;
    if (avg > 0 && mc < avg) return { why: 'entry', ref: avg, now: mc };
    if (stop > 0 && mc < stop) return { why: 'stop', ref: stop, now: mc };
    return null;
  }

  // ---------- bundlers exiting ----------
  // hist = [{ t, r }] of bundler_rate (0 to 1) in seconds, oldest first. Keeps 30 minutes, at most 60 points; a point is added when the rate changes or 5 minutes pass.
  const BUND_WINDOW = 1800, BUND_DROP = 0.04, BUND_HEAVY = 0.3;
  function bundlerPush(hist, r, t) {
    if (r == null || !isFinite(r)) return hist;
    const h = hist.filter(x => t - x.t <= BUND_WINDOW), last = h[h.length - 1];
    if (!last || last.r !== r || t - last.t >= 300) h.push({ t, r });
    return h.slice(-60);
  }
  // fell by 4 points or more from the highest value in the last 30 minutes? returns { from, to, mins } or null
  function bundlerExit(hist, t) {
    const h = hist.filter(x => t - x.t <= BUND_WINDOW); if (h.length < 2) return null;
    const last = h[h.length - 1]; let mx = h[0]; h.forEach(x => { if (x.r > mx.r) mx = x; });
    if (mx.r - last.r < BUND_DROP - 1e-9) return null;
    return { from: mx.r, to: last.r, mins: Math.max(1, Math.round((last.t - mx.t) / 60)) };
  }
  // a bundler pass that came from a fall is not clean: ok becomes orange, or red if the bundles were 30% or more
  const withBundlerExit = (flag, ex) => ex && flag === 'ok' ? (ex.from >= BUND_HEAVY ? 'bad' : 'flag') : flag;

  // ---------- structure ----------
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
  function structure(all, nowMs = Date.now()) {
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
    const done = last.time > nowMs - MIN ? all.slice(0, -1) : all;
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

  // ---------- plan math ----------
  const TAX = 2.4;
  const rrOf = (entry, stop, tgt) => { const risk = (entry - stop) / entry * 100 + TAX, reward = (tgt - entry) / entry * 100 - TAX; return { risk, reward, rr: risk > 0 ? reward / risk : NaN }; };
  // plan = { entry, stop, target } as typed text ("87k"); mcap = current market cap
  // the plan the panel works from: what was typed in the boxes, else this coin's open GMGN sell orders
  // (Sell Below = stop, Sell Above = target) with the open position's average entry
  function effPlan(plan, orders, entry) {
    const o = orders || {}, p = plan || {};
    const stop = p.stop || (o.stop ? String(o.stop) : ''), target = p.target || (o.target ? String(o.target) : '');
    return { entry: p.entry || (entry && (stop || target) ? String(Math.round(entry)) : ''), stop, target, fromOrders: (!p.stop && !!o.stop) || (!p.target && !!o.target) };
  }
  // rows of GMGN's Orders table as cell texts: wallet, type, token, amount, trigger, filled, expiry, created, mode, status, action
  function parseOrderRows(rows, sym) {
    let stop = null, target = null;
    for (const c of rows) {
      if (c.length < 10 || (sym && c[2] !== sym) || !/^active$/i.test(c[c.length - 2])) continue;
      const trig = parseMc(c[4]); if (!trig) continue;
      if (/sell below/i.test(c[1])) stop = stop == null ? trig : Math.max(stop, trig); // the highest stop fires first
      else if (/sell above/i.test(c[1])) target = target == null ? trig : Math.min(target, trig); // the lowest target fires first
    }
    return { stop, target };
  }
  function planCalc(plan, mcap) {
    const entry = parseMc(plan.entry) || mcap, stop = parseMc(plan.stop), tgt = parseMc(plan.target);
    if (!entry || !stop || !tgt) return null;
    return { ...rrOf(entry, stop, tgt), now: !parseMc(plan.entry) };
  }
  // levels read off the chart, for the plan input chips (facts only: level, % distance)
  function chartLevels(sc, px, plan, stats) {
    if (!sc || !px) return null;
    const pb = sc.pb, entry = parseMc(plan.entry) || px, L = { entries: [], stops: [], targets: [] };
    L.entries.push({ k: 'now', label: 'now', v: px });
    if (pb) L.entries.push({ k: 'zone', label: 'range low zone', v: pb.rLow * 1.075, note: `$${fmt(pb.rLow * 1.05)}–$${fmt(pb.rLow * 1.1)}` });
    if (sc.brk && px > sc.brk) L.entries.push({ k: 'retest', label: 'breakout retest', v: sc.brk });
    if (pb) { L.stops.push({ label: 'under range low', v: pb.rLow * 0.97 }); const hl = pb.hl[pb.hl.length - 1]; if (hl) L.stops.push({ label: 'under last higher low', v: hl.p * 0.97 }); }
    else if (sc.lo.length) L.stops.push({ label: 'under last swing low', v: sc.lo[sc.lo.length - 1].p * 0.97 });
    if (sc.brk && sc.brk > entry) L.targets.push({ label: 'last breakout', v: sc.brk });
    if (sc.swingUp && sc.swingUp > entry && !L.targets.some(x => Math.abs(x.v / sc.swingUp - 1) < 0.02)) L.targets.push({ label: 'prior swing high', v: sc.swingUp });
    const ath = Math.max(stats?.history_highest_market_cap || 0, sc.maxHigh || 0);
    if (ath > entry * 1.1 && ath <= entry * 2.5 && !L.targets.some(x => Math.abs(x.v / ath - 1) < 0.02)) L.targets.push({ label: stats?.history_highest_market_cap ? 'ATH' : 'high (200m)', v: ath });
    if (pb && pb.rHigh > entry * 1.02 && !L.targets.some(x => Math.abs(x.v / pb.rHigh - 1) < 0.02)) L.targets.push({ label: 'range high', v: pb.rHigh });
    L.stops = L.stops.filter(x => x.v < entry).slice(0, 3); L.targets = L.targets.filter(x => x.v > entry).sort((a, b) => a.v - b.v).slice(0, 3);
    L.entry = entry;
    // best combo across chart levels (only when the entry input is empty)
    // L.best may use an entry below the price (a pullback that may never come); L.now buys at the current price
    // (or the typed entry), which is the R:R the setup light and the reference line use.
    const pick = es => { let b = null; es.forEach(e => L.stops.forEach(s => L.targets.forEach(g => {
      if (!(s.v < e.v && g.v > e.v)) return; const r = rrOf(e.v, s.v, g.v);
      if (r.reward > 0 && r.risk > 0 && (!b || r.rr > b.rr)) b = { e, s, g, ...r };
    }))); return b; };
    L.best = pick(L.entries);
    // L.now aims at the nearest level above the price: a coin that just fell from its ATH rarely goes straight back,
    // so the farther targets are shown as upside, not used for the R:R
    const nowE = [{ k: 'now', label: parseMc(plan.entry) ? 'typed entry' : 'now', v: entry }];
    // a level under 5% away is resistance, not a target: after the 2.4% tax it pays nothing
    const near1 = L.targets.find(g => g.v >= entry * 1.05);
    L.wall = L.targets.find(g => g.v < entry * 1.05) || null;
    L.now = near1 ? (() => { const keep = L.targets; L.targets = [near1]; const r = pick(nowE); L.targets = keep; return r; })() : null;
    L.upside = near1 && L.targets[L.targets.length - 1] !== near1 ? L.targets[L.targets.length - 1] : null;
    return L;
  }

  // setup light: grey 0-1 of 3 conditions, amber 2, green when all 3 and the best chart-level R:R is at least 2
  function lightState(ck, L) {
    const rr = L && L.now ? L.now.rr : null, met = ck ? ck.met : 0;
    const k = met === 3 && rr != null && rr >= 2 ? 'green' : met >= 2 ? 'amber' : 'grey';
    return { k, met, rr, has: !!ck, cap: `conditions met: ${ck ? met + ' of 3' : 'n/a'} · R:R now ${rr != null ? rr.toFixed(1) : 'n/a'}` };
  }

  // ---------- re-entry checklist ----------
  // what the panel shows: each condition as last agreed by two refreshes in a row (stab is advanced by detect())
  function checklist(c, stab) {
    if (!c) return c;
    const g = k => stab[k] ? stab[k].v : c[k], o = { ...c, c1: g('c1'), c2: g('c2'), c3: g('c3'), volOk: g('volOk') };
    o.met = [o.c1, o.c2, o.c3].filter(x => x === 'ok').length; o.part = [o.c1, o.c2, o.c3].filter(x => x === 'part').length; return o;
  }
  // struct = result of structure(); soldHist = [{ t, n }] of wallets that sold in the last 10 minutes, one entry per holder poll
  function checklistRaw(struct, soldHist) {
    const pb = struct?.pb; if (!pb) return null;
    const bars = pb.bars || [], peak = Math.max(0, ...bars), l3 = bars.slice(-3);
    const volOk = bars.length >= 4 && peak > 0 && l3.every(b => b < peak * 0.5);
    const H = soldHist, cur = H.length ? H[H.length - 1].n : null, prev = H.length >= 4 ? H[H.length - 4].n : (H.length >= 2 ? H[0].n : null);
    const sFall = cur != null && (cur === 0 || (prev != null && cur < prev));
    const c1 = volOk && sFall ? 'ok' : (volOk || sFall) ? 'part' : 'no';
    const c1t = bars.length < 4 ? `window too short (${bars.length} bars)` : `last 3 bars ${l3.map(fmt).join(' ')} vs peak ${fmt(peak)} (${volOk ? 'all below' : 'not all below'} 50%) · sold 10m ${cur == null ? '?' : cur} vs ${prev == null ? '?' : prev} before (${cur == null || prev == null ? 'no history yet' : cur < prev ? 'falling' : cur === prev ? 'flat' : 'rising'})`;
    const hm = Math.round(pb.heldMin), c2 = pb.heldMin >= 15 ? 'ok' : pb.heldMin >= 5 ? 'part' : 'no';
    const n = pb.hl.length, c3 = n ? 'ok' : pb.forming ? 'part' : 'no';
    const c3t = n ? `${n} after the break low $${fmt(pb.rLow)}: ${pb.hl.map(x => '$' + fmt(x.p)).join(', ')}${n > 1 ? ' (stronger)' : ' (one, tentative)'}` : pb.forming ? `forming above $${fmt(pb.rLow)}, not yet a confirmed swing low` : `none above break low $${fmt(pb.rLow)}`;
    const met = [c1, c2, c3].filter(x => x === 'ok').length, part = [c1, c2, c3].filter(x => x === 'part').length;
    return { c1, c1t, c2, c2t: `range held ${hm}m of 15m`, c3, c3t, met, part, volOk, sFall };
  }

  // the same functions bound to the live panel state, for the files that run against it
  const S = NS.S;
  const cur = {
    plan: () => effPlan(S.plan, S.orders, S.openEntry),
    planCalc: () => planCalc(cur.plan(), S.mcap),
    chartLevels: () => chartLevels(S.struct, S.mcap, S.plan, S.stats),
    checklistRaw: () => checklistRaw(S.struct, S.soldHist),
    checklist: () => checklist(checklistRaw(S.struct, S.soldHist), S.stab),
    lightState: () => lightState(cur.checklist(), cur.chartLevels())
  };

  Object.assign(NS, { cur, EXCH, dayPnl, lossState, avgEntryMcap, fillEntryMcap, positionClosed, entryAdd, addBelow, coolLeft, bundlerPush, bundlerExit, withBundlerExit, AIR_SHARE, PHISH_BAD, airdropCheck, phishRatio, volThinVsMcap, pc, sizeGroups, farmGroup, holderCheck, pivots, legEnd, findBreak, bars2, windowStats, structure, TAX, rrOf, effPlan, parseOrderRows, planCalc, chartLevels, lightState, checklist, checklistRaw });
  if (typeof module !== 'undefined' && module.exports) module.exports = NS;

})(typeof window !== 'undefined' ? window : globalThis);

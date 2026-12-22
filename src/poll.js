// Polling and trackers: candles, trades, holders, rank stats, the position line, the journal.
(function (g) {
  if (g.__gmgnPanelSkip) return;
  const NS = g.__gmgnPanelNS;
  const { S, store, getJson, findTpl, now, fmt, short, parseMc, parseSigned, csvCell, hhmm, dayStart, mintFromPath } = NS;
  const { structure, holderCheck, pc } = NS;
  const { callout, whaleFlash, checkAlerts, startCool } = NS;
  const cur = NS.cur;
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
        if (watched && delta >= NS.settings.whaleUsd) { const tag = w && w.k === 'e' ? 'early' : 'top10'; addAlert(t, h, h.amount_percentage * 100, delta, mult, tag); S.whaleQ.push({ addr: h.address, delta, from: S.prevPct[h.address], to: h.amount_percentage * 100, mult, tag }); }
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
    const tu = findTpl('token_stat/sol/' + S.mint, '/api/v1/token_stat/sol/' + S.mint, S.t0); // kept in memory only
    if (tu) { const j = await getJson(tu.pathname + tu.search).catch(() => null); if (j && j.data) S.tstat = j.data; }
    const combos = [['5m', 'swaps'], ['1h', 'swaps'], ['5m', 'volume'], ['1m', 'swaps'], ['1h', 'volume'], ['6h', 'swaps']];
    for (const [w, o] of combos) {
      const j = await getJson(`/defi/quotation/v1/rank/sol/swaps/${w}?orderby=${o}&direction=desc&limit=100`).catch(() => null);
      const t = (j?.data?.rank || []).find(x => x.address === S.mint);
      if (t) { S.stats = t; S.lastStats = Date.now(); trackBundler(); return; }
    }
    S.lastStats = Date.now(); // not on any rank list; keep text fallback
  }
  // bundler_rate per mint across polls: in memory and in chrome.storage.local (first value seen plus the last 30 minutes, at most 60 points)
  function trackBundler() {
    const r = S.stats && S.stats.bundler_rate, t = now(); if (r == null || isNaN(+r)) return;
    const b = S.bund;
    if (!b.first) b.first = { r: +r, t };
    b.hist = NS.bundlerPush(b.hist, +r, t);
    const ex = NS.bundlerExit(b.hist, t);
    if (ex && !S.bundExitSeen) callout('bad', `Bundlers exiting: ${Math.round(ex.from * 100)}% → ${Math.round(ex.to * 100)}% in ${ex.mins}m`);
    S.bundExitSeen = !!ex;
    store.set('bund_' + S.mint, b);
  }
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
    const m = found.m, bal = txt.slice(Math.max(0, found.i - 70), found.i).match(/Bal\s*\$?([\d.,]+[KMkm]?)\s*\(\s*([\d.,]+[KMBkmb]?)\s*\)/);
    // after a full sell GMGN shows "Bal Sell All" (or $0) where the balance was
    const balEmpty = !bal && /Bal\s*(?:Sell All|\$?0(?:\.0+)?\s*\()/.test(txt.slice(Math.max(0, found.i - 70), found.i));
    const sup = txt.match(/Total supply\s*([\d.,]+[KMBkmb]?)/);
    if (sup) S.supply = parseMc(sup[1]);
    S.pos = { bought: m[1], boughtSol: m[2], sold: m[3], soldSol: m[4], pnl: m[5], pnlPct: m[6], bal: bal ? bal[1] : null, balTok: bal ? bal[2] : null, balEmpty };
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

  // ---------- open GMGN orders for this coin, read from the page's Orders table (needs that tab opened once; kept per coin) ----------
  function readOrders() {
    const sym = S.stats?.symbol, mint = S.mint; if (!sym || !mint) return;
    const lab = [...document.querySelectorAll('div,span')].find(e => e.childElementCount <= 2 && /^Orders\s*\d*$/.test(e.textContent.trim()) && !e.closest('#gmgnp'));
    const n = lab ? +(lab.textContent.match(/\d+/) || [0])[0] : null;
    const rows = [...document.querySelectorAll('tr')].filter(r => !r.closest('#gmgnp') && /Sell (Below|Above)/.test(r.textContent)).map(r => [...r.children].map(c => c.innerText.replace(/\s+/g, ' ').trim()));
    let o = null;
    if (rows.length) o = { ...NS.parseOrderRows(rows, sym), seen: Math.round(now()) };
    else if (n === 0) o = { stop: null, target: null, seen: Math.round(now()) }; // no open orders anywhere
    if (!o) return;
    const prev = S.orders || {};
    if (prev.stop !== o.stop || prev.target !== o.target) { S.orders = o; store.set('orders_' + mint, o); }
  }

  // ---------- trade journal (position open / adds / close, from the position line; per trade, chrome.storage.local) ----------
  function planInfo() {
    const ep = cur.plan(), stop = parseMc(ep.stop), tgt = parseMc(ep.target), p = cur.planCalc();
    return { has: !!(stop && tgt), rr: p && !isNaN(p.rr) ? +p.rr.toFixed(2) : null };
  }
  const OPEN_SETTLE = 30; // seconds after a position opens during which a higher Bought total is the same fill
  const supply = () => S.supply || +S.stats?.total_supply || (S.stats?.market_cap > 0 && S.stats?.price > 0 ? S.stats.market_cap / S.stats.price : null);
  function trackJournal() {
    const p = S.pos, mint = S.mint, mc = S.mcap, sym = S.stats?.symbol || short(mint);
    const b = p && p.bought ? parseMc(p.bought) : null, bs = p && p.boughtSol ? parseFloat(p.boughtSol.replace(/,/g, '')) : null;
    const sd = p && p.sold ? parseMc(p.sold) : null, ss = p && p.soldSol ? parseFloat(p.soldSol.replace(/,/g, '')) : null;
    const pnl = p && p.pnl ? parseSigned(p.pnl) : null, bal = p && p.bal ? parseMc(p.bal) : null, pl = planInfo();
    const balTok = p && p.balTok ? parseMc(p.balTok) : null;
    S.jq = S.jq.then(() => store.get('journal')).then(list => {
      if (S.mint !== mint) return;
      list = Array.isArray(list) ? list : [];
      const open = list.find(x => x.mint === mint && x.x == null), last = list.filter(x => x.mint === mint).sort((x, y) => y.o - x.o)[0];
      let changed = false, evt = null;
      if (!p || b == null) {
        // no position line at all
      } else if (!open) {
        if ((last == null && sd < 0.5) || (last && b > (last.bEnd || 0) + 0.5 && sd != null)) {
          const tr = { id: mint + '_' + Math.round(now()), mint, sym, o: Math.round(now()), om: mc, adds: 0, b0: last ? last.bEnd || 0 : 0, sd0: sd || 0, pnl0: last ? pnl || 0 : 0, lastB: b, plan: pl.has, rr: pl.rr };
          if (mc > 0 && b - tr.b0 > 0) { tr.cost = b - tr.b0; tr.tok = tr.cost / mc; }
          list.push(tr); changed = true; evt = ['ok', `Position opened at mcap $${fmt(mc)} · ${pl.has ? 'plan set' + (pl.rr != null ? ', R:R ' + pl.rr.toFixed(1) : '') : 'no plan'}`];
        }
      } else {
        if (b > open.lastB + 0.5 && now() - open.o < OPEN_SETTLE) {
          // GMGN's Bought total often updates a few seconds after the fill: part of the opening buy, not an add
          const fe = NS.fillEntryMcap(b - (open.b0 || 0), balTok, supply());
          open.cost = b - (open.b0 || 0); open.tok = open.cost / (fe || open.om || mc); open.lastB = b; changed = true;
        } else if (b > open.lastB + 0.5) {
          const d = b - open.lastB, ab = NS.addBelow(NS.avgEntryMcap(open), parseMc(cur.plan().stop), mc);
          Object.assign(open, NS.entryAdd(open, d, mc));
          open.adds++; open.lastB = b; changed = true; evt = ['info', `Added to position (add #${open.adds}): bought now $${fmt(b)} in total`];
          if (ab) { // a buy under the average entry (or the plan stop): loud row, callout and one alert per event
            const msg = ab.why === 'entry' ? `adding below entry: avg $${fmt(ab.ref)}, now $${fmt(ab.now)}` : `adding below your stop: stop $${fmt(ab.ref)}, now $${fmt(ab.now)}`;
            S.addBelow = { t: now(), msg }; callout('bad', msg); NS.fire('addbelow_' + mint + '_' + open.adds, msg); evt = null;
          }
        }
        const closed = NS.positionClosed({ sd, ss, bs, bal, b, empty: !!p.balEmpty });
        if (closed) {
          const inv = b - (open.b0 || 0), dpnl = pnl != null ? pnl - (open.pnl0 || 0) : null;
          Object.assign(open, { x: Math.round(now()), xm: mc, bEnd: b, pnlUsd: dpnl, pnlPct: dpnl != null && inv > 0 ? +(dpnl / inv * 100).toFixed(1) : null }); changed = true;
          evt = ['info', `Position closed: PnL ${dpnl == null ? '?' : (dpnl < 0 ? '-' : '+') + '$' + fmt(Math.abs(dpnl))}${open.pnlPct != null ? ' (' + (open.pnlPct > 0 ? '+' : '') + open.pnlPct + '%)' : ''} · exit mcap $${fmt(mc)}`];
        }
      }
      if (open && open.x == null) {
        // nothing sold since the open: the tokens held all came from this trade, so the fill sets the entry (the polled mcap can be stale)
        const noSells = open.sd0 != null ? (sd || 0) <= open.sd0 + 0.5 : (sd || 0) < 0.5 && !(open.b0 > 0);
        const fe = noSells ? NS.fillEntryMcap(b - (open.b0 || 0), balTok, supply()) : null;
        if (fe) {
          const before = NS.avgEntryMcap(open);
          if (!open.fill || Math.abs(fe / before - 1) > 0.01) {
            open.cost = b - (open.b0 || 0); open.tok = open.cost / fe; changed = true;
            if (!open.fill && before > 0 && Math.abs(fe / before - 1) > 0.05) evt = evt || ['info', `Entry corrected from your fill: $${fmt(fe)} (was $${fmt(before)} from the polled mcap)`];
            open.fill = true;
          }
        }
        S.openEntry = NS.avgEntryMcap(open);
        const pi = planInfo(); // a stop and target set after the fill count; that is the rule
        if (!open.plan && pi.has) { open.plan = true; open.rr = pi.rr; open.planLate = true; changed = true; evt = evt || ['ok', `Plan set for the open position${pi.rr != null ? ', R:R ' + pi.rr.toFixed(1) : ''}`]; }
      } else if (S.mint === mint) S.openEntry = null;
      if (list.length > 400) list = list.slice(-400);
      S.journal = list; if (changed) { store.set('journal', list); if (evt) callout(evt[0], evt[1]); NS.renderBd(); }
    }).catch(() => { });
  }
  function todayTrades() { const d0 = dayStart(); return S.journal.filter(x => x.o >= d0).sort((a, b) => a.o - b.o); }
  function journalCsv() {
    const iso = x => x ? new Date(x * 1000).toISOString() : '';
    const rows = [['mint', 'symbol', 'open_time', 'entry_mcap', 'adds', 'exit_time', 'exit_mcap', 'pnl_usd', 'pnl_pct', 'plan_at_open', 'plan_rr_at_open']];
    S.journal.slice().sort((a, b) => a.o - b.o).forEach(x => rows.push([x.mint, x.sym, iso(x.o), Math.round(x.om || 0), x.adds, iso(x.x), x.xm != null ? Math.round(x.xm) : '', x.pnlUsd != null ? x.pnlUsd : '', x.pnlPct != null ? x.pnlPct : '', x.plan ? 'yes' : 'no', x.rr != null ? x.rr : '']));
    return rows.map(r => r.map(csvCell).join(',')).join('\n');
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
    const liq = +(S.stats?.liquidity || 0), thinBar = Math.max(NS.settings.thinUsd, liq * 0.05);
    const tot = buy + sell, share = tot > 0 ? buy / tot : null, prev = S.gauge ? S.gauge.share : null;
    let pulse = null;
    const thin = tot < thinBar;
    if (share != null && prev != null && !thin) { if (prev < 0.55 && share > 0.7) pulse = 'buy'; else if (1 - prev < 0.55 && 1 - share > 0.7) pulse = 'sell'; }
    const ratio = tot === 0 ? 'no trades' : sell === 0 ? 'all buys' : buy === 0 ? 'all sells' : sell >= buy ? (sell / buy).toFixed(1) + '× sells' : (buy / sell).toFixed(1) + '× buys';
    S.gauge = { buy, sell, n, span, share, ratio, pulse, thin, thinBar, pulseT: pulse ? t : (S.gauge ? S.gauge.pulseT : 0) };
    if (pulse) callout(pulse === 'sell' ? 'bad' : 'ok', pulse === 'sell' ? `Sell pressure took over: ${ratio} in last ${span}s` : `Buy pressure took over: ${ratio} in last ${span}s`);
    NS.updateTop();
  }

  Object.assign(NS, { pollCandles, pollHolders, pollStats, pollTrades, applyTrades, parseText, trackSell, trackJournal, trackEarly, trackBundler, addAlert, todayTrades, journalCsv, planInfo, readOrders });

})(typeof window !== 'undefined' ? window : globalThis);

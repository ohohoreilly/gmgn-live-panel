// The panel itself: DOM build, rendering, the one-second UI timer and the main polling loop.
(function (g) {
  if (g.__gmgnPanelSkip) return;
  const NS = g.__gmgnPanelNS;
  const { S, store, now, esc, fmt, short, parseMc, mintFromPath, hhmm, dayStart, median, MIN, alive, die, isDead } = NS;
  const { rrOf, pc } = NS;
  const { callout, COOL } = NS;
  const cur = NS.cur;
  const { pollCandles, pollTrades, pollHolders, pollStats, parseText, todayTrades, journalCsv } = NS;
  const { detect } = NS;
  let root, pos = { right: 16, bottom: 16 };
  NS.getRoot = () => root;

  function reset() {
    Object.assign(S, { t0: Date.now(), mint: mintFromPath(), candleTpl: null, candles: [], mcap: null, struct: null, holders: [], prevSell: {}, sellAt: {}, alerts: [], hcheck: null, stats: null, tstat: null, pos: null, plan: {}, errN: 0, backoff: 0, lastHolders: 0, lastStats: 0, side: {}, lastStruct: null, err: '', firstHolders: true,
      track: { e0: null, w: {} }, trackP: Promise.resolve(), soldHist: [], sellRec: undefined, bund: { first: null, hist: [] }, bundExitSeen: false, addBelow: null,
      tradesTpl: null, gauge: null, gaugeErr: '', prevPct: {}, whaleQ: [], co: [], coSeen: 0, cool: null, snap: {}, stab: {}, orders: null, openEntry: null, supply: null });
    const mint = S.mint;
    if (mint) {
      store.get('co_' + mint).then(v => { if (S.mint === mint) { S.co = S.co.concat(v || []).sort((a, b) => b.t - a.t).slice(0, 50); renderCo(); } });
      store.get('coseen_' + mint).then(v => { if (S.mint === mint) { S.coSeen = v || 0; renderCo(); } });
      store.get('cool_' + mint).then(v => { if (S.mint === mint && v) { S.cool = v; updateCool(); } });
      store.get('plan_' + mint).then(p => { if (S.mint === mint) { S.plan = p || {}; render(true); } });
      store.get('orders_' + mint).then(o => { if (S.mint === mint && o && !S.orders) { S.orders = o; render(true); } });
      S.trackP = store.get('early_' + mint).then(v => { if (S.mint === mint && v && v.w) S.track = v; });
      store.get('bund_' + mint).then(v => { if (S.mint === mint && v && Array.isArray(v.hist)) S.bund = { first: S.bund.first || v.first || null, hist: v.hist.concat(S.bund.hist).sort((a, b) => a.t - b.t).slice(-60) }; });
      store.get('sell_' + mint).then(v => { if (S.mint === mint) S.sellRec = v || null; });
    }
  }

  // ---------- cooldown ring ----------
  function updateCool() {
    const el = root && root.querySelector('.cdw'), ban = root && root.querySelector('.coolban'); if (!el) return;
    const c = S.cool, t = now(), cl = NS.coolLeft(c, t);
    if (!cl) {
      if (c && !c.done && t >= c.until) { c.done = true; store.set('cool_' + S.mint, c); callout('info', 'Cooling-off window ended for this coin'); }
      el.style.display = 'none'; if (ban) ban.style.display = 'none'; return;
    }
    const left = cl.left, R = 10, C = 2 * Math.PI * R, mm = Math.floor(left / 60), ss = Math.floor(left % 60), total = Math.max(1, c.until - (c.t0 || c.until - COOL));
    el.style.display = 'flex';
    el.innerHTML = `<svg width="26" height="26" viewBox="0 0 26 26"><circle cx="13" cy="13" r="${R}" fill="none" stroke="#2a313c" stroke-width="3"/><circle cx="13" cy="13" r="${R}" fill="none" stroke="#d29922" stroke-width="3" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - left / total)).toFixed(1)}" transform="rotate(-90 13 13)"/></svg><span>cooling off <b>${mm}:${String(ss).padStart(2, '0')}</b></span>`;
    if (ban) { ban.style.display = 'block'; ban.textContent = `cooling off: ${cl.mins}m left`; }
  }

  // ---------- callouts list ----------
  function renderCo() {
    if (!root) return; const el = root.querySelector('.co'); if (!el) return;
    const open = S.ui.co, fresh = S.co.filter(x => x.t > S.coSeen).length;
    if (open && S.co.length && S.coSeen < S.co[0].t) { S.coSeen = S.co[0].t; store.set('coseen_' + S.mint, S.coSeen); }
    el.innerHTML = `<button class="cohd" data-tog="co">${open ? '▾' : '▸'} Callouts <span class="dim">(${S.co.length})</span>${!open && fresh ? ` <span class="newn">${fresh} new</span>` : ''}</button>` +
      (open ? `<div class="colist">${S.co.length ? S.co.map(x => `<div class="c-${x.type}"><span class="dim">${hhmm(x.t)}</span> ${esc(x.text)}</div>`).join('') : '<span class="dim">nothing yet; lines appear when something changes</span>'}</div>` : '');
  }

  // ---------- gauge + setup light ----------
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
    const L = cur.lightState(), lt = root.querySelector('.light');
    lt.className = 'light ' + (S.stab.light ? S.stab.light.v : L.k); root.querySelector('.lcap').textContent = L.cap; lt.title = 'setup light';
    return L;
  }

  // ---------- panel ----------
  function build() {
    if (root) return;
    root = document.createElement('div'); root.id = 'gmgnp';
    root.innerHTML = '<div class="hd"><b>GMGN live</b><button data-a="min" title="collapse">▁</button></div><div class="ban"></div><div class="coolban"></div><div class="lossban">daily loss limit hit</div>' +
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
    const el = root.querySelector('.planout'); if (!el) return; const p = cur.planCalc(), ep = cur.plan(), stop = parseMc(ep.stop);
    const res = p ? `risk ${p.risk.toFixed(1)}% reward ${p.reward.toFixed(1)}% R:R <span class="${p.rr < 2 || isNaN(p.rr) ? 'bad' : 'ok'}">${isNaN(p.rr) ? 'n/a' : p.rr.toFixed(2)}</span>${p.now ? ' <span class="dim">(entry = now)</span>' : ''} <span class="dim">incl 2.4% tax</span>` : '<span class="dim">enter stop and target (e.g. 87k, 1.2m)</span>';
    const src = ep.fromOrders ? `<div class="dim">from your open GMGN orders: ${ep.stop ? 'stop $' + fmt(parseMc(ep.stop)) : 'no stop order'}, ${ep.target ? 'target $' + fmt(parseMc(ep.target)) : 'no target order'}${!S.plan.entry && ep.entry ? ', entry = your average $' + fmt(parseMc(ep.entry)) : ''} (typed boxes win)</div>` : '';
    if (stop && p && p.rr >= 2) el.innerHTML = `<div class="planset">Plan set: risk ${p.risk.toFixed(0)}%, reward ${p.reward.toFixed(0)}%, R:R ${p.rr.toFixed(1)}</div>${src}`;
    else el.innerHTML = `${src}<div class="plres">${res}</div><div class="gate">No plan${stop && p && p.rr < 2 ? ` · R:R ${isNaN(p.rr) ? 'n/a' : p.rr.toFixed(1)} is under 2` : ''}</div>`;
  }
  const TICK = { ok: '<span class="ok">✓</span>', part: '<span class="flag">partial</span>', no: '<span class="bad">✗</span>' };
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
    if (S.addBelow && t - S.addBelow.t < 1800) o += `<div class="alert"><b>${esc(S.addBelow.msg)}</b> <span class="dim">${Math.round((t - S.addBelow.t) / 60)}m ago</span></div>`;
    // today's journal strip (collapsible list)
    { const T = todayTrades(), closed = T.filter(x => x.x != null), net = closed.reduce((a, x) => a + (x.pnlUsd || 0), 0), wp = T.filter(x => x.plan).length, ad = T.filter(x => x.adds > 0).length;
      o += `<div class="sec jr"><button class="tgl" data-tog="j">${S.ui.j ? '▾' : '▸'} journal</button> today: trades <b>${T.length}</b> · net PnL <span class="${net < 0 ? 'bad' : net > 0 ? 'ok' : 'dim'}">${net < 0 ? '-' : net > 0 ? '+' : ''}$${fmt(Math.abs(net))}</span> · with plan <b>${wp}/${T.length}</b> · added mid-trade <b>${ad}</b>`;
      const ls = NS.lossState(NS.dayPnl(S.journal, dayStart()), NS.settings.dailyLossUsd), lb = root.querySelector('.lossban');
      if (ls) o += `<br><span class="${ls.level === 'ok' ? 'dim' : 'bad'}">today: ${ls.net < 0 ? '-' : ls.net > 0 ? '+' : ''}$${fmt(Math.abs(ls.net))} of -$${fmt(ls.limit)} limit</span>`;
      if (lb) lb.style.display = ls && ls.level === 'hit' ? 'block' : 'none';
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
      if (S.thinVol) o += '<br><span class="flag">volume too thin vs mcap</span> <span class="dim">(breakout and trend alerts off)</span>';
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
    const phr = NS.phishRatio(S.tstat), bx = NS.bundlerExit(S.bund.hist, t), hf = h ? (phr != null && phr >= NS.PHISH_BAD ? 'bad' : NS.withBundlerExit(h.flag, bx)) : null;
    if (h) o += `<span class="${hf === 'ok' ? 'ok' : hf === 'flag' ? 'flag' : 'bad'}">${hf.toUpperCase()}</span> farm ${h.farmN}/${h.farm}% · size ${h.sizeN}/${h.size}% · tight ${h.tight}% · fresh ${h.fresh}% · xo ${h.xoN}/${h.xo}% · bigNoBuy ${h.bigNoBuy}%` +
      (st ? ` · bund ${Math.round((st.bundler_rate || 0) * 100)}% · t10 ${Math.round(st.top_10_holder_rate * 100)}% · sm ${st.smart_degen_count ?? '-'} · snipers ${st.sniper_count ?? '-'}` : '');
    else o += '<span class="dim">loading…</span>';
    if (h && h.airdrop) o += `<div class="alert">airdropped: ${h.airN} of top ${h.airOf} never bought</div>`;
    else if (h && h.airN) o += `<br><span class="dim">${h.airN} of top ${h.airOf} got tokens by transfer without buying</span>`;
    if (bx) o += `<div class="alert">bundlers exiting: ${Math.round(bx.from * 100)}% → ${Math.round(bx.to * 100)}% in ${bx.mins}m</div>`;
    { const ph = phr; if (ph != null) o += ph >= NS.PHISH_BAD ? `<div class="alert">phishing ${Math.round(ph * 100)}% (GMGN)</div>` : `<br><span class="dim">phishing ${Math.round(ph * 100)}% (GMGN)</span>`; }
    o += '</div>';
    // 5 re-entry checklist
    o += '<div class="sec"><h4>Re-entry checklist</h4>';
    const ck = cur.checklist();
    if (ck) {
      o += `${TICK[ck.c1]} selling slowing: ${esc(ck.c1t)}<br>${TICK[ck.c2]} ${esc(ck.c2t)}<br>${TICK[ck.c3]} higher low: ${esc(ck.c3t)}`;
      o += `<br><b>${ck.met} of 3 conditions met</b>${ck.part ? ` <span class="dim">(+${ck.part} partial)</span>` : ''}`;
    } else o += `<span class="dim">${sc ? 'no structural break in the last 200 candles, so no post-break checks' : 'loading…'}</span>`;
    const rec = S.sellRec;
    if (!S.pos?.sold) o += '<br><span class="dim">last sell: no position data</span>';
    else if (rec === undefined) o += '<br><span class="dim">last sell: loading</span>';
    else if (rec && rec.t) { const m = Math.round((t - rec.t) / 60); o += `<br>last sell: ${m}m ago${m < NS.settings.coolMin ? ` · <span class="flag">cooling-off window (under ${NS.settings.coolMin}m)</span>` : ''}`; }
    else if (rec && rec.sold === 0) o += '<br><span class="dim">last sell: none recorded (sold $0)</span>';
    else o += '<br><span class="dim">last sell time unknown (shows once a change in Sold is seen)</span>';
    const L = cur.chartLevels();
    if (L && !parseMc(S.plan.entry) && S.struct?.pb) {
      const n = L.now;
      if (n) o += `<br><span class="dim">reference if bought now: stop ${n.s.label}, target ${n.g.label}</span> · entry $${fmt(n.e.v)}, stop $${fmt(n.s.v)}, target $${fmt(n.g.v)} · risk ${n.risk.toFixed(0)}% reward ${n.reward.toFixed(0)}% R:R <span class="${n.rr < 2 ? 'bad' : 'ok'}">${n.rr.toFixed(2)}</span>${L.upside ? ` · <span class="dim">upside if it clears: ${L.upside.label} $${fmt(L.upside.v)} (+${((L.upside.v / n.e.v - 1) * 100).toFixed(0)}%)</span>` : ''}${L.wall ? ` · <span class="dim">resistance first: ${L.wall.label} $${fmt(L.wall.v)}</span>` : ''}`;
      else o += `<br><span class="dim">reference if bought now: ${!L.stops.length ? 'no stop below the price' : 'no chart target 5% or more above the price'}${L.wall ? `, resistance at ${L.wall.label} $${fmt(L.wall.v)}` : ''}</span>`;
    }
    o += '</div>';
    // 6 plan
    const chip = (k, x, extra) => `<button class="chip" data-chip="${k}" data-v="${Math.round(x.v)}" title="fills the ${k} input; nothing is placed">${esc(x.label)} $${fmt(x.v)}${extra ? ' ' + extra : ''}</button>`;
    o += `<div class="sec"><h4>Plan</h4><div class="plan"><div><label>entry mcap</label><input data-k="entry" value="${esc(S.plan.entry || '')}" placeholder="now"></div><div><label>stop mcap</label><input data-k="stop" value="${esc(S.plan.stop || '')}" placeholder="${S.orders && S.orders.stop ? fmt(S.orders.stop) + ' (order)' : ''}"></div><div><label>target mcap</label><input data-k="target" value="${esc(S.plan.target || '')}" placeholder="${S.orders && S.orders.target ? fmt(S.orders.target) + ' (order)' : ''}"></div></div><div class="planout"></div>`;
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

  async function tick() {
    clearTimeout(S.timer);
    if (isDead() || !alive()) return die();
    const mint = S.mint;
    if (mint && !document.hidden) {
      try {
        await pollCandles();
        await pollTrades();
        if (Date.now() - S.lastHolders > 20000) await pollHolders();
        if (Date.now() - S.lastStats > 60000) await pollStats();
        parseText();
        NS.readOrders();
        if (S.mint !== mint) return; // navigated during fetch
        detect();
        S.errN = 0; S.backoff = 0;
      } catch (e) { S.errN++; S.err = e.rate ? 'rate limited (429)' : String(e.message || e); S.backoff = 60; }
      try { render(); } catch (e) { S.renderErr = String(e && e.stack || e); /* keep loop alive */ }
    }
    S.timer = setTimeout(tick, (S.backoff || NS.settings.pollSec) * 1000);
  }
  let lastPath = location.pathname;
  setInterval(() => {
    if (location.pathname !== lastPath) { lastPath = location.pathname; reset(); render(true); clearTimeout(S.timer); tick(); }
  }, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { clearTimeout(S.timer); tick(); } });

  window.__gmgnPanel = { S, parseMc, structure: NS.structure, holderCheck: NS.holderCheck, planCalc: cur.planCalc, chartLevels: cur.chartLevels, checklist: cur.checklist, render, tick, whaleFlash: NS.whaleFlash, applyTrades: NS.applyTrades, callout, startCool: NS.startCool, updateCool, parseText, trackJournal: NS.trackJournal, journalCsv, detect, renderPlanOut, updateTop }; // for local testing only
  NS.render = render; NS.renderCo = renderCo; NS.renderBd = renderBd; NS.updateTop = updateTop; NS.updateCool = updateCool;
  reset(); build(); render(true); tick();

})(typeof window !== 'undefined' ? window : globalThis);

// Alerts: sounds, desktop notifications, the whale flash, callouts, the cooling-off timer start and the change detectors.
(function (g) {
  if (g.__gmgnPanelSkip) return;
  const NS = g.__gmgnPanelNS;
  const { S, notify, now, fmt, short, parseMc, store } = NS;
  const cur = NS.cur;
  // ---------- cooldown ring and banner (coolMin minutes, default 20, after the position's Sold $ increases) ----------
  const COOL = 1200;
  function startCool() {
    const sec = NS.settings.coolMin * 60;
    S.cool = { t0: now(), until: now() + sec }; store.set('cool_' + S.mint, S.cool);
    callout('info', `Cooling-off window started (${NS.settings.coolMin}m) after Sold $ increased`); NS.updateCool();
  }

  // ---------- alerts ----------
  // Chrome only allows audio after a click or key press on the page, so the context is created on the first one and sounds before that are skipped
  let actx;
  const unlock = () => { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state !== 'running') actx.resume(); } catch (e) { } };
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, unlock, { capture: true, passive: true }));
  const audioOk = () => NS.settings.sound && actx && actx.state === 'running';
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
    const root = NS.getRoot(); if (!root) return;
    root.classList.remove('flash'); void root.offsetWidth; root.classList.add('flash'); clearTimeout(S.flashT); S.flashT = setTimeout(() => root.classList.remove('flash'), 2100);
    const ban = root.querySelector('.ban'); ban.textContent = text; ban.style.display = 'block'; clearTimeout(S.banT); S.banT = setTimeout(() => { ban.style.display = 'none'; }, 10000);
  }

  // ---------- callouts: plain-language factual one-liners, newest on top, 50 per mint ----------
  function callout(type, text) {
    const t = now();
    if (S.co.some(x => x.text === text && t - x.t < 600)) return; // same line within 10 min is one event
    S.co.unshift({ t, type, text }); if (S.co.length > 50) S.co.length = 50;
    if (S.mint) store.set('co_' + S.mint, S.co);
    NS.renderCo();
  }

  // a reading only counts once two refreshes in a row agree, so values on the edge do not flap
  function stable(key, v) {
    const st = S.stab[key] || (S.stab[key] = { v, cand: v, n: 2 });
    if (v === st.v) { st.cand = v; st.n = 2; return st.v; }
    if (v === st.cand) { if (++st.n >= 2) st.v = v; } else { st.cand = v; st.n = 1; }
    return st.v;
  }
  function detect() {
    const sn = S.snap, sc = S.struct, ck0 = cur.checklistRaw(), L = { ...cur.lightState() }, t = now();
    let ck = ck0;
    if (ck0) { ck = { ...ck0, c1: stable('c1', ck0.c1), c2: stable('c2', ck0.c2), c3: stable('c3', ck0.c3), volOk: stable('volOk', ck0.volOk) }; ck.met = [ck.c1, ck.c2, ck.c3].filter(x => x === 'ok').length; }
    { const rr = L.rr; L.met = ck ? ck.met : 0; L.k = stable('light', L.met === 3 && rr != null && rr >= 2 ? 'green' : L.met >= 2 ? 'amber' : 'grey'); }
    const thin = S.thinVol = NS.volThinVsMcap(S.mcap, sc && sc.bars); // breakout, higher-low and light callouts mean little on this little volume
    if (sn.init && sc) {
      if (sn.state && sn.state !== 'broken' && sc.state === 'broken') {
        const m = /lost last higher low (\$[\d.]+[kM]?)/.exec(sc.text);
        callout('bad', m ? `Price lost the last higher low ${m[1]} — uptrend broken` : `Structure broken: ${sc.text.replace(/^broken: /, '')}`);
      }
      if (!thin && sc.brk && sn.brk === sc.brk && sn.above === false && sc.above) callout(sc.vtag === 'rising' ? 'ok' : 'info', `Breakout above $${fmt(sc.brk)} on ${sc.vtag || 'flat'} volume`);
      const pb = sc.pb, nh = pb ? pb.hl.length : 0;
      if (!thin && pb && sn.rLow === Math.round(pb.rLow) && nh > sn.hlN) callout('ok', `New higher low $${fmt(pb.hl[nh - 1].p)} > $${fmt(pb.rLow)}`);
      if (ck && sn.ck) {
        const lab = { c1: 'Selling slowing', c2: ck.c2t.replace(/ of 15m$/, '').replace(/^range held/, 'Range since break held'), c3: 'Higher low present' };
        ['c1', 'c2', 'c3'].forEach(k => {
          if (ck[k] === 'ok' && sn.ck[k] !== 'ok') callout('ok', `${lab[k]} — condition met (${ck.met} of 3)`);
          else if (ck[k] !== 'ok' && sn.ck[k] === 'ok') callout('info', `${lab[k]} — no longer met (${ck.met} of 3)`);
        });
        if (ck.volOk && !sn.volOk) callout('ok', 'Volume falling: last 3 bars < 50% of peak');
      }
      if (!thin && sn.light && sn.light !== L.k) callout(L.k === 'green' ? 'ok' : 'info', `Setup light ${sn.light} → ${L.k} (${L.met} of 3, R:R now ${L.rr != null ? L.rr.toFixed(1) : 'n/a'})`);
    }
    Object.assign(sn, { init: true, state: sc && sc.state, brk: sc && sc.brk, above: sc && sc.above, rLow: sc && sc.pb ? Math.round(sc.pb.rLow) : null, hlN: sc && sc.pb ? sc.pb.hl.length : 0, ck: ck ? { c1: ck.c1, c2: ck.c2, c3: ck.c3 } : null, volOk: ck ? ck.volOk : false, light: L.k });
  }
  function fire(key, msg) { if (S.side[key]) return; S.side[key] = 1; beep(); notify('GMGN ' + (S.stats?.symbol || short(S.mint)), msg); S.lastFired = msg; }
  function checkAlerts() {
    const ep = cur.plan(), px = S.mcap, stop = parseMc(ep.stop), tgt = parseMc(ep.target);
    if (stop) { if (px <= stop) { if (!S.side.stop) callout('bad', `Crossed your stop $${fmt(stop)}`); fire('stop', `mcap $${fmt(px)} at/below stop $${fmt(stop)}`); } else S.side.stop = 0; }
    if (tgt) { if (px >= tgt) { if (!S.side.tgt) callout('ok', `Crossed your target $${fmt(tgt)}`); fire('tgt', `mcap $${fmt(px)} at/above target $${fmt(tgt)}`); } else S.side.tgt = 0; }
    if (S.struct) {
      const was = S.lastStruct; S.lastStruct = S.struct.state;
      if (S.struct.state === 'broken') { if (was && was !== 'broken') fire('broken', S.struct.text); } else S.side.broken = 0;
    }
  }

  Object.assign(NS, { COOL, startCool, beep, twoTone, whaleFlash, callout, stable, detect, fire, checkAlerts });

})(typeof window !== 'undefined' ? window : globalThis);

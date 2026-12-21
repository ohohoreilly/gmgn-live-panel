// Settings defaults and validation. Shared by the content scripts and the options page; no side effects.
(function (g) {
  const KEY = 'settings';
  const DEFAULTS = {
    sound: true,          // beeps for level crossings and wallet sales
    notifications: true,  // desktop notifications
    whaleUsd: 100,        // an early or top-10 wallet selling at least this many dollars triggers the whale alert
    pollSec: 12,          // seconds between refreshes
    dailyLossUsd: null,   // off when empty; the panel warns as today's realized loss nears and reaches this many dollars
    coolMin: 20,          // minutes of cooling-off banner after a sell
    thinUsd: 300          // gauge is marked thin below this much buy plus sell volume (or 5% of liquidity, if higher)
  };
  const LIMITS = { whaleUsd: [1, 1000000], pollSec: [8, 60], thinUsd: [50, 100000], coolMin: [1, 240], dailyLossUsd: [1, 10000000] };

  // takes whatever was stored (or nothing) and returns a complete, valid settings object
  function normalize(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const out = { ...DEFAULTS };
    ['sound', 'notifications'].forEach(k => { if (typeof r[k] === 'boolean') out[k] = r[k]; });
    Object.keys(LIMITS).forEach(k => {
      const v = Math.round(Number(r[k]));
      if (r[k] != null && r[k] !== '' && isFinite(v)) out[k] = Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], v));
    });
    return out;
  }

  const api = { KEY, DEFAULTS, LIMITS, normalize };
  g.GMGN_SETTINGS = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

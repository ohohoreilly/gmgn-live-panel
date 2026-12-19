// Loads the pure analysis code in node. util.js creates the shared namespace, analysis.js adds to it.
require('../src/settings.js');
const NS = require('../src/util.js');
require('../src/analysis.js');

const MIN = 60000;
const T0 = 1700000000000;

// candles from [low, high, close] triples, one per minute, ending at T0 + (n - 1) minutes
function candles(rows, vol = 100) {
  return rows.map(([low, high, close], i) => ({ time: T0 + i * MIN, open: close, high, low, close, volume: Array.isArray(vol) ? vol[i] : vol }));
}
// a flat candle at price p
const flat = (p, n) => Array.from({ length: n }, () => [p, p, p]);

module.exports = { NS, MIN, T0, candles, flat };

// Settings page: reads and writes one key in chrome.storage.local. Nothing else.
(() => {
  const SET = window.GMGN_SETTINGS;
  const $ = id => document.getElementById(id);
  const num = ['whaleUsd', 'pollSec', 'thinUsd', 'coolMin', 'dailyLossUsd'], flags = ['sound', 'notifications'];
  let timer;

  function show(s) {
    flags.forEach(k => { $(k).checked = s[k]; });
    num.forEach(k => { $(k).value = s[k]; });
  }
  function flash(text) {
    $('status').textContent = text;
    clearTimeout(timer); timer = setTimeout(() => { $('status').textContent = ''; }, 1500);
  }
  function save() {
    const raw = {};
    flags.forEach(k => { raw[k] = $(k).checked; });
    num.forEach(k => { raw[k] = $(k).value; });
    const s = SET.normalize(raw);
    chrome.storage.local.set({ [SET.KEY]: s }, () => flash('saved'));
    return s;
  }

  chrome.storage.local.get(SET.KEY, o => show(SET.normalize(o && o[SET.KEY])));
  flags.forEach(k => $(k).addEventListener('change', save));
  // numbers are saved when you leave the field, then shown as stored (clamped to the allowed range)
  num.forEach(k => $(k).addEventListener('change', () => show(save())));
  $('reset').addEventListener('click', () => { show(SET.DEFAULTS); save(); });
})();

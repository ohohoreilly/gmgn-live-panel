// Syntax-checks every JavaScript file and parses the manifest. No dependencies.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const skip = new Set(['.git', 'node_modules', 'docs', 'icons']);
const files = [];
(function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    if (skip.has(name)) continue;
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.js')) files.push(p);
  }
})(root);

let failed = false;
for (const f of files) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) { failed = true; console.error(r.stderr); }
}

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
// every script and page the manifest points at has to exist
const refs = [manifest.background && manifest.background.service_worker, manifest.options_ui && manifest.options_ui.page];
for (const cs of manifest.content_scripts || []) refs.push(...(cs.js || []), ...(cs.css || []));
for (const r of refs.filter(Boolean)) {
  if (!fs.existsSync(path.join(root, r))) { failed = true; console.error('manifest points at a missing file: ' + r); }
}

if (failed) process.exit(1);
console.log(`checked ${files.length} js files and manifest.json`);

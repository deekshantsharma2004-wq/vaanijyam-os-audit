/*
 * Vaanijyam Admin OS class-coverage test — plain Node, no dependencies.
 * Run: node ~/workspace/vaanijyam-build/copy/admin/admin-css-coverage.test.js
 *
 * Regression guard for P0-1 (2026-12-09): admin.js emitted ~59 Action
 * Centre classes that admin.css never defined, so the dashboard landing
 * screen rendered unstyled. Every class emitted by admin.js or present
 * in index.html must have a selector in admin.css.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const dir = __dirname;
const js = fs.readFileSync(path.join(dir, 'admin.js'), 'utf8');
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(dir, 'admin.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');

const defined = new Set();
for (const m of css.matchAll(/\.([A-Za-z_-][A-Za-z0-9_-]*)/g)) defined.add(m[1]);

const emitted = new Map(); // class -> first source seen
function add(cls, source) {
  if (/^[A-Za-z_-][A-Za-z0-9_-]*$/.test(cls) && !emitted.has(cls)) {
    emitted.set(cls, source);
  }
}
function addClassAttr(text, source) {
  for (const m of text.matchAll(/class="([^"]*)"/g)) {
    // Cut at the first quote: everything after is JS concatenation, not classes.
    for (const tok of m[1].split("'")[0].split(/\s+/)) {
      // Skip concatenation fragments like `tint-`, `'`, `+`, `(cond`.
      if (tok.endsWith('-')) continue;
      add(tok, source);
    }
  }
}
addClassAttr(js, 'admin.js');
addClassAttr(html, 'index.html');

// classList.add/toggle/remove/contains('x')
for (const m of js.matchAll(/classList\.(?:add|toggle|remove|contains)\('([^']+)'/g)) {
  add(m[1], 'admin.js classList');
}
// Ternary suffixes inside class attributes:
// class="chip' + (current === x ? ' active' : '') + '"
for (const m of js.matchAll(/class="[^"]*'\s*\+\s*\([^)]*\?\s*'\s([a-z][a-z0-9-]*)'/g)) {
  if (!m[1].endsWith('-')) add(m[1], 'admin.js class ternary');
}
// Quoted btn-*/badge-* variants passed as arguments (btn('...', 'btn-gold')).
for (const m of js.matchAll(/'((?:btn|badge)-[a-z-]+)'/g)) add(m[1], 'admin.js variant arg');

// Dynamic prefix families: class="icon-chip tint-' + tint, etc.
// Values are extracted from the call sites / record fields that feed them.
function addFamily(prefix, values, source) {
  for (const v of values) add(prefix + v, source);
}
const tints = new Set(['rose', 'amber', 'purple', 'green']);
for (const m of js.matchAll(/iconChip\('[^']+',\s*'([a-z]+)'\)/g)) tints.add(m[1]);
for (const m of js.matchAll(/tint:\s*'([a-z]+)'/g)) tints.add(m[1]);
addFamily('tint-', tints, 'admin.js tint-*');

const kinds = new Set(['payment', 'new', 'pack', 'return']);
for (const m of js.matchAll(/kind:\s*'([a-z]+)'/g)) kinds.add(m[1]);
addFamily('type-', kinds, 'admin.js type-*');

addFamily('prio-', ['high', 'medium', 'low'], 'admin.js prio-*');

const badgeKinds = new Set(['ok', 'warn', 'bad', 'demo', 'sample']);
for (const m of js.matchAll(/badge\([^)]*,\s*'([a-z]+)'\)/g)) badgeKinds.add(m[1]);
addFamily('badge-', badgeKinds, 'admin.js badge-*');

// Emitted via a variable, not a class attribute literal:
// lifecycleSteps() -> <li class="done|current">, toast -> className 'toast error'.
add('done', 'admin.js lifecycleSteps');
add('current', 'admin.js lifecycleSteps');
add('toast', 'admin.js toast className');
add('error', 'admin.js toast className');

const missing = [...emitted.entries()].filter(([cls]) => !defined.has(cls));
console.log(
  'class coverage: ' + emitted.size + ' emitted, ' + defined.size +
  ' defined in admin.css, ' + missing.length + ' missing'
);
if (missing.length) {
  for (const [cls, source] of missing.sort()) {
    console.error('MISSING .' + cls + '  (emitted by ' + source + ')');
  }
  process.exit(1);
}
console.log('PASS every class emitted by admin.js / index.html exists in admin.css');

// R2 regression guard (2026-12-10): sidebar nav targets must never drop
// below the 24px WCAG 2.5.8 AA minimum at any breakpoint (the short-
// height laptop rule was 23.5px). Every explicit min-height declared
// for a .nav button / .side-link selector must be >= 24px.
const undersized = [];
for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const selector = m[1].trim();
  if (!/\.nav button|\.side-link/.test(selector)) continue;
  const mh = m[2].match(/min-height:\s*([\d.]+)px/);
  if (mh && parseFloat(mh[1]) < 24) undersized.push(selector + ' -> ' + mh[1] + 'px');
}
if (undersized.length) {
  console.error('UNDERSIZED sidebar nav target (<24px AA): ' + undersized.join('; '));
  process.exit(1);
}
console.log('PASS sidebar nav min-height >= 24px at every breakpoint');

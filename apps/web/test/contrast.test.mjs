// Text colours in app/globals.css keep 4.5:1 (WCAG AA for text under 18.66 px bold) on what they sit on.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
const root = css.match(/:root\s*{([^}]*)}/)[1];
const vars = Object.fromEntries([...root.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));

const hex = (c) => (c.startsWith('#') ? c : vars[c] ?? assert.fail(`no --${c} in :root`));
function luminance(color) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex(color).slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const pairs = [
  ['#ffffff', 'cta', 'button labels, the chosen language, story step numbers'],
  ['#ffffff', 'cta-hover', 'button labels on hover'],
  ['brand-dark', 'panel', 'links on cards'],
  ['brand-dark', 'bg', 'links on the page'],
  ['brand-dark', 'brand-tint', 'active nav, notes, orange chips, tab counts'],
  ['green', 'panel', 'OK and check text'],
  ['green', 'green-bg', 'accepted chips, the dispatch banner'],
  ['#ffffff', 'green', 'done story chapters'],
  ['amber', 'amber-bg', 'proposed chips, reasons'],
  ['red', 'red-bg', 'declined chips, errors'],
  ['muted', 'bg', 'secondary text on the page'],
  ['muted', 'panel', 'secondary text on cards'],
  ['muted', 'gray-bg', 'secondary text on grey'],
  ['ink-2', 'gray-bg', 'plain chips'],
  ['blue', 'panel', 'blue text'],
];

for (const [fg, bg, where] of pairs) {
  test(`${fg} on ${bg} (${where})`, () => {
    const r = ratio(fg, bg);
    assert.ok(r >= 4.5, `${fg} on ${bg} is ${r.toFixed(2)}:1, needs 4.5:1`);
  });
}

// White text belongs on --cta: on the bright --brand it is 2.9:1.
test('no rule puts white text on the bright brand orange', () => {
  for (const [, selector, body] of css.matchAll(/([^{}]+){([^{}]*)}/g)) {
    const white = /(^|;)\s*color:\s*(#fff\b|#ffffff\b|white\b)/i.test(body);
    const onBrand = /background(-color)?:\s*(var\(--brand\)|#ff6a00)/i.test(body);
    assert.ok(!(white && onBrand), `white on --brand in ${selector.trim()}`);
  }
});

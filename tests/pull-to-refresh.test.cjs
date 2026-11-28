const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('mobile web keeps browser-native pull-to-refresh enabled and cache-versioned', () => {
  const css = read('stitch-mobile.css');
  const html = read('index.html');
  const worker = read('sw.js');

  assert.match(css, /overscroll-behavior-y:\s*auto/);
  assert.doesNotMatch(css, /overscroll-behavior-y:\s*(?:none|contain)/);
  assert.match(html, /stitch-mobile\.css\?v=22/);
  assert.match(worker, /stitch-mobile\.css\?v=22/);
});

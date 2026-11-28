const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const today = fs.readFileSync(path.join(root, 'stitch-today.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');

test('late Stitch surface is hydrated again from the validated app state', () => {
  assert.match(app, /weatherhannun:stitch-ready[\s\S]*?if\(STATE\.weather\)renderAll\(\)/);
  assert.match(app, /window\.__weatherhannunLatestData=detail/);
  assert.match(today, /window\.__weatherhannunLatestData[\s\S]*?render\(latest\)/);
});

test('prototype hourly sample values are removed before first forecast render', () => {
  assert.match(today, /nodes\.track\?\.replaceChildren\(\)/);
  assert.match(today, /실제 시간별 예보를 불러오는 중/);
});

test('startup screen waits for forecast outcome, app styles and deployed versions', () => {
  assert.match(html, /addEventListener\('weatherhannun:data',\(\)=>f\(\),\{once:true\}\)/);
  assert.match(html, /weatherhannun:forecast-result/);
  assert.match(html, /link\[data-hannun-style\]/);
  assert.match(html, /setTimeout\(\(\)=>f\(true\),15000\)/);
  assert.match(html, /app\.js\?v=61/);
  assert.match(html, /stitch-today\.js\?v=48/);
  assert.match(sw, /app\.js\?v=61/);
  assert.match(sw, /stitch-today\.js\?v=48/);
});

test('failed first forecast replaces indefinite loading copy with a retryable error state', () => {
  assert.match(today, /weatherhannun:forecast-result/);
  assert.match(today, /시간별 예보를 불러오지 못했습니다/);
  assert.match(today, /새로고침하면 다시 조회합니다/);
});

test('first install renders a recent provider fallback with an explicit stale state', () => {
  assert.match(app, /MAX_PROVIDER_FALLBACK_AGE_MS = 24 \* 60 \* 60 \* 1000/);
  assert.match(app, /usableFallback=stale&&options\?\.allowStale/);
  assert.match(app, /fetchUnifiedWeather\(loc,restoredCache\?6500:12000,\{allowStale:true\}\)/);
  assert.match(app, /STATE\.dataStatus=result\.fallback\?"fallback":"live"/);
  assert.match(app, /STATE\.dataStatus==="fallback"\?"저장 예보 "/);
});

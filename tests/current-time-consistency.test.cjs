const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

test('공통 API의 최근 stale 예보는 최초 화면에서도 오래된 자료임을 표시해 사용한다',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
  assert.match(source,/MAX_SAVED_FORECAST_AGE_MS = 60 \* 60 \* 1000/);
  assert.match(source,/var stale=canonical\.stale===true\|\|canonical\.cache\?\.fallback===true/);
  assert.match(source,/MAX_PROVIDER_FALLBACK_AGE_MS = 24 \* 60 \* 60 \* 1000/);
  assert.match(source,/usableFallback=stale&&options\?\.allowStale/);
  assert.match(source,/fetchUnifiedWeather\(loc,restoredCache\?6500:12000,\{allowStale:true\}\)/);
  assert.match(source,/if\(!freshForecastTimestamp\(cache\.at\)\)return false/);
  assert.match(source,/fetchedAt:fetchedAt/);
  assert.match(source,/STATE\.fetchedAt=result\.fetchedAt\|\|new Date\(\)\.toISOString\(\)/);
});

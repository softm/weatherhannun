import {test, expect} from '@playwright/test';
import fs from 'node:fs';
const forecast=JSON.parse(fs.readFileSync(new URL('../fixtures/mobile-weather.json',import.meta.url)));
function canonical(data){
 const rows=(block,keys)=>block.time.map((time,index)=>Object.fromEntries([['time',time],...keys.map(([to,from])=>[to,block[from]?.[index]??null])]));
 return {contractVersion:'weatherhannun.v2',location:{name:'서울',lat:37.5665,lon:126.978,timezone:'Asia/Seoul'},current:{time:data.current.time,temperature:data.current.temperature_2m,humidity:data.current.relative_humidity_2m,apparentTemperature:data.current.apparent_temperature,isDay:data.current.is_day,precipitation:data.current.precipitation,conditionCode:data.current.weather_code,windSpeed:data.current.wind_speed_10m,windDirection:data.current.wind_direction_10m},hourly:rows(data.hourly,[['temperature','temperature_2m'],['precipitationProbability','precipitation_probability'],['precipitation','precipitation'],['conditionCode','weather_code'],['windSpeed','wind_speed_10m'],['windGust','wind_gusts_10m'],['humidity','relative_humidity_2m'],['uvIndex','uv_index'],['isDay','is_day']]),daily:rows(data.daily,[['conditionCode','weather_code'],['temperatureMax','temperature_2m_max'],['temperatureMin','temperature_2m_min'],['precipitation','precipitation_sum'],['precipitationProbability','precipitation_probability_max'],['sunrise','sunrise'],['sunset','sunset'],['uvIndexMax','uv_index_max']]).map(row=>({...row,date:row.time.slice(0,10)})),airQuality:{measuredAt:data.current.time,pm10:28,pm25:16,khai:54},source:{provider:'kma',attribution:'기상청',fetchedAt:new Date(data.current.time+'+09:00').toISOString()}};
}
async function start(page,missing=false,wet=false){
 await page.clock.setFixedTime(new Date(forecast.current.time+'+09:00'));
 await page.route('**/weatherApi?**',r=>{const data=structuredClone(forecast);if(wet)data.hourly.precipitation=data.hourly.time.map(()=>1);if(missing)for(const key of ['temperature_2m','precipitation_probability','precipitation','wind_speed_10m','wind_gusts_10m'])data.hourly[key]=data.hourly.time.map(()=>null);return r.fulfill({json:canonical(data)});});
 await page.addInitScript(()=>{localStorage.setItem('weatherhannun_geo_intro_v1','done');sessionStorage.setItem('weatherhannun:startup-briefing:session:v1','shown');localStorage.setItem('weatherhannun_location',JSON.stringify({name:'서울',lat:37.5665,lon:126.978,source:'manual'}));});
 await page.goto('/');
 await expect(page.locator('#stitch-live-dashboard [data-official-temp]')).not.toHaveText('--');
 await expect(page.locator('.explorer-hour')).toHaveCount(24);
}
async function view(page,name){if(!await page.locator(`button[data-view="${name}"]:visible`).count())await page.locator('#headerMenuButton').click();await page.locator(`button[data-view="${name}"]:visible`).first().click();await expect(page.locator('#view-'+name)).toHaveClass(/active/);}
for(const width of [320,360,375,390,430,768,1280])test(`responsive ${width}px: all primary views`,async({page},info)=>{
 await page.setViewportSize({width,height:900});await start(page);
 for(const name of ['today','hourly','weekly','activity','map']){
  await view(page,name);
  await expect(page.locator('#toast')).toBeHidden({timeout:10000});await expect(page.locator('.action-progress')).toBeHidden({timeout:10000});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath(`${name}-${width}.png`),fullPage:true});
  if(width<768){const box=await page.locator('.mobile-nav').boundingBox();expect(box.height).toBeGreaterThanOrEqual(44);}
 }
 await view(page,'hourly');
 await page.evaluate(()=>document.documentElement.dataset.weatherTheme='dark');
 expect(await page.locator('.explorer-hour').first().evaluate(e=>e.clientWidth)).toBeGreaterThan(70);
 await page.screenshot({path:info.outputPath(`dark-hourly-${width}.png`),fullPage:true});
});
test('timeline, chart, keyboard, ranges, details and weekly selection',async({page})=>{
 const errors=[];page.on('pageerror',e=>errors.push(e.message));await start(page);
 await page.locator('#stitchHourlyTrack button').nth(2).click();
 await expect(page.locator('#view-hourly')).toHaveClass(/active/);
 await expect(page.locator('[data-explorer-hour="2"]')).toHaveAttribute('aria-pressed','true');
 await page.locator('[data-explorer-hour="2"]').press('ArrowRight');
 await expect(page.locator('[data-explorer-hour="3"]')).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('#hourlySelectedLine')).toHaveAttribute('x1','280');
 await page.locator('rect[data-chart-hour="1"]').click();
 await expect(page.locator('[data-explorer-hour="1"]')).toHaveAttribute('aria-pressed','true');
 await page.locator('#hourlyExtra summary').click();await expect(page.locator('.selected-hour-extra')).toBeVisible();
 await page.locator('[data-rain-period="48"]').click();await expect(page.locator('.explorer-hour')).toHaveCount(48);
 await page.locator('[data-rain-period="168"]').click();expect(await page.locator('.explorer-hour').count()).toBeGreaterThan(48);
 await page.locator('#hourlyAll summary').click();await expect(page.locator('#hourlyAllRows tr')).toHaveCount(await page.locator('.explorer-hour').count());
 await page.locator('[data-table-hour="30"]').click();await expect(page.locator('[data-explorer-hour="30"]')).toHaveAttribute('aria-pressed','true');
 expect(await page.locator('#hourlyScroll').evaluate(e=>e.scrollLeft)).toBeGreaterThan(0);
 await page.locator('#hourlyNow').click();await expect(page.locator('[data-explorer-hour="0"]')).toHaveAttribute('aria-pressed','true');
 await view(page,'weekly');await page.locator('[data-week-index="1"]').click();await expect(page.locator('[data-week-index="1"]')).toHaveAttribute('aria-expanded','true');
 await expect(page.locator('.week-row-detail').nth(1)).toBeVisible();
 expect(errors).toEqual([]);
});
test('missing metrics never become zero or a continuous chart',async({page})=>{
 await start(page,true);await view(page,'hourly');
 await expect(page.locator('.hour-temp').first()).toHaveText('--');await expect(page.locator('.hour-rain').first()).toHaveText('--');
 await expect(page.locator('#hourlyChart')).toContainText('기온 정보 없음');await page.locator('#hourlyExtra summary').click();
 await expect(page.locator('.selected-hour-extra dd').first()).toHaveText('--');
});
test('custom date controls appear only below the period tabs when selected',async({page})=>{
 await start(page);await view(page,'hourly');
 const picker=page.locator('.hourly-date-picker');
 await expect(picker).toBeHidden();
 await page.locator('[data-rain-period="custom"]').click();
 await expect(picker).toBeVisible();
 const pickerBox=await picker.boundingBox(),tabsBox=await page.locator('.rain-tabs').boundingBox();
 expect(pickerBox.y).toBeGreaterThanOrEqual(tabsBox.y+tabsBox.height);
 await expect(page.getByText('세부정보',{exact:true})).toHaveCount(0);
 await page.locator('[data-rain-period="24"]').click();
 await expect(picker).toBeHidden();
});
test('visible narrator, 10/30-second modes, saved region and temporary map selection',async({page})=>{
 await start(page);await expect(page.locator('.rain-decision-card')).toBeHidden();const short=await page.locator('.stitch-caster-briefing').textContent();
 await page.locator('[data-brief-mode="detail"]').click();await expect(page.locator('[data-brief-mode="detail"]')).toHaveAttribute('aria-pressed','true');
 expect((await page.locator('.stitch-caster-briefing').textContent()).length).toBeGreaterThan(short.length);
 // Stub the browser's device speech engine (not the discontinued Google Cloud TTS).
 await page.evaluate(()=>{window.speechSynthesis.cancel=()=>{};window.speechSynthesis.speak=utterance=>{window.testSpoken=utterance.text;};});
 const cloudSpeechRequests=[];page.on('request',request=>{if(request.url().includes('weatherBriefingTts'))cloudSpeechRequests.push(request.url());});
 await page.locator('[data-stitch-brief-play]').click();expect(await page.evaluate(()=>window.testSpoken)).toContain('서울');
 expect(cloudSpeechRequests).toEqual([]);
 await page.locator('[data-location-save-current]').click();
 const saved=await page.evaluate(()=>localStorage.getItem('weatherhannun_location'));
 await view(page,'map');await page.locator('[data-national-city="1"]').click();
 await expect(page.locator('#view-today')).toHaveClass(/active/);
 expect(await page.evaluate(()=>localStorage.getItem('weatherhannun_location'))).toBe(saved);
 await page.locator('[data-location-manage]').click();await page.locator('[data-location-select]').first().click();
 await expect(page.locator('.header-current-button strong')).toHaveText('서울');
});

test('address search, GPS, refresh loading, custom dates and details links',async({page,context})=>{
 await context.grantPermissions(['geolocation']);await context.setGeolocation({latitude:37.5665,longitude:126.978});await start(page);
 await page.locator('[data-location-manage]').click();
 await expect(page.locator('#dialogClose')).toBeFocused();
 await expect(page.locator('#locationSearch')).not.toBeFocused();
 await page.locator('#locationSearch').fill('옥길동');
 await expect(page.locator('[data-region-choice]').first()).toBeVisible();await page.locator('[data-region-choice]').first().click();
 await expect(page.locator('.header-current-button strong')).toContainText('옥길');
 await page.locator('#dialogClose').click();await page.locator('[data-geo-quick]').click();await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('weatherhannun_location')).source)).toBe('gps');
 await page.route('**/weatherApi?**',async r=>{await new Promise(resolve=>setTimeout(resolve,1000));await r.fulfill({status:503,body:'{}'});});
 await page.locator('#headerMenuButton').click();await page.locator('#refreshButton').click();await expect(page.locator('#refreshButton')).toBeDisabled();await expect(page.locator('#refreshButton')).toBeEnabled({timeout:20000});
 await view(page,'hourly');
 await expect(page.locator('.hourly-date-picker')).toBeHidden();
 await page.locator('[data-rain-period="custom"]').click();const day=await page.locator('#rainDateStart').inputValue();await page.locator('#rainDateEnd').fill(day);await page.locator('#applyRainDates').click();
 await expect(page.locator('.hourly-date-picker')).toBeVisible();
 expect(await page.locator('.explorer-hour').count()).toBeLessThanOrEqual(24);
 await view(page,'today');await page.locator('.stitch-week-row').nth(1).click();await expect(page.locator('[data-week-index="1"]')).toHaveAttribute('aria-expanded','true');
 await view(page,'today');await page.locator('.air-quality-glance').click();await expect(page.locator('#view-air')).toHaveClass(/active/);
});
test('active official warning stays exposed with original source link',async({page})=>{
 await page.route('**/data/official/latest.json?**',r=>r.fulfill({json:{schemaVersion:1,status:'ready',generatedAt:new Date(forecast.current.time+'+09:00').toISOString(),rights:[{verified:true}],kma:{observations:{current:[],previous:[]},warnings:[{upperRegionName:'서울특별시',regionName:'서울',warningCode:'RAIN'}]},airKorea:{measurements:[]}}}));
 await start(page);const warning=page.locator('#stitch-live-dashboard .official-glance-line');
 await expect(warning).toHaveAttribute('data-warning-state','local');await expect(warning).toBeVisible();
 expect(await warning.evaluate(e=>e.parentElement.classList.contains('stitch-dashboard-hero'))).toBe(true);
 await expect(warning.locator('a')).toHaveAttribute('href',/weather\.go\.kr/);
});
test('mobile reading contrast, touch targets and navigation clearance',async({page})=>{
 await start(page);
 const contrast=await page.locator('.quick-badge').first().evaluate(e=>{const c=getComputedStyle(e);const lum=s=>{const rgb=s.match(/[\d.]+/g).slice(0,3).map(Number).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};const a=lum(c.color),b=lum(c.backgroundColor);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);});
 expect(contrast).toBeGreaterThanOrEqual(4.5);
 for(const selector of ['[data-stitch-brief-play]','.mobile-nav button'])expect((await page.locator(selector).first().boundingBox()).height).toBeGreaterThanOrEqual(44);
 for(const mode of ['short','detail'])expect((await page.locator('[data-brief-mode="'+mode+'"]').boundingBox()).height).toBe(36);
 await view(page,'hourly');await page.locator('.hourly-alert').scrollIntoViewIfNeeded();const box=await page.locator('.hourly-alert').boundingBox(),nav=await page.locator('.mobile-nav').boundingBox();expect(box.y+box.height).toBeLessThanOrEqual(nav.y);
});

test('rain card appears only when rain needs attention and still opens hourly details',async({page})=>{
 await start(page,false,true);await expect(page.locator('.rain-decision-card')).toBeVisible();
 await page.locator('.rain-decision-link').click();await expect(page.locator('#view-hourly')).toHaveClass(/active/);
});

test('briefing includes alerts and persists all notification styles',async({page},info)=>{
 await start(page);
 await page.evaluate(()=>document.querySelector('[data-view="notifications"]').click());
 await expect(page.locator('#view-briefing')).toHaveClass(/active/);
 await expect(page.locator('#watchSettings')).toBeVisible();
 await expect(page.locator('#view-notifications')).toHaveCount(0);
 for(const mode of ['hub','headsup','standard']){
  await page.locator(`[name=notificationMode][value=${mode}]`).check();
  await page.locator('#saveWatch').click();
  await page.reload();
  await page.evaluate(()=>document.querySelector('[data-view="notifications"]').click());
  await expect(page.locator(`[name=notificationMode][value=${mode}]`)).toBeChecked();
 }
 for(const width of [320,360,375,390,430,768,1280]){
  await page.setViewportSize({width,height:900});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath(`briefing-alerts-${width}.png`),fullPage:true});
 }
});

test('Cloudflare account avatar remains inside the header at desktop and mobile widths',async({page})=>{
  for(const width of [390,1280]){
    await page.setViewportSize({width,height:900});
    await start(page);
    const account=page.locator('softm-site-account[data-site="weatherhannun"]');
    await expect(account).toBeVisible({timeout:15000});
    const slot=page.locator('#siteAccountSlot');
    const header=page.locator('.topbar');
    await expect(slot).toContainText('');
    const box=await account.boundingBox(),parent=await slot.boundingBox(),bar=await header.boundingBox();
    expect(box).not.toBeNull();
    expect(parent).not.toBeNull();
    expect(bar).not.toBeNull();
    expect(box.x).toBeGreaterThanOrEqual(parent.x-2);
    expect(box.x+box.width).toBeLessThanOrEqual(parent.x+parent.width+2);
    expect(box.y).toBeGreaterThanOrEqual(bar.y-2);
    expect(box.y+box.height).toBeLessThanOrEqual(bar.y+bar.height+2);
    await expect(account).toHaveAttribute('data-auth-state',/checking|guest|authenticated/);
  }
});


test('national map date and morning/afternoon tabs show KMA ISO +09:00 forecasts',async({page})=>{
 await start(page);
 await page.route('**/weatherApi?**',route=>{
  const data=structuredClone(forecast);
  data.hourly.time=data.hourly.time.slice(0,120).map(time=>time+':00+09:00');
  return route.fulfill({json:canonical(data)});
 });
 await view(page,'map');
 const city=page.locator('#nationalPins [data-national-city="1"] b');
 await expect(city).not.toHaveText('--',{timeout:30000});
 await expect(page.locator('[data-national-date="2026-11-07"]')).toBeDisabled({timeout:30000});
 await page.locator('[data-national-date="2026-11-04"]').click();
 await page.locator('[data-national-period="morning"]').click();
 await expect(city).toHaveText('9.2°');
 await page.locator('[data-national-period="afternoon"]').click();
 await expect(city).toHaveText('16.8°');
 await expect(page.locator('#nationalTime')).toContainText('오후 3시');
 await expect(page.locator('[data-national-period="current"]')).toBeDisabled();
});

test('national map keeps last-good stale values visible while refresh is pending',async({page})=>{
 await start(page);
 await page.unroute('**/weatherApi?**');
 await page.route('**/weatherApi?**',route=>{
  const response=canonical(structuredClone(forecast));
  response.stale=true;
  response.cache={hit:true,fallback:true,refreshQueued:true};
  return route.fulfill({headers:{'Cache-Control':'no-store'},json:response});
 });
 await view(page,'map');
 await expect(page.locator('#nationalTime')).toContainText('17곳 갱신 중',{timeout:30000});
 expect(await page.locator('#nationalPins [data-national-city] b').allTextContents()).not.toContain('--');
});


test('expired local forecast is hidden when common API is unavailable',async({page})=>{
 const now=new Date(forecast.current.time+'+09:00');
 await page.clock.setFixedTime(now);
 const savedAt=new Date(now.getTime()-2*60*60*1000).toISOString();
 await page.addInitScript(({saved,weather})=>{
  localStorage.setItem('weatherhannun_geo_intro_v1','done');
  localStorage.setItem('weatherhannun_location',JSON.stringify({name:'서울',lat:37.5665,lon:126.978,source:'manual'}));
  localStorage.setItem('weatherhannun_last',JSON.stringify({loc:{name:'서울',lat:37.5665,lon:126.978,source:'manual'},at:saved,weather,air:null}));
 },{saved:savedAt,weather:forecast});
 await page.route('**/weatherApi?**',route=>route.fulfill({status:503,json:{error:'weather_provider_unavailable'}}));
 await page.goto('/');
 await expect(page.locator('#updatedBadge')).toHaveText('데이터 연결 오류',{timeout:15000});
 await expect(page.locator('#currentTemp')).toHaveText('--');
 await expect(page.locator('#dataFooterStatus')).toHaveText('예보 연결 실패');
});

test('recent stale server cache is explicitly labelled, never live current weather',async({page})=>{
 const now=new Date(forecast.current.time+'+09:00');
 await page.clock.setFixedTime(now);
 await page.addInitScript(()=>{
  localStorage.setItem('weatherhannun_geo_intro_v1','done');
  localStorage.setItem('weatherhannun_location',JSON.stringify({name:'서울',lat:37.5665,lon:126.978,source:'manual'}));
 });
 await page.route('**/weatherApi?**',route=>{
  const response=canonical(structuredClone(forecast));
  response.stale=true;
  response.cache={hit:true,fallback:true};
  response.source.fetchedAt=new Date(now.getTime()-2*60*60*1000).toISOString();
  return route.fulfill({json:response});
 });
 await page.goto('/');
 await expect(page.locator('#updatedBadge')).toHaveText(/^저장 예보/,{timeout:15000});
 await expect(page.locator('#currentTemp')).not.toHaveText('--');
 await expect(page.locator('#dataFooterStatus')).toContainText('저장 예보');
});

test('four-day-old stale server cache is rejected rather than shown as weather',async({page})=>{
 const now=new Date(forecast.current.time+'+09:00');
 await page.clock.setFixedTime(now);
 await page.addInitScript(()=>{
  localStorage.setItem('weatherhannun_geo_intro_v1','done');
  localStorage.setItem('weatherhannun_location',JSON.stringify({name:'서울',lat:37.5665,lon:126.978,source:'manual'}));
 });
 await page.route('**/weatherApi?**',route=>{
  const response=canonical(structuredClone(forecast));
  response.stale=true;
  response.cache={hit:true,fallback:true};
  response.source.fetchedAt=new Date(now.getTime()-4*24*60*60*1000).toISOString();
  return route.fulfill({json:response});
 });
 await page.goto('/');
 await expect(page.locator('#updatedBadge')).toHaveText('데이터 연결 오류',{timeout:15000});
 await expect(page.locator('#currentTemp')).toHaveText('--');
 await expect(page.locator('#dataFooterStatus')).toHaveText('예보 연결 실패');
});

test('fresh provider forecast is still shown and keeps real fetch timestamp',async({page})=>{
 await start(page);
 await expect(page.locator('#currentTemp')).not.toHaveText('--');
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('weatherhannun_last')));
 expect(saved.at).toBe(new Date(forecast.current.time+'+09:00').toISOString());
});

test('desktop quick nav: seven direct views, sticky header, shared selection and mobile boundary',async({page},info)=>{
  await page.setViewportSize({width:1280,height:900});
  await start(page);
  const nav=page.locator('.desktop-quick-nav'), header=page.locator('.topbar');
  const keys=['today','briefing','hourly','weekly','activity','map','compare'];
  await expect(nav).toBeVisible();
  await expect(nav.locator('button')).toHaveCount(7);
  await expect(page.locator('.mobile-nav')).toBeHidden();
  for(const key of keys){
    await nav.locator('[data-view="'+key+'"]').click();
    await expect(page.locator('#view-'+key)).toHaveClass(/active/);
    await expect(nav.locator('[data-view="'+key+'"]')).toHaveAttribute('aria-current','page');
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    await expect(page.locator('.header-menu-nav [data-view="'+key+'"]')).toHaveAttribute('aria-current','page');
    await expect(page.locator('#headerMenuDrawer')).toHaveAttribute('aria-hidden','true');
  }
  await nav.locator('[data-view="today"]').click();
  await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
  await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBeGreaterThan(0);
  expect(Math.abs((await header.boundingBox()).y)).toBeLessThanOrEqual(1);
  const n=await nav.boundingBox();expect(n.y).toBeGreaterThanOrEqual(0);
  await page.screenshot({path:info.outputPath('pc-sticky-navigation.png')});
  await nav.locator('[data-view="hourly"]').focus();
  await nav.locator('[data-view="hourly"]').press('Enter');
  await expect(page.locator('#view-hourly')).toHaveClass(/active/);
  for(const width of [768,711]){
    await page.setViewportSize({width,height:900});
    await expect(nav).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
    for(const b of await nav.locator('button').all()){
      const box=await b.boundingBox();expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(width+1);
    }
  }
  await page.setViewportSize({width:710,height:844});
  await expect(nav).toBeHidden();
  await expect(page.locator('.mobile-nav')).toBeVisible();
  await expect(page.locator('.mobile-nav [data-view="hourly"]')).toHaveAttribute('aria-current','page');
  await page.locator('.mobile-nav [data-view="weekly"]').click();
  await page.setViewportSize({width:1280,height:900});
  await expect(nav.locator('[data-view="weekly"]')).toHaveAttribute('aria-current','page');
  await page.evaluate(()=>document.documentElement.dataset.weatherTheme='dark');
  await expect(nav).toBeVisible();
  await page.screenshot({path:info.outputPath('pc-dark-navigation.png')});
  await page.evaluate(()=>document.documentElement.dataset.nativeInsets='true');
  await expect(nav).toBeHidden();
  await expect(page.locator('#headerMenuButton')).toBeVisible();
});

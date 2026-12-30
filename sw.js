"use strict";
const CACHE="weatherhannun-shell-v117-desktop-nav-controls049-fit047-menu051-location055-region056-auto057-filter064";
const BASE=self.registration.scope;
const SHELL=['./required-filter-0.4.64.js',
  "./shell-update-0.4.57.js",
  "./region-fallback-0.4.56.js",
  "./explore-0.4.47.js",
  "./link-actions-0.4.46.js",
  "./hourly-explorer-core.js?v=2","./hourly-explorer.js?v=3","./mobile-experience.css?v=5",
  "./national-weather-core.js?v=2",
  "./activity-interests-core.js?v=1",
  "./","./index.html","./styles.css","./header-menu.css?v=2","./header-menu.js?v=2","./clean-weather.css?v=5","./action-progress.css?v=40","./action-progress.js?v=40","./day-flow.css?v=7","./day-flow-core.js?v=4","./day-flow-ui.js?v=8","./national-map.css?v=44","./startup-briefing.css?v=46","./startup-briefing-core.js?v=46","./startup-briefing.js?v=46","./stitch-theme.css?v=18","./stitch-mobile.css?v=22",
  "./settings.css?v=38","./screen-weather-settings.css?v=34","./screen-weather-settings.js?v=42","./account-header.js?v=9",
  "./agriculture-planner.css?v=34","./agriculture-planner-core.js?v=34","./agriculture-planner.js?v=35",
  "./weather-icons.css?v=17","./weather-icons.js?v=17","./stitch-layout.js?v=18",
  "./stitch-today.template.html?v=43","./stitch-today.js?v=48","./stitch-today.css?v=25",
  "./stitch-today.utilities.css","./rain-decision-core.js?v=32","./rain-decision-ui.js?v=25",
  "./rain-decision.css?v=22","./outfit-decision-core.js?v=31","./outfit-decision-ui.js?v=26",
  "./outfit-decision.css?v=24","./daily-delta-core.js?v=27","./daily-delta-ui.js?v=29",
  "./location-compare-core.js?v=34","./location-compare-ui.js?v=34","./location-compare.css?v=30",
  "./weather-provider-core.js?v=43","./monetization-core.js?v=32","./monetization-settings.js?v=34","./plus-personalization-core.js?v=34","./plus-personalization.js?v=35","./product-metrics-core.js?v=33","./product-metrics.js?v=33","./activity-decision-core.js?v=28","./official-data-core.js?v=41","./official-data.css?v=40","./official-data-ui.js?v=44","./data/official/latest.json",
  "./assets/stitch/today-presenter.jpg","./assets/stitch/sun.svg",
  "./assets/stitch/partly-cloudy.svg","./assets/stitch/storm.svg","./assets/stitch/snow.svg",
  "./assets/stitch/rain.svg","./assets/stitch/wind.svg","./assets/stitch/humidity.svg",
  "./assets/brand/weatherhannun-32.png?v=18","./assets/brand/weatherhannun-180.png?v=18",
  "./assets/brand/weatherhannun-192.png?v=18","./assets/brand/weatherhannun-512.png?v=18",
  "./data/korea-regions-202602.json","./region-search-core.js?v=16","./region-search-ui.js?v=19",
  "./region-search.css?v=18","./location-core.js?v=18","./reverse-geocode.js","./location-manager.js?v=25","./personal-sync.js?v=3",
  "./location-manager.css?v=24","./briefing-core.js?v=33","./briefing-highlights.js?v=20","./briefing-ui.js?v=22",
  "./briefing-ui.css?v=23","./briefing-hub.css?v=3","./briefing-hub-core.js?v=1","./briefing-hub.js?v=2","./briefing-highlights.css?v=20","./app.js?v=62","./alert-rules-core.js?v=34",
  "./forecast-insights.js?v=41","./forecast-insights.css?v=27","./manifest.webmanifest?v=18",
  "./dialog-inspired-theme.css?v=1","./icon.svg?v=18","./data-status.html","./official-rights.html"
].map(x=>new URL(x,BASE).href);
async function warmShell(){
  const cache=await caches.open(CACHE);
  await Promise.all(SHELL.map(async url=>{
    const response=await fetch(url,{cache:"reload"});
    if(!response.ok)throw new Error("shell asset "+response.status+": "+url);
    await cache.put(url,response);
  }));
}
self.addEventListener("install",event=>{event.waitUntil(warmShell().then(()=>self.skipWaiting()));});
self.addEventListener("activate",event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('weatherhannun-shell-')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()));});
self.addEventListener("fetch",event=>{
  const req=event.request;
  if(req.method!=="GET"||new URL(req.url).origin!==self.location.origin)return;
  if(req.mode==="navigate"){
    event.respondWith(fetch(req,{cache:"no-store"}).catch(()=>caches.match(new URL("./index.html",BASE).href)));return;
  }
  if(SHELL.includes(req.url)){
    event.respondWith(fetch(req,{cache:"no-store"}).then(response=>{
      if(response.ok){const copy=response.clone();event.waitUntil(caches.open(CACHE).then(cache=>cache.put(req,copy)).catch(()=>{}));}
      return response;
    }).catch(()=>caches.match(req)));return;
  }
});

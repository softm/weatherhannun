import {coordinates, dfsGrid, isSouthKorea, roundedLocationKey} from "../../weather-api/core.mjs";
import {collectKma, collectMetNorway, collectAirKorea} from "../../weather-api/providers.mjs";
import {forecastFreshness, requireFreshForecast} from "./forecast-freshness.mjs";
import {serveKvWeather} from "./kv-backend.mjs";
import {getOfficialWarnings, officialWarningsConfigured, refreshOfficialWarnings, warningCacheFreshness} from "./official-warnings.mjs";

const ttlMs = {KR: 600000, GLOBAL: 1800000};
// Keep the cron within a conservative external-call budget: at most 6 locations,
// each with up to 3 KMA and 2 AirKorea calls, plus the warning refresh.
const scheduledRefreshLimit = 6;
const scheduledRefreshConcurrency = 3;
const activeWindowMs = 7200000;
// Keep the exact existing representative health keys; never register new locations
// just to satisfy health. Existing probe caches share the same six-slot budget.
const forecastProbes = [["domestic","/weatherApi?lat=37.5665&lon=126.978"],["global","/weatherApi?lat=51.5074&lon=-0.1278"]];
const probeKeys = forecastProbes.map(([,path])=>parseLocation(new URL(path,"https://weather.softm.net")).key);
// The priority condition is intentionally based on cache age, not last attempt.
// last_synced_at_ms still rotates failures and provides a per-location lease.
export function scheduledSelectionSql() {return `WITH candidates AS (
  SELECT l.id,l.lat,l.lon,l.name,l.station_name,l.country,l.last_active_at_ms,l.last_synced_at_ms,
    CASE WHEN c.id IS NOT NULL AND (
      (l.id=? AND c.fetched_at_ms<=?) OR (l.id=? AND c.fetched_at_ms<=?)
    ) THEN 1 ELSE 0 END AS probe_due
  FROM weather_locations l LEFT JOIN weather_cache c ON c.id=l.id
  WHERE (l.country='GLOBAL' OR (l.country='KR' AND ?=1)) AND l.last_synced_at_ms < ?
)
SELECT id,lat,lon,name,station_name,country,probe_due FROM candidates
WHERE last_active_at_ms>=? OR probe_due=1
ORDER BY probe_due DESC,last_synced_at_ms ASC,id ASC LIMIT ?`;}
export function scheduledSelectionParams(now,kmaConfigured) {
  return [probeKeys[0],now-ttlMs.KR,probeKeys[1],now-ttlMs.GLOBAL,kmaConfigured?1:0,
    now-120000,now-activeWindowMs,scheduledRefreshLimit];
}
const allowed = (origin, env) => !origin || ["https://weather.softm.net", "https://softm.github.io", "http://localhost:8080", "http://127.0.0.1:8080", ...String(env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim())].includes(origin);
function reply(value, status, origin, env, cacheControl = "no-store") {
  const headers = {"Content-Type": "application/json; charset=utf-8", "Cache-Control": cacheControl, "Vary": "Origin", "X-Content-Type-Options": "nosniff"};
  if (origin && allowed(origin, env)) headers["Access-Control-Allow-Origin"] = origin;
  return new Response(JSON.stringify(value), {status, headers});
}
async function rateLimitResponse(request, env, origin) {
  const clientIp = request.headers.get("CF-Connecting-IP");
  if (!clientIp || !env.CLIENT_RATE_LIMITER) return null;
  try {
    const decision = await env.CLIENT_RATE_LIMITER.limit({key: clientIp});
    return decision.success ? null : reply({error: "rate_limited"}, 429, origin, env);
  } catch (error) {
    console.error("rate_limit_unavailable", String(error?.message || error));
    return reply({error: "rate_limit_unavailable"}, 503, origin, env);
  }
}
export function parseLocation(url) {
  const location = {...coordinates(Object.fromEntries(url.searchParams)),
    name: String(url.searchParams.get("name") || "선택 지역").slice(0, 80),
    stationName: String(url.searchParams.get("stationName") || "").slice(0, 80)};
  const kr = isSouthKorea(location);
  const grid = kr ? dfsGrid(location.lat, location.lon) : null;
  return {location, country: kr ? "KR" : "GLOBAL",
    key: kr ? "kr_" + grid.nx + "_" + grid.ny : "global_" + roundedLocationKey(location)};
}
async function collect(entry, env, scheduled=false) {
  const options = {attempts: scheduled ? 1 : 2, timeoutMs: scheduled ? 7000 : 5000};
  const airTask = entry.country==="KR" && env.AIRKOREA_API_KEY && env.AIRKOREA_API_KEY!=="UNCONFIGURED"
    ? collectAirKorea(entry.location,env.AIRKOREA_API_KEY,{attempts:1,timeoutMs:4000}).catch(e=>{
      console.warn("airkorea_unavailable",String(e?.message||e));return null;
    }) : Promise.resolve(null);
  const payload = entry.country === "KR"
    ? await collectKma(entry.location, env.KMA_API_KEY, options)
    : await collectMetNorway(entry.location, options);
  const air=await airTask;
  if(air)payload.airQuality=air;
  return requireFreshForecast(payload,entry.country);
}
async function markActive(env, entry, now, lastActive) {
  if (now - Number(lastActive || 0) < 3600000) return;
  await env.DB.prepare("INSERT INTO weather_locations (id,lat,lon,name,station_name,country,last_active_at_ms,last_synced_at_ms) VALUES (?,?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET last_active_at_ms=excluded.last_active_at_ms, name=excluded.name, station_name=excluded.station_name WHERE weather_locations.last_active_at_ms < ?")
    .bind(entry.key, entry.location.lat, entry.location.lon, entry.location.name, entry.location.stationName,
      entry.country, now, now - 3600000).run();
}
async function save(env, entry, payload, at) {
  requireFreshForecast(payload,entry.country,at);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO weather_cache (id,country,payload,fetched_at_ms) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,fetched_at_ms=excluded.fetched_at_ms,country=excluded.country WHERE excluded.fetched_at_ms >= weather_cache.fetched_at_ms AND (CASE WHEN json_valid(weather_cache.payload) THEN (julianday(json_extract(weather_cache.payload,'$.source.issuedAt')) IS NULL OR julianday(json_extract(excluded.payload,'$.source.issuedAt')) >= julianday(json_extract(weather_cache.payload,'$.source.issuedAt'))) ELSE 1 END)")
      .bind(entry.key, entry.country, JSON.stringify(payload), at),
    env.DB.prepare("INSERT INTO weather_locations (id,lat,lon,name,station_name,country,last_active_at_ms,last_synced_at_ms) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET last_synced_at_ms=excluded.last_synced_at_ms")
      .bind(entry.key, entry.location.lat, entry.location.lon, entry.location.name, entry.location.stationName, entry.country, at, at)
  ]);
}
// Refresh stale cache without blocking users. A D1 conditional update provides a
// two-minute per-location lease to avoid a burst of duplicate upstream requests.
async function refreshStale(env, entry, now, dependencies = {}) {
  const lease = await env.DB.prepare(
    "UPDATE weather_locations SET last_synced_at_ms=? WHERE id=? AND last_synced_at_ms < ?"
  ).bind(now, entry.key, now - 120000).run();
  if (Number(lease?.meta?.changes || 0) !== 1) return;
  try {
    const payload = await (dependencies.collect || collect)(entry, env);
    await save(env, entry, payload, Date.now());
  } catch (e) {
    console.warn("weather_stale_refresh_failed", entry.key, String(e?.message || e));
  }
}
export async function handleRequest(request, env, ctx, dependencies = {}) {
  const origin = request.headers.get("Origin") || "";
  const url = new URL(request.url);
  if (!allowed(origin, env)) return reply({error: "origin_not_allowed"}, 403, origin, env);
  if (request.method === "OPTIONS") {
    const headers = {"Access-Control-Allow-Methods": "GET,OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400", "Vary": "Origin"};
    if (origin) headers["Access-Control-Allow-Origin"] = origin;
    return new Response(null, {status: 204, headers});
  }
  if (request.method !== "GET") return reply({error: "method_not_allowed"}, 405, origin, env);
  if (["/", "/health", "/weatherHealth"].includes(url.pathname)) {
    let dbReady = Boolean(env.DB);
    if (dbReady) {
      try {await env.DB.prepare("SELECT id FROM weather_cache LIMIT 1").first();}
      catch (e) {dbReady = false; console.error("d1_health_check_failed", String(e?.message || e));}
    }
    let kvReady = !dbReady && Boolean(env.CACHE);
    if (kvReady) {
      try {await env.CACHE.get("__weatherhannun_probe");}
      catch (e) {kvReady = false; console.error("kv_health_check_failed", String(e?.message || e));}
    }
    return reply({
    ok: dbReady || kvReady, backend: "cloudflare-workers",
    database: dbReady ? "d1" : kvReady ? "kv" : "unavailable",
    providers: {metNorway: "ready", kma: env.KMA_API_KEY && env.KMA_API_KEY !== "UNCONFIGURED" ? "configured" : "missing_secret",
      kmaWarnings: officialWarningsConfigured(env) ? "configured" : "missing_secret",
      airKorea: env.AIRKOREA_API_KEY && env.AIRKOREA_API_KEY !== "UNCONFIGURED" ? "configured" : "missing_secret", wwis: "approval_required"},
    checkedAt: new Date().toISOString()
  }, dbReady || kvReady ? 200 : 503, origin, env);
  }
  if (url.pathname === "/weatherFreshness") {
    if (!env.DB) return reply({ok:false,error:"freshness_database_unavailable"},503,origin,env);
    const limited=await rateLimitResponse(request,env,origin);
    if (limited) return limited;
    const now = Date.now();
    const probes=forecastProbes;
    const results={};
    for (const [name,path] of probes) {
      const entry=parseLocation(new URL(path,url.origin));
      try {
        const row=await env.DB.prepare("SELECT payload,fetched_at_ms FROM weather_cache WHERE id=?").bind(entry.key).first();
        results[name]=row?.payload?forecastFreshness(JSON.parse(row.payload),entry.country,now,ttlMs[entry.country]):{ready:false,reason:"cache_missing"};
              if (results[name].ready && (!Number.isFinite(row.fetched_at_ms) || now-row.fetched_at_ms>ttlMs[entry.country] || row.fetched_at_ms-now>600000)) results[name]={ready:false,reason:"cache_timestamp_stale"};
      } catch {results[name]={ready:false,reason:"cache_read_failed"};}
    }
    const integrated = url.searchParams.get("scope") === "integrated";
    const warnings = integrated ? await warningCacheFreshness(env, now) : null;
    const ok=Object.values(results).every(r=>r.ready) && (!integrated || warnings.ready);
    return reply({ok,forecasts:results,...(integrated ? {warnings} : {}),checkedAt:new Date(now).toISOString()},ok?200:503,origin,env);
  }
  if (url.pathname === "/officialWarnings") {
    const limited = await rateLimitResponse(request, env, origin);
    if (limited) return limited;
    if (!env.DB) return reply({error: "official_warning_database_not_configured"}, 503, origin, env);
    try {
      return reply(await getOfficialWarnings(env, dependencies.official || {}), 200, origin, env, "no-store");
    } catch (error) {
      const missing = String(error?.message || error) === "kma_api_hub_key_missing";
      if (!missing) console.error("official_warning_unavailable", String(error?.message || error));
      return reply({error: missing ? "official_warning_provider_not_configured" : "official_warning_unavailable"}, missing ? 503 : 502, origin, env);
    }
  }
  if (!["/weatherApi", "/v1/weather"].includes(url.pathname)) return reply({error: "not_found"}, 404, origin, env);
  if (!env.DB && !env.CACHE) return reply({error: "weather_database_not_configured"}, 503, origin, env);
  let entry;
  try {entry = parseLocation(url);} catch {return reply({error: "invalid_coordinates"}, 400, origin, env);}
  // Rate-limit high-volume callers before any paid-provider / D1 operations.
  // Cloudflare sets CF-Connecting-IP; never trust client-supplied query parameters as identity.
  const limited = await rateLimitResponse(request, env, origin);
  if (limited) return limited;
  if (!env.DB) {
    return serveKvWeather({
      entry, env, ctx, origin, reply,
      collect: dependencies.collect || collect,
      freshnessMs: ttlMs[entry.country]
    });
  }
  let record;
  try {
    record = await env.DB.prepare("SELECT c.payload,c.fetched_at_ms,l.last_active_at_ms FROM weather_cache c LEFT JOIN weather_locations l ON c.id=l.id WHERE c.id=?")
      .bind(entry.key).first();
  } catch (e) {
    console.error("d1_read_failed", String(e?.message || e));
    return reply({error: "weather_database_unavailable"}, 503, origin, env);
  }
  const now = Date.now();
  if (record?.payload) {
    try {
      const payload = JSON.parse(record.payload);
      const stale = now - Number(record.fetched_at_ms) > ttlMs[entry.country] || !forecastFreshness(payload,entry.country,now,ttlMs[entry.country]).ready;
      const registration = ctx?.waitUntil ? markActive(env,entry,now,record.last_active_at_ms).catch(e=>{
        console.warn("d1_location_registration_failed",entry.key,String(e?.message||e));
      }) : Promise.resolve();
      if (ctx?.waitUntil) ctx.waitUntil(registration);
      const refreshQueued = stale && Boolean(ctx?.waitUntil);
      if (refreshQueued) ctx.waitUntil(registration.then(()=>refreshStale(env,entry,now,dependencies)).catch(e=>
        console.warn("weather_stale_refresh_unavailable",entry.key,String(e?.message||e))));
      return reply({...payload, location: {...payload.location, name: entry.location.name, lat: entry.location.lat, lon: entry.location.lon},
        stale, cache: {hit: true, fallback: stale, refreshQueued}}, 200, origin, env,
        stale ? "no-store" : "public, max-age=60, s-maxage=60");
    } catch (e) {console.warn("weather_cache_corrupt", String(e?.message || e));}
  }
  try {
    const payload = await (dependencies.collect || collect)(entry, env);
    await save(env, entry, payload, now);
    return reply({...payload, cache: {hit: false, fallback: false}}, 200, origin, env,
      "public, max-age=60, s-maxage=60");
  } catch (e) {
    if (e?.message === "kma_key_missing") return reply({error: "domestic_provider_not_configured"}, 503, origin, env);
    console.error("weather_provider_unavailable", String(e?.message || e));
    return reply({error: "weather_provider_unavailable"}, 502, origin, env);
  }
}
export async function handleScheduled(_controller, env, _ctx, dependencies = {}) {
  if (!env.DB) return;
  const startedAt=Date.now();
  if (officialWarningsConfigured(env)) {
    try { await refreshOfficialWarnings(env, dependencies.official || {}); }
    catch (error) { console.warn("official_warning_sync_failed", String(error?.message || error)); }
  }
  const now=Date.now();
  const rows = await env.DB.prepare(scheduledSelectionSql())
    .bind(...scheduledSelectionParams(now,env.KMA_API_KEY && env.KMA_API_KEY !== "UNCONFIGURED")).all();
  const active = (rows.results || []).slice(0,scheduledRefreshLimit);
  const summary={selected:active.length,probeDue:active.filter(r=>r.probe_due===1).length,
    KR:{attempted:0,completed:0,failed:0,leaseSkipped:0},GLOBAL:{attempted:0,completed:0,failed:0,leaseSkipped:0}};
  let cursor = 0;
  await Promise.all(Array.from({length: Math.min(scheduledRefreshConcurrency, active.length)}, async () => {
    while (true) {
      const row = active[cursor++];
      if (!row) return;
      const entry = {key: row.id, country: row.country,
        location: {lat: row.lat, lon: row.lon, name: row.name, stationName: row.station_name}};
      try {
        const lease = await env.DB.prepare("UPDATE weather_locations SET last_synced_at_ms=? WHERE id=? AND last_synced_at_ms < ?").bind(Date.now(),entry.key,Date.now()-120000).run();
        if (Number(lease?.meta?.changes||0)!==1) {summary[row.country].leaseSkipped++;continue;}
        summary[row.country].attempted++;
        const payload = await (dependencies.collect || ((entry,env)=>collect(entry,env,true)))(entry, env);
        await save(env, entry, payload, Date.now());
        summary[row.country].completed++;
      } catch (e) {summary[row.country].failed++;console.warn("weather_sync_failed", entry.key, String(e?.message || e));}
    }
  }));
  console.info("weather_cron_summary",JSON.stringify({...summary,triggerDelayMs:Number.isFinite(_controller?.scheduledTime)?Math.max(0,startedAt-_controller.scheduledTime):null}));
}
export default {
  fetch: (request, env, ctx) => handleRequest(request, env, ctx),
  scheduled: (controller, env, ctx) => handleScheduled(controller, env, ctx)
};

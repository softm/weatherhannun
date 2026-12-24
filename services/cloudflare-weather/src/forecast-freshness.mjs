import {validateContract} from "../../weather-api/core.mjs";
const skew = 10*60_000;
const limits = {KR:6*3600_000,GLOBAL:12*3600_000};
export function forecastFreshness(payload,country,now=Date.now(),maxFetchAge=60*60_000) {
  if (!validateContract(payload).valid || payload?.contractVersion!=="weatherhannun.v2"
    || payload.source?.provider !== (country==="KR"?"kma":"met-no")) return {ready:false,reason:"invalid_contract"};
  const fetched=Date.parse(payload.source.fetchedAt),issued=Date.parse(payload.source.issuedAt);
  const horizon=Math.max(-Infinity,...payload.hourly.filter(r=>Number.isFinite(r.temperature)).map(r=>Date.parse(r.time)).filter(Number.isFinite));
  if (!Number.isFinite(fetched)||now-fetched>maxFetchAge||fetched-now>skew) return {ready:false,reason:"fetch_time_stale"};
  if (!Number.isFinite(issued)||now-issued>limits[country]||issued-now>skew) return {ready:false,reason:"issue_time_stale"};
  if (!(horizon>now)||!payload.daily.length) return {ready:false,reason:"forecast_horizon_expired"};
  return {ready:true,reason:null,fetchedAt:payload.source.fetchedAt,issuedAt:payload.source.issuedAt,validThrough:new Date(horizon).toISOString()};
}
export function requireFreshForecast(payload,country,now=Date.now()) {
  const check=forecastFreshness(payload,country,now);
  if (!check.ready) throw new Error(check.reason);
  return payload;
}

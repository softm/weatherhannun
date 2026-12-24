import {fileURLToPath} from "node:url";
import {validSnapshot} from "./official-snapshot-state.mjs";
import {createHash} from "node:crypto";

const hour=3600000, minute=60000;
const ageReady=(value,now,max)=>Number.isFinite(Date.parse(value)) && now-Date.parse(value)<=max && Date.parse(value)-now<=10*minute;
function rowsStatus(rows,field,now,max) {
  const total=Array.isArray(rows)?rows.length:0;
  const fresh=total?rows.filter(r=>ageReady(r[field],now,max)).length:0;
  // Aggregate health is not per-location coverage. Report each count explicitly.
  return {ready:total>0 && fresh===total,total,fresh};
}
export function staticFreshness(feed,radar,now=Date.now()) {
  if(!validSnapshot(feed,radar)) return {ok:false,reason:"invalid_snapshot"};
  const hash=feed.kma.radar.sha256;
  const sections={
    observations:rowsStatus(feed.kma.observations.current,"observedAt",now,2*hour),
    airKorea:rowsStatus(feed.airKorea.measurements,"measuredAt",now,4*hour),
    warnings:{ready:ageReady(feed.warningGeneratedAt,now,30*minute),generatedAt:feed.warningGeneratedAt??null},
    radar:{ready:ageReady(feed.kma.radar.observedAt,now,30*minute) && hash===createHash("sha256").update(radar).digest("hex"),observedAt:feed.kma.radar.observedAt}
  };
  return {ok:Object.values(sections).every(s=>s.ready),sections,generatedAt:feed.generatedAt};
}
export async function checkFreshness({fetchImpl=fetch,now=Date.now()}={}) {
  const get=async(url,type,allow503=false)=>{
    const r=await fetchImpl(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12000)});
    if(!r.ok && !(allow503 && r.status===503)) throw Error("http_"+r.status);
    return {status:r.status,value:type==="json"?await r.json():Buffer.from(await r.arrayBuffer())};
  };
  const pages="https://weather.softm.net/data/official/";
  const api="https://weatherhannun-api.softm.workers.dev";
  const [snapshot,worker,health]=await Promise.allSettled([
    Promise.all([get(pages+"latest.json","json"),get(pages+"radar-hsr.png","binary")]).then(([f,r])=>staticFreshness(f.value,r.value,now)),
    get(api+"/weatherFreshness?scope=integrated","json",true).then(({value,status})=>({ok:status===200 && value.ok===true && value.forecasts?.domestic?.ready===true && value.forecasts?.global?.ready===true && value.warnings?.ready===true,status,forecasts:value.forecasts,warnings:value.warnings})),
    get(api+"/weatherHealth","json",true).then(({value,status})=>({ok:status===200 && value.ok===true && value.database==="d1",status,database:value.database,providers:value.providers}))
  ]);
  const safe=r=>r.status==="fulfilled"?r.value:{ok:false,reason:"read_failed"};
  const checks={pages:safe(snapshot),worker:safe(worker),health:safe(health)};
  return {ok:Object.values(checks).every(c=>c.ok),checkedAt:new Date(now).toISOString(),...checks};
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  const result=await checkFreshness();
  console.log(JSON.stringify(result,null,2));
  if(!result.ok) process.exitCode=1;
}

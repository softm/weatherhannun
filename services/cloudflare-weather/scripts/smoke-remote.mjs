#!/usr/bin/env node
import {forecastFreshness} from "../src/forecast-freshness.mjs";
import {writeFileSync,appendFileSync} from "node:fs";
const origin = process.argv[2] || "";
if (!/^https:\/\/[a-z0-9.-]+\.workers\.dev$/i.test(origin)) {
  console.error("Expected a real HTTPS workers.dev URL from Wrangler deploy");
  process.exit(2);
}
const paths = [
 ["health","/weatherHealth"],
 ["invalid-coordinates","/weatherApi?lat=bad&lon=127"],
 ["official-warnings","/officialWarnings"],
 ["global-met-norway","/weatherApi?lat=51.5074&lon=-0.1278&name=London"],
 ["domestic-kma","/weatherApi?lat=37.5665&lon=126.978&name=Seoul"]
];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function probe(path, attempts = 1) {
  let last;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const response = await fetch(origin+path,{headers:{Origin:"https://weather.softm.net"},signal:AbortSignal.timeout(15000)});
    const body = await response.json().catch(()=>({}));
    last = {response, body};
    if (![404, 502, 503].includes(response.status) || attempt === attempts - 1) return last;
    await delay(3000);
  }
  return last;
}
const results = [];
let healthOk=false, globalOk=false, domesticOk=false, officialWarningsOk=false;
for(const [name,path] of paths){
 try {
  const checked=await probe(path,name==="official-warnings"?6:1),r=checked.response,body=checked.body;
  const cors=r.headers.get("access-control-allow-origin")==="https://weather.softm.net";
  let ok=false, note="";
  if(name==="health"){ok=r.status===200 && body.ok===true && body.database==="d1";healthOk=ok;}
  if(name==="invalid-coordinates")ok=r.status===400 && body.error==="invalid_coordinates";
  if(name==="official-warnings"){
    const generated=Date.parse(body.generatedAt);
    officialWarningsOk=r.status===200 && body.schemaVersion===1 && body.status==="ready"
      && Array.isArray(body.kma?.warnings) && Number.isFinite(generated) && Date.now()-generated<=30*60*1000;
    ok=officialWarningsOk;
    note=officialWarningsOk?"fresh KMA API Hub snapshot":"official warning snapshot unavailable or stale";
  }
  if(name==="global-met-norway"){
    ok=r.status===200 && body.contractVersion==="weatherhannun.v2"
      && body.stale!==true && body.cache?.fallback!==true && forecastFreshness(body,"GLOBAL",Date.now(),30*60_000).ready;
    globalOk=ok;
  }
  if(name==="domestic-kma"){
    domesticOk=r.status===200 && body.contractVersion==="weatherhannun.v2"
      && body.stale!==true && body.cache?.fallback!==true && forecastFreshness(body,"KR",Date.now(),10*60_000).ready;
    ok=domesticOk || (r.status===503 && body.error==="domestic_provider_not_configured");
    note=domesticOk?"official KMA live":"KMA unavailable, stale or unconfigured";
  }
  results.push({name,status:r.status,ok:ok&&cors,note:cors?note:"missing CORS"});
 }catch(e){results.push({name,status:"network-error",ok:false,note:String(e.message).slice(0,120)});}
}
const status={
  baseUrl:origin, checkedAt:new Date().toISOString(),results,
  stagingReady:healthOk&&globalOk&&results.every(x=>x.ok),
  productionCutoverReady:healthOk&&globalOk&&domesticOk&&officialWarningsOk&&results.every(x=>x.ok),
  domesticLive:domesticOk, officialWarningsLive:officialWarningsOk
};
writeFileSync("weather-deployment-status.json",JSON.stringify(status,null,2)+"\n");
console.log(JSON.stringify(status,null,2));
if(process.env.GITHUB_STEP_SUMMARY){
  const lines=results.map(x=>"| "+x.name+" | "+x.status+" | "+(x.ok?"yes":"no")+" | "+x.note+" |");
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    "\n### Weather Worker real HTTP smoke tests\n| Route | HTTP | Valid | Detail |\n|---|---|---|---|\n"+
    lines.join("\n")+"\n\nProduction cutover ready: **"+(status.productionCutoverReady?"YES":"NO")+"**\n");
}
if(!status.productionCutoverReady)process.exitCode=1;

const test=require("node:test"),assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {createHash}=require("node:crypto");
const {join}=require("node:path");
const now=Date.parse("2026-12-24T10:00:00Z");
const iso=ms=>new Date(ms).toISOString();
const raster=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(40)]);
const row=t=>({stationId:"90",lat:38,lon:128,temperature:5,observedAt:iso(t)});
const snapshot=()=>({schemaVersion:1,status:"ready",generatedAt:iso(now),warningGeneratedAt:iso(now),kma:{observations:{current:[row(now)],previous:[row(now-86400000)]},warnings:[],radar:{status:"ready",observedAt:iso(now),sha256:createHash("sha256").update(raster).digest("hex")}},airKorea:{measurements:[{measuredAt:iso(now)}]}});
const artifact={id:42,name:"github-pages-12-2",expired:false,size_in_bytes:100};
const response=artifacts=>new Response(JSON.stringify({artifacts}));
const options={repository:"softm/weatherhannun",runId:12,runAttempt:2,artifactId:42,token:"test-token",pause:async()=>{}};

test("Pages gate waits for the exact attempt, rejects duplicate or wrong artifact",async()=>{
  const {verifyArtifact}=await import("../scripts/verify-pages-artifact.mjs");
  let calls=0;
  assert.equal(await verifyArtifact({...options,fetchImpl:async url=>{
    assert.match(url.pathname,/\/runs\/12\/artifacts$/);
    assert.equal(url.searchParams.get("name"),artifact.name);
    return response(++calls===1?[{...artifact,name:"github-pages-12-1"}]:[artifact]);
  }}),artifact.name);
  assert.equal(calls,2);
  for(const items of [[artifact,artifact],[{...artifact,id:43}],[{...artifact,expired:true}]]) {
    await assert.rejects(verifyArtifact({...options,fetchImpl:async()=>response(items)}),/artifact_(name_ambiguous|identity_mismatch)/);
  }
  calls=0;
  await assert.rejects(verifyArtifact({...options,fetchImpl:async()=>{calls++;return response([])}}),/artifact_not_visible/);
  assert.equal(calls,5);
  calls=0;
  await assert.rejects(verifyArtifact({...options,fetchImpl:async()=>{calls++;return new Response("",{status:429})}}),/artifact_metadata_http_429/);
  assert.equal(calls,1);
});
test("Pages upload and deploy use identical run-attempt name and original deployment gates",()=>{
  const yaml=readFileSync(join(__dirname,"../.github/workflows/pages.yml"),"utf8");
  assert.match(yaml,/branches: \[main\]/);
  assert.doesNotMatch(yaml,/pull_request:/);
  assert.match(yaml,/cron: '7,22,37,52 \* \* \* \*'/);
  assert.equal(yaml.match(/github-pages-\$\{\{ github.run_id \}\}-\$\{\{ github.run_attempt \}\}/g).length,2);
  assert.match(yaml,/PAGES_ARTIFACT_ID: \$\{\{ steps.pages_artifact.outputs.artifact_id \}\}/);
  assert.match(yaml,/if: steps.deployment.outcome == 'success'/);
});
test("failed collection group drains remaining requests before returning",async()=>{
  const {completeGroup}=await import("../scripts/sync-official-data.mjs");
  let finish, settled=false;
  const pending=new Promise(resolve=>{finish=resolve;});
  const all=completeGroup([Promise.reject(Error("provider_failed")),pending]).catch(e=>{settled=true;throw e;});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false);
  finish("ok");await assert.rejects(all,/provider_failed/);
});
test("static freshness checks per-section timestamps, not overall timestamp; checksum required",async()=>{
  const {staticFreshness}=await import("../scripts/check-weather-freshness.mjs");
  const feed=snapshot();
  assert.equal(staticFreshness(feed,raster,now).ok,true);
  feed.warningGeneratedAt=iso(now-3600000);feed.kma.radar.observedAt=iso(now-3600000);
  const result=staticFreshness(feed,raster,now);
  assert.equal(result.ok,false);assert.equal(result.sections.warnings.ready,false);assert.equal(result.sections.radar.ready,false);
  delete feed.kma.radar.sha256;assert.equal(staticFreshness(feed,raster,now).sections.radar.ready,false);
  feed.kma.radar.sha256="bad";assert.equal(staticFreshness(feed,raster,now).reason,"invalid_snapshot");
});
test("integrated check only uses four read-only endpoints and fails closed on old Worker contract",async()=>{
  const {checkFreshness}=await import("../scripts/check-weather-freshness.mjs");
  const requests=[];
  const result=await checkFreshness({now,fetchImpl:async url=>{
    requests.push(url);
    if(url.endsWith("latest.json"))return new Response(JSON.stringify(snapshot()));
    if(url.endsWith("radar-hsr.png"))return new Response(raster);
    if(url.endsWith("weatherHealth"))return new Response(JSON.stringify({ok:true,database:"d1"}));
    return new Response(JSON.stringify({ok:true,forecasts:{domestic:{ready:true},global:{ready:true}}}));
  }});
  assert.equal(requests.length,4);
  assert.equal(requests.some(u=>/\/weatherApi|\/officialWarnings/.test(u)),false);
  assert.equal(result.pages.ok,true);assert.equal(result.health.ok,true);assert.equal(result.worker.ok,false);assert.equal(result.ok,false);
});

test("Pages schedule diagnostic reports observed gaps and never dispatches or retries",async()=>{
  const {scheduleReport}=await import("../scripts/report-pages-schedule.mjs");
  let calls=0;
  const args={repository:"softm/weatherhannun",runId:2,token:"fixture",now:Date.parse("2026-12-24T16:48:00Z")};
  const result=await scheduleReport({...args,fetchImpl:async(url,opts)=>{
    calls++;assert.equal(opts.method,undefined);assert.match(url.pathname,/pages.yml\/runs$/);assert.equal(url.searchParams.get("event"),"schedule");
    return new Response(JSON.stringify({workflow_runs:[{id:2,event:"schedule",created_at:"2026-12-24T16:46:49Z"},{id:1,event:"schedule",created_at:"2026-12-24T09:28:37Z"}]}));
  }});
  assert.equal(result.gapMinutes,438);assert.equal(result.gapExceeded,true);assert.equal(calls,1);
  const unavailable=await scheduleReport({...args,fetchImpl:async()=>{calls++;return new Response("",{status:429});}});
  assert.equal(unavailable.status,"unavailable");assert.equal(calls,2);
});

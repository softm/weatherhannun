const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const path=require("node:path");
const os=require("node:os");
const now=new Date("2026-12-24T01:00:00Z");
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(40)]);
const row=(time)=>({stationId:"90",lat:38,lon:128,temperature:5,observedAt:time});
const obs={current:[row("2026-12-24T00:00:00Z")],previous:[row("2026-12-23T00:00:00Z")]};
const feed={schemaVersion:1,status:"ready",generatedAt:"2026-12-24T00:00:00Z",rights:[],
  kma:{observations:obs,warnings:[{regionName:"서울"}],radar:{status:"ready",observedAt:"2026-12-24T00:00:00Z"}},
  airKorea:{measurements:[{measuredAt:"2026-12-24T00:00:00Z"}]}};
const fail=async()=>{throw Error("504 /api/typ01/url/kma_sfctm5.php");};
async function fixture(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"weather-snapshot-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return {dir,state:await import("../scripts/official-snapshot-state.mjs"),sync:await import("../scripts/sync-official-data.mjs")};
}
test("504 is retried once, 429/auth are never retried",async()=>{
  const {fetchOk}=await import("../scripts/sync-official-data.mjs");
  const url="https://example.invalid/observations?secret=never-log";
  for(const status of [504,429,403]){
    let calls=0;
    const invoke=()=>fetchOk(url,{fetchImpl:async()=>new Response("",{status:(++calls===2&&status===504)?200:status}),pause:async()=>{}});
    if(status===504)assert.equal((await invoke()).status,200);
    else await assert.rejects(invoke(),e=>!e.message.includes("never-log")&&e.message.includes(String(status)));
    assert.equal(calls,status===504?2:1);
  }
});
test("partial recovery retains observations, radar and original warning timestamp",async t=>{
  const {dir,state,sync}=await fixture(t);
  await state.persistSnapshot(dir,feed,png);
  const result=await sync.refreshSnapshot({directory:dir,now,collectors:{observations:fail,warnings:fail,radar:fail,airKorea:async()=>[{measuredAt:now.toISOString()}]}});
  assert.equal(result.changed,1);
  const saved=await state.readSnapshot(dir);
  assert.deepEqual(saved.feed.kma.observations,obs);
  assert.deepEqual(saved.feed.kma.warnings,feed.kma.warnings);
  assert.equal(saved.feed.warningGeneratedAt,feed.generatedAt);
  assert.deepEqual(saved.radar,png);
  const core=require("../official-data-core.js");
  assert.equal(core.resolve(saved.feed,{lat:38,lon:128},now.toISOString()).warningFeedReady,false);
});
test("total failure does not modify saved bytes",async t=>{
  const {dir,state,sync}=await fixture(t);
  await state.persistSnapshot(dir,feed,png);
  const original=await fs.readFile(path.join(dir,"latest.json"));
  const result=await sync.refreshSnapshot({directory:dir,now,collectors:{observations:fail,warnings:fail,radar:fail,airKorea:fail}});
  assert.equal(result.changed,0);assert.deepEqual(await fs.readFile(path.join(dir,"latest.json")),original);
});
test("no baseline and partial failure rejects publication",async t=>{
  const {dir,state,sync}=await fixture(t);
  await assert.rejects(sync.refreshSnapshot({directory:dir,now,collectors:{observations:fail,warnings:async()=>[],radar:fail,airKorea:fail}}),/incomplete/);
  assert.equal(await state.readSnapshot(dir),null);
});
test("public deployed snapshot bootstraps cache and invalid response cannot replace it",async t=>{
  const {dir,state}=await fixture(t);
  const fetchImpl=async url=>url.endsWith(".json")?new Response(JSON.stringify(feed)):new Response(png);
  assert.equal((await state.restoreSnapshot(dir,fetchImpl)).feed.generatedAt,feed.generatedAt);
  assert.equal((await state.restoreSnapshot(dir,async()=>new Response("<html>bad</html>"))).feed.generatedAt,feed.generatedAt);
});
test("duplicate today's data in yesterday slot cannot replace normal observations",async t=>{
  const {dir,state,sync}=await fixture(t);await state.persistSnapshot(dir,feed,png);
  const result=await sync.refreshSnapshot({directory:dir,now,collectors:{observations:async()=>({current:obs.current,previous:obs.current}),warnings:fail,radar:fail,airKorea:fail}});
  assert.equal(result.changed,0);
  assert.deepEqual((await state.readSnapshot(dir)).feed.kma.observations,obs);
});

test("static warning collector accepts documented CSV and rejects partial or error responses", async()=>{
  const {warnings}=await import("../scripts/sync-official-data.mjs");
  const makeUrl=(path,params)=>new URL(path+"?"+new URLSearchParams(params),"https://example.invalid");
  const collect=body=>warnings(now,{makeUrl,request:async url=>{
    assert.equal(url.searchParams.get("disp"),"0");
    assert.equal(url.searchParams.get("tm"),"202612241000");
    return new Response(body);
  }});
  const row='11,서울특별시,L101,"서울 동부, 북부",202612240930,202612241000,W,2,1';
  const framing=body=>"#START7777\n"+body+"\n#END7777";
  const result=await collect(framing("REG_UP,REG_UP_KO,REG_ID,REG_KO,TM_FC,TM_EF,WRN,LVL,CMD\n"+row+","));
  assert.equal(result[0].regionName,"서울 동부, 북부");
  assert.equal(result[0].announcedAt,"2026-12-24T09:30:00+09:00");
  assert.deepEqual(await collect(framing("")),[]);
  for(const bad of ["", "<html>504</html>", "#START7777\n"+row, framing(row+"\ninvalid"), framing(row.replace("202612240930","202602310930")), framing("# 인증 오류"), framing(row.replace("W,2,1","W,2,1,unknown"))]){
    await assert.rejects(collect(bad),/invalid_official_warning_response/);
  }
});

test("radar requests exact HB binary with extended bounded body timeout",async()=>{
  const {radar,RADAR_TIMEOUT_MS}=await import("../scripts/sync-official-data.mjs");
  const width=2305,height=2881, bytes=4+width*height*2;
  const binary=Buffer.alloc(bytes);
  binary.writeUInt16LE(width,0);binary.writeUInt16LE(height,2);
  const makeUrl=(path,params)=>new URL(path+"?"+new URLSearchParams(params),"https://example.invalid");
  const collect=buffer=>radar(now,{makeUrl,request:async (url,options)=>{
    assert.equal(url.searchParams.get("map"),"HB");
    assert.equal(url.searchParams.get("disp"),"B");
    assert.equal(url.searchParams.get("tm"),"202612240950");
    assert.equal(options.timeoutMs,RADAR_TIMEOUT_MS);
    assert.equal(options.timeoutMs,45000);
    assert.equal(options.maxBytes,bytes);
    return new Response(buffer);
  }});
  const actual=await collect(binary);
  assert.equal(actual.meta.observedAt,"2026-12-24T09:50:00+09:00");
  assert.equal(actual.image.readUInt32BE(16),900);
  assert.equal(actual.image.readUInt32BE(20),1125);
  for(const invalid of [binary.subarray(0,-2),Buffer.concat([binary,Buffer.alloc(2)]),Buffer.from("<html>error</html>"),Buffer.alloc(bytes)]) {
    await assert.rejects(collect(invalid),/binary grid header is invalid/);
  }
});

test("bounded radar body retry reports phase and never logs an authenticated URL",async t=>{
  // AbortSignal.timeout uses an unref timer on Node 22. Keep this synthetic
  // stalled stream test alive until abort, as a real network socket would.
  const keepAlive=setInterval(()=>{},1000);
  t.after(()=>clearInterval(keepAlive));
  const {fetchOk}=await import("../scripts/sync-official-data.mjs");
  const url="https://example.invalid/radar?authKey=secret-value";
  let calls=0;
  const stall=({signal})=>new Response(new ReadableStream({start(controller){
    signal.addEventListener("abort",()=>controller.error(signal.reason),{once:true});
  }}));
  await assert.rejects(fetchOk(url,{timeoutMs:10,maxBytes:100,pause:async()=>{},fetchImpl:async(_,options)=>{
    calls++;return stall(options);
  }}),error=>error.message==="network_timeout_body /radar");
  assert.equal(calls,2);
  calls=0;
  await assert.rejects(fetchOk(url,{maxBytes:3,pause:async()=>{},fetchImpl:async()=>{
    calls++;return new Response("1234");
  }}),/response_size_exceeded \/radar/);
  assert.equal(calls,1);
});

test("new warning and radar failures preserve previous data, exact image and warning freshness",async t=>{
  const {dir,state,sync}=await fixture(t);
  await state.persistSnapshot(dir,feed,png);
  const warningFail=()=>sync.warnings(now,{makeUrl:()=>new URL("https://example.invalid"),request:async()=>new Response("<html>error</html>")});
  const radarFail=()=>sync.radar(now,{makeUrl:()=>new URL("https://example.invalid"),request:async()=>new Response(Buffer.alloc(16))});
  const result=await sync.refreshSnapshot({directory:dir,now,collectors:{observations:async()=>obs,warnings:warningFail,radar:radarFail,airKorea:fail}});
  const saved=await state.readSnapshot(dir);
  assert.equal(result.changed,1);
  assert.equal(result.degraded,true);
  assert.equal(saved.feed.sections.warnings.reason,"invalid_official_warning_response:provider_error_body");
  assert.equal(saved.feed.sections.radar.state,"retained");
  assert.equal(saved.feed.warningGeneratedAt,feed.generatedAt);
  assert.deepEqual(saved.feed.kma.warnings,feed.kma.warnings);
  assert.deepEqual(saved.feed.kma.observations,obs);
  assert.deepEqual(saved.radar,png);
});

test("shared warning parser never rewrites D1 when stale cache refresh is malformed",async()=>{
  const {getOfficialWarnings}=await import("../services/cloudflare-weather/src/official-warnings.mjs");
  const old={schemaVersion:1,status:"ready",generatedAt:"2026-01-01T00:00:00Z",kma:{warnings:[{warningCode:"W"}]}};
  const original=JSON.stringify(old);let writes=0;
  const DB={prepare:()=>({bind:()=>({first:async()=>({payload:original}),run:async()=>{writes++;}})})};
  await assert.rejects(getOfficialWarnings({DB,KMA_API_HUB_KEY:"mock-only"},{
    fetch:async()=>new Response("#START7777\n11,서울,L101,서울,202612240900,202612241000,W,2,1")
  }),/invalid_official_warning_response:incomplete_frame/);
  assert.equal(writes,0);
});

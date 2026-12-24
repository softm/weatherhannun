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

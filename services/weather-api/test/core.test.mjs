import test from "node:test";
import assert from "node:assert/strict";
import {coordinates, dfsGrid, isSouthKorea, kmaBase, kmaConditionCode, parseKmaPrecipitation, validateContract} from "../core.mjs";
import {collectAirKorea, normalizeMetNorway, normalizeServiceKey} from "../providers.mjs";
import {locationDocumentId} from "../storage.mjs";

test("coordinates rejects malformed values", () => { assert.throws(() => coordinates({lat: "x", lon: 127}), /invalid_coordinates/); assert.deepEqual(coordinates({lat: "37.5", lon: "127"}), {lat: 37.5, lon: 127}); });
test("South Korea classification is conservative", () => { assert.equal(isSouthKorea({lat: 37.5665, lon: 126.978}), true); assert.equal(isSouthKorea({lat: 33.4996, lon: 126.5312}), true); assert.equal(isSouthKorea({lat: 35.6812, lon: 139.7671}), false); });
test("DFS conversion matches Seoul reference grid", () => assert.deepEqual(dfsGrid(37.5665, 126.978), {nx: 60, ny: 127}));
test("KMA base times honor publication latency", () => { assert.deepEqual(kmaBase("village", new Date("2026-11-01T17:35:00Z")), {baseDate: "20261102", baseTime: "0200"}); assert.deepEqual(kmaBase("village", new Date("2026-11-01T15:05:00Z")), {baseDate: "20261101", baseTime: "2300"}); assert.deepEqual(kmaBase("ultraObservation", new Date("2026-11-01T03:55:00Z")), {baseDate: "20261101", baseTime: "1200"}); });
test("KMA missing values stay missing", () => { assert.equal(kmaConditionCode("1", "0"), 0); assert.equal(kmaConditionCode("4", "1"), 61); assert.equal(parseKmaPrecipitation("강수없음"), 0); assert.equal(parseKmaPrecipitation("1.0mm 미만"), 1); assert.equal(parseKmaPrecipitation("자료없음"), null); });
test("MET normalization satisfies common contract", () => { const payload = normalizeMetNorway({properties: {meta: {updated_at: "2026-11-01T00:00:00Z"}, timeseries: [{time: "2026-11-01T01:00:00Z", data: {instant: {details: {air_temperature: 12, relative_humidity: 70, wind_speed: 2}}, next_1_hours: {summary: {symbol_code: "clearsky_day"}, details: {precipitation_amount: 0}}}}]}}, {lat: 51.5, lon: -0.1, name: "London"}); assert.equal(payload.current.temperature, 12); assert.equal(payload.current.conditionCode, 0); assert.equal(validateContract(payload).valid, true); });
test("AirKorea resolves the nearest station from coordinates before reading measurements", async () => {
  const requested = [];
  const fetchImpl = async url => {
    requested.push(new URL(url));
    const nearby = String(url).includes("getNearbyMsrstnList");
    return {ok: true, json: async () => nearby
      ? {response: {body: {items: [{stationName: "중구", tm: "1.2"}]}}}
      : {response: {body: {items: [{dataTime: "2026-11-02 01:00", pm10Value: "22", pm25Value: "11", khaiValue: "54", pm10Grade1h: "1", pm25Grade1h: "1"}]}}}};
  };
  const air = await collectAirKorea({lat: 37.5665, lon: 126.978}, "test-key", {fetchImpl, attempts: 1});
  assert.equal(air.stationName, "중구"); assert.equal(air.distanceKm, 1.2); assert.equal(air.pm10, 22); assert.equal(air.pm25, 11);
  assert.equal(requested.length, 2); assert.ok(Number.isFinite(Number(requested[0].searchParams.get("tmX")))); assert.ok(Number.isFinite(Number(requested[0].searchParams.get("tmY"))));
});
test("encoded public-data keys are decoded exactly once", () => {
  assert.equal(normalizeServiceKey("abc%2Bdef%3D"), "abc+def=");
  assert.equal(normalizeServiceKey("abc+def="), "abc+def=");
  assert.equal(normalizeServiceKey("bad%ZZ"), "bad%ZZ");
});
test("domestic cache identity follows the KMA grid while overseas keeps rounded coordinates", () => {
  assert.equal(locationDocumentId({lat: 37.5665, lon: 126.978}), "kr_60_127");
  assert.equal(locationDocumentId({lat: 37.5659, lon: 126.9775}), "kr_60_127");
  assert.match(locationDocumentId({lat: 51.5074, lon: -0.1278}), /^global_/);
});

test("KMA optional application errors do not discard a valid village model or invent observations",async()=>{
  const {collectKma}=await import("../providers.mjs");
  const now=new Date("2026-12-24T01:00:00Z"), base=kmaBase("village",now);
  const fetchImpl=async url=>{
    const operation=new URL(url).pathname.split("/").at(-1);
    if(operation!=="getVilageFcst")return {ok:true,json:async()=>({response:{header:{resultCode:"03"}}})};
    return {ok:true,json:async()=>({response:{header:{resultCode:"00"},body:{items:{item:[
      {...base,fcstDate:"20261224",fcstTime:"1100",category:"TMP",fcstValue:"8"}
    ]}}}})};
  };
  const payload=await collectKma({lat:37.5665,lon:126.978},"test",{now,fetchImpl,attempts:1});
  assert.equal(payload.hourly.length,1);assert.equal(payload.source.partial,true);assert.equal(payload.source.observedAt,null);
  assert.equal(payload.hourly[0].precipitation,null);
});
test("HTTP 429 does not retry provider",async()=>{
  const {fetchJson}=await import("../providers.mjs");let calls=0;
  await assert.rejects(fetchJson("https://example.invalid",{attempts:2,fetchImpl:async()=>{calls++;return {ok:false,status:429};}}),/upstream_429/);
  assert.equal(calls,1);
});

test("provider retries transient 504 only; malformed JSON never retried or logged",async()=>{
  const {fetchJson}=await import("../providers.mjs");
  let calls=0;
  assert.deepEqual(await fetchJson("https://example.invalid/?secret=private",{attempts:2,fetchImpl:async()=>++calls===1?new Response("",{status:504}):new Response('{"ok":true}')}),{ok:true});
  assert.equal(calls,2);
  calls=0;
  await assert.rejects(fetchJson("https://example.invalid",{attempts:2,fetchImpl:async()=>{calls++;return new Response("private raw response")}}),/^Error: upstream_invalid_json$/);
  assert.equal(calls,1);
  await assert.rejects(fetchJson("https://example.invalid",{attempts:1,fetchImpl:async()=>{throw new Error("https://example.invalid/?serviceKey=private")}}),/^Error: upstream_network_headers$/);
});

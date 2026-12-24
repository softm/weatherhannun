import { fileURLToPath } from "node:url";
import { readSnapshot, restoreSnapshot, persistSnapshot, validObservations } from "./official-snapshot-state.mjs";
import { parseVerifiedWarningJson } from "../services/cloudflare-weather/src/official-warnings.mjs";
import { deflateSync } from "node:zlib";

const KMA_KEY = process.env.KMA_API_HUB_KEY || "";
const DATA_KEY = process.env.DATA_GO_KR_SERVICE_KEY || "";
const outputDir = fileURLToPath(new URL("../data/official/", import.meta.url));
const provinces = ["서울","부산","대구","인천","광주","대전","울산","경기","강원","충북","충남","전북","전남","경북","경남","제주","세종"];

function pad(value) { return String(value).padStart(2, "0"); }
function kstParts(date) {
  const shifted = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  return { y: shifted.getUTCFullYear(), m: pad(shifted.getUTCMonth() + 1), d: pad(shifted.getUTCDate()), h: pad(shifted.getUTCHours()), min: pad(shifted.getUTCMinutes()) };
}
function compact(date, includeMinute = true) {
  const p = kstParts(date);
  return `${p.y}${p.m}${p.d}${p.h}${includeMinute ? p.min : ""}`;
}
function isoKst(value) {
  const digits = String(value).replace(/\D/g, "");
  if (digits.length < 10) return null;
  return `${digits.slice(0,4)}-${digits.slice(4,6)}-${digits.slice(6,8)}T${digits.slice(8,10)}:${digits.slice(10,12) || "00"}:00+09:00`;
}
function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > -900 ? parsed : null;
}
// Two bounded attempts for transient network/5xx failures only, never 429 or auth errors.
export async function fetchOk(url, {fetchImpl=fetch, pause=ms=>new Promise(r=>setTimeout(r,ms)), timeoutMs=15000, maxBytes=Infinity}={}) {
  const path = new URL(url).pathname;
  for (let attempt=0; attempt<2; attempt++) {
    const signal = AbortSignal.timeout(timeoutMs);
    let stage = "headers";
    try {
      const response = await fetchImpl(url,{headers:{"user-agent":"weatherhannun-official-sync/1.0"},signal});
      if (!response.ok) {
        const error = new Error(response.status+" "+path);
        error.retryable = response.status >= 500 && response.status <= 599;
        await response.body?.cancel().catch(()=>{});
        throw error;
      }
      // Consume the body under the same timeout, including stalled partial responses.
      stage = "body";
      let body;
      if (Number.isFinite(maxBytes)) {
        // Bound the decompressed payload too; Content-Length alone is insufficient.
        const reader = response.body?.getReader();
        const chunks = [];
        let size = 0;
        if (reader) {
          try {
            while (true) {
              const {done,value} = await reader.read();
              if (done) break;
              size += value.byteLength;
              if (size > maxBytes) {
                const error = new Error("response_size_exceeded "+path);
                error.retryable = false;
                await reader.cancel().catch(()=>{});
                throw error;
              }
              chunks.push(value);
            }
          } finally { reader.releaseLock(); }
        }
        body = Buffer.concat(chunks,size);
      } else body = await response.arrayBuffer();
      return new Response(body,{status:response.status,headers:response.headers});
    } catch (error) {
      if (attempt===1 || error.retryable===false) {
        const reason = signal.aborted || error.name === "TimeoutError" || error.name === "AbortError" ? "network_timeout" : "network_error";
        throw new Error(error.retryable!==undefined ? error.message : reason+"_"+stage+" "+path);
      }
      // The quota and authorization failures above never reach this branch.
      await pause(500);
    }
  }
}
function kmaUrl(path, params) {
  if (!KMA_KEY) throw new Error("kma_key_missing");
  const url = new URL(path, "https://apihub.kma.go.kr");
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  url.searchParams.set("authKey", KMA_KEY);
  return url;
}
function parseElement(text, element) {
  return text.split(/\r?\n/).filter(line => line.trim() && !line.trim().startsWith("#")).map(line => {
    const part = line.trim().split(/\s+/);
    if (part.length < 6) return null;
    return { observedAt: isoKst(part[0]), stationId: String(part[1]), lon: number(part[2]), lat: number(part[3]), [element]: number(part[5]) };
  }).filter(row => row && row.observedAt && row.lon !== null && row.lat !== null);
}
function mergeElements(temperatureRows, rainRows) {
  const rain = new Map(rainRows.map(row => [`${row.observedAt}|${row.stationId}`, row.precipitation]));
  return temperatureRows.map(row => ({ ...row, precipitation: rain.get(`${row.observedAt}|${row.stationId}`) ?? null }));
}
export async function completeGroup(tasks) {
  const results = await Promise.allSettled(tasks);
  const failure = results.find(result => result.status === "rejected");
  if (failure) throw failure.reason;
  return results.map(result => result.value);
}
async function observations(at) {
  // kma_sfctm5 tm2 requires YYYYMMDDHHmm. Sending only YYYYMMDDHH makes the
  // service fall back to the latest observation and duplicates it as "previous".
  const tm = compact(at);
  const base = { tm2: tm, stn: "0", disp: "0", help: "0" };
  const [ta, rn] = await completeGroup([
    fetchOk(kmaUrl("/api/typ01/url/kma_sfctm5.php", { ...base, obs: "TA" })).then(r => r.text()),
    fetchOk(kmaUrl("/api/typ01/url/kma_sfctm5.php", { ...base, obs: "RN" })).then(r => r.text())
  ]);
  const rows = mergeElements(parseElement(ta, "temperature"), parseElement(rn, "precipitation"));
  if (!rows.length || rows.some(r => Date.parse(r.observedAt)!==at.getTime() || !Number.isFinite(r.temperature))) throw new Error("observation_time_or_value_invalid");
  return rows;
}
export async function warnings(at, {request=fetchOk, makeUrl=kmaUrl}={}) {
  const text = await request(makeUrl("/api/typ01/url/wrn_now_data_new.php", { fe: "f", tm: compact(at), disp: "1", help: "0" })).then(r => r.text());
  return parseVerifiedWarningJson(text);
}
function crc32(buffer) {
  let value = 0xffffffff;
  for (const byte of buffer) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const name = Buffer.from(type, "ascii"), size = Buffer.alloc(4), checksum = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([size, name, data, checksum]);
}
function radarColor(value) {
  if (value <= -25000) return [0, 0, 0, 0];
  const dbz = value / 100;
  if (dbz < 0) return [198, 231, 255, 95];
  if (dbz < 10) return [99, 181, 255, 145];
  if (dbz < 20) return [50, 127, 224, 175];
  if (dbz < 30) return [65, 190, 103, 195];
  if (dbz < 40) return [245, 211, 69, 215];
  if (dbz < 50) return [244, 139, 46, 225];
  if (dbz < 60) return [224, 65, 65, 235];
  return [151, 70, 189, 245];
}
// HB exact native grid per API Hub: 2305 × 2881 signed 16-bit values.
const RADAR_WIDTH = 2305, RADAR_HEIGHT = 2881;
const RADAR_BYTES = 4 + RADAR_WIDTH * RADAR_HEIGHT * 2;
export const RADAR_TIMEOUT_MS = 45000;
function radarDimensions(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;
  const candidates = [
    { width: buffer.readUInt16LE(0), height: buffer.readUInt16LE(2), littleEndian: true },
    { width: buffer.readUInt16BE(0), height: buffer.readUInt16BE(2), littleEndian: false }
  ];
  return candidates.find(item => item.width === RADAR_WIDTH && item.height === RADAR_HEIGHT && buffer.length === RADAR_BYTES) || null;
}
function radarPng(buffer) {
  const grid = radarDimensions(buffer);
  if (!grid) throw new Error("KMA radar binary grid header is invalid");
  const width = Math.min(900, grid.width), height = Math.max(1, Math.round(grid.height * width / grid.width));
  const pixels = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 4 + 1); pixels[row] = 0;
    const sourceY = grid.height - 1 - Math.min(grid.height - 1, Math.floor(y * grid.height / height));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(grid.width - 1, Math.floor(x * grid.width / width));
      const offset = 4 + (sourceY * grid.width + sourceX) * 2;
      const value = grid.littleEndian ? buffer.readInt16LE(offset) : buffer.readInt16BE(offset);
      const color = radarColor(value), target = row + 1 + x * 4;
      pixels[target] = color[0]; pixels[target + 1] = color[1]; pixels[target + 2] = color[2]; pixels[target + 3] = color[3];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), pngChunk("IHDR", header), pngChunk("IDAT", deflateSync(pixels, { level: 9 })), pngChunk("IEND", Buffer.alloc(0))]);
}
export async function radar(at, {request=fetchOk, makeUrl=kmaUrl}={}) {
  const rounded = new Date(Math.floor((at.getTime() - 10 * 60 * 1000) / (5 * 60 * 1000)) * 5 * 60 * 1000);
  const observedAt = isoKst(compact(rounded));
  const url = makeUrl("/api/typ01/cgi-bin/url/nph-rdr_cmp1_api", { tm: compact(rounded), cmp: "HSR", qcd: "MSK", obs: "ECHO", map: "HB", disp: "B" });
  // The ~13.3 MB body needs a distinct budget; at most two attempts as before.
  const response = await request(url,{timeoutMs:RADAR_TIMEOUT_MS,maxBytes:RADAR_BYTES});
  const binary = Buffer.from(await response.arrayBuffer());
  const image = radarPng(binary);
  return { image, meta: {
    status: "ready", kind: "observation", observedAt, imagePath: "./data/official/radar-hsr.png",
    legendIncluded: true, legendKind: "weatherhannun-dbz", product: "기상청 HSR 합성 레이더 반사도",
    legend: [{ minDbz: 0, color: "#63b5ff" }, { minDbz: 10, color: "#327fe0" }, { minDbz: 20, color: "#41be67" }, { minDbz: 30, color: "#f5d345" }, { minDbz: 40, color: "#f48b2e" }, { minDbz: 50, color: "#e04141" }, { minDbz: 60, color: "#9746bd" }]
  }};
}
function dataUrl(path, params) {
  if (!DATA_KEY) throw new Error("airkorea_key_missing");
  const url = new URL(path, "https://apis.data.go.kr");
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
  url.searchParams.set("serviceKey", DATA_KEY);
  url.searchParams.set("returnType", "json");
  return url;
}
function items(json) {
  const header = json && json.response && json.response.header;
  if (!header || String(header.resultCode) !== "00") throw new Error("airkorea_invalid_result_"+String(header?.resultCode||"unknown").replace(/[^a-z0-9]/gi,"").slice(0,12));
  const value = json.response.body && json.response.body.items;
  return Array.isArray(value) ? value : [];
}
async function airKorea() {
  const stationJson = await fetchOk(dataUrl("/B552584/MsrstnInfoInqireSvc/getMsrstnList", { numOfRows: "9999", pageNo: "1", addr: "" })).then(r => r.json());
  const stationMap = new Map(items(stationJson).map(row => [row.stationName, { lat: number(row.dmY), lon: number(row.dmX), address: row.addr || "" }]));
  const batches = [];
  for (let i=0;i<provinces.length;i+=3) {
    const group = await completeGroup(provinces.slice(i,i+3).map(sidoName => fetchOk(dataUrl("/B552584/ArpltnInforInqireSvc/getCtprvnRltmMesureDnsty", { numOfRows: "1000", pageNo: "1", sidoName, ver: "1.3" })).then(r => r.json()).then(items)));
    if (group.some(rows=>!rows.length)) throw new Error("airkorea_incomplete_province");
    batches.push(...group);
  }
  return batches.flat().map(row => {
    const station = stationMap.get(row.stationName);
    if (!station || station.lat === null || station.lon === null) return null;
    const measuredAt = typeof row.dataTime === "string" ? `${row.dataTime.replace(" ", "T")}:00+09:00` : null;
    return { stationId: row.stationName, stationName: row.stationName, measuredAt, lat: station.lat, lon: station.lon, address: station.address, pm10: number(row.pm10Value), pm25: number(row.pm25Value), grade: row.khaiGrade || null };
  }).filter(row => row && row.measuredAt);
}
const rights = [
  { provider: "기상청 API허브", sourceUrl: "https://apihub.kma.go.kr/", licenseUrl: "https://apihub.kma.go.kr/policy.do", license: "공공누리 유형별 출처표시 조건", approval: "GitHub Actions 인증키로 활용 승인 확인", verified: true },
  { provider: "한국환경공단 에어코리아", sourceUrl: "https://www.data.go.kr/data/15073861/openapi.do", licenseUrl: "https://www.data.go.kr/data/15073861/openapi.do", license: "공공저작물 출처표시·변경금지(제3유형), 제3자 권리 포함", approval: "공공데이터포털 운영계정 승인 상태 확인 필요", verified: true }
];
export async function refreshSnapshot({directory=outputDir, now=new Date(), baseline=null, collectors}={}) {
  const before = baseline || await readSnapshot(directory);
  const currentAt = new Date(Math.floor((now.getTime()-3600000)/3600000)*3600000);
  const previousAt = new Date(currentAt.getTime()-86400000);
  const jobs = collectors || {
    observations: async () => {
      const [current,previous] = await completeGroup([observations(currentAt),observations(previousAt)]);
      return {current,previous};
    },
    warnings: () => warnings(now), radar: () => radar(now), airKorea
  };
  const names = ["observations","warnings","radar","airKorea"];
  const results = await Promise.allSettled(names.map(name=>Promise.resolve().then(()=>jobs[name]())));
  const feed = before ? structuredClone(before.feed) : {schemaVersion:1,status:"ready",rights,kma:{},airKorea:{}};
  // Missing/failed warning MUST NOT inherit a new overall timestamp.
  feed.warningGeneratedAt = before?.feed.warningGeneratedAt || before?.feed.generatedAt || null;
  let image=before?.radar, changed=0;
  feed.sections = {...feed.sections};
  for (let i=0;i<names.length;i++) {
    const name=names[i], result=results[i], v=result.value;
    let accepted=false;
    if (result.status==="fulfilled") {
      if (name==="observations" && validObservations(v)) {
        const newest = rows => Math.max(...rows.map(r=>Date.parse(r.observedAt)));
        if (!before || (newest(v.current)>=newest(before.feed.kma.observations.current) && v.current.length>=0.8*before.feed.kma.observations.current.length && v.previous.length>=0.8*before.feed.kma.observations.previous.length)) {feed.kma.observations=v;accepted=true;}
      }
      if (name==="warnings" && Array.isArray(v) && (!feed.warningGeneratedAt || Date.parse(feed.warningGeneratedAt)<=now.getTime())) {
        feed.kma.warnings=v;feed.warningGeneratedAt=now.toISOString();accepted=true;
      }
      if (name==="radar" && Buffer.isBuffer(v?.image) && v.meta?.status==="ready" && Number.isFinite(Date.parse(v.meta.observedAt)) && (!before || Date.parse(v.meta.observedAt)>=Date.parse(before.feed.kma.radar.observedAt))) {feed.kma.radar=v.meta;image=v.image;accepted=true;}
      if (name==="airKorea" && Array.isArray(v) && v.length && v.every(r=>Number.isFinite(Date.parse(r.measuredAt)))) {
        const time=rows=>Math.max(...rows.map(r=>Date.parse(r.measuredAt)));
        if (!before || (time(v)>=time(before.feed.airKorea.measurements) && v.length>=0.8*before.feed.airKorea.measurements.length)) {feed.airKorea.measurements=v;accepted=true;}
      }
    }
    if (accepted) {changed++;feed.sections[name]={state:"ready",updatedAt:now.toISOString()};}
    else {
      const reason = result.status==="rejected" ? String(result.reason?.message||"provider_error").replace(/https?:\/\/\S+/g,"[redacted]").replace(/(?:authKey|serviceKey)=[^\s&]+/gi,"credential=[redacted]").slice(0,120) : "invalid_or_older_data";
      feed.sections[name]={...feed.sections[name],state:"retained",lastFailureAt:now.toISOString(),reason};
      console.warn("official_section_retained",name,reason);
    }
  }
  if (!changed && before) return {changed:0,degraded:true,feed:before.feed};
  feed.generatedAt=now.toISOString();
  await persistSnapshot(directory,feed,image);
  console.log("official snapshot sections refreshed:",changed,"of",names.length);
  return {changed,degraded:changed<names.length,feed};
}
async function main() {
  if (process.argv.includes("--restore")) {
    const restored=await restoreSnapshot(outputDir);
    console.log("last-good baseline:", restored ? restored.feed.generatedAt : "none");
    return;
  }
  if (!KMA_KEY && !DATA_KEY) {
    // Keep existing valid baseline rather than overwrite operational data with placeholders.
    if (!await readSnapshot(outputDir)) throw new Error("no verified last-good snapshot and required secrets missing");
    console.log("official snapshot unchanged: missing provider secrets");
    if (process.env.GITHUB_OUTPUT) {
      const {appendFile}=await import("node:fs/promises");
      await appendFile(process.env.GITHUB_OUTPUT,"changed=false\ndegraded=true\n");
    }
    return;
  }
  const result=await refreshSnapshot();
  if (process.env.GITHUB_OUTPUT) {
    const {appendFile}=await import("node:fs/promises");
    await appendFile(process.env.GITHUB_OUTPUT,"changed="+(result.changed>0)+"\ndegraded="+result.degraded+"\n");
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1]) main().catch(error=>{console.error(error.message);process.exitCode=1;});

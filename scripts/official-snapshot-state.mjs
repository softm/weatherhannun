import {readFile, writeFile, mkdir, rename} from "node:fs/promises";
import {join} from "node:path";
import {createHash} from "node:crypto";
const digest=bytes=>createHash("sha256").update(bytes).digest("hex");

const validTime = value => Number.isFinite(Date.parse(value));
const png = value => Buffer.isBuffer(value) && value.length > 24 && value.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
export function validObservations(value) {
  if (!Array.isArray(value?.current) || !Array.isArray(value?.previous) || !value.current.length || !value.previous.length) return false;
  const good = r => r.stationId && validTime(r.observedAt) && Number.isFinite(r.lat) && Number.isFinite(r.lon) && Number.isFinite(r.temperature);
  if (!value.current.every(good) || !value.previous.every(good)) return false;
  const before = new Map(value.previous.map(r => [r.stationId, Date.parse(r.observedAt)]));
  return value.current.some(r => Date.parse(r.observedAt) - before.get(r.stationId) === 86400000);
}
export function validSnapshot(feed, radar) {
  return feed?.schemaVersion === 1 && feed.status === "ready" && validTime(feed.generatedAt)
    && validObservations(feed.kma?.observations) && Array.isArray(feed.airKorea?.measurements)
    && feed.airKorea.measurements.length > 0 && Array.isArray(feed.kma?.warnings)
    && feed.kma?.radar?.status === "ready" && validTime(feed.kma.radar.observedAt) && png(radar) && (!feed.kma.radar.sha256 || feed.kma.radar.sha256===digest(radar));
}
export async function readSnapshot(directory) {
  try {
    const feed = JSON.parse(await readFile(join(directory,"latest.json"),"utf8"));
    const radar = await readFile(join(directory,"radar-hsr.png"));
    return validSnapshot(feed,radar) ? {feed,radar} : null;
  } catch { return null; }
}
export async function persistSnapshot(directory, feed, radar) {
  if (!validSnapshot(feed,radar)) throw new Error("refusing incomplete official snapshot");
  await mkdir(directory,{recursive:true});
  const latestFile = join(directory,"latest.json"), radarFile = join(directory,"radar-hsr.png");
  // No Pages artifact is built until both files have been successfully staged.
  const withHash={...feed,kma:{...feed.kma,radar:{...feed.kma.radar,sha256:digest(radar)}}};
  await writeFile(latestFile+".tmp", JSON.stringify(withHash,null,2)+"\n");
  await writeFile(radarFile+".tmp",radar);
  await rename(radarFile+".tmp",radarFile);
  await rename(latestFile+".tmp",latestFile);
}
export async function restoreSnapshot(directory, fetchImpl=fetch) {
  const cached = await readSnapshot(directory);
  let deployed = null;
  try {
    const root = "https://weather.softm.net/data/official/";
    const get = async path => {
      const r = await fetchImpl(root+path,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12000)});
      if (!r.ok) throw new Error("public_snapshot_http_"+r.status);
      return r;
    };
    const feed = await (await get("latest.json")).json();
    const radar = Buffer.from(await (await get("radar-hsr.png")).arrayBuffer());
    if (validSnapshot(feed,radar)) deployed = {feed,radar};
  } catch { console.warn("Public last-good snapshot unavailable; checking durable cache"); }
  const best = [cached,deployed].filter(Boolean).sort((a,b)=>Date.parse(b.feed.generatedAt)-Date.parse(a.feed.generatedAt))[0];
  if (best) await persistSnapshot(directory,best.feed,best.radar);
  return best || null;
}

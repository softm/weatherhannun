const CACHE_ID = "official_warnings_v1";
export const MAX_WARNING_AGE_MS = 30 * 60 * 1000;

const configured = value => Boolean(value && value !== "UNCONFIGURED");
const pad = value => String(value).padStart(2, "0");
function compactKst(date) {
  const shifted = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  return `${shifted.getUTCFullYear()}${pad(shifted.getUTCMonth() + 1)}${pad(shifted.getUTCDate())}${pad(shifted.getUTCHours())}${pad(shifted.getUTCMinutes())}`;
}
function isoKst(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}T${digits.slice(8, 10)}:${digits.slice(10, 12) || "00"}:00+09:00`;
}

// API Hub disp=0 is CSV; legacy responses can also be whitespace-delimited.
// Preserve names containing spaces/commas and reject malformed quoting.
function warningFields(line) {
  if (!line.includes(",")) return line.trim().split(/\s+/);
  const fields = [];
  const pattern = /\s*(?:"((?:[^"]|"")*)"|([^",]*))\s*(,|$)/gy;
  let offset = 0;
  while (offset < line.length) {
    pattern.lastIndex = offset;
    const match = pattern.exec(line);
    if (!match || pattern.lastIndex === offset) return null;
    fields.push((match[1] !== undefined ? match[1].replace(/""/g, '"') : match[2]).trim());
    offset = pattern.lastIndex;
    if (!match[3]) break;
    if (offset === line.length) fields.push("");
  }
  // A terminal CSV separator is allowed only after all nine columns.
  if (fields.length === 10 && fields[9] === "") fields.pop();
  return fields;
}
function warningTime(value) {
  if (!/^\d{12}$/.test(value)) return null;
  const iso = isoKst(value);
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) && compactKst(date) === value ? iso : null;
}
function warningRow(line) {
  return warningPart(warningFields(line));
}
function warningPart(part) {
  if (!part || part.length !== 9 || part.slice(0,4).some(v=>!v)) return null;
  if (!/^[WRCDONVTSYHF]$/.test(part[6]) || !/^[123]$/.test(part[7]) || !/^[1-7]$/.test(part[8])) return null;
  const announcedAt = warningTime(part[4]), effectiveAt = warningTime(part[5]);
  if (!announcedAt || !effectiveAt) return null;
  return {
    upperRegionCode: part[0], upperRegionName: part[1], regionCode: part[2], regionName: part[3],
    announcedAt, effectiveAt, warningCode: part[6], level: part[7], command: part[8]
  };
}
const contentLines = raw => raw.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
const isHeader = line => /^REG_UP[\s,]+REG_UP_KO[\s,]+REG_ID[\s,]+REG_KO[\s,]+TM_FC[\s,]+TM_EF[\s,]+WRN[\s,]+LVL[\s,]+CMD$/.test(line);
export function parseOfficialWarningText(text) {
  return contentLines(String(text || "")).filter(line=>!line.startsWith("#") && !isHeader(line)).map(warningRow).filter(Boolean);
}

// A 200 HTML/error body or a malformed row must never become "no warnings".
// A framed response must be complete, even if its first rows are valid.
export function parseVerifiedWarningText(text) {
  const lines = contentLines(String(text || "").replace(/^\uFEFF/,""));
  const invalid = reason => { throw new Error("invalid_official_warning_response:"+reason); };
  if (lines.some(line=>/<(?:!doctype|html|body)|error|오류|인증|실패|denied/i.test(line))) invalid("provider_error_body");
  const start = lines.indexOf("#START7777"), end = lines.indexOf("#END7777");
  const framed = start !== -1 || end !== -1;
  if (framed && (start !== 0 || end !== lines.length-1 || end <= start || lines.lastIndexOf("#START7777") !== start || lines.lastIndexOf("#END7777") !== end)) invalid("incomplete_frame");
  const rows = lines.filter(line=>!line.startsWith("#") && !isHeader(line));
  const parsed = rows.map(warningRow);
  if (rows.length && parsed.every(Boolean)) return parsed;
  if (!rows.length && framed) return [];
  return invalid(rows.length ? "malformed_row" : "unverified_empty");
}

// API Hub documents disp=1 (JSON). The authenticated CSV response can lack
// an END marker and has extra columns, so never relax CSV framing to accept it.
// A complete JSON array is the verified transport envelope; every row must
// contain the documented fields and pass the same semantic checks as CSV.
const WARNING_JSON_FIELDS = ["REG_UP","REG_UP_KO","REG_ID","REG_KO","TM_FC","TM_EF","WRN","LVL","CMD"];
// JSON uses Korean labels (observed 풍랑/강풍, 예비/주의, 발표).
// Also accept documented coded values, preserving the existing client contract.
const WARNING_KIND = new Map(Object.entries({"강풍":"W","호우":"R","한파":"C","건조":"D","폭풍해일":"O","지진해일":"N","풍랑":"V","태풍":"T","대설":"S","황사":"Y","폭염":"H","안개":"F"}));
const WARNING_LEVEL = new Map(Object.entries({"예비":"1","예비특보":"1","주의":"2","주의보":"2","경보":"3"}));
const WARNING_COMMAND = new Map(Object.entries({"발표":"1","대치":"2","해제":"3","대치해제":"4","연장":"5","변경":"6","변경해제":"7"}));
export function parseVerifiedWarningJson(text) {
  const invalid = reason => { throw new Error("invalid_official_warning_response:"+reason); };
  const raw = String(text || "").replace(/^\uFEFF/,"").trim();
  if (/<(?:!doctype|html|body)/i.test(raw)) invalid("provider_error_body");
  let value;
  try { value = JSON.parse(raw); } catch { return invalid("invalid_json"); }
  if (!Array.isArray(value)) return invalid("invalid_json_shape");
  const rows = value.map(item=>{
    if (!item || typeof item !== "object" || Array.isArray(item) || !WARNING_JSON_FIELDS.every(key=>Object.hasOwn(item,key) && typeof item[key]==="string")) return null;
    const part = WARNING_JSON_FIELDS.map(key=>item[key].trim());
    part[6] = WARNING_KIND.get(part[6]) ?? part[6];
    part[7] = WARNING_LEVEL.get(part[7]) ?? part[7];
    part[8] = WARNING_COMMAND.get(part[8]) ?? part[8];
    return warningPart(part);
  });
  if (!rows.every(Boolean)) return invalid("malformed_row");
  // Only a syntactically complete, explicit [] is verified no-warning data.
  return rows;
}

export async function collectOfficialWarnings(apiKey, dependencies = {}, at = new Date()) {
  if (!configured(apiKey)) throw new Error("kma_api_hub_key_missing");
  const url = new URL("https://apihub.kma.go.kr/api/typ01/url/wrn_now_data_new.php");
  for (const [key, value] of Object.entries({fe: "f", tm: compactKst(at), disp: "1", help: "0", authKey: apiKey})) {
    url.searchParams.set(key, value);
  }
  const request = dependencies.fetch || fetch;
  const options = {headers: {"user-agent": "weatherhannun-official-warning/1.0"}};
  if (!dependencies.fetch) options.signal = AbortSignal.timeout(7000);
  const response = await request(url, options);
  if (!response.ok) throw new Error(`kma_warning_http_${response.status}`);
  const warnings = parseVerifiedWarningJson(await response.text());
  return {
    schemaVersion: 1,
    status: "ready",
    generatedAt: at.toISOString(),
    rights: [{provider: "기상청 API허브", sourceUrl: "https://apihub.kma.go.kr/", verified: true}],
    kma: {warnings}
  };
}

export function warningSnapshotFresh(snapshot, now = Date.now()) {
  if (!snapshot || snapshot.schemaVersion !== 1 || snapshot.status !== "ready" || !Array.isArray(snapshot.kma?.warnings)) return false;
  const generated = Date.parse(snapshot.generatedAt);
  const age = now - generated;
  return Number.isFinite(generated) && age >= -10 * 60 * 1000 && age <= MAX_WARNING_AGE_MS;
}

async function readSnapshot(env) {
  const row = await env.DB.prepare("SELECT payload,fetched_at_ms FROM weather_cache WHERE id=?").bind(CACHE_ID).first();
  if (!row?.payload) return null;
  try { return JSON.parse(row.payload); } catch { return null; }
}

async function writeSnapshot(env, snapshot) {
  await env.DB.prepare("INSERT INTO weather_cache (id,country,payload,fetched_at_ms) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload,fetched_at_ms=excluded.fetched_at_ms,country=excluded.country")
    .bind(CACHE_ID, "KR_OFFICIAL", JSON.stringify(snapshot), Date.now()).run();
}

export async function refreshOfficialWarnings(env, dependencies = {}) {
  const collect = dependencies.collect || collectOfficialWarnings;
  const snapshot = await collect(env.KMA_API_HUB_KEY, dependencies);
  if (!warningSnapshotFresh(snapshot)) throw new Error("invalid_official_warning_snapshot");
  await writeSnapshot(env, snapshot);
  return snapshot;
}

export async function getOfficialWarnings(env, dependencies = {}) {
  const stored = await readSnapshot(env);
  if (warningSnapshotFresh(stored)) return stored;
  return refreshOfficialWarnings(env, dependencies);
}

export function officialWarningsConfigured(env) {
  return configured(env?.KMA_API_HUB_KEY);
}


// Health only: never invoke the provider, refresh a lease, or write D1.
export async function warningCacheFreshness(env, now=Date.now()) {
  try {
    const snapshot = await readSnapshot(env);
    if (!snapshot) return {ready:false,reason:"warning_cache_missing_or_invalid"};
    if (!warningSnapshotFresh(snapshot,now)) return {ready:false,reason:"warning_cache_stale_or_invalid"};
    return {ready:true,reason:null,generatedAt:snapshot.generatedAt,count:snapshot.kma.warnings.length};
  } catch { return {ready:false,reason:"warning_cache_read_failed"}; }
}

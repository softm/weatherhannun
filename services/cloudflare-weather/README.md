# 날씨한눈 Cloudflare Workers + D1 배포 가이드

기준: [이전 설계서](../../docs/CLOUDFLARE-MIGRATION-DESIGN.md) · [API 명세](../../docs/CLOUDFLARE-API-SPEC.md)

이 프로젝트는 기존 Firebase `weatherApi` / `weatherHealth`의 `weatherhannun.v2` 응답을 유지하면서
Cloudflare Workers + D1으로 이전하는 서버 코드입니다. 웹은 GitHub Pages를 계속 사용합니다.
티맵자동실행 Firestore, 기존 Google Cloud API, 공통 로그인, TTS는 변경하지 않습니다.

## 배포 상태 (2026-11-11)

- Worker 소스·Wrangler·D1 마이그레이션·GitHub Actions CI는 `main`에 푸시됨.
- Wrangler 번들, D1 로컬 마이그레이션, 실제 로컬 HTTP 테스트 성공.
- 실제 원격 Cloudflare 스테이징 배포는 **아직 성공하지 않음**.
- GitHub Actions 실행에서 `CLOUDFLARE_API_TOKEN` 및 `CLOUDFLARE_ACCOUNT_ID` 누락으로 스테이징 배포 단계가 안전하게 생략됨.
- 운영 웹·Android의 Google Cloud URL은 **변경하지 않음**. 실응답 검증 없이는 변경 금지.

## 1. GitHub Actions 자동 배포 설정

GitHub 저장소 [Settings → Secrets and variables → Actions](https://github.com/softm/weatherhannun/settings/secrets/actions)에
다음 Secret을 등록합니다. 기존 Environment `cloudflare-weather`를 쓰거나 Repository Secrets를 사용합니다.

| Secret | 필요성 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | 필수. Cloudflare Workers 생성·배포와 D1 목록·생성·수정 권한 |
| `CLOUDFLARE_ACCOUNT_ID` | 필수. 대상 Cloudflare 계정 ID |
| `KMA_API_KEY` | 국내 예보 실응답에 필수. 기상청 공공데이터포털 단기·초단기 서비스키 |
| `KMA_API_HUB_KEY` | 공식 특보에 필수. 기상청 API허브 특보현황 조회 인증키 |
| `AIRKOREA_API_KEY` | 선택. stationName 요청의 AirKorea 실측 |

Google Cloud의 Secret Manager에 키가 있었다고 해도 GitHub Actions에는 자동 전달되지 않습니다.
Cloudflare 계정에 기존 사용 가능 API Token이 없다면 계정에서 권한을 제한해 새 토큰을 발급해야 합니다.
토큰과 인증키를 채팅·Git 커밋·GitHub Pages 리소스에 기록하지 마세요.

`main`에 Worker 소스나 배포 Workflow가 푸시되면 다음 순서로 동작합니다.

1. Node 테스트 / Wrangler 실제 번들 검사.
2. 로컬 D1 버전 마이그레이션 / Wrangler 로컬 HTTP 통합검사.
3. Secrets가 있으면 `weatherhannun-staging` D1 생성 또는 기존 UUID 재사용.
4. `wrangler d1 migrations apply DB --remote` 실행.
5. `weatherhannun-api-staging` Worker 배포 후 키를 Worker Secrets에 저장.
6. 배포 출력으로 실제 workers.dev URL을 확인하고 Health·런던·서울·공식 특보·CORS를 실측.
7. 검증 JSON을 GitHub Actions artifact로 저장. 실패·키 미설정은 구분해 기록.

Secrets 누락 시 GitHub Actions의 테스트 단계는 성공해도 **실제 Cloudflare 배포는 생략**됩니다.
[GitHub Actions 확인](https://github.com/softm/weatherhannun/actions/workflows/deploy-cloudflare-weather.yml)

## 2. Wrangler CLI 직접 배포

```bash
cd services/cloudflare-weather
npm install
npm ci --prefix ../weather-api
npx wrangler login
# Cloudflare 계정 인증 완료 후:
node scripts/provision-d1.mjs staging
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy
# 인증키가 있다면 명령 실행 후 별도 입력:
npx wrangler secret put KMA_API_KEY --config wrangler.toml
npx wrangler secret put KMA_API_HUB_KEY --config wrangler.toml
npx wrangler secret put AIRKOREA_API_KEY --config wrangler.toml
```

`scripts/provision-d1.mjs`은 비대화식 환경변수 `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`를 확인합니다.
로컬 `wrangler login`만 사용한다면 환경변수 대신 인증 방식에 맞춰 스크립트를 조정하거나 Wrangler CLI로
D1을 만들고 실제 UUID를 `wrangler.toml`에 주입하세요. (현재 GitHub Actions는 토큰 방식으로 구성했습니다.)

## 3. 스테이징 / 운영 분리

| 환경 | Worker | D1 |
|---|---|---|
| staging | `weatherhannun-api-staging` | `weatherhannun-staging` |
| production | `weatherhannun-api` | `weatherhannun` |

운영 배포는 GitHub Actions `workflow_dispatch`에서 `target=production`을 선택하고
`confirmation=DEPLOY_PRODUCTION`을 입력한 경우에만 실행합니다.
운영 환경 Secrets는 `cloudflare-weather-production`으로 분리합니다.
기존 운영 앱 연결 주소는 배포 성공만으로 자동 변경되지 않습니다.

## 4. API 검증

```bash
node scripts/smoke-remote.mjs 'https://실제배포된워커.실제계정.workers.dev'
```

이 스크립트는 `weather-deployment-status.json`을 출력합니다.
해외 MET Norway 200, 국내 KMA 200, 30분 이내 공식 특보 스냅샷, DB Health 200 등 모든 조건이 충족된 뒤에만
`productionCutoverReady=true`로 표시합니다.
국내 키가 미설정되어 503이 반환되면 국내 기능은 아직 복구되지 않은 것입니다.

검증 후 웹 `weather-provider-core.js`의 `FORECAST_ENDPOINT`, 목적지 비교 `location-compare-core.js`의 별도 `FORECAST_ENDPOINT`,
Android 저장소 `WeatherForecastClient.kt`의 `COMMON_API`를 각각 변경해야 합니다.
TTS 메타 태그는 별개의 Google Cloud API이므로 별도 마이그레이션 대상입니다.

## 5. 무료 플랜·보호

Workers Free 계정 전체 일 10만 요청, CPU 10ms/요청 제한.
Rate Limiting Binding은 IP 기준 분당 240회로 설정(Cloudflare 위치별 **근사** 제한)하며
엄격한 글로벌 한도는 아닙니다. D1 무료 사용량, 기상청 원천 API 호출량,
캐시 적중률과 지연시간을 별도로 측정하세요.
국내 키 미설정 시 서버가 임의 수치를 생성하지 않고 503으로 실패하도록 구성되어 있습니다.
`/officialWarnings`는 10분 cron과 요청 시 재검증을 함께 사용하며, 30분을 넘긴 저장값은 현재 특보로 반환하지 않습니다.

## 6. KV 기반 이전 시도와 구분

`wrangler.kv.template.toml`, `scripts/deploy-git.mjs`, `src/kv-backend.mjs`은
초기 KV 실험 구현으로 보존합니다. **현재 권장·기본 CI/CD는 D1 기반 Wrangler 배포**이며,
KV 플랜용 Build 연동을 운영 전환의 근거로 사용하지 않습니다.


### P1 collection recovery and freshness

- `/weatherHealth` is connectivity/configuration only. `/weatherFreshness` reads the Seoul and London D1 keys without upstream calls; it returns 503 for missing, expired, invalid or stale forecasts. It is a representative check, not evidence that every location is fresh.
- Fresh writes require the expected provider, actual issuance/fetch time, and an unexpired hourly horizon. Failed refreshes keep last-good D1 records; the frontend still limits stale display. The new public origin `https://weather.softm.net` is explicitly allowed.
- Cron remains at 10 minutes; its batch is constrained to six locations, concurrency three, one attempt per provider call. Interactive model requests have two bounded attempts for transient network/5xx only; 429 and auth errors do not retry. Attempt leases prevent duplicate updates and rotate failed locations. No data deletion or migration.
- The Pages job restores the last successfully deployed official snapshot from Actions cache or the public domain, then refreshes the four independent sections. Unavailable sections retain their original timestamps; warnings never inherit a new timestamp from a different section. A missing baseline plus incomplete collection blocks deployment. A degraded scheduled collection reports failure after preserving or publishing validated retained sections. The PR workflow runs only local/dry-run verification.
- The current production Worker log and authenticated upstream responses must still be checked before declaring recovery. These changes address reproduced code paths, not proof of the current external provider outage's root cause.

### Static warning and radar residual recovery (2026-12-24)

- Pages run [51498477043](https://github.com/softm/weatherhannun/actions/runs/51498477043) refreshed observations and AirKorea but retained warnings (`invalid_official_warning_response`) and radar (`network_timeout`). The Worker warning path was separately healthy. The upstream raw bodies were not retained; the precise provider-side causes remain unverified.
- [KMA API Hub warning specification](https://apihub.kma.go.kr/apiList.do?apiMov=%ED%8A%B9.%EC%A0%95%EB%B3%B4+%EC%9E%90%EB%A3%8C+%EC%A1%B0%ED%9A%8C&seqApi=10&seqApiSub=288): `disp=0` CSV with nine fields. The shared parser accepts CSV or legacy whitespace, validates all rows and KST calendar times, rejects incomplete frames and error bodies, and accepts an empty result only with explicit START/END framing. Safe failure codes distinguish provider error body, incomplete frame, malformed row and unverified empty. No raw body or credential is logged. The 30-minute warning freshness policy is unchanged.
- [KMA radar specification](https://apihub.kma.go.kr/apiList.do?seqApi=5): HB HSR binary is 2305 × 2881 signed 16-bit samples plus 4 header bytes (13,281,414 bytes). The static collector uses a radar-only 45-second deadline per attempt, at most two attempts and a bounded response body; exact grid/length validation rejects truncated or unexpected payloads. Fatal HTTP/auth/429 and oversized responses are not retried. Network diagnostics distinguish headers/body and timeout/error, never query strings. Other providers retain previous budgets.
- Retained warning timestamps, validated observation records and the last-good PNG remain unchanged on failures. D1 schema, cache keys, writes on failed warning refresh, Cron cadence and deployment policy are unchanged. Regression fixtures are synthetic, not a live upstream recovery claim; authenticated responses must be verified after a separately authorized deployment.

### KMA warning frame / JSON compatibility (2026-12-24)

- Production Pages [51502282195](https://github.com/softm/weatherhannun/actions/runs/51502282195) retained the warning section with `incomplete_frame`; Worker [51502282180](https://github.com/softm/weatherhannun/actions/runs/51502282180) returned HTTP 502 for official warnings. Radar recovered and existing observations/D1 were preserved.
- Read-only authenticated structure probes [51503059472](https://github.com/softm/weatherhannun/actions/runs/51503059472) and [51503192533](https://github.com/softm/weatherhannun/actions/runs/51503192533) reproduced the issue: HTTP 200 CSV at the historical and current times contained 22 rows, a START marker after an initial comment, no END marker, and 11 comma-separated fields; documented `disp=1` returned a complete JSON array of 22 objects. [51503751170](https://github.com/softm/weatherhannun/actions/runs/51503751170) confirmed public Korean kind, level and command labels (풍랑/강풍, 예비/주의, 발표). Do not strip missing CSV framing or trust partially parsed rows.
- Both warning collectors request the documented JSON format. Validate the complete JSON array and all nine documented fields; normalize only documented/observed labels to the existing warning codes, retain date validation and reject unknowns. Only an explicit valid empty JSON array represents no warning. No changes to radar/observations/AirKorea collection, API attempt limits, schedule, 30-minute warning freshness, D1 database or schema, or deployment settings.
- Final authenticated read-only replay [51503883056](https://github.com/softm/weatherhannun/actions/runs/51503883056) at 2026-12-24 12:52 KST succeeded after transient network failures: HTTP 200, 22 upstream rows, 22 parsed rows, 22 Worker rows, 22 static rows, identical normalized outputs. One response was reused in memory by both collectors; no raw response, URL, credential or D1 access. Temporary probe workflow removed from final PR. This is not a production deployment or post-deploy recovery claim.

### Integrated operations stability (Draft verification, 2026-12-24 KST)

- Evidence: scheduled Pages run [51555714579](https://github.com/softm/weatherhannun/actions/runs/51555714579) restored the last-good cache and retained all four sections after header-stage network errors; it failed without publishing. Push run [51505093199](https://github.com/softm/weatherhannun/actions/runs/51505093199) uploaded successfully but deploy-pages found two artifacts named `github-pages`. Neither log proves the upstream vendor's internal cause.
- Pages names the artifact with run ID and attempt; the same name is passed to deploy-pages. A read-only metadata gate checks the uploaded ID, exact unique name, expiration and nonzero size, with at most five checks (2s between checks, 5s/request). Rate-limit/auth failures, duplicates and identity mismatches fail closed. No automatic redeploy, collection rerun, schedule change or cache-key change.
- Static collection keeps the existing two attempts for transport/5xx only, no retry for HTTP 429 or auth failures. Failed parallel subgroups drain in-flight requests before returning; other sections continue independently. Model provider errors distinguish header/body timeout, network error and invalid JSON without logging raw responses or credentialed URLs. Invalid JSON is not retried. Existing Worker cron (six locations, three concurrent, one attempt per provider call), interactive retry limits, warning parsing and storage remain unchanged.
- `/weatherFreshness?scope=integrated` additionally reads the D1 warning row without lease, refresh or write; both forecast probes also check the stored D1 fetch time. Existing unscoped response is compatible. 503 means missing, stale, invalid or unreadable cache, not necessarily an outage of every location. `/weatherHealth` only checks configuration/connectivity.
- Run `node scripts/check-weather-freshness.mjs` for read-only integrated health. It fetches only public Pages JSON/PNG and Worker health/freshness, never `/weatherApi` or `/officialWarnings` (which can trigger refresh). Exit 1 if any check fails or the integrated Worker contract has not yet been deployed. Static checks use per-record source times: all observation rows ≤2h, air rows ≤4h (fresh/total counts reported), warning-specific timestamp ≤30min, radar ≤30min (operational health threshold) and matching SHA-256. Future skew ≤10min. This is a strict aggregate health diagnostic, not a change to UI availability or collection policy. No new scheduled requests.
- Local tests use fixtures only. Production D1 internals and provider-side/Cron logs require authorized Cloudflare read access; the public health endpoints alone cannot prove all records or Cron runs are healthy.

### 2026-12-25 scheduled freshness follow-up (proposal)
- GitHub scheduled run creation times 2026-12-24 18:28:37 and 2026-12-25 01:46:49 KST (runs 51555714579 and 51627890821) are 438 minutes apart despite the existing 15-minute cron. The latter collected 4/4 sections and deployed within two minutes. GitHub documents delayed/dropped schedule events under load (https://docs.github.com/en/actions/how-tos/troubleshoot-workflows#scheduled-workflows-running-at-unexpected-times). Exact platform-side incident cause cannot be inferred from run metadata. Keep the existing off-hour schedule and concurrency configuration; add a single bounded read of Actions metadata reporting actual run creation gap and runner age (warning over 30 minutes; no dispatch, backfill, retry, or provider request). A missing run cannot emit its own warning; external read-only monitoring is still required to detect absence. This does not guarantee GitHub schedule delivery.
- D1 read-only SQL on 2026-12-25 KST: Seoul (kr_60_127) last activity 00:00:37, last attempt/save 01:20:47; London (global_51p51_m0p13) last activity 2026-12-24 21:55:36, last attempt/save 23:50:39. Both expired the 2-hour active window while the health endpoint still checks these fixed keys. This explains the observed stale representative caches without proving a provider outage or a missed Worker invocation.
- Cron now prioritizes only the two already registered, already cached representative keys when their cache timestamp is due (10/30 minutes). This limited eligibility exception prevents idle probe starvation without creating new locations or artificially touching last-active timestamps. It can use otherwise-unused slots; at most two of six go to priority probes, all other candidates still require recent activity, and fresh inactive probes are skipped. The existing two-minute attempt lease, missing-KMA-secret guard, 10-minute Cron cadence, six-location cap, three concurrent workers, one scheduled attempt, interactive retries, D1 schema, conditional last-good upserts, warning policy and freshness thresholds remain unchanged. Existing budget is not expanded. The aggregate Cron summary logs counts per provider and trigger delay without credentials or location IDs; completed means collection/write attempt completed, not necessarily a changed row (older issue timestamps remain protected). No provider request is performed by health.
- Verify after a separately approved deploy: observe naturally scheduled Pages and Worker runs; check per-provider selection/completion/failure, representative fetch times, original D1 key set, exact artifact ID and integrated health. Even with this change, upstream failures or a delayed Cron may produce a genuine stale status; do not weaken thresholds to force green. Rollback: revert the feature commit through the usual separately approved PR; no data migration or cleanup needed.

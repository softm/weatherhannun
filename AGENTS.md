## 한눈·해요 공통 개발 기준 (작업 전 필수 참조)

- 모든 신규 개발·수정·검토 작업을 시작하기 전에 [중앙 AGENTS.md](https://github.com/softm/hannun-development-standards/blob/main/AGENTS.md), [COMMON-LIBRARIES.md](https://github.com/softm/hannun-development-standards/blob/main/COMMON-LIBRARIES.md), [library-inventory.json](https://github.com/softm/hannun-development-standards/blob/main/library-inventory.json), [WEB-MAP.md](https://github.com/softm/hannun-development-standards/blob/main/WEB-MAP.md) 및 해당 분야의 세부 지침을 우선 확인한다.
- 대상 서비스 최신 main과 현재 적용된 공통 라이브러리의 실제 버전/commit, 공개 API, 호환성 및 중복 구현을 먼저 확인한다. 재사용 기능은 독립 공통 모듈을 우선 사용하며 전체 앱 템플릿이나 공통 소스를 복제하지 않는다.
- 중앙 기준을 접근할 수 없으면 해당 사실을 기록하고 기존 pin과 서비스 동작을 유지한다. 사용자 최신 지시 및 서비스별 승인된 예외를 우선하며 고유 기능·데이터·테마·운영 설정은 보존한다.
- 공통 라이브러리 변경은 호환성, 고정 버전, 검증 및 롤백을 기록한다. main 병합·운영 배포·릴리스·앱 게시·광고/인증 변경은 별도 요청 범위에서만 수행한다.

# AGENTS.md — 날씨한눈 배포 기준 (2026-10-26)

## 단일 운영 원칙

- **소스의 기준은 오직 [softm/weatherhannun](https://github.com/softm/weatherhannun) `main` 브랜치입니다.**
- **공식 운영 웹앱은 오직 [GitHub Pages](https://softm.github.io/weatherhannun/)입니다.**
- 배포는 `.github/workflows/pages.yml` (GitHub Actions → GitHub Pages)을 통해서만 수행합니다.
- Vercel, Netlify 또는 기타 별도 호스팅 프로젝트를 만들거나 이 날씨 앱을 배포하지 않습니다.
- 날씨한눈의 README, 앱 공유 링크, 중앙 프로젝트 목록, Android WebView 링크는 모두 위 GitHub Pages 공식 URL을 사용합니다.
- 기존 외부 호스팅의 잔여 링크를 발견하면 GitHub Pages 주소로 교체합니다.
- Vercel 관련 구성·토큰·Secrets를 이 저장소에 추가하지 않습니다.

## 배포 점검

1. 소스 수정 → `main` 브랜치 커밋/푸시
2. [Publish WeatherHannun](https://github.com/softm/weatherhannun/actions/workflows/pages.yml) 정상 완료 확인
3. `https://softm.github.io/weatherhannun/`의 실제 화면, 위치 권한, 지역 저장·수정·삭제 검증
4. 문제가 발생하면 GitHub Pages 배포·캐시 및 스크립트를 수정합니다. 별도 호스팅에 대체 배포하지 않습니다.

## 개인정보

- GPS 좌표는 명시적 위치 권한 또는 사용자의 위치 선택과 연동합니다.
- 사용자가 공유 버튼을 누르기 전에는 URL에 선택 좌표를 자동 추가하지 않습니다.
- 현재 날씨 데이터는 모델 예보이며 기상청 공식 실황·특보로 표시하지 않습니다.

## 데이터 이용권

Open-Meteo 비상업 무료 API의 상업적 이용 조건을 준수하고, 광고 추가 전 적법한 데이터 소스로 전환하거나 상업용 라이선스를 확보합니다.

## 문서 유지

- 사용자 동작, 판단 임계값, 데이터 계약, 개인정보 처리, 외부 인터페이스 또는 운영 제약처럼 이후 작업의 판단 근거가 되는 변경은 구현과 같은 변경에서 관련 문서를 갱신합니다.
- 알림의 제품 동작과 판정 기준은 `docs/ALERTS.md`를 기준 문서로 사용합니다. 설정값·문구·웹/Android 브리지 계약이 바뀌면 코드와 테스트뿐 아니라 이 문서도 함께 수정합니다.
- 이미 기준 문서가 있으면 그 문서를 보완하고, 같은 내용을 설명하는 중복 문서를 새로 만들지 않습니다. 사소한 기계적 수정은 별도 문서화하지 않습니다.

# 마켓플레이스

위젯·테마·언어 패키지의 저장소 형식, 볼트의 잠금, 받는 길을 정한다. `packages/core/src/marketFormat.ts`·`marketLock.ts`, `web/src/market/`, `server/src/market*.ts`, `app/src-tauri/src/market.rs` 를 고치는 사람이 읽는다. 패키지를 만드는 법은 사용자 문서 `docs/manual/en/how-to/publish-packages.md` 에, 저장소를 검사하고 색인을 만드는 CLI 는 별도 저장소 keyring-notes-marketplace 에 있다. 그 저장소가 core 를 커밋 해시로 받으므로 형식을 바꾸면 고정 해시도 올린다.

## 저장소 형식

정적 파일만으로 된다. 형식과 검사의 정본은 `marketFormat.ts` 다.

```
<저장소>/index.json
<저장소>/packages/<scope>/<name>/<version>/<파일>
```

- `index.json` 은 `format: 1`, `name`, `packages`(id → `type`·`versions`)다. 판마다 `engines.keyring` 과 파일 목록(`path`·`sha256`·`size`)이 있다. 이름·설명·작성자·라이선스·태그는 둘러보기 표시용이고, 설치와 적용은 sha256 을 확인한 매니페스트를 따른다.
- 묶음 파일이 아니라 **파일마다 sha256** 이다. 정적 호스팅에 그대로 올리고, 받는 쪽이 압축을 풀지 않는다.
- id 는 `@<scope>/<name>`(소문자·숫자·`-`), 판은 semver 다. `+build` 와 대문자 프리릴리스는 받지 않는다 — 판이 폴더 이름이 되므로 대소문자를 가리지 않는 파일 시스템에서 겹친다.
- **범위 `@keyring` 은 공식 저장소에서만 받는다.** 색인 읽기(`parseRepoIndex`)·설치 판정(`resolveInstall`)·잠금 읽기(`parseMarketplace`)가 모두 막는다. 이미 캐시에 있는 것도 쓰지 않게 하려면 잠금에서 막아야 한다.
- 크기와 시간 상한은 `MARKET_LIMITS` 다. 시간은 홉마다가 아니라 요청 하나 전체에 건다.

### 매니페스트

모든 패키지에 `keyring-package.json` 이 있다. 공통 필드는 `id`·`version`·`type`·`name`·`description`(언어별)·`author`·`license`·`engines.keyring` 이다(`parseManifest`).

| `type` | 파일 | 내용 |
| --- | --- | --- |
| `widget` | `frame.js`, 선택 `frame.css`·`messages/<lang>.json` | `widget`: `stateVersion`·`display`·`defaultState`, 선택 `dataFile` |
| `theme` | 없음 | `colors.light`·`colors.dark`(한쪽만 있어도 된다) |
| `language` | `messages.json` | 언어팩 형식(`meta`·`messages`) 그대로 |

- 받은 위젯은 늘 iframe 에서 돈다. 블록 형식과 실행 규칙은 `docs/guides/widgets.md`.
- 그림·글꼴은 JS·CSS 안에 넣어 온다. 자산 파일이 필요해지면 `format: 2` 로 넓힌다.

### 테마 토큰

- 테마는 `packages/core/src/themeTokens.ts` 의 `THEME_TOKENS` 에 있는 색 토큰만 바꾼다. 크기·글꼴·간격은 바꾸지 못한다.
- 값은 `isThemeColor` 를 지난 색만 받는다. **이 검사가 CSS 주입을 막는 유일한 자리다.** 시작 캐시에서 읽은 값도 다시 검사한다.
- 적용은 `html` 요소의 스타일에 토큰 값만 쓴다(`web/src/theme/apply.ts`). CSS 글을 만들지 않는다. `@develma/ui` 의 색(`--ui-*`)도 같은 자리에서 `createTheme` 으로 만들어 넣는다(`web/src/theme/uiTheme.ts`). 바탕·글·선·상태 색이 테마에 없으면 거기서 테마의 `--bg` 와 `--accent` 에 맞춰 만들고, 그 밖의 없는 토큰은 기본 테마 값이다.
- 본문과 배경의 대비가 `CONTRAST_MIN` 보다 낮으면 알리되 막지 않는다. 화면을 읽을 수 없게 됐을 때는 주소에 `?theme=default` 를 붙여 기본 테마로 연다.

## 설정과 잠금

공통 설정 파일 `keyring-settings.md` 의 `marketplace` 에 `repos`(저장소 목록)와 `packages`(잠금)를 둔다.

```yaml
marketplace:
  repos:
    - url: https://keyring-notes-marketplace.develma.com/
  packages:
    "@keyring/pomodoro": { version: 1.2.0, repo: https://keyring-notes-marketplace.develma.com/, sha256: { keyring-package.json: …, frame.js: … } }
```

- 저장소는 순서가 우선순위다. `repos` 가 없으면 공식 하나(`OFFICIAL_REPO_URL`)로 시작하고, 빈 목록은 사람이 지운 것으로 본다.
- **잠금이 원천이다.** 설치 화면을 거치지 않고 들어온 항목(손으로 고침, 동기화)도 받고, 잠금에서 빠진 것은 캐시에서 지운다. sha256 이 다르면 쓰지 않고 오류로 보인다.
- 설치한 뒤에는 잠금에 적힌 저장소에서만 받는다. 저장소 순서가 바뀌어도 다른 저장소로 넘어가지 않는다. 바꾸려면 먼저 제거한다.
- 읽지 못하는 잠금 항목은 `problems` 로 보이고, 그 항목의 파일은 받지도 쓰지도 지우지도 않는다.
- 앱의 판이 `engines.keyring` 에 맞지 않는 기기에서는 그 기기에서만 쓰지 않는다. 잠금은 바꾸지 않는다 — 다른 기기의 판을 끌어내리지 않는다.
- **동기화 병합은 잠금 항목 하나를 통째로 합친다**(`packages/core/src/settingsMerge.ts`). 값마다 합치면 한쪽의 `version` 과 다른 쪽의 `sha256` 이 섞인다. 둘 다 바꿨으면 판이 높은 쪽, 한쪽이 지우고 한쪽이 업데이트했으면 업데이트가 이긴다 — 제거가 이기면 그 위젯을 쓰던 블록이 다른 기기에서 갑자기 사라진다.
- 서명은 두지 않는다. 무결성은 sha256 과 잠금으로 본다.

## 화면

- 설정 → 마켓플레이스(`web/src/MarketSettings.tsx`)의 종류별 차이는 `MARKET_KINDS`(`web/src/market/view.ts`)에만 둔다.
- 모든 조작은 단추·입력·확인란으로 한다. 끌기로만 되는 조작을 두지 않는다.
- 위젯을 설치할 때는 외부와 통신할 수 있다는 것(WebRTC)을 알리고 확인받는다.
- 제거하면 잠금에서 빼고 캐시를 지운다. 그 위젯을 쓰는 블록은 원문과 「설치」 로 돌아가고, 고른 테마·언어가 지워졌으면 기본으로 돌아간다.

## 모드별로 누가 받는가

| 모드 | 받는 쪽 |
| --- | --- |
| 서버(웹·모바일, 서버에 붙은 데스크톱 앱) | 서버 |
| 앱 기기 볼트 + 서버 동기화 | 서버. 길의 문제로 실패하면 앱이 네이티브로 받는다 |
| 앱 기기 볼트, 동기화 없음 | 앱이 네이티브로 |
| 브라우저 기기 볼트 + 서버 동기화 | 서버 |
| 브라우저 기기 볼트, 동기화 없음 | 받지 않는다. 이미 캐시에 있는 것은 쓴다 |

길의 문제는 `web/src/market/source.ts` 의 `FALLBACK` 이 정한다. sha256·크기·매니페스트가 어긋난 것은 다른 길로 받아도 같으므로 대신 받지 않는다.

## 마켓 받기와 나가는 요청

서버와 앱에서 저장소로 나가는 요청을 어떻게 지키는지 정한다.

**누가 받는가.** 화면은 저장소에 직접 요청하지 않는다(CSP `connect-src 'self'` 그대로). 서버 모드는 서버(`server/src/marketCache.ts`)가 받고 화면은 `/api/market/*` 에서 가져온다. 데스크톱·모바일 앱 기기 볼트는 앱 명령 `market_fetch`(`app/src-tauri/src/market.rs`)로 받는다. 앱 + 동기화는 서버를 먼저 쓰고 길의 문제(닿지 못함·사설 거부·`http:` 거부·시간·리다이렉트·401)일 때만 네이티브로 대신 받는다. 브라우저 기기 볼트에 동기화가 없으면 받지 않는다(`web/src/market/source.ts` `pickSource`).

**이름 풀이를 접속에 고정한다.** 판정한 뒤 접속이 이름을 다시 풀면 둘째 풀이가 사설 주소를 줄 수 있다(DNS 재바인딩). 서버는 `http.request` 의 `lookup` 옵션(`netGuard.ts` `guardedLookup`), Rust 는 reqwest 의 `dns_resolver`(`GuardResolver`)로 접속에 쓰는 풀이 결과 자체를 판정한다. Node 의 함정 셋:

- IP 글자 주소(`https://127.0.0.1/`, `https://[::1]/`)는 `lookup` 을 타지 않는다. 그래서 접속 전에 따로 판정한다(`checkUrl`). IPv6 글자의 `URL.hostname` 은 대괄호를 품어(`"[::1]"`) `net.isIP` 가 0 이 되므로 벗긴 뒤 본다. 10진·16진 IPv4 꼴은 WHATWG URL 이 점 꼴로 바꿔 둔다.
- `autoSelectFamily` 가 켜져 있으면 `lookup(host, { all: true }, cb)` 꼴로 불린다. 두 꼴 다 받는다.
- 전역 agent 는 `NODE_USE_ENV_PROXY=1` 이면 프록시를 타고, 그때 `lookup` 이 불리지 않는다. 그래서 요청마다 `agent: false` 다. Rust 는 `no_proxy()`.

리다이렉트는 손으로 따라가며 홉마다 다시 판정한다. 접속한 소켓 주소도 한 번 더 본다(둘째 줄). 시간 상한은 요청 하나 전체(리다이렉트 포함)에 하나다. 크기는 받는 동안 세고 넘으면 끊는다. `accept-encoding: identity` 를 보내고, 압축된 응답은 거부한다(압축 폭탄 면이 없다).

**URL 수집도 같은 지킴을 탄다.** 위키의 URL 수집(`server/src/convert.ts` `fetchUrl`, `ingest.ts` 가 부름)은 `guardedLookup`·`isPrivateAddress`·IP 글자 판정·리다이렉트마다 다시·소켓 주소 둘째 줄·`agent: false` 를 마켓과 같이 쓴다. 시험은 `server/test/clipFetch.test.ts`. 마켓과 다른 것은 URL 수집의 원래 동작이다: `http:` 도 받는다, 2xx 면 받는다, gzip·deflate·br 은 풀고 **풀린 크기**로 상한(기본 20MB)을 잰다, 시간 상한(기본 20초)은 홉마다다, 리다이렉트는 다섯 번까지다. 사설 허용은 `KEYRING_FETCH_ALLOW_PRIVATE` 하나다. 웹 클리퍼(북마클릿)는 브라우저가 가진 HTML 을 보내므로 서버가 그 페이지에 요청하지 않는다.

**주소 판정 표**(서버 `netGuard.ts`·Rust `market.rs` 가 같다. 시험 벡터는 둘 다 `server/test/fixtures/address-vectors.json` 하나를 읽는다 — 한쪽만 고치지 않는다):

- 판정 방법: 주소를 바이트로 파싱해 CIDR 로 본다. 앞뒤 `[`·`]` 와 zone id(`%en0`·`%25en0`)는 벗긴다. 파싱하지 못하면 막는다(fail-closed). IPv4 의 앞자리 0(`01.1.1.1`)도 파싱 실패다.
- IPv4: `0/8`·`10/8`·`100.64/10`·`127/8`·`169.254/16`·`172.16/12`·`192.0.0/24`·`192.0.2/24`·`192.88.99/24`·`192.168/16`·`198.18/15`·`198.51.100/24`·`203.0.113/24`·`224/4` 이상.
- IPv6: `::/96` 전체, `fc00::/7`·`fe80::/10`·`fec0::/10`·`ff00::/8`, `64:ff9b:1::/48`, `2001::/32`(Teredo)·`2001:db8::/32`·`2001:2::/48`·`100::/64`.
- IPv4 를 품은 꼴은 품은 IPv4 로 다시 판정한다: `::ffff:0:0/96`(사상)·`::ffff:0:0:0/96`(SIIT)·`64:ff9b::/96`(NAT64)·`2002::/16`(6to4).

**`http:`·사설 주소는 운영자·그 기기만.** 서버는 `KEYRING_MARKET_ALLOW_HTTP`·`KEYRING_MARKET_ALLOW_PRIVATE`(URL 수집의 `KEYRING_FETCH_ALLOW_PRIVATE` 와 따로), 앱은 이 기기의 `localStorage` `keyring:market:device`. 볼트의 공통 설정에 두지 않는다 — 볼트를 고칠 수 있는 기기·사람이 서버를 내부망으로 보내는 통로가 된다.

**패키지 파일은 실행할 수 없는 꼴로만 낸다.** `/api/market/file` 은 `application/octet-stream` + `content-disposition: attachment` + `content-security-policy: default-src 'none'; sandbox` 다. 앱 페이지 CSP 가 `script-src 'self'` 라, 같은 출처에서 JS 타입으로 내면 HTML 주입 하나로 제3자 `frame.js` 가 앱 권한으로 돈다. 화면은 바이트로 받아 iframe 에 글로 건넨다.

**서버 캐시**(`<KEYRING_DATA>/packages/@scope/name/<version>/` + `.keyring-cache.json`):

- 받기는 `.tmp-*` 에 다 쓰고 sha256·크기·매니페스트를 지난 뒤 메타를 쓴다.
- 놓는 순서는 ① 판 → `.old-*` ② `.tmp-*` → 판 ③ `.old-*` 삭제다. 비지 않은 폴더 위로의 `rename` 은 `ENOTEMPTY` 라 덮어 놓을 수 없다.
- 시작 정리는 바이트가 메타 sha 와 맞는 `.tmp` 만 살리고, 판 폴더가 비면 `.old` 를 되돌린다.
- 캐시를 「있다」 고 보는 모든 길(빠른 길·시작 정리·맞추기)이 바이트를 다시 잰다. 상한 판은 다시 받는다.
- 잠금에 없는 판은 마지막으로 받은 지 24시간 뒤에 지운다. 기기 볼트 + 동기화 기기가 받게 한 뒤 잠금이 동기화로 오기 전에 지우지 않게 하려는 것이다.
- 공통 설정이 깨져 읽지 못하면 정리하지 않는다.

**기기 캐시와 적용 자리**(`web/src/market/`):

- 화면 쪽 캐시는 브라우저 IndexedDB(`keyring-market`) 또는 앱 데이터 폴더(`$APPDATA/packages/`)다.
- 잠금이 바뀔 때마다 맞추고(`state.ts`), 잠금을 읽은 뒤에만 잠금에 없는 판을 바로 지운다.
- `registerPackageKind(type, { apply })` 로 종류별 적용자를 걸고, 적용자는 `readPackageFile` 로 바이트를 읽는다. 읽을 때마다 잠금 sha 로 다시 잰다.
- 위젯 적용자(`web/src/widgets/marketWidgets.ts`)는 패키지마다 그 순간의 잠금 항목을 붙잡아 `readPackageFileAt` 으로 읽는다 — 잠금이 바뀌었으면 `market_stale` 로 거절해, 그려진 판의 정의에 다른 판의 코드가 붙지 않는다. 서버 모드의 열린 화면은 다른 기기의 잠금 바뀜을 저장·새로고침 때만 다시 읽는다(실시간 전달이 없다).
- 개발 빌드(`import.meta.env.DEV`)에서만 `globalThis.keyringMarket` 이 있다.

**알려진 한계.**

- identity 요청을 따르지 않고 압축해 보내는 호스팅은 쓸 수 없다(서버·앱 둘 다 거부).
- HTTP 프록시 뒤에서만 바깥에 나갈 수 있는 서버는 받지 못한다(`agent: false`). URL 수집도 같다.
- 공식 저장소 주소는 `https://keyring-notes-marketplace.develma.com/`(core `OFFICIAL_REPO_URL`)다. 마켓 서버를 배포하기 전까지는 이 주소가 저장소를 내주지 않는다.
- 마켓 서버 구성(이미지·compose·Komodo Stack)은 별도 저장소 [keyring-notes-marketplace](https://github.com/jang2162/keyring-notes-marketplace)가 갖는다. 공식 패키지는 저장소에 두지 않고 마켓 서버 폴더에서 관리한다. 패키지 검사·`index.json` 만들기·마켓 내주기 CLI(`keyring-market check|index|serve`, 환경 변수 `MARKET_*`)도 그 저장소가 갖는다 — 쓰는 법은 [Check and index packages](https://github.com/jang2162/keyring-notes-marketplace/blob/main/docs/manual/en/how-to/check-and-index-packages.md). 패키지 형식·검사 코드(core `marketFormat.ts` 등)는 이 저장소에 남고, 그 저장소가 커밋 해시로 받는다 — core 의 형식을 바꾸면 그 저장소의 고정 해시를 올린다.
- 시험 픽스처 저장소 `server/test/fixtures/market` 은 server·web 시험이 함께 읽는다. 패키지를 고친 뒤 그 `index.json` 은 새 저장소 클론에서 `pnpm --silent keyring-market index <앱 클론>/server/test/fixtures/market` 으로 다시 만든다. 어긋나면 `server/test/marketFixture.test.ts` 가 실패한다.

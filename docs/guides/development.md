# 개발하기

이 저장소의 코드를 고치는 사람을 위한 문서다. 사용자가 설치하고 쓰는 법은 사용자 문서(`docs/manual/`)에 있다.

## 패키지

| 디렉터리 | 패키지 | 하는 일 |
| --- | --- | --- |
| `packages/core` | `@keyring-notes/core` | 마크다운 분석, 위젯 쿼리, 위키 index·log, 정리 점검, 그래프, 데일리 판정, 로컬 볼트와 동기화 엔진, 화면 글(`src/messages/`)·볼트 글(`src/vaultText.ts`). 서버와 앱이 같이 쓴다 |
| `packages/markdown` | `@keyring-notes/markdown` | 노트를 읽는 markdown-it 규칙(위키링크·콜아웃·수식·블록 ID·목차)과 코드 칠하기. 웹의 미리보기와 서버의 공유 화면이 같이 쓴다. 규칙을 바꾸면 `web/src/markdownFixture.test.ts` 가 미리보기의 차이를 보인다 |
| `server` | `@keyring-notes/server` | REST API, MCP, 권한 계층, Git 볼트, 백업, 자동화, 관리 CLI |
| `web` | `@keyring-notes/web` | 웹 화면. 앱도 같은 화면을 쓴다 |
| `app` | `@keyring-notes/app` | Tauri 2 앱 셸(데스크톱·모바일) |

## 구조

```text
웹(쿠키 로그인) ─┐
앱 기기(토큰) ───┼─ REST /api/*  ─┐
에이전트(토큰) ──┤                ├─ ScopedVault(권한 계층) ─ Vault(파일·일괄 쓰기) ─ Git
                 └─ MCP /mcp ─────┘

앱(Tauri) = 같은 웹 화면 + LocalVault(기기 폴더, 메모리 색인, 스냅샷 이력) ⇄ SyncEngine ⇄ REST
```

- REST 와 MCP 는 모두 `server/src/scoped.ts` 의 `ScopedVault` 를 거쳐서만 볼트와 인덱스에 닿는다. 인덱스는 권한을 모르고, 검색·백링크·태그·위젯 결과는 모두 `ScopedVault` 에서 권한으로 거른다. 권한 검사를 이 층 밖에 두면 한 경로만 빠져도 숨김 경로가 새어 나간다.
- 권한 판정은 `AccessPolicy.level` 하나다 — 글자로 견준 단계(NFC)와 대소문자까지 접어 견준 단계 가운데 엄한 쪽. 제한하는 규칙은 철자가 달라도 적용되고, 허용 규칙은 글자로 맞아야 넓어진다. 검토 대상도 같은 함수(`covers`)로 접어 견준다. 디스크의 이름과 대소문자가 다른 경로는 없는 경로다(`Vault.spelledAsOnDisk`). 볼트 경로로 판정하는 보호를 새로 넣을 때는 요청이 다른 정규화·다른 대소문자로 올 수 있고, 그 폴더가 다른 철자로 먼저 생겨 있을 수 있다고 본다. 동작마다 따로 막지 말고 판정 한 곳에서 막는다 — 만들기만 따로 막으면 다른 주체가 만든 폴더로 샌다. git 은 경로를 글자 그대로 받는다(`--literal-pathspecs`). 글롭이 필요한 호출을 넣으려면 그 호출만 예외로 두고 이유를 적는다.
- 모든 변경은 `Vault.batch()` 하나를 지난다. 가상의 상태에서 권한·충돌을 먼저 모두 검사한 뒤 디스크에 적용하고 한 커밋으로 남긴다. 적용이나 커밋 중에 예외가 나면 원래 내용으로 되돌린다. 되돌리기는 예외가 났을 때만이다 — 적용 도중 프로세스가 죽으면 반쯤 적용된 상태가 디스크에 남고, 다음 시작 때 서버 밖 변경으로 커밋된다. 그래서 지우기는 모두 쓴 뒤에 한다. 옮기다 죽으면 옛 자리와 새 자리에 둘 다 남는다. 앱의 `LocalVault` 도 같은 순서이고, 옛 자리는 변경 기록까지 적은 뒤에 지운다.
- **백업 파일은 바깥에서 온 것으로 본다**(`server/src/backup.ts`). 올리거나 S3 에서 받은 파일일 수 있다. 번들은 git 저장소라 서버가 만들지 않는 파일(볼트의 `.history` 안, 링크, 볼트 밖을 적은 첨부 목록)도 담을 수 있으므로, 볼트를 건드리기 전에 `checkBundle` 로 내용을 모두 보고 하나라도 어긋나면 거부한다. 볼트 맨 위에 서버가 쓰는 폴더를 새로 두면 `SERVER_FOLDERS` 에도 넣는다. 백업의 설정은 `validateRestored` 를 지난 것만 받는다.
- **조직의 경계는 `openOrg` 하나다**(`server/src/org.ts`). 조직마다 볼트·색인·설정·백업·알림과 HTTP 앱(`createApp`)을 따로 만든다. 조직 데이터를 쥐는 것을 모듈의 전역 변수에 두면 다른 조직에 샌다. 조직은 아직 기본 하나뿐이다.
- **데이터의 자리는 `orgPaths` 만 정한다**(`server/src/orgPaths.ts`). 0.15.1 까지의 자리(`<DATA>/vault` 등)에 폴더가 있으면 그것을 계속 쓰고, 새로 설치한 서버만 `<DATA>/orgs/<조직>/` 을 쓴다. 조직마다 나뉘는 폴더를 새로 두면 `ORG_FOLDERS` 에 넣는다. 빠뜨리면 `keyring data relocate` 가 옮기지 않는다.
- **API 는 `ApiRoutes.add` 로만 더한다**(`server/src/v1.ts`). 처리 함수 하나를 옛 주소(`/api/…`)와 새 주소(`/api/v1/orgs/{orgSlug}/…`)에 함께 건다. 새 주소의 로그인·조직 확인·본문 제한이 여기서 걸린다. 목록은 `list()` 로 낸다. 1.0.0 에서 옛 주소를 지울 때는 `add` 의 옛 경로와, `OldServerError`(core 의 `sync.ts`)·`web/src/market/client.ts` 의 옛 서버 대응을 함께 지운다.
- **앱과 서버의 버전은 다를 수 있다.** 기기 동기화와 마켓은 새 주소가 없는 서버를 만나면 옛 주소를 쓴다(core 의 `orgApi.ts`). 웹 화면은 서버와 함께 나가므로 새 주소만 부른다. 변경 알림(`/api/events`)만 옛 주소를 쓴다. 운영자의 프록시에 이 주소로 버퍼링과 시간 제한을 푼 설정이 있을 수 있어서다.
- **`DEPLOYMENT_MODE=cloud` 는 소유자가 운영자가 아닌 서버다**(`env.ts` 의 `cloud`). 소유자가 서버의 내부망이나 다른 조직에 닿는 길을 닫고 서버의 사정을 보이지 않는다. 관리 화면에 서버의 경로·주소·오류 글을 새로 내보내면 `admin.ts` 의 `cloud` 갈래에도 적는다. 로그인이 아직 소유자 한 명이라 여러 고객에게 열 수 없다.
- 볼트 하나는 한 프로세스만 연다(`server/src/orgLock.ts`). 쓰기 순서를 지키는 것이 `Vault` 안의 큐뿐이다.
- **콘솔에 오류를 남길 때는 `errorText`·`errorLine` 을 지난다**(`server/src/logText.ts`). `console.error(e)` 는 PostgreSQL 오류의 `detail` 까지 찍어 노트의 경로와 DB 주소가 로그에 남는다. `server/test-db/logValues.test.ts` 가 본다.
- 환경 변수는 `server/src/env.ts` 의 스키마에 적고, 다른 파일은 `process.env` 를 읽지 않는다. 이름은 하나만 쓴다(`docs/guides/deploy-docker.md` 「환경 변수의 이름은 하나만 쓴다」).
- **PostgreSQL 에는 core(`@sillplate/db`)의 것과 공유의 목록만 있다**(`server/src/db.ts`, `server/migrations/`). 노트·이력·설정은 파일이다. 마이그레이션은 새 파일로만 더한다. 적용한 파일을 고치면 서버가 멈춘다. 조직의 데이터가 든 테이블에는 `org_id` 와 `core.enable_tenant_rls` 를 두고 `withTenant` 로만 읽고 쓴다. 서버는 설정 → DB → 볼트 잠금 → 볼트 순서로 열고(`serve`), 앞의 것이 실패하면 볼트에 손대지 않는다. 돌고 있는 동안 DB 가 끊겨도 노트는 읽고 쓴다.
- **비밀번호와 설정 코드를 비교하는 자리는 `LoginLimiter.check` 를 지난다**(`server/src/loginLimit.ts`). 세는 방법과 칸을 나누는 기준은 그 파일의 머리말에 있다. 비교하는 자리를 새로 만들면 다른 자리의 한도를 채우지 않게 칸을 따로 준다.
- **공유 화면(`/s/`)은 로그인하지 않은 사람이 여는 유일한 노트 화면이다**(`server/src/share/`). 원문을 내보내지 않고 서버가 정화한 HTML 만 내보낸다. 고칠 때 지킬 것은 아래와 같다.
  - 열 수 없는 까닭(없음, 중지, 만료, 뺀 노트, 고장)은 모두 글자까지 같은 404 다. 새 갈래도 `gone` 으로 답한다.
  - 공유하지 않은 노트와 없는 노트를 그리는 쪽(`render.ts`)이 가를 수 없어야 한다. 노트의 글에서 얻은 새 값을 HTML 에 넣으면 비공개 노트의 이름이 섞이는지 본다.
  - 정화(`clean.ts`)는 허용 목록이다. 태그나 속성을 더하면 `server/test-db/shareBrowser.test.ts` 의 나쁜 노트에 그것을 쓰는 줄을 더한다.
  - 그린 화면은 그것을 그린 `Share` 에 묶는다. 공유를 바꾸는 길을 더하면 객체를 새로 만들어 갈아 끼운다(`shareRace.test.ts`).
  - 볼트에 쓰는 길을 더하면 `Vault.onChange` 의 `moves`·`gone` 이 맞는지 본다. 틀리면 옮긴 노트의 공유가 다른 노트를 내보낸다.
- **앱의 기기 토큰은 그 컴퓨터의 다른 프로그램도 읽을 수 있다고 본다.** 사람만 해야 하는 일을 앱에 열려면 토큰에 더해 `DeviceApprovals` 의 허락을 확인한다(`server/src/approvals.ts`). 바깥에 보이는 것을 만들거나 바꾸는 공유의 API 가 그렇다. 닫는 일은 토큰만으로 된다.
  - 앱의 비밀은 메모리에만 두고 서버에는 해시로 요청한다. 서버는 비밀을 만들지도 돌려주지도 않는다. 허락의 머리(`x-keyring-approval`)는 CORS 의 허용 목록에 넣지 않는다 — 앱은 웹뷰의 fetch 가 아니라 `localContext.fetchFn` 으로 보낸다.
  - 허용과 거부는 브라우저의 로그인으로만, 이 서버의 화면에서 온 것만 받는다.
- **앱에서 옮긴 노트는 동기화가 이동으로 보낸다**(core 의 `sync.ts`). 지우기와 만들기로 보내면 공유가 닫힌다. 볼트의 기록에 있는 이동만 믿고, 내용이 같다고 짐작하지 않는다.
  - **서버의 한 노트는 언제나 기기의 같은 노트다.** 자리(경로)가 같다고 같은 노트로 보지 않는다. 마지막으로 같았던 때의 기록 자리(`SyncState.mark`)부터 노트를 따라가(`noteTrail.ts`), 옮기거나 지운 뒤 같은 이름으로 만든 것은 지우고 만든 것으로 보낸다. 고친 것으로 보내면 공유한 링크에 다른 노트가 보인다.
  - 어디까지 같았는지 모르면(옛 상태, 잘리거나 깨진 기록) 이동으로 보내지 않는다. 공유가 닫히는 편이 낫다.
  - **앱은 어느 쓰기에서든 꺼질 수 있다.** 기록(`journal.jsonl`)은 줄마다 앞에도 줄바꿈을 두어 쓰다 만 줄에 붙지 않게 하고, 기준점(`sync.json`)은 `sync.next.json` 을 먼저 쓴 뒤 덮어쓴다. 기록 하나가 빠진 것은 뒤의 기록이 드러내지만 둘은 아니다(`gap`). 볼트의 메타 파일을 더하면 `syncIdentity.test.ts` 의 `App` 으로 쓰는 중에 꺼 본다.
  - 이 규칙을 고치면 `KEYRING_SYNC_SEEDS=20000 pnpm --filter @keyring-notes/core exec vitest run test/syncIdentity` 로 무작위 순서를 많이 돌려 본다.
- git 자식 프로세스에는 `gitEnv` 가 고른 환경 변수만 넘긴다. 서버의 비밀이 git 이 부르는 것까지 내려가지 않게 하려는 것이다.

## 개발 모드

터미널 두 개에서 띄운다(핫 리로드).

```bash
pnpm dev:server      # API: 127.0.0.1:8787
pnpm dev:web         # 웹: http://localhost:5173 (API 는 프록시)
```

데스크톱 앱 개발 실행은 `pnpm app:dev`. 플랫폼별 준비물은 사용자 문서 `docs/manual/ko/how-to/build-the-desktop-app.md` 에 있다.

`pnpm app:dev` 는 배포 앱과 자리를 나눠 쓴다. 섞이면 시험으로 띄운 앱이 사람의 볼트를 열고, 저장소에 남은 동기화 설정(`keyring:sync`)으로 사람의 서버에 동기화한다.

| | 배포 앱 | 개발 실행 | 정하는 자리 |
| --- | --- | --- | --- |
| 식별자(앱 데이터 폴더) | `com.develma.keyringnotes` | `com.develma.keyringnotes.dev` | `app/src-tauri/tauri.dev.conf.json` |
| 웹뷰 저장소(localStorage·IndexedDB) | `~/Library/WebKit/com.develma.keyringnotes` | `~/Library/WebKit/keyring-notes-dev` | `app/src-tauri/src/lib.rs` 의 `DEV_PROCESS_NAME` |
| 처음 여는 볼트 | `문서/Keyring Notes` | `문서/Keyring Notes Dev` | `web/src/devApp.ts` |

- 번들이 아닌 실행의 웹뷰 저장소는 식별자나 `HOME` 을 바꿔도 갈리지 않는다. macOS 가 프로세스 이름으로 정하므로 시작할 때 그 이름을 바꾼다.
- `~/Library/WebKit/keyring-notes` 는 이름을 나누기 전의 개발 실행이 쓰던 저장소다. 지금 앱은 읽지 않는다. 거기에 동기화 설정이 남아 있을 수 있으므로 옛 커밋을 `app:dev` 로 띄우지 않는다.
- 개발 실행에서도 사람의 폴더를 열거나 사람의 서버에 동기화를 켜면 실제로 쓴다. 시험에는 개발용 볼트를 쓴다.

데스크톱 앱(WKWebView)을 실기기로 확인할 때는 identifier 를 바꾼 시험용 번들을 쓴다. 번들은 웹뷰 저장소가 identifier 로 갈린다(`~/Library/WebKit/<identifier>`, `~/Library/Caches/<identifier>`).

- 저장소의 `tauri.conf.json` 은 고치지 않고 덮어쓰기 JSON 을 준다: `app` 에서 `CI=true pnpm exec tauri build --config <덮어쓰기.json> --bundles app`. 덮어쓰기에는 `identifier`(예 `com.develma.keyringnotes.agenttest`)·`productName`·`build.frontendDist`(절대 경로)·`build.beforeBuildCommand: ""`·`bundle.targets: ["app"]`·`bundle.createUpdaterArtifacts: false`·`plugins.updater.endpoints`(닿지 않는 `https://` 주소 — `http://` 면 앱이 시작하며 패닉한다)를 넣는다. `app.windows` 는 배열이라 통째로 바뀌므로 창 설정 전체를 다시 적고 `title` 만 바꾼다. 산출물은 `app/src-tauri/target/release/bundle/macos/` 에 서명·공증 없이 나온다.
- ⚠ **identifier 를 바꿔도 볼트 폴더 기본값은 `~/Documents/Keyring Notes`(사람의 볼트)다.** 처음 띄우면 거기를 연다. 시험용 웹 빌드에 `localStorage` 의 `keyring:vaultDir`(`web/src/local/boot.ts` 의 `DIR_KEY`)를 임시 폴더로 정하는 줄을 앱 시작 전에 도는 자리에 임시로 넣는다.
- 번들 안 실행 파일(`<번들>/Contents/MacOS/keyring-notes`)을 직접 띄워 PID 를 얻는다 — `open` 은 PID 를 주지 않는다. 띄우면 창이 앞으로 나온다.
- 끝나면 PID 로 끄고, 시험 identifier 의 `~/Library/WebKit`·`~/Library/Caches` 항목을 지우고, 번들 등록을 푼다(`lsregister -u <번들>` — `lsregister` 는 `/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/LaunchServices.framework/Versions/A/Support/` 에 있다). 같은 identifier 의 번들이 둘 등록돼 있으면 앱을 앞으로 가져오는 조작(`orca computer … --restore-window` 등)이 먼저 등록된 다른 번들을 launchd 로 띄운다.
- `orca computer` 로 조작할 때 편집기에는 `type-text` 를 쓰지 않는다 — 합성 키와 함께 접근성 값 쓰기도 해서 CodeMirror 문서를 깨뜨린다. `press-key` 를 쓰되, 한글 입력기가 켜져 있으면 영문 글자는 한글 자모가 된다. 사람이 다른 앱을 전체 화면 Space 에서 쓰고 있으면 시험 앱 창은 다른 Space 라 `--restore-window` 로만 조작되고 그때마다 사람의 화면이 넘어간다.

화면을 확인할 때는 사람의 데이터와 서버를 건드리지 않게 임시 `KEYRING_DATA` 와 다른 포트, 임시 PostgreSQL 로 띄운다. 로그인 비밀번호는 띄우기 전에 `KEYRING_DATA=<임시 폴더> KEYRING_PASSWORD=<비밀번호> pnpm --filter @keyring-notes/server keyring passwd` 로 넣는다.

```bash
docker run -d --rm --name <이름> -e POSTGRES_PASSWORD=local -p 127.0.0.1:<DB 포트>:5432 postgres:17
DATABASE_URL=postgres://postgres:local@127.0.0.1:<DB 포트>/postgres MIGRATE_ON_START=true KEYRING_DATA=<임시 폴더> PORT=<빈 포트> pnpm start
```

- `pnpm dev:web` 은 8787 의 API 에만 붙는다(`web/vite.config.ts` 의 프록시가 고정). 다른 포트로 띄운 시험 서버로 화면을 볼 때는 `pnpm --filter @keyring-notes/web build` 뒤 서버가 내주는 화면을 쓴다(웹을 다시 빌드하면 서버도 다시 띄운다. 서버가 시작할 때 `index.html` 을 읽어 둔다).
- 시험 서버를 여럿 띄워 브라우저로 볼 때는 포트마다 다른 호스트 이름으로 연다(예: `http://r<포트>.localhost:<포트>/`). 쿠키는 포트를 가리지 않으므로 `localhost` 나 `127.0.0.1` 을 같이 쓰면 다른 시험 서버에 로그인할 때 세션 쿠키를 덮어 로그아웃된다.
- 시험 호스트에 `?local` 로 들어간 적이 있으면 그 선택이 남아 기기 볼트가 열린다. 서버 볼트를 보려면 `?local=0` 으로 연다.
- `pnpm --filter @keyring-notes/web build` 가 실패하면 `web/dist` 가 비고, 열려 있던 탭은 서비스 워커 캐시의 옛 화면을 계속 받는다. 실패하는 빌드를 돌렸으면 다시 빌드하고 그 탭의 서비스 워커를 지운 뒤 본다.
- 시험 볼트에 노트를 직접 넣을 때는 `<KEYRING_DATA>/vault/<워크스페이스>/`(이 폴더를 먼저 만들어 두면 서버가 그 자리를 쓴다) 아래에 둔다. 볼트 맨 위 항목은 워크스페이스로 읽혀 노트로 열리지 않는다.

## 안드로이드 에뮬레이터로 웹 앱 보기

설치한 웹 앱(PWA)·오프라인 동작은 에뮬레이터의 Chrome 에서 본다. 시험 서버는 위처럼 임시 `KEYRING_DATA` 와 빈 포트로 띄우고, 비밀번호는 `KEYRING_DATA=<임시 폴더> KEYRING_PASSWORD=<비밀번호> pnpm --filter @keyring-notes/server keyring passwd` 로 넣는다. AVD 이름(`Medium_Phone`)은 이 머신의 예시다 — `emulator -list-avds` 로 본다.

```bash
SDK=~/Library/Android/sdk; A=$SDK/platform-tools/adb
$SDK/emulator/emulator -avd Medium_Phone -no-window -no-audio -no-boot-anim -no-snapshot-save &
$A wait-for-device; until [ "$($A shell getprop sys.boot_completed | tr -d '\r')" = 1 ]; do sleep 2; done
$A reverse tcp:<포트> tcp:<포트>       # 폰의 localhost:<포트> = 시험 서버(localhost 라 서비스 워커가 HTTPS 없이 돈다)
$A shell am start -a android.intent.action.VIEW -n com.android.chrome/com.google.android.apps.chrome.Main -d http://localhost:<포트>/
$A forward tcp:9333 localabstract:chrome_devtools_remote   # Chrome 이 뜬 뒤. Chrome 을 다시 띄우면 다시 건다
```

- 조작은 저장소 밖 scratch 폴더에 `playwright-core` 를 깔아 `chromium.connectOverCDP("http://localhost:9333")` 로 붙는다. 화면 좌표로 누르는 `adb shell input tap` 보다 locator 가 안정적이다. **스크립트 끝은 `browser.close()` 가 아니라 `process.exit(0)`** — close 는 폰의 Chrome 을 닫는다.
- 오프라인은 시험 서버 프로세스를 죽여 만든다(`adb reverse` 는 비행기 모드와 상관없이 adb 로 간다). 콜드 스타트는 `$A shell am force-stop com.android.chrome` 뒤 다시 연다.
- **설치 상태(`display-mode: standalone`)**: CDP `Emulation.setEmulatedMedia` 는 Chrome 149 에서 `display-mode` 를 바꾸지 못한다(`prefers-color-scheme` 은 바뀐다). `page.addInitScript` 로 `matchMedia` 를 문서 시작 전에 덮거나(스크립트가 끝나면 풀린다), Chrome 메뉴 「홈 화면에 추가 → 앱 설치」 로 실제로 설치한다. 에뮬레이터의 설치는 WebAPK 가 아니라 `WebappActivity` 로 열리고, 아이콘은 설치할 때 열려 있던 주소로 처음 시작한다.
- **사이트 데이터 지우기**: 앱이 떠 있지 않은 같은 출처 페이지(예: `/licenses.txt`)로 옮겨 localStorage·IndexedDB·서비스 워커·캐시를 지운다. 앱이 떠 있는 동안 지우면 앱이 `keyring:sync` 등을 다시 써 넣는다. 브라우저 세션의 `Storage.clearDataForOrigin` 은 Internal error 를 낸다.
- `navigator.storage.persisted()` 는 브라우저 탭·설치한 앱 모두 false 다(`persist()` 를 부른 뒤에도). 실제 기기는 다를 수 있다.
- 휴대폰 세로 화면(웹 화면 폭 약 411px)은 800px 아래라 탭 줄이 숨어, 설치 앱의 탭 메뉴(「새 창으로 열기」 등)에 닿지 않는다. 가로(약 914px)로 돌려서 본다: `$A shell cmd window user-rotation lock 1`(되돌리기 `lock 0`). `settings put system user_rotation 1` 은 부팅에 따라 듣지 않으므로 쓰지 않는다. 홈 화면(런처)은 가로로 돌지 않으므로 아이콘을 누를 때는 세로로 둔다.
- 끝나면 `$A emu kill` 로 에뮬레이터를 끄고 시험 서버를 내린다.

## 검사

코드나 설정을 바꿨으면 다 했다고 말하기 전에 루트에서 돌린다.

```bash
pnpm test        # scripts 의 node:test, core·server·web 의 vitest
pnpm test:db     # PostgreSQL 이 필요한 서버 시험. Docker 가 있어야 한다
pnpm typecheck
pnpm build
pnpm test:screen # 빌드한 화면을 Chromium 과 WebKit 으로 여는 시험. 먼저 빌드한다
```

`test:db` 는 공유 화면을 Chromium, WebKit, Firefox 로도 열고, 앱에서 공유하는 길은 빌드한 화면으로 본다(`web/dist` 가 있어야 하니 먼저 `pnpm build`). 브라우저가 없으면 `pnpm --filter @keyring-notes/server exec playwright-core install chromium webkit firefox` 로 받는다.

각 패키지의 시험은 `packages/core/test`, `server/test`, `web/src/**/*.test.{ts,tsx}` 에 있다. 출력에서 실행된 시험 수가 0 이 아닌지 본다. server·web 시험은 core 를 `dist` 가 아니라 원본(`keyring-source` 조건)으로 읽으므로, core 를 고친 뒤 core 를 먼저 빌드하지 않아도 새 코드로 돈다.

화면을 그림으로 재야 하는 시험은 `web/test-screen/` 에 둔다. 서버 없이 `web/dist` 를 로컬 모드로 열고, 볼트는 시험이 IndexedDB 에 넣는다. 브라우저가 없으면 `pnpm --filter @keyring-notes/web exec playwright-core install chromium webkit` 으로 받는다.

루트 `pnpm test` 는 첫 실패 패키지에서 멈춘다. 떨어진 패키지 뒤의 패키지는 실행되지 않은 것이니 `pnpm --filter <패키지> test` 로 따로 돌려 개수를 확인한다. 머신 부하가 높으면(여러 워크트리가 함께 시험을 돌릴 때) server·web 시험이 5초 timeout 이나 짧은 대기 단언에서 떨어지고, 떨어지는 시험이 실행마다 다르다. 떨어진 파일을 단독으로 다시 돌려 통과하는지 보고, 전체는 워커 수를 줄여 다시 돌린다 — 실행 개수가 같아야 통과다.

```bash
pnpm --filter @keyring-notes/web exec vitest run --maxWorkers=3
pnpm --filter @keyring-notes/server exec vitest run --no-file-parallelism --testTimeout 60000
```

web 시험은 Node 환경이 기본이다. DOM 이 필요한 시험(`renderMarkdown`, React 클라이언트 렌더)은 그 파일 첫 줄에 `// @vitest-environment jsdom` 을 둔다. Node 환경에서는 `dompurify` 에 `sanitize` 가 없어 `renderMarkdown` 을 부를 수 없다. 전역 설정으로 환경을 바꾸지 않는다 — 나머지 시험이 느려진다.

포맷과 린트는 `pnpm fmt`, `pnpm lint`. lefthook 이 커밋 전에는 stage 된 파일을, push 전에는 저장소 전체를 검사한다(`lefthook.yml`). git 체크아웃에서 `pnpm install` 하면 훅이 등록된다 — 등록이 실패하면 설치도 실패한다. 브랜치 체크아웃·merge·pull·rebase 뒤에는 훅이 `mise install` 과 `pnpm install`(지침 생성물 포함)을 돌린다.

앱 셸(`app/src-tauri`)의 Rust 는 판을 `mise.toml` 에서 정한다. rustfmt 는 훅이, clippy 와 시험은 CI 가 본다. 로컬에서는 이렇게 돌린다.

```bash
cd app/src-tauri
cargo fmt --all --check
cargo clippy --locked --all-targets --all-features -- -D warnings
cargo test --locked
```

`main` 으로의 push 와 pull request 마다 GitHub Actions(`.github/workflows/ci.yml`)가 `pnpm fmt:check` → `pnpm lint` → `pnpm typecheck` → `pnpm test` → `pnpm build` → `pnpm test:screen` 을 돌리고, 따로 `test:db` 와 이미지·compose 를, 그리고 macOS 에서 앱 셸의 rustfmt·clippy·시험을 돌린다. Node 의 메이저는 `mise.toml`·`Dockerfile`·`package.json` 의 `engines` 가 같아야 한다. 어긋나면 CI 가 멈춘다. macOS 릴리스 워크플로(`release-macos.yml`)는 시험을 돌리지 않는다 — 태그한 커밋의 `ci` 결과만 보고, 통과하지 않았으면 멈춘다(`docs/guides/release-macos.md` 「5. 버전 올리고 릴리스하기」).

`pnpm audit` 은 패키지 이름으로만 본다. 다른 패키지의 배포 파일 안에 묶여 실린 사본(서버의 `unpdf` 안의 pdf.js 등)은 잡지 못하므로, 취약점 권고가 나온 라이브러리는 `node_modules` 의 다른 패키지 `dist` 에 묶인 판도 찾아본다.

## 로고와 아이콘

로고 원본은 `assets/logo/` 의 SVG 다. 웹(`web/public/` 의 아이콘), 앱(`app/src-tauri/icons/`), README(`docs/manual/images/logo.png`)의 아이콘은 `favicon.ico` 하나를 빼고 모두 `pnpm --filter @keyring-notes/app icons`(`app/scripts/icons.mjs`)가 만드는 생성물이라 손으로 고치지 않는다. 원본이나 스크립트를 고쳤으면 다시 돌려 함께 커밋한다.

| 원본 | 만드는 것 |
| --- | --- |
| `app-icon.svg` | 웹 `icon.svg`·`icon-*.png`, Windows `.ico` 의 48px 이상, Linux PNG, README 로고 |
| `app-icon-macos.svg` | macOS `.icns`(둘레에 여백이 있다). 1x 16·32pt 칸은 넣지 않는다 — 있으면 macOS 27 이 아이콘을 줄여 회색 판에 얹는다 |
| `app-icon-square.svg` | `apple-touch-icon.png`, iOS, 옛 Android 의 `ic_launcher.png`(모서리를 OS 가 깎는다) |
| `app-icon-maskable.svg` | `icon-maskable-*.png`, Android 적응형 아이콘과 `ic_launcher_round.png`(원형으로 깎일 수 있어 마크가 안전 원 안에 든다) |
| `favicon.svg` | 웹 `favicon.svg`·`favicon.ico`, 앱 `icon.ico` 의 32px 이하 칸, `32x32.png`, `.icns` 의 레티나 16pt 칸(`app-icon-macos.svg` 와 같은 여백 안에) |

웹의 `favicon.ico` 는 mintage-stamp 서버(`mintage.json` 의 `server`)가 `assets/logo/favicon.svg` 로 만든 것이다. 그 원본을 고쳤으면 `icons` 와 함께 다시 받아 `web/brand/favicon/`, `mintage-lock.json` 을 같이 커밋한다. 토큰은 셸의 `MINTAGE_TOKEN` 으로 준다.

```bash
pnpm exec mintage sync     # 바뀐 원본을 올리고 다시 받는다
pnpm exec mintage status   # 0 이면 최신이다
```

- **빌드, 훅, CI 는 그 서버를 부르지 않는다.** 커밋된 파일만 쓴다. `sync` 를 `build`, `prepare`, `Dockerfile` 에 넣지 않는다.
- **묶음의 나머지는 내지 않는다.** 원본을 하나만 받아 그 안의 앱 아이콘도 작은 크기 전용 마크이고, `site.webmanifest` 의 이름은 `MyWebSite` 다. 낼 것은 `web/vite.config.ts` 의 `favicon` 이 정한다.
- **앱 아이콘은 mintage 로 만들지 않는다.** `.icns` 와 Android 적응형 아이콘을 만들지 못하고, 웹의 큰 아이콘은 앱과 같은 원본에서 `icons` 가 함께 만든다.
- 공유 화면(`/s/`)은 아이콘을 내지 않는다(`server/src/share/page.ts` 의 `data:,`).

화면 안의 마크는 `web/src/Logo.tsx` 의 `LogoMark` 다. 이름이 글자로 옆에 있는 자리에 장식으로 쓴다. 아이콘을 더하거나 이름을 바꾸면 `web/index.html`, `web/public/manifest.webmanifest`, `web/public/sw.js` 의 `STATIC` 을 함께 고친다(`web/src/Logo.test.tsx` 가 본다).

## 버전과 릴리스

제품 버전의 원천은 루트 `package.json` 이고, 서버와 앱이 같은 버전과 릴리스를 쓴다. 버전 올리기와 macOS 앱 릴리스 절차는 `docs/guides/release-macos.md` 에 있다. 사용자에게 보이는 변경은 릴리스마다 `CHANGELOG.md`(영어)에 적는다.

## 문서

- 사용자 문서는 `docs/manual/en/`(원본)과 `docs/manual/ko/`(번역)에 둔다. 둘은 파일 이름·구조·섹션 순서가 같다. 화면 동작이나 설정을 바꾸면 두 언어를 함께 고친다.
- README 는 `README.md`(영어 원본)와 `README.ko.md`(번역)다. 번역본마다 맨 위에 기준 원본과 판을 적는다 — `README.ko.md` 는 `<!-- source: README.md @ vX.Y.Z -->`, `docs/manual/ko/<경로>` 는 `<!-- source: docs/manual/en/<같은 경로> @ vX.Y.Z -->`, `examples/plugins/README.ko.md` 는 `<!-- source: examples/plugins/README.md @ vX.Y.Z -->`. 판은 그 번역을 맞춘 원본이 실린 릴리스 버전이다. 아직 릴리스하지 않은 원본에 맞췄으면 판을 그대로 두고, 릴리스할 때 한꺼번에 올린다(`docs/guides/release-macos.md` 「버전 올리고 릴리스하기」 절). 판을 미리 다음 버전으로 적지 않는다 — 릴리스 버전이 바뀌면 전부 틀린 값이 된다.
- 영어↔한국어 용어는 `docs/manual/glossary.md` 에 모은다. 한국어 문서의 화면 이름은 `packages/core/src/messages/ko.json` 의 실제 글을 쓴다.

## 의존성과 라이선스 고지

웹 빌드(`vite build`)가 빌드 결과에 제3자 라이선스 고지 `web/dist/licenses.txt` 를 함께 낸다. 서버는 그것을 `/licenses.txt` 로 내주고, 화면은 설정 「정보」 의 「오픈 소스 라이선스」 에서 모달로 연다. 웹은 서비스 워커가 지연 자산과 함께 받아 두어 오프라인에서도 열린다. 생성물이라 커밋하지 않는다. 개발 서버(`vite`)에는 없다. 서버는 `/licenses.txt` 를 인증 없이 내준다 — 로그인 전에도 서버 의존성의 이름과 판이 보인다.

| 조각 | 덮는 배포물 | 모으는 방법 |
| --- | --- | --- |
| `web` | 브라우저·앱 창으로 가는 번들 | 번들러가 내보내는 청크의 모듈과 자산의 원본 파일(글꼴, `?url` 로 싣는 pdf.js 워커)이 든 `node_modules` 패키지 |
| `server` | Docker 이미지의 Node 실행 의존성 | `server` 에서 `dependencies`·`optionalDependencies`·필수 peer 를 따라간다 — Dockerfile 의 `pnpm install --prod --filter "@keyring-notes/server..."` 와 같은 범위 |
| `app` | 앱 실행 파일의 Rust 크레이트 | `cargo metadata --filter-platform <대상>` 에서 일반 의존성만(빌드·개발 의존성과 경로 의존성은 뺀다). cargo 만 있으면 되고 따로 설치할 도구가 없다. 기능 합침·proc-macro 때문에 실제로 링크되는 것보다 넉넉하게 잡힌다(빠지지는 않는다) |

Tauri 가 부른 빌드(`beforeBuildCommand` — 환경 변수 `TAURI_ENV_TARGET_TRIPLE` 이 있다)면 `server` 대신 `app` 을 싣는다. 앱에는 서버의 `node_modules` 가 들어가지 않고 Docker 이미지에는 Rust 가 들어가지 않는다. universal 빌드는 두 아키텍처를 함께 거른다.

전문은 패키지 폴더 맨 위의 `LICENSE`·`LICENCE`·`COPYING`·`NOTICE`·`UNLICENSE` 류 파일을 그대로 싣고, 전문이 같은 패키지끼리 묶어 한 번만 싣는다. 코드는 `web/licenses/plugin.ts`(파일·cargo 읽기)와 `web/src/licenseNotices.ts`(순수 함수, 시험 `licenseNotices.test.ts`)다.

- **라이선스 파일이 없는 패키지**에는 `web/licenses/spdx/<SPDX id>.txt`(SPDX License List 의 `text/<id>.txt` 를 그대로 받은 것)를 SPDX 식의 id 마다 붙이고, 저작권 자리에 패키지 메타데이터의 `author`·`authors` 를 넣는다. 저작권자가 없으면 그렇다고 적고 소스 주소를 남긴다. 그 id 의 파일이 없으면 빌드가 멈춘다 — `https://raw.githubusercontent.com/spdx/license-list-data/main/text/<id>.txt` 를 받아 그 폴더에 더한다.
- **MPL-2.0 구성요소**는 줄에 소스 주소를 적고 머리에 그 사실을 한 줄 밝힌다. 실행 형태로 배포할 때 소스를 얻는 법을 알려야 한다(MPL-2.0 §3.2).
- **여러 라이선스 중 고르는 패키지**는 `web/licenses/manual.ts` 의 `LICENSE_CHOICES` 에 고른 id 와 조각을 적는다(`dompurify` 는 `(MPL-2.0 OR Apache-2.0)` 중 Apache-2.0, 라이선스 파일·저작권자가 없는 objc2 계열 `Zlib OR Apache-2.0 OR MIT` 크레이트는 저작권 줄이 조건이 아닌 Apache-2.0). 그 조각을 싣는 빌드에서 패키지가 빠지거나 고른 id 가 식에 없으면 빌드가 멈춘다.
- **라이선스 파일도 저작권자도 없는 MIT·BSD 패키지**는 원저장소의 LICENSE 에서 저작권자를 찾아 `HOLDERS` 에 적는다(`objc2-foundation`). 그 조각을 싣는 빌드에서 패키지가 빠지거나 패키지가 라이선스 파일을 싣게 되면 빌드가 멈춘다.

### 손 목록에 넣는 것

`web/licenses/manual.ts` 의 `MANUAL_NOTICES` 에는 **배포물에 들어가지만 자동 수집이 보지 못하는 것**만 넣고, 항목마다 `why` 에 이유를 적는다.

- 빌드 플러그인이 fs 로 직접 읽어 번들에 싣는 데이터 — import 그래프에 없다. 예: `emojibase-data`(`vite.config.ts` 의 `emojiData` 가 읽는다).
- 패키지가 아닌 데이터의 원래 라이선스 — 그 데이터를 싣고 오는 패키지(`via`)의 판을 함께 적는다. 예: 이모지 이름·낱말의 출처인 Unicode CLDR(Unicode License V3, 전문 `web/licenses/unicode-license-v3.txt`).
- `web/public/` 처럼 번들러를 거치지 않고 그대로 복사되는 제3자 파일.
- **다른 패키지 안에 묶여 실린 것**(`kind: "bundled"`) — 패키지가 자기 배포 파일 안에 미리 묶어 싣는 남의 코드와 네이티브 바이너리에 정적으로 링크된 라이브러리. 싣고 오는 패키지를 `via` 에 적고(줄에는 「bundled in <via> <판>」), 전문은 원래 패키지에서 받아 `web/licenses/bundled/` 에 둔다. 지금 든 것은 아래 「자동 수집이 보지 않는 것」 의 예와 `unpdf` 안의 pdf.js(서버)다.

손 목록이 실제와 어긋나면 빌드가 이유를 적고 멈춘다 — 패키지가 그 조각(web·server)의 의존성에 없을 때, 그 패키지가 자동 수집에도 잡힐 때(그래프에 들어왔으니 손 목록에서 지운다), `bundled` 의 `via` 가 이 빌드의 그 조각에 없을 때.

**묶임 검사**: 빌드가 출력에 쓰인 `node_modules` 파일마다 동봉 소스맵(끝의 `sourceMappingURL` 이나 옆의 `.map`)을 읽어, `sources` 에 다른 패키지(`…/node_modules/<이름>/…`)가 있는데 고지에도 손 목록에도 없으면 「<이름>(<via> 안에 묶여 있다) 가 고지에 없다」 로 멈춘다. 그 이름을 `bundled` 로 넣는다.

자동 수집이 보지 않는 것: 실행 중에 네트워크에서 받는 것(플러그인 등), 저장소 코드에 옮겨 붙인 남의 코드, OS 가 주는 라이브러리(WebKit 등). 패키지가 자기 배포 파일 안에 미리 묶어 싣는 남의 코드(예: `@mermaid-js/parser` 안의 langium·chevrotain, `mermaid` 안의 js-yaml, `pdfjs-dist` legacy 빌드 안의 core-js, `roughjs` 의 `bundled/` 안 하위 패키지)와 네이티브 바이너리에 정적으로 링크된 라이브러리(`@napi-rs/canvas` 의 Skia)도 자동 수집이 보지 못한다 — 패키지 이름 단위로만 모으기 때문이다. 묶임 검사는 이 중 **web 번들의, 소스맵을 동봉한 파일만** 잡는다. 소스맵이 없는 묶음(`roughjs`·`unpdf`), 네이티브 바이너리(Skia), 서버·앱 조각은 검사하지 않으므로, 의존성을 더하거나 올릴 때 그 패키지의 배포 파일에 `.map` 이 있으면 `sources` 에 다른 패키지가 있는지, 없으면 배포 파일이 import 없이 큰 코드를 싣는지 직접 본다. 이것들은 손 목록에 넣거나 따로 판단한다. 새 의존성의 라이선스가 GPL·LGPL·AGPL·MPL 처럼 소스 제공 의무가 따르거나 출처가 불분명하면 넣기 전에 정한다.

`@napi-rs/canvas` 의 고지는 Skia 하나뿐이고 나머지는 아직 없다. 플랫폼 패키지(`@napi-rs/canvas-<플랫폼>`)의 `sbom.cdx.json` 이 그 바이너리에 정적으로 링크된 구성요소를 나열한다 — FreeType(FTL), ICU, libjpeg-turbo(IJG), MPL-2.0 크레이트(`cssparser`·`selectors` 등)가 들어 있다. 서버는 PDF 글 추출 길에서 이 모듈을 불러오지 않으므로, 고지를 채우는 대신 Dockerfile 의 실행 의존성 설치에서 선택적 의존성을 빼는(`--no-optional`) 길도 있다. 둘 중 하나를 하기 전까지 Docker 이미지의 고지는 이 부분이 비어 있다.

### 확인

```bash
pnpm --filter @keyring-notes/web build
# 끝에 「licenses.txt: web N, server M, 표준 전문 K(저작권자 없음 …), … KB」 한 줄
TAURI_ENV_TARGET_TRIPLE=universal-apple-darwin pnpm --filter @keyring-notes/web exec vite build
# 앱 빌드와 같은 고지(web + app). cargo 가 필요하다
pnpm licenses list --prod --json --filter "@keyring-notes/server..."
# server 조각과 같은 범위 — 패키지 이름·판을 licenses.txt 의 [server] 줄과 대조한다
```

앱 조각은 `cargo metadata --locked` 로 모은다 — lock 이 크레이트 판의 원천이다. `app/src-tauri/Cargo.toml` 을 고쳤으면 `Cargo.lock` 을 갱신해야(`cargo update -p <크레이트>` 나 `cargo build`) 앱 빌드의 고지 수집이 돈다. 갱신하지 않으면 `beforeBuildCommand` 단계에서 「lock file needs to be updated」 로 멈춘다.

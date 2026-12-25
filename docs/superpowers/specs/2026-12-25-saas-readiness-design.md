# SaaS 준비 구조: 조사와 계획

이 저장소를 sillplate(`@sillplate/*`) 규칙에 맞춰, 나중에 SaaS 로도 운영할 수 있는 구조로 바꾸는 계획이다. 1단계(조사와 계획)의 산출물이고 코드는 바꾸지 않았다. 구현하는 사람과 승인하는 주인이 읽는다.

「ADR-0002」 같은 이름은 sillplate 저장소의 `docs/adr/` 문서를 가리킨다.

## 판정

**일부만 바꾸면 된다. 다시 만들지 않는다.** 단, 노트를 PostgreSQL 로 옮기면 재작성이 된다. 그래서 옮기지 않는 길을 추천한다.

- 언어·모듈·프레임워크·검증 도구가 이미 맞는다: TypeScript ESM, Hono 4, Zod 4, pnpm.
- 어긋나는 큰 것은 넷이다: 실행 Node 가 22, PostgreSQL 이 없음, 서버 하나가 볼트 하나만 다룸, API 경로와 오류 모양.
- 볼트·이력·색인·백업·검토·자동화는 모두 「볼트 폴더 하나」 를 받는 클래스다. 이 묶음을 조직마다 하나씩 만들면 안쪽 코드는 거의 그대로 쓴다.
- 과금 모델은 **개인 모델**이다.

> [!WARNING]
> 조사하다가 **지금 버전에도 있는 보안 문제**를 찾았다. 조작된 백업을 복원하면 서버에서 임의 명령이 실행된다. 「지금 있는 보안 문제」 절에 있고, SaaS 작업과 따로 먼저 고쳐 릴리스하기를 권한다. 저장소가 공개이므로 **고친 버전을 릴리스하기 전에는 이 문서를 push 하지 않는다.**

## 주인이 정할 것

공통 규칙 세 가지는 주인이 확정했다(2026-12-25): 기존 데이터는 고정 UUID 의 기본 조직 하나에 둔다, `{orgSlug}` 는 `default` 만 받는다, 옛 API 주소는 다음 메이저까지 함께 받는다. 이 계획은 그것을 전제로 한다.

남은 물음은 셋이다. 그 밖의 것은 추천안대로 정하고 「정한 것과 까닭」 에 적었다.

| 물음 | 추천안 | 답이 바뀌면 달라지는 단계 |
| --- | --- | --- |
| 셀프호스트 서버에도 PostgreSQL 을 필수로 둘 것인가 | **두지 않는다.** `DEPLOYMENT_MODE=cloud` 일 때만 필수로 한다. core 의 로그인이 나와 셀프호스트의 로그인을 바꿀 때 다시 정한다 | 「core 용 PostgreSQL」. 필수로 하면 compose, 설치 문서, 업그레이드 절차도 바뀐다 |
| 이미 쓰는 데이터 폴더를 `orgs/` 아래로 옮길 것인가 | **자동으로 옮기지 않는다.** 지금 자리에서 계속 돌고, 원할 때 명령으로 옮기고 되돌린다 | 「파일과 S3 를 조직 단위로」 |
| 보안 수정을 SaaS 작업보다 먼저 따로 릴리스할 것인가 | **먼저 한다** | 「백업 복원과 웹훅의 보안 수정」 의 시점만 |

## 지금 구성

### 기술

| 항목 | 지금 | 근거 |
| --- | --- | --- |
| 언어·모듈 | TypeScript, ESM | `package.json`, `server/package.json` |
| 런타임 | 개발 Node 24, **이미지 Node 22**, `engines` `>=22.13` | `mise.toml`, `Dockerfile`, `package.json` |
| 웹 프레임워크 | Hono 4 + `@hono/node-server` | `server/src/app.ts`, `server/src/index.ts` |
| 원본 데이터 | 볼트 폴더의 마크다운과 첨부 + Git 이력(`<볼트>/.history`) | `server/src/vault.ts`, `server/src/git.ts` |
| DB | `node:sqlite` 색인 하나. 지워도 다시 만드는 캐시다 | `server/src/noteindex.ts` |
| 마이그레이션 도구 | 없다. 색인은 `PRAGMA user_version` 이 다르면 새로 만든다 | `server/src/noteindex.ts` |
| 설정·계정 저장 | JSON 파일 `keyring.json` 하나 | `server/src/config.ts` |
| 웹 화면 | React + Vite. 서버가 `web/dist` 를 내준다 | `web/`, `server/src/webApp.ts` |
| 맥 앱 | Tauri. 같은 웹 화면과 `packages/core` 를 쓴다 | `app/src-tauri/`, `web/src/local/boot.ts` |

**맥 앱은 서버 코드를 쓰지 않는다.** 서버를 품은 실행 파일(sidecar)이 없고, 기기 폴더를 `LocalVault`(`packages/core/src/local.ts`)로 직접 다룬다. 서버와는 REST 로 동기화만 한다. 그래서 서버에 PostgreSQL 이 들어가도 맥 앱에는 필요 없다. 맥 앱이 영향을 받는 곳은 동기화 API 의 주소와 `packages/core` 의 변경이다.

### 로그인

계정은 소유자 한 명뿐이다. 여러 사람이 쓰는 기능은 없다.

| 주체 | 방식 | 저장 |
| --- | --- | --- |
| 소유자(사람) | 비밀번호(scrypt) 또는 패스키 → 서명한 쿠키 `keyring_session` | `keyring.json` |
| 처음 설치 | 서버 로그에 나오는 일회용 설정 코드로 비밀번호를 정한다 | 메모리 |
| 기기(앱) | 비밀번호로 받은 토큰 `kd_…` | sha256 해시 |
| 에이전트 | 토큰 `kn_…` + 경로별 권한 표. 하위 토큰을 발급할 수 있다 | sha256 해시 |

ADR-0007 「기존 관리자 토큰 방식에서 옮기기」 가 말하는 환경 변수 관리자 토큰은 없다. 비밀번호 해시만 있으므로 `INITIAL_ADMIN_PASSWORD` 별칭으로는 옮길 수 없다. 옮기는 방법은 core 의 로그인이 나온 뒤에 정한다.

### 환경 변수

서버가 읽는 것 전체다. 새 이름 칸이 비면 그대로 쓴다. 이미 `KEYRING_` 접두어라 ADR-0004 「환경 변수 이름 규칙」 에 맞는다.

| 지금 | 새 이름 | 조심할 것 |
| --- | --- | --- |
| `KEYRING_PUBLIC_URL` | `PUBLIC_URL` | core 에서는 필수인데 지금은 선택이다. 정하면 그 호스트로 온 요청만 받는다 |
| `KEYRING_HOST` | `HOST` | 지금 기본값은 `127.0.0.1`, core 는 `0.0.0.0` 이다 |
| `KEYRING_PORT` | `PORT` | compose 의 `.env` 에서는 **호스트 쪽 포트**를 뜻한다 |
| `KEYRING_DATA`, `KEYRING_VAULT`, `KEYRING_CONFIG`, `KEYRING_BACKUP_DIR`, `KEYRING_INDEX`, `KEYRING_PLUGINS_DIR`, `KEYRING_PACKAGES_DIR` | | 기본 조직의 자리를 직접 정하는 값으로 계속 받는다 |
| `KEYRING_WEB_DIST`, `KEYRING_VERSION` | | 이미지와 시험용 |
| `KEYRING_ALLOWED_HOSTS` | | |
| `KEYRING_LANG`, `LANG` | | 빈 값과 없음을 다르게 읽는다 |
| `KEYRING_UPDATE_URL` | | 빈 값이면 업데이트 확인을 끈다. core 는 빈 값을 없음으로 본다 |
| `KEYRING_SCHEDULER`, `KEYRING_BACKUP_SCHEDULER` | | 지금은 `0` 만 끔이다 |
| `KEYRING_FETCH_ALLOW_PRIVATE`, `KEYRING_MARKET_ALLOW_HTTP`, `KEYRING_MARKET_ALLOW_PRIVATE` | | `1` 만 켬이다 |
| `KEYRING_EMBED_URL`, `KEYRING_EMBED_MODEL`, `KEYRING_EMBED_KEY` | | 키는 시크릿 |
| `KEYRING_S3_BUCKET`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY`, `_REGION`, `_ENDPOINT`, `_PATH_STYLE`, `_PREFIX`, `_BLOBS`, `_BLOB_MIN_KB`, `_ENCRYPTION_KEY`, `_ENCRYPTION_KEY_FILE` | | 백업과 큰 첨부용이다. ADR-0004 의 `S3_*`(주 저장소)와 뜻이 달라 지금은 이름을 바꾸지 않는다 |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` | | `KEYRING_S3_*` 가 없을 때만 읽는다 |
| `KEYRING_PASSWORD` | | CLI 전용 |

- compose 만 읽는 값: `KEYRING_BIND`, `KEYRING_DATA_DIR`, `SEAWEEDFS_DATA_DIR`, `SEAWEEDFS_IMAGE`, `COMPOSE_PROFILES`, `COMPOSE_FILE`, `PROXY_NETWORK`, `TZ`(컨테이너에도 간다).
- **프론트엔드 빌드 시점 값에 설정은 없다.** `VITE_*` 가 없고 빌드 번호(`__KEYRING_BUILD__`), 지연 자산 목록(`__KEYRING_LAZY__`), `import.meta.env.DEV`·`PROD`·`BASE_URL` 뿐이다. `/api/config` 로 옮길 것이 없다.

### 테이블

PostgreSQL 테이블은 없다. SQLite 테이블은 모두 조직 데이터이고, 볼트마다 파일이 따로라 `org_id` 가 필요 없다.

| 테이블(`index.db`) | 조직 데이터 | 다시 만들 수 있는가 |
| --- | --- | --- |
| `docs`, `tags`, `links`, `tasks`, `fts` | 예 | 예 |
| `embed_chunks`(임베딩) | 예. 노트 글 조각도 들어 있다 | 예. 외부 API 비용이 다시 든다 |

### DB 밖의 데이터

| 데이터 | 지금 자리 | 조직으로 나눌 것인가 |
| --- | --- | --- |
| 노트·첨부·Git 이력 | `<DATA>/vault`, `.history/` | 나눈다 |
| 색인·임베딩·검토 제안 | `<볼트>/.keyring/` | 볼트와 함께 나뉜다 |
| 소유자·에이전트·기기·패스키·웹훅·정기 작업·백업 설정 | `<DATA>/config/keyring.json` | 나눈다. 계정 부분은 나중에 core 로 간다 |
| 백업 파일 | `<DATA>/backups` | 나눈다. 볼트 전체와 토큰 해시가 들어 있다 |
| 마켓 패키지 캐시 | `<DATA>/packages` | **나눈다**(「확장과 마켓」) |
| 위젯 플러그인(JS) | `<DATA>/plugins` | 나누지 않는다. 운영자가 넣는 인스턴스 것이다 |
| S3 원격 백업·큰 첨부·암호화 정보 | `<접두사>backups/`, `blobs/`, `blobs-enc/`, `encryption.json` | 나눈다 |
| 변경 알림(SSE) | 메모리 `ChangeFeed` | 나눈다. 조직마다 하나 |
| 자동 백업·정기 작업·첨부 재전송·임베딩 | 프로세스 안 타이머 | 나눈다. 조직마다 돈다 |
| 웹훅 전송 기록, 묶어 둔 이벤트 | 메모리 `Automation` | 나눈다 |
| 브라우저: 오프라인 노트와 보낼 글(`keyring-offline`), 탭·고정·최근 문서(`keyring:*`) | IndexedDB, localStorage | 나눈다. 안 나누면 한 조직에서 쓰던 글이 다른 조직으로 갈 수 있다 |

프로세스 전체에 하나뿐인 값은 서버 언어(`server/src/lang.ts`), 업데이트 확인 캐시와 시작 시각(`server/src/admin.ts`)이다. 셋 다 조직 데이터가 아니라 그대로 둔다.

**한 볼트를 두 프로세스가 함께 쓰는 것을 막는 장치를 찾지 못했다.** 쓰기 순서는 `Vault` 안의 큐로만 지킨다. SaaS 에서 새 서버와 옛 서버가 잠깐 겹치면 이력이 깨질 수 있다.

### API 와 부르는 쪽

`/api` 아래 라우트는 102개다(`app.ts` 71, `admin.ts` 31. `api.get(` 꼴의 등록 줄을 셌다). 그 밖에 `/mcp`, `/plugins/:file`, `/llms.txt`, 화면이 있다.

| 부르는 쪽 | 쓰는 것 | 바꾸면 |
| --- | --- | --- |
| 웹 화면 | `web/src/api.ts` 가 거의 전부. `changeFeed.ts` 는 SSE, `Widget.tsx` 는 `/plugins/` | 서버와 함께 나가므로 같이 바꾼다 |
| 맥·모바일 앱, 브라우저 기기 볼트 | `packages/core/src/sync.ts` 의 `/api/auth/device`, `/api/sync/manifest`, `/api/file`, `/api/raw`, `/api/attachment` | **앱과 서버의 버전이 서로 다를 수 있다** |
| 에이전트 | `/mcp`, 토큰으로 부르는 REST(`/llms.txt` 와 `docs/manual/en/reference.md` 에 공개) | 옛 주소를 계속 받아야 한다 |
| 웹훅을 받는 쪽 | 서버가 보내는 POST | 본문은 더하기만 한다 |
| 헬스체크 | `/api/health` | 계속 받는다 |

## sillplate 요구 사항과의 차이

| 요구 | 지금 | 할 일 |
| --- | --- | --- |
| TypeScript ESM | 맞는다 | 없음 |
| Node 24 이상 | 이미지와 CI 한 벌이 22 | 24 로 통일 |
| PostgreSQL 16 이상 | 없다 | `cloud` 모드에만 둔다 |
| Fastify 또는 Hono | Hono 4.13 | `@sillplate/http/hono` 를 붙인다 |
| Zod `^4.6.7` | 4.6.7 | 없음 |
| `/health`, `/ready`, `/api/config` | `/api/health` 만 있다 | 더한다 |
| 예약 경로를 비워 둔다 | 기존 로그인이 **`/api/auth/*`** 를 쓴다 | 겹친다. 「sillplate 에 필요한 것」 참고 |
| RFC 9457 오류 | `{error, code, params, message}` | 새 주소에서만 바꾼다 |
| `/api/v1/orgs/{orgSlug}/…` | `/api/…` | 새 주소를 더한다 |
| 포트 3000, 비루트 사용자 | 8787, `node` 사용자 | 포트만 바꾼다 |

## 개인 모델로 판정한 근거

`docs/guides/saas-guidelines.md` 「적용 기준」 의 물음에 맞춰 봤다.

- **여러 사용자가 같은 데이터를 함께 보거나 편집하는가: 아니오.** `KeyringConfig.owner` 가 한 명이고 사용자 목록이 없다. 함께 쓰는 쪽은 에이전트와 그 사람의 기기다.
- **공유 링크나 댓글이 있는가: 아니오.** 로그인 없이 노트를 보여 주는 길이 없다.

그래서 `personalOrg: auto`(가입하면 개인 조직이 생김)를 쓴다. 에이전트 토큰은 사람이 아니므로 seat 로 세지 않는다. 다른 조직에 초대받아 쓰는 것은 core 의 조직 기능이 맡는다.

## 저장 구조: 견준 길

| | 가. 볼트는 파일, PostgreSQL 은 `cloud` 에만 (추천) | 나. 볼트는 파일, 서버는 늘 PostgreSQL 필요 | 다. 모두 PostgreSQL 로 |
| --- | --- | --- | --- |
| 셀프호스트 | 지금처럼 컨테이너 하나 | 컨테이너 하나가 더 필요하다 | 하나가 더 필요하고 데이터를 옮겨야 한다 |
| 맥 앱 | 영향 없음 | 영향 없음 | 동기화는 되지만 서버와 앱의 저장 코드가 갈린다 |
| 다른 편집기로 볼트 열기 | 된다 | 된다 | **안 된다.** README 가 내세우는 기능이 사라진다 |
| 바꿀 코드 | 서버 조립부, 경로, API | 가와 같고 배포까지 | `vault`·`git`·`noteindex`·`embeddings`·`backup`·`blobs`·`review`·`wiki`·`unused` 를 새로 쓴다 |
| 조직 격리 | 폴더와 경로 검사 | 폴더와 경로 검사 | RLS. 가장 강하다 |
| 서버 여러 대로 늘리기 | 조직마다 담당 서버를 하나로 정해야 한다 | 같다 | 쉽다 |
| ADR-0002 | 셀프호스트가 문구와 어긋난다(아래) | 맞는다 | 맞는다 |

**가를 추천한다.** 이 앱의 원본은 「사람이 직접 여는 마크다운 파일과 Git 이력」 이고, 다는 그것을 버리는 재작성이다. 나는 지금 PostgreSQL 에 넣을 것이 하나도 없는데 셀프호스트 사용자의 설치만 무겁게 한다.

ADR-0002 「core 패키지의 DB 요구 사항」 은 서비스 데이터가 다른 저장소를 써도 되지만, core 를 쓰는 서비스는 PostgreSQL 하나를 함께 둔다고 한다. 까닭은 인증·감사 로그·작업 큐가 PostgreSQL 을 쓰기 때문이다. 지금 배포된 것 중 이 저장소가 셀프호스트에서 쓸 `@sillplate/config` 와 `@sillplate/http` 는 PostgreSQL 없이 돈다. 그래서 **core 의 인증이 나오기 전까지는** 어긋남이 실제 문제를 만들지 않는다고 본다.

대가도 있다.

- 격리를 DB 가 아니라 우리 코드가 지킨다. 그래서 조직 경로를 만드는 곳을 한 함수로 모으고 교차 조직 시험을 둔다.
- `cloud` 에서도 조직 하나의 볼트는 한 프로세스만 쓴다. 이 제약은 인프라를 정할 때 넘겨야 한다.

### 바꾼 뒤의 모양

```text
요청 ─ 인증 ─ 조직 찾기(slug → orgId) ─ OrgRegistry.get(orgId) ─ OrgRuntime
                                                                ├ ConfigStore, Vault, NoteIndex, Wiki
                                                                ├ ReviewQueue, BackupService, BlobStore
                                                                └ SemanticIndex, Automation, MarketCache, ChangeFeed
```

- `OrgRuntime` 은 지금 `server/src/index.ts` 가 만드는 묶음을 그대로 옮긴 것이다. 만드는 순서(위키 준비 → 첨부 목록 → 볼트 → 색인)가 뜻을 가지므로 바꾸지 않는다.
- 조직의 자리는 `orgPaths(orgId)` 한 곳에서만 만든다. UUID 가 아닌 값은 거부한다.

```text
<DATA>/orgs/<orgId>/vault/           노트, 첨부, .history/, .keyring/
<DATA>/orgs/<orgId>/config/keyring.json
<DATA>/orgs/<orgId>/backups/
<DATA>/orgs/<orgId>/packages/        마켓 캐시
<DATA>/plugins/                      운영자가 넣는 플러그인(인스턴스 것)
```

## 확장과 마켓

**확장 코드가 서버에서 실행되는 길은 없다.** 서버 코드에서 동적 `import`·`eval`·`vm`·`child_process` 를 찾았고, 실행하는 것은 `git` 과 PDF 라이브러리뿐이다. 하지만 조직이 여럿이면 문제가 되는 곳이 있다.

| 확장 | 어디서 도는가 | 남의 데이터에 닿을 수 있는가 | SaaS 에서 할 일 |
| --- | --- | --- | --- |
| 플러그인(`<DATA>/plugins/*.js`) | 브라우저, **앱과 같은 출처, 소유자 권한** | 그 사람이 볼 수 있는 모든 조직에 닿는다 | `cloud` 에서 끈다 |
| 마켓 위젯 | 샌드박스 iframe(출처 없음, `default-src 'none'`) | 자기 블록의 상태와 파일 하나뿐이다 | 그대로 둔다 |
| 테마·언어 | 실행하지 않는다. 검사를 지난 색과 글만 쓴다 | 없다 | 그대로 둔다 |
| 마켓 캐시(서버) | 파일만 둔다 | 읽기는 해시를 알아야 하지만, **한 조직의 정리 작업이 다른 조직의 패키지를 지운다** | 조직마다 폴더를 나눈다 |

- 캐시 정리(`MarketCache.reconcile`)는 볼트 하나의 잠금만 보고 거기 없는 패키지를 지운다. 폴더를 함께 쓰면 서로 지운다.
- 받은 위젯이 자기 상태를 WebRTC 등으로 밖에 보낼 수 있다는 한계(`docs/guides/widgets.md` 「위젯 iframe 과 CSP」)는 SaaS 에서도 같다. 다른 조직의 데이터는 아니다.

## 지금 있는 보안 문제

셀프호스트에서는 소유자가 곧 운영자라 위험이 작다. SaaS 에서는 모르는 사람이 조직 소유자가 되므로 반드시 막아야 한다.

| 문제 | 조건 | 결과 | 확인 |
| --- | --- | --- | --- |
| 백업 안의 파일이 볼트의 이력 폴더(`.history`)를 덮는다. `backup.ts` 의 `restore` | 소유자로 로그인해 조작된 백업을 복원. S3 버킷에 쓸 수 있는 사람이 심은 백업을 받아 복원해도 같다 | **서버에서 임의 명령 실행** | 임시 폴더에서 같은 git 명령 순서로 재현했다. 서버로는 돌리지 않았다 |
| 백업 안의 첨부 목록 경로를 검사하지 않는다. `blobs.ts` 의 `afterRestore` | 위와 같고 S3 첨부 보관을 켰을 때 | 볼트 밖 파일을 쓰거나 지운다 | 코드로 확인 |
| 백업 안의 심볼릭 링크가 그대로 놓인다 | 위와 같다 | 링크를 따라가는 곳에서 볼트 밖 파일을 읽는다. 일반 읽기·쓰기(`Vault.locate`)는 막지만 `sharedSettings` 는 막지 않는다 | 링크가 놓이는 것은 재현, 읽는 쪽은 코드로 확인 |
| 웹훅이 사설 주소를 막지 않는다. `automation.ts` 의 `deliver` | 소유자 | 서버가 내부망으로 요청을 보내고, 응답 코드를 화면에서 볼 수 있다 | 코드로 확인 |
| git 자식 프로세스에 서버의 환경 변수를 모두 넘긴다. `git.ts` 의 `run` | 첫째 문제와 합쳐질 때 | S3 키 같은 시크릿이 새어 나간다 | 코드로 확인 |

기기 토큰과 에이전트 토큰으로는 백업·웹훅 API 를 부를 수 없다(`admin.ts`).

## 정한 것과 까닭

### 기본 조직의 고정 UUID: 모든 서비스가 같은 값을 쓴다

고정 UUID 를 쓰는 것은 확정이다. 값은 `00000000-0000-7000-8000-000000000001` 을, 서비스마다 다르게 두지 않고 같이 쓰기를 제안한다.

- **같은 값이어도 섞이지 않는다.** 서비스마다 DB 가 따로이고, 모아 보는 `platform` 은 `(service_id, org_id)` 로 구별한다(ADR-0002 「테넌트 = 조직」).
- **서비스마다 다르면 얻는 것 없이** 상수, 문서, 시험 도우미가 서비스 수만큼 갈린다.
- UUIDv7 모양이라 Zod 4.6.7 의 `z.uuid()` 와 `z.uuidv7()` 을 모두 지난다(실행해 확인). `…-0000-0000-…-000000000001` 은 둘 다 거부된다.
- core 의 조직 테이블이 생기면 **이 값을 ID 로 갖는 조직 행을 넣는다.** 그러면 폴더와 데이터를 고칠 필요가 없다.
- 약점: 셀프호스트마다 값이 같다. 클라우드로 옮길 때는 가져오는 쪽이 새 조직 ID 로 바꿔 넣어야 한다. 이 저장소는 조직 ID 를 파일 안에 쓰지 않으므로 폴더 이름만 바뀐다.

### `{orgSlug}`

- `default` 만 받고 나머지는 404 다(확정).
- 인증을 먼저 본다. 로그인하지 않았으면 slug 와 상관없이 401 이라 어떤 조직이 있는지 드러나지 않는다.
- 화면 주소(`/#/노트`)는 바꾸지 않는다. 조직이 하나뿐인데 바꾸면 북마크만 깨진다. `/{orgSlug}/` 는 조직 기능과 함께 넣는다.

### 옛 주소

- 옛 `/api/*` 는 다음 메이저까지(확정) 응답 모양까지 그대로 받는다. 지금이 0.15.0 이므로 **1.0.0 이 다음 메이저**다.
- 옛 주소에는 `Deprecation` 헤더를 붙인다.
- `/mcp` 는 그대로 둔다. ADR-0006 「적용 범위」 가 MCP 를 뺐고 토큰이 조직을 정한다.
- 새 앱이 옛 서버에 붙을 수도 있다. 새 주소가 없으면 옛 주소를 쓴다.

### 설정에서 지금 동작을 지키는 법

- `PUBLIC_URL` 이 없는 셀프호스트는 계속 뜬다. `http://localhost:<포트>` 를 채워 검증을 지나게 하고, **호스트 제한과 `Secure` 쿠키는 사용자가 직접 정했을 때만** 켠다. 채운 값으로 켜면 VPN 주소로 쓰던 사람이 421 을 받는다.
- `HOST` 의 기본값은 `127.0.0.1` 로 둔다. core 기본값을 쓰면 소스로 띄운 서버가 바깥에 열린다.
- compose 는 템플릿처럼 `.env` 를 통째로 넣지 않고 지금처럼 `environment:` 에 적은 것만 넘긴다. 통째로 넣으면 호스트 포트인 `KEYRING_PORT` 가 컨테이너 포트로 읽힌다.
- 켜고 끄는 값은 `true`·`false` 와 옛 `1`·`0` 을 모두 받는다. 지금은 `KEYRING_SCHEDULER=false` 가 「켬」 으로 읽히는데, 이제 끔이 된다.
- 빈 `KEYRING_UPDATE_URL` 은 검증 전에 따로 읽어 「끔」 을 지킨다.

### 포트

- 이미지 기본값은 3000 이다.
- 지금의 루트 `docker-compose.yml` 은 1.0.0 까지 `PORT=8787` 을 넘긴다. 프록시가 `keyring:8787` 로 보내도록 문서에 적혀 있어, 바꾸면 운영 중인 서버가 끊긴다.
- 새 `deploy/compose/` 는 3000 을 쓴다.

## 단계

각 단계는 따로 검증하고 커밋한다. 모든 단계에서 `pnpm fmt:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` 를 돌리고 실행된 시험 수를 적는다.

| 순서 | 단계 | 먼저 끝나야 하는 것 |
| --- | --- | --- |
| 1 | 백업 복원과 웹훅의 보안 수정 | 없음 |
| 2 | Node 24 | 없음 |
| 3 | 설정 검증 | 2 |
| 4 | 조직 묶음 `OrgRuntime` | 3 |
| 5 | 파일과 S3 를 조직 단위로 | 1, 4 |
| 6 | `cloud` 모드에서 잠그는 것 | 1, 4 |
| 7 | 실행 명령과 이미지 | 3 |
| 8 | 새 API(서버) | 4, 7 |
| 9 | 웹과 앱을 새 API 로 | 8 |
| 10 | core 용 PostgreSQL | 7 |
| 11 | 배포 파일, 문서, 마지막 검증 | 모두 |

### 백업 복원과 웹훅의 보안 수정

- **바꾸는 파일:** `server/src/backup.ts`, `blobs.ts`, `git.ts`, `automation.ts`, `config.ts`, 메시지 `packages/core/src/messages/{en,ko}.json`, 시험, `CHANGELOG.md`, `docker-compose.yml`·`.env.example`·설정 문서(새 변수).
- **하는 일**
  - 복원하기 전에 번들의 파일 목록을 본다. 맨 위 이름이 `.history`·`.git`·`.keyring`·`.trash`(대소문자와 유니코드를 접어 비교)이거나 심볼릭 링크·서브모듈이 있으면 거부한다.
  - 첨부 목록의 경로는 `normalizeVaultPath` 와 볼트 안 검사를 지난 것만 쓴다.
  - git 에는 필요한 환경 변수만 넘기고, 명령을 실행하는 git 설정은 명령줄에서 끈다.
  - 웹훅에 `netGuard` 를 쓰고 리다이렉트는 따라가지 않는다. 내부망 웹훅을 쓰는 셀프호스트를 위해 `KEYRING_WEBHOOK_ALLOW_PRIVATE` 를 둔다. 셀프호스트 기본값은 허용(지금 동작), `cloud` 는 금지다.
- **위험:** 정상 백업을 거부할 수 있다. `.obsidian/` 같은 점 폴더는 정상 볼트에 있으므로 막지 않는다. 볼트에 심볼릭 링크를 넣어 둔 사람의 옛 백업은 거부되므로 어떤 경로 때문인지 알려 준다.
- **검증:** 조작한 번들 세 가지(이력 폴더, 볼트 밖 경로, 링크)가 거부되고 볼트가 그대로인지. 지금의 백업·복원 시험이 통과하는지. 사설 주소·리다이렉트 웹훅 시험.

### Node 24

- **바꾸는 파일:** `Dockerfile`, `package.json` 의 `engines`, `.github/workflows/ci.yml`, `docs/guides/development.md`, 사용자 문서의 요구 버전.
- **위험:** 소스로 띄우는 Node 22 사용자는 올려야 한다. `node:sqlite` 의 동작이 판마다 다를 수 있다.
- **검증:** CI 를 24 한 벌로 통과. 옛 이미지가 만든 데이터 복사본으로 새 이미지가 뜨고 검색이 되는지.

### 설정 검증

- **바꾸는 파일:** 새 `server/src/env.ts`(스키마), `index.ts`, `cli.ts`, `lang.ts`, `vault.ts`, `admin.ts`, `s3.ts`, `s3crypto.ts`, `version.ts`(모두 `process.env` 를 직접 읽는 곳), 새 `scripts/gen-env.mjs`, `.env.example`, `docs/manual/{en,ko}/configuration.md`, `server/package.json`.
- **하는 일:** `@sillplate/config` 로 시작할 때 모두 검증한다. 옛 이름은 별칭으로 받고 경고를 남긴다. `DATABASE_URL` 과 `SECRET_ENCRYPTION_KEYS` 는 `cloud` 에서만 스키마에 넣는다.
- **위험**
  - 지금은 조용히 넘어가던 틀린 값 때문에 업그레이드 뒤 시작이 실패할 수 있다. 오류에 고치는 법을 함께 낸다.
  - `KEYRING_S3_ENCRYPTION_KEY` 와 `_FILE` 을 함께 주면 지금은 파일이 이기지만 core 는 실패시킨다. 변경 기록에 적는다.
  - 새 의존성의 라이선스 고지를 모으지 못하면 웹 빌드가 멈춘다(`web/licenses/plugin.ts`). `@sillplate/*` 를 처음 넣는 이 단계에서 확인한다.
  - `.env.example` 과 설정 문서에는 손으로 쓴 설명이 많다. 표만 생성하고 설명은 남긴다. 영어 문서가 원본이라 sillplate 의 한국어 설명을 그대로 쓸 수 없다.
- **검증:** 지금 `docker-compose.yml` 이 넘기는 값 그대로(빈 값 포함) 떴을 때 결과가 옛 코드와 같은지 표로 시험. `process.env` 를 직접 읽는 곳이 `env.ts` 와 git 자식 프로세스 말고 없는지 검사.

### 조직 묶음 `OrgRuntime`

- **바꾸는 파일:** 새 `server/src/org.ts`(`DEFAULT_ORG_ID`, `OrgRuntime`, `OrgRegistry`), `index.ts`, `app.ts`, `admin.ts`, `mcp.ts`, `server/test/helpers.ts`.
- **하는 일:** `index.ts` 의 조립을 `openOrg(orgId)` 로 옮긴다. 라우트는 전역 객체 대신 요청의 조직 묶음을 쓴다. 조직은 기본 하나뿐이라 겉으로 바뀌는 것은 없다.
- **위험:** 만드는 순서나 종료 순서가 바뀌면 첨부가 Git 에 섞이거나 마지막 웹훅을 잃는다.
- **검증:** 지금 시험이 모두 통과. 시험용 조직 둘을 띄워 A 의 토큰·세션으로 B 의 노트·첨부·이력·휴지통·검색·백업·SSE 를 읽기·쓰기·수정·삭제할 수 없는지. B 의 변경이 A 의 웹훅과 알림에 나오지 않는지.

### 파일과 S3 를 조직 단위로

- **바꾸는 파일:** 새 `server/src/orgPaths.ts`, `server/src/orgLock.ts`, `server/src/relocate.ts`, `org.ts`, `cli.ts`, `marketCache.ts` 를 만드는 곳, `blobs.ts`·`backup.ts`·`s3crypto.ts` 의 접두사, `embeddings.ts`, `docs/manual/{en,ko}/how-to/back-up-and-restore.md`.
- **자리를 고르는 순서:** ① 환경 변수로 직접 정한 자리 ② `orgs/<orgId>/` 가 있으면 그것 ③ 옛 자리에 데이터가 있으면 옛 자리 ④ 아무것도 없으면 `orgs/<orgId>/`. ②와 ③이 함께 있으면 **시작하지 않고** 알린다.
- **S3:** 셀프호스트의 기본 조직은 지금 접두사를 그대로 쓴다. 버킷이 운영자 것이고, 서버를 잃었을 때 같은 S3 설정으로 새로 띄워 복구하는 절차가 그 자리를 찾기 때문이다. `cloud` 는 `<접두사>orgs/<orgId>/` 를 쓴다.
- **한 프로세스만:** 조직 폴더마다 잠금을 잡는다. SQLite 잠금 파일을 쓰면 프로세스가 죽을 때 저절로 풀릴 것으로 보지만 추정이다. 이 단계에서 시험한다.
- **임베딩:** 색인이 볼트 안에 있어 저절로 나뉜다. `cloud` 에서는 요청에 `orgId` 를 붙인다.
- **위험:** 자리를 잘못 고르면 빈 볼트로 뜬다. 데이터는 남아 있어도 사용자에게는 사라진 것으로 보인다.
- **검증:** 네 가지 경우와 충돌을 표로 시험. 옮기기 → 확인 → 되돌리기 뒤 파일 해시와 Git HEAD 가 처음과 같은지. 다른 조직 경로(`..`, 링크, UUID 가 아닌 값)를 거부하는지. 한 조직의 마켓 정리가 다른 조직의 캐시를 지우지 않는지.

### `cloud` 모드에서 잠그는 것

- **바꾸는 파일:** `org.ts`, `app.ts`, `admin.ts`, `env.ts`, `web/src/Admin.tsx`, `web/src/api.ts`.
- **하는 일**
  - 플러그인을 끈다(`/plugins/*` 는 404, 목록은 빈 값).
  - 사설 주소와 `http:` 를 허용하는 변수가 켜져 있으면 시작하지 않는다.
  - 조직 소유자에게 서버 경로, 디스크 크기, S3 주소, 업데이트 정보를 보이지 않는다. 지금 `/api/admin/status` 는 모두 보여 준다.
- **위험:** `cloud` 로 띄워도 아직 소유자 한 명만 로그인한다. 여러 고객에게 여는 상태로 오해하면 안 되므로 시작 로그와 문서에 적는다.
- **검증:** 두 모드로 같은 요청을 보내 `selfhost` 는 지금과 같고 `cloud` 는 막히는지.

### 실행 명령과 이미지

- **바꾸는 파일:** `cli.ts`, `index.ts`(→ `serve`), `app.ts`(`mountCore`), `Dockerfile`, `docker/keyring`, `docker-compose.yml`, `package.json` 의 `start`·`dev`.
- **하는 일**
  - `keyring serve`(기본), `migrate`, `migrate status`, `config check`, `data relocate` 를 더한다. 지금의 `passwd`, `agent …` 는 그대로다.
  - DB 가 없는 셀프호스트에서 `migrate` 는 「쓰는 DB 가 없다」 고 알리고 0 으로 끝난다.
  - `/health`, `/ready`, `/api/config` 를 낸다. `/api/health` 도 계속 낸다. `/ready` 는 볼트를 쓸 수 있는지와 색인이 열렸는지를 본다.
- **위험**
  - `mountCore` 가 앱 전체의 오류 처리를 바꾼다. 옛 `/api` 의 오류 모양은 하위 앱에 따로 걸어 지킨다. Hono 는 하위 앱의 처리기를 따로 쓴다(`hono-base` 코드로 확인).
  - `checkRoutes` 는 지금 로그인 경로 때문에 시작을 막는다. `@sillplate/http` 의 `assertNoReservedConflict` 에 기존 로그인 경로를 예외로 넘기는 검사로 대신한다.
  - `/health` 와 `/ready` 가 화면 대체 경로보다 먼저 등록돼야 한다.
- **검증:** 이미지로 띄워 세 경로가 200, UID 1000, SIGTERM 뒤 정상 종료. 지금 compose 와 프록시 설정(8787)이 그대로 되는지.

### 새 API(서버)

- **바꾸는 파일:** 새 `server/src/routes/v1/`(리소스마다 하나), `app.ts` 와 `admin.ts`(처리 함수를 옛 주소와 함께 쓰도록 나눔), `llmsTxt.ts`, `docs/manual/{en,ko}/reference.md`.
- **주소:** 모두 `/api/v1/orgs/{orgSlug}` 아래다. 노트 경로에는 `/` 가 들어가므로 지금처럼 쿼리나 본문으로 받는다.

| 옛 주소(`/api` 아래) | 새 리소스 |
| --- | --- |
| `file`, `file/state`, `raw`, `outline`, `section`, `append`, `edit`, `move`, `batch` | `files` |
| `tree`, `children`, `node/*` | `nodes` |
| `documents`, `frontmatter`, `search`, `semantic*`, `graph`, `lint`, `properties`, `tags`, `backlinks`, `mentions`, `sources` | `documents` |
| `attachment`, `unused-attachments*` | `attachments` |
| `topics`, `ingest*` | `topics`, `ingestions` |
| `history`, `revision*`, `rollback` | `revisions` |
| `trash*` | `trash-items` |
| `widget`, `task` | `widget-queries`, `tasks` |
| `review*` | `proposals` |
| `sync/manifest` | `sync-manifests` |
| `events` | `events` |
| `market/*`, `plugins` | `packages`, `plugins` |
| `whoami`, `tokens*` | `principals`, `agent-tokens` |
| `admin/agents*` | `agents` |
| `admin/automation*` | `automations`(웹훅은 `automations/webhooks`. `webhooks` 는 core 이름이다) |
| `admin/backups*` | `backups` |
| `admin/language` | `vault-settings`(`settings` 는 core 이름이다) |

- **옮기지 않는 것:** `auth/*`, `admin/devices`·`password`·`passkeys`(기존 로그인), `admin/status`·`update`(인스턴스 관리), `health`. core 의 인증과 인스턴스 관리가 나오면 그쪽으로 간다.
- **오류:** ADR-0006 의 `code` 를 쓰고, 지금의 세부 키는 `reason` 과 `params` 로 함께 낸다. 화면이 세부 키로 번역하기 때문이다. 충돌의 `currentHash` 도 함께 낸다.
- **목록:** `{ data, nextCursor }` 로 낸다. 전부를 주는 목록은 `nextCursor` 가 `null` 이다.
- **위험**
  - Hono 에서는 조직 확인을 조직 전체에 걸 수 없고 리소스마다 걸어야 한다. 빠뜨리면 그 리소스가 열린다. 리소스는 `orgResource()` 로만 만들게 하고, 등록된 v1 라우트를 모두 훑어 인증 없이 401, 다른 slug 는 404 인지 시험한다.
  - 업로드 허용과 크기 제한이 `/api/attachment` 같은 **글자 그대로의 경로**로 판정된다. 새 주소에서 빠지면 업로드가 415 나 10MB 제한에 걸린다.
  - v1 은 한번 내면 더하기만 할 수 있다. 1.0.0 전까지 문서에 「미리 보기」 로 적는다.
- **검증:** 옛 주소의 지금 시험이 모두 그대로 통과. 같은 동작을 새 주소로 돌리는 시험. 라우트 훑기 시험.

### 웹과 앱을 새 API 로

- **바꾸는 파일:** `web/src/api.ts`, `changeFeed.ts`, `offline.ts`, `outbox.ts`, `folds.ts`, `pins.ts`, `viewed.ts`, `readPositions.ts`, `Workspace.tsx`, `local/syncController.ts`, `packages/core/src/sync.ts`, 시험.
- **하는 일**
  - 주소의 앞부분을 한 곳에서 만든다. 오류는 옛 모양과 새 모양을 모두 읽는다.
  - 브라우저 저장 키에 조직을 넣는다. **기본 조직은 지금 키를 그대로 쓴다.** 바꾸면 아직 보내지 못한 오프라인 글을 잃는다.
  - 앱 동기화는 새 주소를 먼저 묻고, 없으면 옛 주소를 쓴다.
- **위험**
  - 동기화 상태는 서버 주소(`HttpRemote.id`)로 구별한다. 여기에 새 경로가 섞이면 다른 서버로 보고 전체를 다시 맞춘다. `id` 는 바꾸지 않는다.
  - 서비스 워커가 옛 화면을 한동안 띄운다. 옛 주소가 살아 있어야 한다.
  - **화면 점검, `@develma/ui` 적용과 `Admin.tsx`·`Workspace.tsx` 에서 겹친다.** 둘 중 하나를 병합한 뒤 다른 것을 시작한다.
- **검증:** 옛 앱 + 새 서버, 새 앱 + 옛 서버, 새 앱 + 새 서버에서 동기화가 되고 전체를 다시 받지 않는지. 오프라인에서 쓴 글이 업그레이드 뒤에 전송되는지. 임시 데이터로 띄워 브라우저로 확인.

### core 용 PostgreSQL

- **바꾸는 파일:** 새 `server/src/db.ts`, `env.ts`, `cli.ts`, `app.ts`, `server/package.json`, 새 `server/test/db/`, `.github/workflows/ci.yml`.
- **하는 일**
  - `cloud` 에서만 `@sillplate/db` 로 연결하고 core 마이그레이션을 돌린다. 남은 마이그레이션이 있으면 시작하지 않는다.
  - **서비스 테이블은 만들지 않는다.** 지금 넣을 데이터가 없다. 에이전트 권한 표와 웹훅 설정은 조직 폴더의 `keyring.json` 에 남는다.
- **위험:** 쓰는 기능이 아직 없어 연결만 있는 단계다. core 인증이 나올 때까지 미뤄도 다른 단계에 영향이 없다.
- **검증:** Testcontainers 로 빈 DB 에 적용, 두 번 적용. `org_id` 가 있는데 RLS 가 없는 테이블을 찾는 시험을 둔다. 지금은 해당 테이블이 0개이므로, 시험 안에서 RLS 없는 테이블을 하나 만들어 **찾아내는지까지** 확인한다. Docker 가 필요한 시험은 `test:db` 로 나누고 CI 에서 반드시 돌린다.

### 배포 파일, 문서, 마지막 검증

- **바꾸는 파일:** 새 `deploy/compose/`, `.github/workflows/ci.yml`(두 아키텍처 이미지 빌드), `docs/guides/deploy-docker.md`, 새 `docs/guides/organizations.md` 와 `.ruler/` 의 색인, 사용자 문서 두 언어, `README.md`·`README.ko.md`, `CHANGELOG.md`.
- **하는 일:** 셀프호스트는 지금의 `docker-compose.yml` 이 정본이다. `deploy/compose/` 는 PostgreSQL 이 있는 `cloud` 모양이다. Helm 은 넣지 않는다.
- **검증:** 프롬프트의 「완료 기준」 전부. 빈 데이터로 새로 설치한 경우와 0.15.0 이 만든 데이터를 올린 경우를 모두 본다.

## 지금 데이터를 옮기고 되돌리는 법

**업그레이드만으로는 아무 파일도 옮기지 않는다.** 아래는 `orgs/` 아래로 옮기고 싶은 사람이 쓰는 절차다. 명령은 「파일과 S3 를 조직 단위로」 단계에서 만든다.

옮기기

1. 서버를 끄고 `<DATA>` 전체를 복사해 둔다. 설정 화면의 백업에는 검토 대기 중인 제안과 플러그인이 들어 있지 않다.
2. `keyring data relocate --dry-run` 으로 옮길 것과 막히는 것을 본다.
3. `keyring data relocate` 를 돌린다. `vault`, `config`, `backups`, `packages` 를 이름 바꾸기로 옮긴다. 내용은 고치지 않는다.
4. 서버를 켜고 노트 수, 이력, 백업 목록을 확인한다.

명령이 거부하는 경우

- 서버가 켜져 있다.
- 옮길 자리에 이미 파일이 있다.
- 다른 디스크나 마운트라 이름 바꾸기로 옮길 수 없다(예: `/data/vault` 만 따로 마운트).

`KEYRING_VAULT` 처럼 자리를 직접 정한 항목은 옮기지 않고 그대로 쓴다. 중간에 실패하면 이미 옮긴 것을 제자리로 돌린다.

되돌리기

- `keyring data relocate --undo` 가 반대로 옮긴다. 옮긴 뒤에 쓴 노트도 함께 돌아온다.
- **옛 버전으로 내리려면 먼저 되돌려야 한다.** 0.15.0 은 `orgs/` 를 몰라 빈 볼트를 새로 만든다. 새로 설치한 사람도 같다.
- 명령이 안 되면 1번의 복사본으로 `<DATA>` 를 바꾼다. 그 뒤에 쓴 것은 잃는다.

S3 의 백업과 첨부는 셀프호스트에서 옮기지 않으므로 되돌릴 것이 없다. 기기 토큰, 에이전트 토큰, 로그인도 그대로다.

운영 데이터로 시험하지 않는다. 0.15.0 으로 만든 시험 데이터(노트, 첨부, 이력, 제안, 백업, 에이전트 포함)로 확인한다.

## sillplate 에 필요한 것

막히는 것은 없다. 앞의 네 가지는 이 저장소에서 우회할 수 있지만 다른 서비스도 같은 우회를 하게 된다.

| 필요한 것 | 까닭 | 지금의 우회 |
| --- | --- | --- |
| `checkRoutes` 에 예외 목록 | 기존 로그인이 `/api/auth/*` 를 쓰면 시작이 막힌다. 로그인은 그대로 두기로 했다 | `assertNoReservedConflict` 를 직접 부른다 |
| core 변수에 별칭과 기본값을 더하는 방법 | ADR-0004 는 옛 이름을 별칭으로 받으라고 하지만, 서비스가 core 조각의 `PUBLIC_URL` 에 별칭을 더하는 방법이 없다. 같은 키를 다시 선언하면 오류다. `PUBLIC_URL` 필수와 `HOST` 기본값도 바꿀 수 없다 | `env(필드, { ...getEnvMeta(필드), aliases })` 로 다시 등록하고, 기본값은 검증 전에 채운다 |
| 기본 조직의 ID 와 slug 상수 | 모든 서비스가 같은 값을 쓰려면 한 곳에 있어야 한다. `default` 는 가입자가 만들 수 없는 slug 로 예약해야 한다 | 저장소마다 상수 |
| 오류에 세부 코드를 싣는 규칙, 나눠 주지 않는 목록의 모양 | ADR-0006 의 `not_found` 만으로는 화면이 「노트 없음」 과 「백업 없음」 을 구별하지 못한다 | `reason`, `params` 확장 필드 |
| PostgreSQL 없는 셀프호스트에 대한 결정 | ADR-0002 는 core 를 쓰면 PostgreSQL 을 함께 두라고 한다. 파일 기반 개인 모델 서비스도 그런지, 인증이 나온 뒤에는 어떤지 정해야 한다 | 셀프호스트는 `config` 와 `http` 만 쓴다 |
| 파일·S3 용 저장소 도우미와 DB 밖 교차 조직 시험 도구 | ADR-0002 「저장소별 테넌트 격리 규칙」 에 있지만 아직 배포되지 않았다 | `orgPaths` 와 시험을 직접 만들고 나중에 바꾼다 |
| 조직 폴더를 한 프로세스만 쓰게 하는 규칙 | 파일·Git 저장소는 새 서버와 옛 서버가 겹치면 깨진다. ADR 은 DB 의 무중단 배포만 다룬다 | 조직 폴더 잠금 |

## 나중에 사람이 확인할 것

- 「주인이 정할 것」 의 세 가지.
- 보안 수정을 릴리스할 때 공개 보안 권고(GitHub Security Advisory)를 낼지.
- `keyring-notes-marketplace` 가 `packages/core` 를 커밋 해시로 받는다. 이 계획은 패키지 형식을 바꾸지 않지만, 그 저장소의 Node 판이 24 와 맞는지 본다.
- 실제 S3 와 실제 프록시에서 업그레이드 확인. 시험은 가짜 S3 로 한다.
- 서명한 맥 앱 0.15.0 이 새 서버와 동기화되는지 실제 기기에서 확인.
- 새 리소스 이름표. 한번 내면 바꾸기 어렵다.

## core 의 인증·조직이 나온 뒤 할 일

- 소유자 로그인·패스키·기기 토큰을 core 의 인증과 API 토큰으로 옮긴다. 비밀번호 해시 방식이 달라 다시 정하게 할지 정한다. 패스키는 주소가 같으면 옮길 수 있는지 확인한다.
- `/api/auth/*` 를 core 에 넘긴다. 옛 앱의 `/api/auth/device` 와 겹치므로 그때 함께 정한다.
- 기본 조직의 행을 고정 ID 로 만들고, slug 를 실제 조직에서 찾는다.
- 토큰으로 조직을 찾는다. 지금은 토큰이 조직 폴더의 파일에 있어, 조직이 많으면 모두 뒤져야 한다.
- 화면 주소에 `/{orgSlug}/` 를 넣고 조직을 바꾸는 메뉴를 만든다.
- 노트·첨부·이력을 `registerTenantData` 로 등록한다(내보내기, 가져오기, 삭제, 사용량).
- 웹훅·정기 작업을 core 의 웹훅과 작업 큐로 옮길지 정한다.

## 확인한 것과 추정한 것

**읽거나 실행해 확인한 것**

- 이 저장소의 서버 코드, 동기화 코드, 배포 파일, 관련 문서. 화면 코드는 API 를 부르는 곳과 저장 키만 봤다.
- sillplate 의 서비스 시작 가이드, ADR-0002·0004·0005·0006·0007, ADR-0001 과 0008 의 관련 절, `config`·`db`·`http` 의 소스. npm 에 있는 판은 `config` 0.1.0, `db` 0.1.2, `http` 0.2.0, `telemetry` 0.1.0, `testing` 0.1.1 이다.
- 복원 문제의 git 동작, 제안한 UUID 의 검증 통과.

**추정한 것**

- `@sillplate/*` 를 실제로 설치해 이 저장소의 TypeScript 7 과 라이선스 고지 빌드에서 도는지는 돌려 보지 않았다.
- Node 24 이미지에서 지금 데이터가 그대로 열릴 것이라는 판단. 개발과 CI 가 이미 24 로 돈다는 것이 근거다.
- SQLite 로 조직 폴더를 잠그는 방법.
- 기준 앱(`examples/reference-app`)은 compose 만 읽었고, 띄워 보지 않았다.

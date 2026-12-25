# 위젯(keyring-widget)

노트 안에서 상태를 갖는 위젯 블록의 형식, 위젯과 앱 사이의 API, 상태가 파일에 쓰이는 길을 정한다. 위젯을 더하거나 `web/src/widgets/`·`packages/core/src/keyringWidget.ts` 를 고치는 사람이 읽는다. 마켓에서 받은 위젯의 패키지 형식은 `docs/guides/marketplace.md`, 쓰는 법은 사용자 문서 `docs/manual/en/how-to/use-widgets.md` 에 있다. YAML 쿼리 위젯(` ```widget `)은 다른 블록이고 이 문서의 대상이 아니다.

## 블록 형식

````markdown
```keyring-widget
{"widget": "keyring/dday@1", "display": "block", "editable": true, "state": {"targetDate": "2026-12-25", "label": "크리스마스"}}
```
````

| 키 | 뜻 |
| --- | --- |
| `widget` | `<id>@<상태 판>`. 내장은 `keyring/<이름>`, 받은 위젯은 패키지 id `@<scope>/<name>`. 판은 상태 스키마의 판(1 이상의 정수)이고 패키지 버전과 다르다 |
| `display` | `block`(본문 폭) 또는 `inline`(블록이지만 내용 폭만큼). 없으면 위젯 정의의 기본값. 문장 중간에 끼우는 문법은 없다 |
| `editable` | `false` 면 수정 모드에 들어가지 않고 상호작용으로도 상태를 바꾸지 않는다. 없으면 `true` |
| `state` | 위젯이 스키마를 정하는 JSON 값. 없으면 위젯의 `defaultState()` 로 그린다 |

- 본문은 엄격한 JSON 이다(주석·끝 쉼표 없음). 읽지 못하면 원문 블록과 오류 한 줄을 그린다. 등록되지 않은 id 도 원문으로 남는다.
- 앱이 블록을 다시 쓸 때는 예약 키(`widget`·`display`·`editable`·`state`) 순서로 쓰고, 모르는 키는 지우지 않고 그 뒤에 원래 순서로 둔다. 한 줄 꼴이 80자(UTF-16) 이하면 한 줄, 넘으면 2칸 들여쓴 여러 줄이다 — 상태 하나가 바뀌면 diff 에 그 줄만 보이게. 사람이 쓴 모양은 앱이 그 블록을 다시 쓸 때까지 둔다.
- 문서 최상위의 닫힌 펜스만 위젯으로 그린다. 인용·목록 안은 줄마다 접두가 붙어 본문을 통째로 다시 쓸 수 없다.

### 상태 판 올리기

- 블록의 판이 위젯보다 낮고 `migrate(state, from)` 이 있으면 올린 상태로 그린다. **읽기만으로 파일을 바꾸지 않는다** — 다음 적용 때 새 판으로 쓴다.
- 판이 낮은데 `migrate` 가 없으면 호환으로 보고 그대로 쓴다.
- 블록의 판이 위젯보다 높으면 원문과 새 판이 필요하다는 글을 보인다.
- 받은 위젯의 `migrate` 는 iframe 안에서 돈다.

### 데이터 파일

큰 상태는 첨부 파일 하나에 두고 블록에는 `state.file`(볼트 기준 경로)만 적는다. 위젯 정의에 `dataFile` 이 있는 위젯만 쓴다.

- 파일은 「위젯 넣기」 때 앱이 그 노트의 첨부 위치에 만들고 이름도 앱이 정한다.
- 위젯은 **그 블록의 `state.file` 하나만** 읽고 쓴다. 정규형이 아닌 경로(`..`·절대·숨김)는 고쳐 주지 않고 거절한다(`widgetDataPath`).
- `state.file` 은 첨부 링크다. 첨부를 옮기면 블록의 경로도 바뀌고, 첨부 삭제 확인과 깨진 링크 점검에 잡힌다. 빠뜨리면 이름 바꾸기 한 번에 위젯이 조용히 파일을 잃는다.
- 파일이 없으면 경로를 보일 뿐 새로 만들지 않는다.
- 쓰기는 첨부 교체 규칙(해시 검사)을 탄다. 다른 곳에서 먼저 바뀌었으면 덮어쓰지 않고, 들고 있던 내용을 충돌 사본으로 올린 뒤 원본을 다시 읽는다.
- **쓰는 때는 앱이 정한다.** 위젯은 바뀔 때마다 `api.file.write` 를 불러도 되고, 앱이 자동 저장과 같은 규칙으로 모아 마지막 것만 쓴다. 포커스 아웃·탭 닫기·노트 바꾸기·창 숨김·앱 닫기 전에는 남은 쓰기를 비운다. 자동 저장을 껐으면 「저장하지 않은 그림」 표시를 두고 `Mod+S` 로 쓴다.
- 이력 보기에서는 그리지 않고 경로만 보인다. 지금 파일을 그리면 옛 노트에 지금 그림이 보여 속인다.

## 공통 API

정의(`WidgetDefinition`)·맥락(`WidgetContext`)·앱이 주는 함수(`WidgetApi`)·위젯이 구현하는 `render`(`WidgetRender`)의 서명은 `web/src/widgets/types.ts` 가 정본이다. 인라인과 iframe 이 같은 모양을 쓴다. 서명으로 드러나지 않는 규칙은 다음과 같다.

- `render` 는 정리 함수를 돌려준다. 위젯은 `ctx.state` 를 직접 바꾸지 않는다.
- `setState(patch)` 는 얕은 병합이다.
- 다른 노트를 열거나 볼트를 읽는 함수는 두지 않는다. 위젯은 자기 상태와 자기 데이터 파일만 다룬다.
- `onUpdate` 는 상태·테마·언어가 바뀔 때 온다.

## 인라인과 iframe 을 가르는 기준

위젯을 등록할 때 `isolation` 으로 **정적으로** 정한다. 실행 중에 재서 바꾸면 같은 위젯이 상황마다 포커스·테마·실행 취소 동작을 바꾼다.

1. **앱과 함께 빌드된 코드가 아니면 무조건 `frame`.** 보안은 출처로만 가른다.
2. 앱 코드라도 다음을 모두 지킬 때만 `inline` 이다.
   - 처음 쓸 때 받는 코드가 gzip `INLINE_WIDGET_GZIP_LIMIT`(`web/src/widgetBudget.ts`) 이하 — 빌드가 막는다.
   - `window`·`document` 에 이벤트를 걸지 않고 전역 CSS 를 쓰지 않는다. 색은 앱 테마 토큰.
   - 자기 입력칸 안의 키만 받는다. 앱 단축키·편집기 키맵·IME 를 가로채지 않는다.
   - 자기 실행 취소 기록이 없다. 모든 변경은 편집기 트랜잭션이다.
   - DOM 수백 개 이하, 계속 도는 애니메이션·캔버스 루프 없음.

크기 말고는 시험이 잡지 못하므로 리뷰에서 본다.

## 상태가 바뀌는 길

판단은 DOM 없는 `web/src/widgets/session.ts`(`WidgetSession`)가, 블록 찾기와 다시 쓰기는 `web/src/widgets/blockEdit.ts` 가 진다.

- **보기 모드**: `setState` 가 곧바로 블록을 한 번 다시 쓴다.
- **수정 모드**: `requestEdit()` 로 들어간다. 그동안 `setState` 는 메모리의 초안만 바꾼다. 포커스가 위젯 밖으로 나가거나 `exitEdit(true)` 면 적용하고(초안이 시작 상태와 다를 때만 한 번 쓴다), `Esc` 나 `exitEdit(false)` 면 버린다.
- 수정 중이라는 사실은 파일에 남기지 않는다. 남기면 포커스가 오갈 때마다 저장·동기화·커밋이 생긴다.
- 다시 쓰기는 **늘 그 칸의 편집기 트랜잭션 하나**다. 실행 취소 한 번이고 자동 저장·다른 칸·동기화가 본문 경로 그대로 돈다. 미리보기도 숨은 편집기를 거친다. 저장 API 로 직접 쓰면 저장하지 않은 초안과 갈라진다.
- 수정 중에 바깥 변경이 같은 블록을 바꾸면 초안을 지키고, 적용할 때 바깥 변경 위에 쓴다. 블록이 사라졌으면 초안을 버리고 알린다.
- 뿌리가 DOM 에서 빠지며 나는 blur 는 적용으로 보지 않는다(`focusOutAction`).
- 초안의 판은 수정을 시작할 때 한 번 정하고 바깥 변경으로 바뀌지 않는다. 이미 올린 초안을 다시 올리지 않으려는 것이다.

### 다시 붙는 위젯의 이어받기

Live Preview 는 화면 밖 위젯을 치웠다 다시 만들고, 미리보기는 다시 그린다. 수정은 위젯이 아니라 편집기 필드(`WidgetEdit`)에 남아 새 인스턴스가 이어받는다(`resumePlan`).

- 다시 그리기와 스크롤은 초안을 파일에 쓰지 않는다.
- 지금 위젯의 판이 초안의 판보다 낮거나 위젯을 쓸 수 없게 됐으면 수정을 쓰지도 끝내지도 않고 붙잡아 둔 채 오류 블록을 그린다. 다시 쓸 수 있게 되면 이어받고, 앱을 닫으면 사라진다.

### 판이 바뀌면 열려 있는 위젯

받은 위젯을 업데이트하거나 지우면 그려진 블록을 다시 판정한다(`web/src/widgets/refresh.ts`).

- 수정 중이면 수정이 끝날 때까지 미룬다. 그동안 옛 iframe 이 옛 코드로 돈다.
- 데이터 파일이 있으면 자동 저장이 켜졌을 때는 남은 쓰기를 비운 뒤 다시 그린다. 꺼졌으면 쓰지 않고, 남은 바이트를 새 위젯이 읽는다.

### 받은 위젯이 레지스트리에 들어오는 순간

`web/src/widgets/marketWidgets.ts` 는 패키지마다 그 순간의 잠금 항목을 붙잡아 그것으로 매니페스트·메시지·`frame.js` 를 읽는다. 그사이 잠금이 바뀌었으면 `market_stale` 로 거절하고 다시 판정한다. 그려진 판의 정의에 다른 판의 코드가 붙지 않게 하려는 것이다. 같은 항목인지는 id·판·sha256 묶음을 함께 본다 — 같은 판인데 sha256 만 다른 잠금이 있다.

## 위젯 iframe 과 CSP

keyring-widget 중 앱 코드가 아니거나 인라인 기준을 넘는 위젯(내장 Excalidraw, 마켓에서 받은 위젯)은 `sandbox="allow-scripts"` + `srcdoc` iframe 하나에서 돈다(`allow-same-origin`·`allow-popups`·`allow-forms`·`allow`·`src` 없음).

**고른 방법과 근거.** srcdoc iframe 은 부모 CSP 를 물려받는다. 그래서 서버 앱 페이지 CSP(`server/src/app.ts` 의 `APP_CSP`)와 데스크톱 앱 CSP(`app/src-tauri/tauri.conf.json` 의 `security.csp`)의 `script-src` 에 부트스트랩 해시와 `blob:` 을 더하고, srcdoc 안 meta CSP 가 `default-src 'none'; script-src <해시> blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:` 로 다시 좁힌다. 부트스트랩(`web/src/widgets/frame/bootstrap.ts`)은 부모가 `postMessage` 로 건넨 코드 글(런타임 → 위젯)을 iframe 안 `blob:` 스크립트로 붙일 뿐이다. iframe 은 URL 로 아무것도 받지 않는다 — 코드·CSS·글꼴 바이트는 부모가 `/widget-frame/` 에서 받아 건넨다. 별도 `frame.html`(`src`) 방식은 버렸다: 샌드박스(불투명 출처) iframe 의 요청은 Chromium·WebKit 모두 서비스 워커를 타지 않아 오프라인 PWA·기기 볼트에서 열리지 않고, 데스크톱 앱은 Tauri 가 HTML 응답마다 앱 CSP 를 붙여 iframe 문서의 자체 CSP 를 쓸 수 없다.

**부트스트랩을 고칠 때.** 글자 하나라도 바꾸면 `web/src/widgets/frame/bootstrap.test.ts` 가 새 해시를 찍으며 떨어진다. 그 값을 `packages/core/src/widgetFrame.ts` 의 `WIDGET_FRAME_SCRIPT_HASH` 와 `app/src-tauri/tauri.conf.json` 의 `security.csp` 에 넣는다(서버 `APP_CSP` 는 core 상수를 쓴다). 같은 해시가 앱 페이지에도 허용되므로 부트스트랩은 최상위 창에서 돌면 아무것도 하지 않는다.

**묶음 빌드.** `web/frameBuild.ts`(vite 플러그인)가 진입마다 중첩 `build()` 로 IIFE 한 파일을 만들어 `dist/widget-frame/` 에 내고, 주소 표는 `virtual:widget-frames` 다. 중첩 빌드는 늘 배포판이다(`mode: "production"`, JSX `development: false`) — 바깥이 개발 모드여도 React 배포판과 `jsxDEV` 가 어긋나지 않게. 크기 한도는 `web/src/widgetFrames.ts`: 런타임 gzip 20,480 B, 위젯 묶음 gzip 2,097,152 B(넘으면 빌드 실패). 런타임이 커지면 core 본체나 `web/src/i18n.ts` 가 끌려온 것이다 — 런타임 쪽 import 는 `@keyring-notes/core/lookup`·`widgetT.ts`·`protocol.ts`·`session.ts` 의 `widgetKeyAction` 뿐이어야 한다. `dev: true` 진입(개발용 `keyring/dday-frame`)은 개발 서버와 `NODE_ENV=development` 빌드에만 실린다. `/widget-frame/` 의 없는 주소는 서버가 404 로 답하고 서비스 워커는 HTML 응답을 캐시하지 않는다. 묶음은 처음 쓸 때 서비스 워커가 캐시한다(설치 때 받기 목록에는 없다).

**메시지 다리와 차단.** 부모는 만들 때 잡아 둔 그 iframe 의 WindowProxy 에서 온 것만, 출처가 `"null"` 인 것만, 인스턴스 id 가 맞고 `parseFrameMsg` 를 지난 것만 받는다(`web/src/widgets/frame/layout.ts` 의 `routeFrameMessage`). 같은 창인데 출처가 `"null"` 이 아니거나, 두 번째 `load`·`ready` 가 오면(`frameGuard` — 위젯이 자기 iframe 을 다른 주소로 옮김) iframe 을 지우고 「위젯이 다른 페이지로 이동하려고 해서 중지했습니다」 를 보이며 그 인스턴스에 더 답하지 않는다. iframe 이 부모로 넘기는 키는 `Esc`(위젯이 처리하지 않은 것)와 `Mod+S` 둘뿐이다.

**알려진 한계.** 위젯이 이미 가진 상태·파일 바이트를 자기 iframe 의 탐색 URL(탐색이 시작되는 순간 주소에 실어)이나 WebRTC(`RTCPeerConnection` 의 STUN)로 밖에 내보내는 것은 CSP·sandbox 로 막을 수 없다. 내장 위젯은 앱 코드라 믿는다. 받은 위젯은 늘 이 iframe 에서 돌고, 그 위에 이렇게 지킨다: 설치(업데이트·동기화 아님) 때 WebRTC 알림을 확인받는다(`MARKET_KINDS[type].installNotice`), 등록 시한 20초(`FRAME_REGISTER_TIMEOUT_MS` — 넘으면 「불러오지 못했습니다」), 위젯에서 오는 상태(`setState`·수정 중 초안·`migrated`)의 `file` 은 늘 블록 값으로 고정(`session.ts` `pinFile`), `migrate` 는 iframe 안에서 돌고 호스트는 마지막 보냄의 `seq` 의 답만 받는다, 잠금의 `@keyring/…` 은 공식 저장소일 때만 쓴다(core `parseMarketplace`). 검토·서명·권한 표시는 없다. 데스크톱 앱(WKWebView)에서는 iframe 에도 `webkit.messageHandlers.ipc` 가 보이지만, 호출 키가 없는 요청은 답도 부수 효과도 없다(키는 부모 창의 `__TAURI_INTERNALS__` 에만 있다).

**높이·포커스·정리.** 판단은 `web/src/widgets/frame/layout.ts`(DOM 없음)와 `host.ts`(메시지 → 세션)가 지고 `mountFrame.ts` 는 잇기만 한다.

- 높이는 iframe 안의 `ResizeObserver` 가 보내고 앱이 상한을 둔다(`frameHeight`).
- 포커스가 iframe 을 떠나면 인라인과 같은 판정(`focusOutAction`)으로 적용한다.
- 전체 화면은 iframe 을 다시 만들지 않고 감싸개를 겹쳐 올린다. 다시 만들면 그리던 것을 잃는다. `Esc` 는 위젯이 먼저 받고, 처리하지 않으면 전체 화면을 닫는다.
- 치울 때는 iframe 을 지운 뒤 `FRAME_DRAIN_MS` 동안 그 창에서 온 파일 쓰기만 받고 데이터 파일을 놓는다. 곧바로 놓으면 전송 중이던 마지막 쓰기를 잃는다.

<!-- source: docs/manual/en/how-to/publish-packages.md @ v0.16.0 -->
# 마켓플레이스 패키지 올리기

Keyring Notes 가 받아 쓸 수 있는 위젯·테마·언어 패키지 저장소를 만드는 방법입니다.

패키지를 만들거나 자기 저장소를 운영하는 분을 위한 문서입니다.

> [!NOTE]
> 앱에서 패키지를 설치하는 방법은 [패키지 설치하기](install-packages.md)를 보세요.

## 저장소 구조

저장소는 정적 파일 폴더입니다. 아무 웹 서버나 정적 호스팅 서비스에서 내줄 수 있습니다.

```text
<저장소>/index.json
<저장소>/packages/<scope>/<name>/<version>/<파일들>
```

- 패키지 id 는 `@<scope>/<name>` 입니다. 두 부분 모두 소문자·숫자·`-` 로 쓰고, 글자나 숫자로 시작합니다. 폴더 이름에는 `@` 를 뺍니다. `@me/clock` 1.0.0 의 파일은 `packages/me/clock/1.0.0/` 에 둡니다.
- 범위 `@keyring` 은 공식 저장소 몫입니다. 다른 저장소의 `@keyring/…` 패키지는 앱이 무시합니다.
- `index.json` 에 파일마다 SHA-256 체크섬을 적습니다. 체크섬이 맞지 않는 파일은 앱이 받지 않습니다.

## 패키지 파일

모든 패키지에는 `keyring-package.json` 이라는 매니페스트가 있습니다. 나머지 파일은 종류에 따라 다릅니다.

| 종류 | 필수 파일 | 선택 파일 |
| --- | --- | --- |
| `widget` | `frame.js` | `frame.css`, `messages/<언어>.json` |
| `theme` | 없음 | 없음 |
| `language` | `messages.json` | 없음 |

다른 이름의 파일은 둘 수 없습니다. `.DS_Store` 같은 숨김 파일도 마찬가지입니다. 심볼릭 링크도 받지 않습니다. 대소문자만 다른 두 이름(`messages/ko.json` 과 `messages/KO.json`)은 macOS·Windows 에서 같은 파일이 되므로 받지 않습니다. 위젯의 그림·글꼴은 `frame.js` 나 `frame.css` 안에 넣어 옵니다(예: `data:` URL).

### 매니페스트

```json
{
  "id": "@me/clock",
  "version": "1.0.0",
  "type": "widget",
  "name": { "en": "Clock", "ko": "시계" },
  "description": { "en": "A clock for your notes" },
  "author": "Me",
  "license": "MIT",
  "engines": { "keyring": ">=0.13.0" },
  "widget": { "stateVersion": 1, "display": "block", "defaultState": {} }
}
```

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `id` | 글자 | 패키지 id. 폴더와 같아야 합니다 |
| `version` | 글자 | 패키지 판([버전과 범위](#버전과-범위) 참고). 폴더와 같아야 합니다 |
| `type` | 글자 | `widget`, `theme`, `language` 중 하나 |
| `name` | 객체 | 언어 태그 → 이름. 하나 이상 |
| `description` | 객체 | 언어 태그 → 설명. 하나 이상 |
| `author` | 글자 | 작성자 |
| `license` | 글자 | 라이선스(예: SPDX id) |
| `engines.keyring` | 글자 | 이 패키지가 맞는 앱 버전의 범위 |
| `widget` | 객체 | 위젯만. 아래 참고 |
| `colors` | 객체 | 테마만. 아래 참고 |

`widget` 객체:

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `stateVersion` | 1 이상의 정수 | 위젯이 노트에 남기는 상태의 버전. 패키지 버전과 따로입니다 |
| `display` | 글자 | `block` 또는 `inline` |
| `defaultState` | 아무 JSON 값 | 새 위젯의 상태 |
| `dataFile` | 객체 | 선택. 위젯이 노트 옆에 두는 데이터 파일: `ext`(소문자·숫자, `md` 는 안 됨), `initial`(비지 않은 글), `name`(선택, 언어 태그 → 이름) |
| `isolation` | 글자 | 선택. 늘 `frame` 입니다 — 받은 위젯은 늘 격리된 프레임에서 돕니다 |

테마의 `colors` 객체는 `light`, `dark` 중 하나나 둘 다를 가집니다. 각각 색 토큰 → 색 값입니다.

```json
"colors": {
  "light": { "--bg": "#fdfaf3", "--accent": "#b4532a" },
  "dark": { "--bg": "#1d1b18", "--accent": "oklch(0.72 0.12 45)" }
}
```

- 토큰 이름은 `--bg` 꼴입니다. 대시 둘 다음에 소문자·숫자·`-` 를 씁니다. 크기·글꼴·간격 토큰(`--fs-*`, `--font-*`, `--radius-*`, `--*-h`, `--*-w`)은 받지 않습니다. 테마는 색만 바꿉니다. 앱은 아래 표의 토큰만 읽습니다. 그 밖의 토큰은 무시하고, `keyring-market check` 가 경고합니다(`unknown_tokens`).
- 값은 `#rgb`, `#rrggbb`, `#rrggbbaa` 이거나, 괄호 안에 숫자·`%`·`deg`·빈칸·`,`·`/` 만 쓴 `rgb()`, `rgba()`, `hsl()`, `hsla()`, `oklch()`, `oklab()` 입니다. 그 밖의 값은 받지 않습니다. `red` 같은 이름, `var(…)`, `url(…)`, `;`·`{`·`}`·`!` 가 든 값도 받지 않습니다.
- 테마에 없는 바탕·글·선·상태 색(아래 표의 `--bg` 부터 `--success-bg` 까지, `--notice` 는 빼고)은 앱이 테마의 `--bg` 와 `--accent` 에 맞춰 만듭니다. 테마가 둘 다 정하지 않으면 기본 바탕에 맞춰 만듭니다. 그 밖의 없는 토큰은 그 모드의 기본값을 씁니다. 테마가 `--accent` 를 주면 몇 가지가 더 정해집니다. `--accent-text` 나 `--focus-ring` 이 없으면 테마의 `--accent` 를 씁니다. `--active` 가 없으면 테마의 `--accent` 를 옅게(밝음 12%, 어두움 15%) 씁니다. `--on-accent` 가 없으면 `#ffffff` 와 `#241104` 중 테마의 `--accent` 와 대비가 큰 쪽을 씁니다.
- `light` 나 `dark` 한쪽만 가진 테마는 시스템 설정과 상관없이 늘 그 모드로 그립니다.

#### 테마 토큰

| 토큰 | 쓰는 곳 | 밝음 기본값 | 어두움 기본값 |
| --- | --- | --- | --- |
| `--bg` | 화면 바탕 | `#fdfeff` | `#17191c` |
| `--bg-soft` | 옆 칸·코드 블록·입력 칸 바탕 | `#f5f6f7` | `#101215` |
| `--fg` | 본문 글 | `#1f1f1f` | `#eaebec` |
| `--muted` | 흐린 글 | `#5a5b5b` | `#aeb0b4` |
| `--border` | 선·테두리 | `#dcddde` | `#3e4144` |
| `--accent` | 링크·버튼·선택 | `#be4a07` | `#ff9540` |
| `--accent-text` | 옅은 강조 바탕 위의 강조색 글(지금 줄·고른 탭) | `#973f14` | `#fda667` |
| `--on-accent` | `--accent` 바탕 위의 글·아이콘(눌린 버튼·로그인 버튼) | `#ffffff` | `#241104` |
| `--hover` | 마우스를 올린 줄 | `rgb(31 31 31 / 0.07)` | `rgb(234 235 236 / 0.07)` |
| `--active` | 선택한 줄 | `#ffe0d4` | `#55341c` |
| `--focus-ring` | 키보드 초점 고리 | `#973f14` | `#fda667` |
| `--warn-bg` | 경고 바탕 | `#fbeeda` | `#3e2d10` |
| `--warn-fg` | 경고 글 | `#7b5600` | `#e0b771` |
| `--info-bg` | 안내 바탕 | `#e2f3ff` | `#163347` |
| `--danger` | 오류·지우기 같은 위험한 동작 | `#9d3343` | `#ff9ea5` |
| `--danger-bg` | 오류 바탕 | `#ffeaeb` | `#462528` |
| `--notice` | 알림 점(새 버전 등) | `#e8590c` | `#ff9f43` |
| `--success` | 성공 글 | `#007031` | `#75d78d` |
| `--success-bg` | 성공 바탕 | `#e3f6e6` | `#1c3723` |
| `--series` | 차트 계열 | `#e2600e` | `#f07c2e` |
| `--cat-1` | 그래프 토픽 색 1 | `#2a78d6` | `#3987e5` |
| `--cat-2` | 그래프 토픽 색 2 | `#eb6834` | `#d95926` |
| `--cat-3` | 그래프 토픽 색 3 | `#1baf7a` | `#199e70` |
| `--cat-other` | 그래프: 그 밖의 토픽 | `#a3a29d` | `#6b6a66` |
| `--grid` | 차트 격자 | `#eceef1` | `#26292e` |
| `--axis` | 차트 축 | `#c9ced6` | `#3a3f46` |
| `--find-match` | 노트 안 찾기: 일치 | `rgb(250 204 21 / 0.4)` | `rgb(250 204 21 / 0.22)` |
| `--find-current` | 노트 안 찾기: 지금 일치 | `rgb(249 115 22 / 0.45)` | `rgb(249 115 22 / 0.5)` |
| `--tok-keyword` | 코드: 키워드 | `#8250df` | `#ff7b72` |
| `--tok-string` | 코드: 문자열 | `#0a3069` | `#a5d6ff` |
| `--tok-string2` | 코드: 그 밖의 리터럴 | `#116329` | `#7ee787` |
| `--tok-number` | 코드: 숫자 | `#0550ae` | `#79c0ff` |
| `--tok-comment` | 코드: 주석 | `#6e7781` | `#8b949e` |
| `--tok-def` | 코드: 정의 | `#6639ba` | `#d2a8ff` |
| `--tok-type` | 코드: 타입 | `#953800` | `#ffa657` |
| `--tok-prop` | 코드: 속성 | `#0550ae` | `#79c0ff` |
| `--tok-meta` | 코드: 메타 | `#57606a` | `#8b949e` |
| `--tok-deleted` | 코드: 지운 것 | `#82071e` | `#ffa198` |
| `--tok-invalid` | 코드: 잘못된 것 | `#cf222e` | `#ff7b72` |
| `--co-blue` | 콜아웃(파랑): 제목 | `#2f63c4` | `#8eb6ff` |
| `--co-blue-bg` | 콜아웃(파랑): 바탕 | `#eef4ff` | `#1a2436` |
| `--co-teal` | 콜아웃(청록): 제목 | `#0d7377` | `#74d2d5` |
| `--co-teal-bg` | 콜아웃(청록): 바탕 | `#e7f5f5` | `#142728` |
| `--co-green` | 콜아웃(초록): 제목 | `#1d7438` | `#84d39f` |
| `--co-green-bg` | 콜아웃(초록): 바탕 | `#eaf6ed` | `#16281c` |
| `--co-yellow` | 콜아웃(노랑): 제목 | `#845c00` | `#efcb6c` |
| `--co-yellow-bg` | 콜아웃(노랑): 바탕 | `#fff6d9` | `#2b2512` |
| `--co-orange` | 콜아웃(주황): 제목 | `#9c4700` | `#f4b07c` |
| `--co-orange-bg` | 콜아웃(주황): 바탕 | `#fff0e1` | `#31220f` |
| `--co-red` | 콜아웃(빨강): 제목 | `#b42318` | `#ff9c93` |
| `--co-red-bg` | 콜아웃(빨강): 바탕 | `#fdeceb` | `#331919` |
| `--co-purple` | 콜아웃(보라): 제목 | `#6a3ec0` | `#c6aaff` |
| `--co-purple-bg` | 콜아웃(보라): 바탕 | `#f3eefe` | `#241c36` |
| `--co-gray` | 콜아웃(회색): 제목 | `#565d69` | `#b5bbc5` |
| `--co-gray-bg` | 콜아웃(회색): 바탕 | `#f3f4f6` | `#22252a` |
| `--mark-bg` | 하이라이트 바탕(==글==) | `#fff0a0` | `#5c4d00` |
| `--mark-fg` | 하이라이트 글 | `#1f2328` | `#fff4c4` |

편집기의 선택·지금 줄 색, 그림자, 어두운 모드에서 편집기 안의 덧칠 색은 토큰이 아니라 모드(밝음·어두움)를 따릅니다.

#### 대비

앱은 테마가 그리는 모드마다 본문 글(`--fg`)과 바탕(`--bg`)의 대비를 WCAG 2 식으로 잽니다. 테마에 없는 토큰은 그 모드의 기본값으로 보고, 비치는 `--bg` 는 기본 바탕 위에 겹쳐 잽니다. 4.5:1 보다 낮으면 `keyring-market check` 가 경고하고(`contrast: light 3.2`), 앱은 테마를 설치하거나 고를 때 경고를 보입니다. 설치는 막지 않습니다. 비는 소수 첫째 자리에서 내리므로 경고에 4.5 가 보이는 일은 없습니다. 꼴 검사는 지났지만 앱이 색으로 읽지 못하는 값이면 비 대신 `?` 를 보입니다.

`language` 패키지의 `messages.json` 은 언어팩 파일과 같은 형식(`meta` 와 `messages`)입니다. 빠진 키가 있어도 되고, 그 자리는 기준 언어로 보입니다.

- `meta.id` 는 사용자가 고르는 언어 태그입니다(`ja`·`pt-BR` 등). 공식 언어(`en`·`ko`)는 쓸 수 없습니다.
- 앱은 기준 언어에 있는 키 중 값이 글자이고 `{name}` 같은 자리가 기준 언어와 같은 키만 씁니다. 나머지 키는 버리고 그 메시지는 기준 언어로 보입니다. `keyring-market check` 가 경고로 보입니다.
- 값은 HTML 처럼 보여도 늘 글자로 보입니다.
- 기기에 같은 `meta.id` 의 비공식 언어팩이 있으면 그 기기는 자기 언어팩을 씁니다. 설치한 패키지 둘이 같은 `meta.id` 면 먼저 설치한 것을 씁니다.

### 가장 작은 위젯

`frame.js` 는 격리된 프레임 안에서 돕니다. 그리기 함수를 넘겨 `keyringWidgetRegister` 를 한 번 부릅니다. 그리기 함수는 그릴 요소·문맥·API 를 받고, 정리 함수를 돌려줍니다.

```js
self.keyringWidgetRegister((el, ctx, api) => {
  let state = ctx.state;
  const button = document.createElement("button");
  const draw = () => (button.textContent = api.t("clicks", { count: state.count ?? 0 }));
  button.addEventListener("click", () => api.setState({ count: (state.count ?? 0) + 1 }));
  api.onUpdate((next) => {
    state = next.state;
    draw();
  });
  el.append(button);
  draw();
  return () => button.remove();
});
```

이 위젯의 `messages/ko.json`:

```json
{ "clicks": "{count}번 눌렀습니다" }
```

| 문맥 필드 | 설명 |
| --- | --- |
| `state` | 보일 상태(수정 중이면 초안) |
| `editing`, `editable`, `readOnly` | 수정 중인지, 고칠 수 있는지, 읽기 전용(예: 버전 기록 보기)으로 보이는지 |
| `display` | `block` 또는 `inline` |
| `lang` | 화면 언어 |
| `theme` | 앱의 색 토큰 값 |

| API | 설명 |
| --- | --- |
| `setState(patch)` | `patch` 를 상태에 합칩니다. 수정 중이 아니면 블록을 바로 씁니다 |
| `requestEdit()`, `exitEdit(apply)` | 수정을 시작하고 끝냅니다(`true` 는 적용, `false` 는 버리기) |
| `t(key, vars)` | `messages/<언어>.json` 의 글 |
| `onUpdate(callback)` | 상태·테마·언어가 바뀌면 불립니다 |
| `file.read()`, `file.write(bytes, baseHash)` | 매니페스트에 `dataFile` 이 있을 때 그 데이터 파일 |
| `toggleFullscreen()` | 블록 위젯만 |

### 위젯 규칙

- **노트 안의 블록.** 위젯 블록은 패키지 id 와 상태 버전을 적습니다: `{"widget": "@me/clock@1", "state": {…}}`. 마지막 `@` 뒤의 수는 패키지 버전이 아니라 `stateVersion` 입니다.
- **저장된 상태 올리기.** 상태의 모양을 바꾸면 `stateVersion` 을 올리고 둘째 인자로 `migrate` 를 넘기세요: `keyringWidgetRegister(render, { migrate })`. 블록의 상태 버전이 `stateVersion` 보다 낮으면, 앱은 블록 상태를 위젯에 넘기기 전에 프레임 안에서 `migrate(state, from)` 을 부릅니다. 노트는 위젯이 다음에 상태를 바꿀 때 새 버전으로 쓰입니다. 노트를 열기만 해서는 바뀌지 않습니다. `migrate` 가 예외를 던지면 앱은 위젯 대신 오류와 블록 원문을 보입니다. `migrate` 가 없으면 옛 상태를 그대로 넘깁니다.
- **`file` 키는 예약돼 있습니다.** `state.file` 은 앱이 관리하는 데이터 파일 경로입니다. 위젯이 `setState` 에 넘기거나 `migrate` 에서 돌려주는 `file` 키는 블록의 지금 값으로 바뀝니다. `dataFile` 이 없는 위젯에서는 그 키가 빠집니다. 위젯 상태의 이름으로 `file` 을 쓰지 마세요.
- **데이터 파일.** `dataFile.ext` 는 `md` 일 수 없습니다. 그 파일이 노트가 되기 때문입니다. 새 데이터 파일은 노트 옆에 `<이름>-<무작위>.<ext>` 로 만들어집니다. `<이름>` 은 `dataFile.name`, 없으면 패키지 이름입니다.
- **메시지.** 키는 글자·숫자·`_`·`.`·`-` 로 쓰고, 글자·숫자·`_` 로 시작하며, 100자 이하입니다. 복수형은 `#zero`, `#one`, `#two`, `#few`, `#many`, `#other` 를 붙입니다(예: `count#one`). 파일마다 키 1000개, 값마다 2000자까지입니다. 앱은 이 규칙을 어긴 키를 버리고, `keyring-market check` 는 그 키를 경고(`messages_dropped`)로 보여 줍니다. 앱은 위젯 메시지와 매니페스트 이름을 늘 글자로 보이고, HTML 로 해석하지 않습니다.
- **`frame.js`** 는 모듈이 아닌 고전 스크립트입니다. `import`·`export` 는 쓸 수 없습니다. 상한은 8 MiB 이고, 1 MiB 를 넘으면 `keyring-market check` 가 경고(`large_frame_js`)합니다. 앱이 프레임마다 코드를 다시 건네기 때문입니다.
- **`frame.css`** 는 위젯 프레임 안에만 적용됩니다. 앱을 바꿀 수 없습니다. 외부 주소(`@import`, `url(https://…)`)는 막힙니다. 그림과 글꼴은 `data:` URL 로 넣으세요.
- **올리기 전에 검사하세요.** 위젯의 모든 버전에 `keyring-market check` 를 돌리세요. `keyring-market index` 는 `frame.js` 문법을 보지 않습니다. 문법 오류가 있는 위젯도 목록에 오르고, 앱은 20초 뒤 그 자리에 「위젯을 불러오지 못했습니다」 를 보입니다.
- **사용자가 업데이트할 때.** 열려 있던 위젯은 사용자가 수정을 마친 뒤 새 버전으로 바뀝니다. 수정 중이었으면 새 버전이 그 초안을 받아 먼저 `migrate` 로 올립니다.

카운터 2버전은 1버전의 `{ n }` 대신 `{ count }` 를 저장합니다.

```js
self.keyringWidgetRegister(
  (el, ctx, api) => {
    // … draw ctx.state.count …
    return () => {};
  },
  { migrate: (state, from) => (from < 2 ? { count: state.n ?? 0 } : state) },
);
```

매니페스트에 `"stateVersion": 2` 를 적으세요. 1버전이 쓴 블록(`"@me/counter@1"`)은 위젯이 상태를 바꿀 때까지 옛 상태 그대로이고, 그때 `{ count }` 와 함께 `"@me/counter@2"` 로 쓰입니다.

## 목록 파일

`index.json` 은 저장소의 모든 패키지와 버전을 적습니다.

```json
{
  "format": 1,
  "name": "My widgets",
  "packages": {
    "@me/clock": {
      "type": "widget",
      "versions": {
        "1.0.0": {
          "engines": { "keyring": ">=0.13.0" },
          "name": { "en": "Clock", "ko": "시계" },
          "description": { "en": "A desk clock" },
          "author": "me",
          "license": "MIT",
          "files": [
            { "path": "frame.js", "sha256": "…", "size": 20480 },
            { "path": "keyring-package.json", "sha256": "…", "size": 812 }
          ]
        }
      }
    }
  }
}
```

- `format` 은 `1` 입니다.
- `files` 에는 `keyring-package.json` 을 포함해 그 버전의 파일을 모두 적습니다. `sha256` 은 소문자 16진수 64자리, `size` 는 바이트 수입니다.
- 이 규칙을 어긴 버전은 앱이 건너뛰고, 저장소의 나머지는 그대로 씁니다.
- `name`, `description`, `author`, `license` 는 매니페스트 필드를 옮겨 둔 선택 필드입니다. 둘러보기 표시용이라, 마켓플레이스가 저장소 하나를 받기 한 번으로 그릴 수 있습니다. 패키지를 설치한 뒤에는 앱이 (체크섬을 확인한) 매니페스트를 보입니다. `keyring-market index` 가 옮겨 씁니다.

| 표시 필드 | 형식 | 상한 |
| --- | --- | --- |
| `name` | 객체, 언어 태그 → 글 | 언어 20개, 각 100자 |
| `description` | 객체, 언어 태그 → 글 | 언어 20개, 각 500자 |
| `author` | 문자열 | 100자 |
| `license` | 문자열 | 100자 |

이 규칙을 어긴 표시 필드는 앱이 그 필드만 버리고 버전은 그대로 씁니다. 그러면 패키지는 id 로 보입니다. `keyring-market index` 는 너무 긴 필드를 자르지 않습니다. 그 필드를 `index.json` 에 쓰지 않고 경고(`display_too_long: description.en`)를 보입니다. `keyring-market check` 도 같은 경고를 보입니다.

### 상한

| 상한 | 값 |
| --- | --- |
| 파일 하나 | 8 MiB |
| 패키지 버전 하나(파일 전부) | 16 MiB |
| `index.json` | 2 MiB |
| 받기 한 번(리다이렉트 포함) | 30초(`index.json` 은 15초) |
| 리다이렉트 | 5번 |

## 버전과 범위

버전은 `MAJOR.MINOR.PATCH` 이고, 뒤에 `-` 와 프리릴리스(예: `1.2.0-beta.1`)를 붙일 수 있습니다. 수는 0 으로 시작하지 않습니다. `1.2.0-Beta` 와 `1.2.0-beta` 가 macOS·Windows 에서 같은 폴더가 되므로 프리릴리스에는 소문자·숫자·`-` 만 씁니다. 버전이 파일 경로에 들어가므로 빌드 메타데이터(`+…`)는 쓸 수 없습니다.

`engines.keyring` 은 범위입니다.

| 범위 | 맞는 버전 |
| --- | --- |
| `*` | 모든 버전 |
| `1.2.0` 또는 `=1.2.0` | 1.2.0 만 |
| `>1.2.0`, `>=1.2.0`, `<2.0.0`, `<=2.0.0` | 비교 |
| `^1.2.0` | `>=1.2.0 <2.0.0` (`^0.2.0` 은 `>=0.2.0 <0.3.0`, `^0.0.3` 은 `>=0.0.3 <0.0.4`) |
| `~1.2.0` | `>=1.2.0 <1.3.0` |
| `>=0.13.0 <1.0.0` | 둘 다(빈칸으로 잇습니다) |
| `^1.0.0 \|\| ^2.0.0` | 둘 중 하나 |

프리릴리스는 어떤 범위에서나 semver 순서로 비교합니다. npm 과 달리 `>=1.0.0` 은 `2.0.0-beta` 에도 맞습니다. 앱이 가장 새 버전을 고를 때는 프리릴리스를 건너뜁니다. 프리릴리스는 버전을 지정하면 설치할 수 있습니다.

## 패키지를 검사하고 목록 만들기

패키지 검사와 `index.json` 만들기는 별도 저장소 keyring-notes-marketplace 의 `keyring-market` 명령으로 합니다. 설치하고 실행하는 법은 [패키지 검사하고 목록 만들기](https://github.com/jang2162/keyring-notes-marketplace/blob/main/docs/manual/ko/how-to/check-and-index-packages.md)에 있습니다.

```bash
keyring-market check my-repo/packages/me/clock/1.0.0
keyring-market index my-repo --name "My widgets"
```

- `keyring-market check <폴더>` 는 매니페스트, 필수·허용 파일, 테마 색, 언어 키, 위젯 메시지 키, `frame.js` 문법을 검사합니다. `frame.js` 를 실행하지는 않습니다. 오류가 있으면 종료 코드 `1` 로 끝나고, 빠진 언어 키, 모르는 테마 토큰, 낮은 대비, 버려진 위젯 메시지 키, 큰 `frame.js` 같은 경고는 실패 없이 보여 줍니다.
- `keyring-market index <폴더>` 는 `packages/` 아래 모든 패키지를 검사하고, 파일마다 크기와 체크섬을 재고, 매니페스트의 표시 필드를 옮겨 `index.json` 을 씁니다. 이름은 기존 `index.json` 의 `name`, 없으면 `--name`, 그것도 없으면 폴더 이름입니다. 파일이 그대로면 다시 실행해도 `index.json` 을 건드리지 않습니다.

`index.json` 을 손이나 다른 도구로 만들어도 됩니다. 위 형식을 그대로 따르세요.

## 저장소 올리기

정적 파일을 그대로 내주는 곳이면 어디든 폴더 전체를 올리면 됩니다.

- `https:` 로 내주세요. `http:` 저장소와 사설망 저장소는 서버 운영자나 그 기기가 허용할 때만 받습니다.
- 응답을 압축하지 마세요. 앱은 압축하지 않은 파일을 요청하고, 압축된 응답은 받지 않습니다.
- 파일을 바이트 그대로 내주세요. 바뀐 파일은 체크섬과 맞지 않습니다.

새 버전을 올린 뒤에는 `keyring-market index` 를 다시 실행하고, 새 파일과 함께 `index.json` 도 올리세요. `index.json` 을 스스로 다시 만드는 서버를 띄우려면 [내 마켓플레이스 운영하기](https://github.com/jang2162/keyring-notes-marketplace/blob/main/docs/manual/ko/how-to/run-a-marketplace.md)를 보세요.

## 다음 단계

- [위젯 쓰기](use-widgets.md)
- [참조](../reference.md#명령줄-도구)

<!-- source: docs/manual/en/reference.md @ v0.19.0 -->
# 참조

Keyring Notes 의 명령, API, 파일 형식을 정확히 모았습니다.

서버를 스크립트로 다루거나, 에이전트를 연결하거나, 볼트 파일을 직접 고치는 분을 위한 문서입니다. 단계별 작업은 방법 안내 문서에서 시작하세요.

## 명령줄 도구

관리 CLI 는 소스 체크아웃에서 `pnpm keyring <명령>`, Docker 에서는 `docker compose exec keyring keyring <명령>` 으로 실행합니다.

| 명령 | 설명 |
| --- | --- |
| `passwd` | 소유자(웹 로그인) 비밀번호를 정합니다 |
| `agent list` | 에이전트와 권한을 봅니다. 하위 토큰에는 발급한 에이전트가 함께 나옵니다 |
| `agent add <이름>` | 에이전트를 만들고 토큰을 발급합니다. 토큰은 이때 한 번만 보입니다 |
| `agent rotate <이름>` | 토큰을 다시 발급합니다. 이전 토큰은 바로 쓸 수 없게 됩니다 |
| `agent remove <이름>` | 에이전트를 지웁니다. 이 에이전트가 발급한 하위 토큰도 함께 지워지고, 지운 뒤 그 이름을 출력합니다 |
| `agent grant <이름> <경로> <단계>` | 폴더나 노트의 권한을 정합니다. 경로 `/` 는 볼트 전체입니다. 하위 토큰에는 `issue` 를 줄 수 없습니다 |
| `agent revoke <이름> <경로>` | 규칙을 지웁니다. 상위 규칙이나 `hidden` 이 다시 적용됩니다 |
| `serve` | 서버를 시작합니다 |
| `migrate` | 데이터베이스를 최신으로 올립니다 |
| `migrate status` | 적용한 마이그레이션과 남은 것을 봅니다. 아무것도 바꾸지 않습니다 |
| `grant-app-login <로그인>` | 서버가 쓸 데이터베이스 로그인에 권한을 줍니다. `PGPASSWORD` 가 있으면 로그인이 없을 때 만들고 비밀번호를 그 값으로 맞춥니다 |
| `config check` | 환경 변수를 검사합니다 |
| `data relocate [--dry-run] [--undo]` | [데이터 폴더를 옮깁니다](how-to/back-up-and-restore.md#데이터-폴더-옮기기) |

설정 파일이 바뀌면 서버가 다음 요청부터 다시 읽으므로 재시작할 필요가 없습니다.

패키지 검사, `index.json` 만들기, 마켓플레이스 내주기는 별도 저장소 keyring-notes-marketplace 의 `keyring-market check|index|serve` 명령으로 합니다. [패키지 검사하고 목록 만들기](https://github.com/jang2162/keyring-notes-marketplace/blob/main/docs/manual/ko/how-to/check-and-index-packages.md)를 보세요. 패키지와 저장소 형식은 [마켓플레이스 패키지 올리기](how-to/publish-packages.md)에 있습니다. 앱에서 패키지를 설치하는 법은 [패키지 설치하기](how-to/install-packages.md)에 있습니다.

## 권한

| 단계 | 할 수 있는 일 |
| --- | --- |
| `hidden` | 없음. 목록·검색·링크 해석에서도 빠지고, 읽으면 없는 노트와 같은 오류가 납니다 |
| `read` | 읽기, 검색, 버전 기록 보기 |
| `append` | `read` 에 더해 새 노트 만들기, 기존 노트 끝에 덧붙이기. 기존 내용을 고치거나 지우거나 옮길 수는 없습니다 |
| `write` | `append` 에 더해 기존 내용 고치기, 되돌리기 |
| `delete` | `write` 에 더해 지우기, 다른 곳으로 옮기기 |
| `issue` | `delete` 에 더해 이 경로 아래로 다른 에이전트용 토큰 발급하기. [하위 토큰](#하위-토큰)을 보세요 |

규칙:

- 규칙이 없는 경로는 `hidden` 입니다. 볼트 전체 규칙은 경로 `/` 로 줍니다.
- 한 노트에 규칙이 여럿 걸리면 가장 구체적인(긴) 경로의 규칙이 이깁니다.
- 노드 규칙은 폴더와 노트를 함께 덮습니다. `업무/프로젝트` 는 `업무/프로젝트/…` 와 `업무/프로젝트.md` 를 덮습니다(더 구체적인 `업무/프로젝트.md` 규칙이 있으면 그것). `업무/비밀: hidden` 이면 노트 `업무/비밀.md` 도 목록, 검색, 백링크, 링크 해석, 태그, 그래프, 위젯, 위키 index·log, 이력 어디에도 나오지 않습니다.
- 규칙과 경로는 유니코드 정규화를 맞춘 뒤 견줍니다. 이름이 조합형(NFC)으로 저장돼 있든 분해형(NFD)으로 저장돼 있든 같은 규칙이 적용됩니다.
- 대소문자는 디스크의 이름과 같아야 합니다. 대소문자만 다른 경로는 없는 경로입니다. macOS 기본 볼륨처럼 대소문자를 가리지 않는 볼륨에서도 같습니다.
- 제한하는 규칙은 대소문자가 달라도 적용됩니다. `Secret: hidden` 이면 `secret/` 과 `SECRET/` 폴더도 읽기, 목록, 쓰기에서 숨겨집니다.
- 대소문자만 다른 철자로는 권한이 넓어지지 않습니다. `Work: write` 처럼 권한을 넓히는 규칙은 규칙에 적은 철자의 이름에만 적용됩니다. 그런 규칙은 디스크의 이름과 같은 대소문자로 적으세요.
- `secret/` 과 `Secret/` 을 따로 둘 수 있는 볼륨에서는 어느 한쪽의 `hidden` 규칙이 둘 다 숨깁니다.
- 볼 수 없는 경로가 하나라도 든 커밋은 메시지가 "(숨김 경로가 포함된 변경)"으로 바뀌어 보입니다. 판정은 커밋 메시지가 아니라 실제로 바뀐 경로 목록(옮긴 노드의 원래·새 경로 포함)으로 합니다.
- 위키 토픽의 `SCHEMA.md` 와 볼트의 `keyring-settings.md` 는 규칙과 상관없이 에이전트에게 읽기 전용입니다. 이 이름과 대소문자만 다른 이름도 같습니다.
- 에이전트가 만든 커밋은 작성자가 에이전트 이름으로 남습니다.

### 하위 토큰

어떤 경로에 `issue` 를 가진 에이전트(발급자)는 MCP `issue_token` 이나 REST `POST /api/tokens` 로 다른 에이전트용 토큰을 만들 수 있습니다. 소유자는 이것을 쓸 수 없습니다. 소유자는 관리 화면과 CLI 로 에이전트를 관리합니다.

- 새 토큰의 이름은 `<발급자>-<이름>` 입니다. 발급자는 `<이름>` 만 보냅니다. 전체 이름은 에이전트 이름 규칙에 맞아야 합니다. 영문 소문자·숫자·`-`·`_` 로, 영문 소문자나 숫자로 시작하고 64자 이하입니다.
- 같은 이름의 에이전트가 이미 있으면 갈아 끼우지 않고 발급이 실패합니다.
- 전체 이름이 발급자보다 이름이 긴 다른 에이전트의 이름 아래로 들어가면 안 됩니다. 예를 들어 에이전트 `a` 와 `a-b` 가 둘 다 있으면 `a` 는 `b-x` 를 발급할 수 없습니다. `a-b-x` 가 `a-b` 가 발급한 토큰으로 읽히기 때문입니다. 발급은 `agent_exists` 로 실패합니다.
- 규칙의 경로는 발급자가 `issue` 를 가진 규칙 아래여야 합니다. 그 `issue` 규칙은 경로와 대소문자까지 같은 철자여야 합니다.
- 규칙의 단계는 `delete` 이하이면서 그 경로에서 발급자가 가진 단계 이하여야 합니다. 더 좁히는 것은 됩니다. `업무: issue`, `업무/x: write` 인 발급자는 `업무/x: read` 나 `업무/x: hidden` 은 줄 수 있지만 `업무/x: delete` 는 줄 수 없습니다.
- 규칙 하나라도 이 제한을 어기면 토큰을 만들지 않고, 오류에 그 경로를 담습니다.
- `issue` 규칙이 하나도 없는 에이전트나 하위 토큰은 `issue_none` 을 받습니다. 어느 경로로도 안 되므로 오류에 경로가 없습니다.
- 하위 토큰은 `issue` 를 가질 수 없습니다. 그래서 발급은 한 단계뿐입니다.
- 발급자 한 명은 하위 토큰을 50개까지 가질 수 있습니다.
- 발급자는 자기가 발급한 하위 토큰만 목록 보기·재발급·삭제할 수 있습니다. 규칙은 고칠 수 없습니다. 자기가 발급하지 않은 이름은 없는 에이전트와 같은 오류가 납니다.
- 발급자는 토큰과 MCP 설정 예시를 한 번만 받습니다. 그 안의 `mcp.url` 은 서버에 `PUBLIC_URL` 이 있으면 절대 주소이고, 없으면 상대 경로 `/mcp` 입니다.
- 토큰 발급은 볼트 변경이 아니어서 검토 대기열을 거치지 않습니다.

하위 토큰은 발급자에 묶여 있습니다.

- 요청마다 경로의 실제 단계는 자기 규칙, 그 경로에서 발급자의 지금 단계, `delete` 가운데 가장 낮은 것입니다. 소유자가 발급자의 권한을 줄이면 하위 토큰도 다음 요청부터 줄어듭니다.
- `whoami` 는 하위 토큰 자신의 규칙과, 발급자 이름을 담은 `issuedBy` 를 보여 줍니다. 실제 권한은 위처럼 발급자의 지금 권한으로 한 번 더 깎입니다.
- 소유자가 발급자를 지우면 하위 토큰도 함께 지워집니다.
- 발급자의 토큰을 재발급해도 하위 토큰은 그대로입니다. 발급자 토큰이 새어 나갔다면 하위 토큰 목록을 확인하고 모르는 것은 지우세요.
- 백업 복원이나 손편집으로 발급자가 설정에서 사라지면 그 하위 토큰은 거부됩니다. 그 발급자와 같은 이름의 에이전트를 다시 만들면 남아 있던 하위 토큰은 지워집니다. 새 에이전트에 다시 묶이지 않게 하기 위해서입니다.

## MCP 도구

MCP 엔드포인트는 `http://<서버>/mcp` 이고 Streamable HTTP(무상태, JSON 응답)입니다. `Authorization: Bearer <토큰>` 을 보내세요.

도구 설명과 오류 글은 서버의 **에이전트 언어** 설정(기본 영어)을 따릅니다. 오류에는 언어와 상관없는 `code` 도 붙습니다.

| 도구 | 설명 |
| --- | --- |
| `whoami` | 내 이름과 권한 표. 하위 토큰이면 `issuedBy` 도 붙습니다 |
| `list_children` | 노드의 하위(노트·하위 노드·첨부 수). 경로를 비우면 워크스페이스 목록 |
| `list_topics` | 토픽 목록(`<워크스페이스>/<토픽>`). `wiki: true` 는 LLM Wiki 토픽 |
| `ingest_url` | URL(웹 페이지·PDF)을 가져와 `<토픽>/raw/` 에 저장 |
| `ingest_text` | 가진 텍스트를 `<토픽>/raw/` 에 원본으로 저장 |
| `list_documents` | 읽을 수 있는 노트와 각각의 권한 |
| `read_outline` | 해시, 줄 수, 프런트매터, 제목(줄 범위), 위키링크. 본문은 없음 |
| `read_section` | 제목(`상위 > 하위`, 또는 `^p3` 같은 블록 ID)이나 줄 범위로 일부만 읽기 |
| `read_document` | 노트 전체 읽기 |
| `list_frontmatter` | 폴더 안 노트들의 프런트매터를 한 번에 |
| `search` | 전체 텍스트 검색. `#태그` 단어는 태그 조건 |
| `backlinks` | 이 노트를 링크한 노트 |
| `unlinked_mentions` | 이 노트 이름이 링크 없이 나오는 노트와 자리(줄·위치·문맥) |
| `list_tags` | 태그와 노트 수 |
| `query` | 위젯과 같은 YAML 쿼리(`query`, `table`, `cards`, `kanban`, `tasks`, `chart`, `plugin`) |
| `sources` | 출처(프런트매터 `sources`), 이 노트를 인용한 페이지, 본문 백링크 |
| `lint` | 정리 점검 |
| `semantic_search` | 의미 검색. 서버에 임베딩 모델이 있을 때 |
| `my_proposals` | 내가 올린 변경 제안의 처리 결과 |
| `write_document` / `append_document` | 쓰기 / 끝에 덧붙이기 |
| `edit_document` | 있는 노트의 일부만 고치기. 나머지는 보내지 않아도 됩니다. `write` 권한이 필요합니다. [노트 일부만 고치기](#노트-일부만-고치기)를 보세요 |
| `move_document` / `delete_document` | 옮기기 / 지우기. 옮기면 이 노트를 가리키는 링크를 같은 커밋에서 고칩니다(`update_links: false` 로 끔). 결과에 `linksUpdated`, `linkCount`, `linksLeft`([남은 링크](#남은-링크) 참고)가 붙습니다 |
| `batch_write` | 쓰기·일부 고치기·덧붙이기·지우기·옮기기 여럿을 한 커밋으로. 하나라도 실패하면 아무것도 반영하지 않습니다. 옮기기는 링크도 고칩니다(`update_links`) |
| `issue_token` | `name` 과 `rules` 로 토큰 `<내 이름>-<name>` 을 발급(`issue` 필요). `{name, token, mcp}` 를 한 번만 돌려줍니다. [하위 토큰](#하위-토큰)을 보세요 |
| `list_issued_tokens` | 내가 발급한 하위 토큰. `{name, rules, createdAt, lastUsed}` 의 배열이고 토큰 값은 없습니다 |
| `rotate_issued_token` | 내가 발급한 하위 토큰을 전체 `name` 으로 재발급. 이전 토큰은 바로 쓸 수 없게 됩니다. `{name, token, mcp}` 를 한 번만 돌려줍니다 |
| `revoke_issued_token` | 내가 발급한 하위 토큰을 전체 `name` 으로 지우기 |

쓸 때는 마지막으로 읽은 `hash` 를 `base_hash` 로 넘기세요(새 노트는 `null`). 서버 버전과 다르면 `conflict` 와 `current_hash` 를 돌려주고 아무것도 쓰지 않습니다. 검토 대상 폴더에 쓰면 `pending` 을 돌려줍니다. 볼트는 그대로입니다. 승인할 때 수정 시각을 새로 적으므로 승인 뒤의 해시는 돌려준 `hash` 와 다릅니다. 다음에 쓰기 전에 노트를 다시 읽으세요.

### 노트 일부만 고치기

`edit_document` 는 `path`, `base_hash` 와 편집 하나 이상의 목록 `edits` 를 받습니다.

```json
{
  "path": "Work/Plan.md",
  "base_hash": "<hash you last read>",
  "edits": [
    { "old_text": "due Friday", "new_text": "due Monday" },
    { "heading": "Plan > Tasks", "action": "append", "content": "- [ ] Book the room" }
  ]
}
```

- **글 바꾸기:** `old_text` 는 노트에 정확히 한 번 나와야 합니다. 아니면 거부하고, 여러 번 나왔으면 오류에 그 줄 번호를 적습니다. `new_text` 를 비우면 지웁니다.
- **섹션 고치기:** `heading` 은 `read_section` 과 같은 꼴입니다: 제목, `상위 > 하위` 경로, `^p3` 같은 블록 ID. 섹션은 `read_section` 이 돌려주는 범위이고, 제목 줄과 하위 제목을 포함합니다. `heading` 이 여러 곳에 맞으면 거부하고, 오류에 각 줄 번호와 제목 경로를 적습니다. 블록 ID 는 블록이 분명히 따로 있을 때만 됩니다: 문단, 딸린 내용이 없는 목록 항목, 따로 있는 `^id` 줄 위의 코드 블록·표·인용·목록. 아니면 거부하고 줄 범위를 알려 주니 `old_text` 로 글을 바꾸세요.

| `action` | 결과 |
| --- | --- |
| `replace` | 제목 줄을 포함한 섹션 전체를 `content` 로 바꿉니다 |
| `append` | 섹션의 마지막 글 줄 바로 뒤에 `content` 를 넣습니다 |
| `insert_before` / `insert_after` | 섹션 전체의 앞 / 뒤에 `content` 를 넣습니다 |
| `delete` | 섹션 전체를 지웁니다 |

섹션에 넣는 글은 온전한 줄로 들어갑니다. 새 문단에 필요한 빈 줄은 직접 넣으세요. 블록 ID 가 블록 아래에 따로 있는 줄이면 `insert_after` 는 그 줄 아래에 넣고, `delete` 는 그 줄도 지웁니다.

편집은 앞 편집의 결과 위에 차례로 적용합니다. 하나라도 실패하면 아무것도 바뀌지 않습니다. `base_hash` 는 늘 필요하고, 노트가 이미 있어야 합니다. CRLF 노트에서는 줄바꿈 차이를 무시하고 찾으며, 새 글은 CRLF 로 넣습니다.

결과에는 새 `hash` 와 바뀐 줄 범위 `changed`(`[{startLine, endLine}]`)가 있습니다. 지운 글은 지금 그 자리에 있는 줄을 줍니다.

`batch_write` 도 같은 편집을 연산 `{op: "edit", path, base_hash, edits}` 로 받습니다. 일괄 쓰기 하나에 연산을 500개까지 넣을 수 있고, 편집은 하나하나 셉니다.

## REST API

### 인증

- 웹 앱은 `POST /api/auth/login` 이 주는 쿠키(HttpOnly, SameSite=Strict)를 씁니다.
- 에이전트와 앱 기기는 `Authorization: Bearer <토큰>` 을 보냅니다.
- 바꾸는 요청은 모두 `Content-Type: application/json` 이어야 합니다. 파일 올리기는 대신 원본 바이트와 헤더 `x-keyring-upload: 1` 을 보냅니다.
- CORS 응답은 `Authorization` 헤더가 있는 요청, 기기 등록, `/api/health` 에만 보냅니다.

`GET /llms.txt` 는 인증이 필요 없습니다. LLM 에이전트용 짧은 정적 안내를 마크다운으로 줍니다: 연결 방법, 권한 단계, 주요 작업, `baseHash` 충돌 규칙. 볼트나 설정 내용은 담지 않습니다. `PUBLIC_URL` 을 정했으면 링크가 절대 주소, 아니면 상대 경로입니다. 루트 주소(`/`)가 이 안내를 가리키고, 요청이 `text/html` 보다 `text/markdown` 이나 `text/plain` 을 먼저 원하면 안내 본문을 바로 줍니다.

### 엔드포인트

이 표의 주소는 `/api/v1/orgs/default/` 아래입니다. 예를 들어 `files/content` 는 `/api/v1/orgs/default/files/content` 입니다. 지금은 조직이 `default` 하나뿐이고, 다른 이름은 404 입니다.

- 목록은 `{data: [...], nextCursor}` 로 옵니다. 더 없으면 `nextCursor` 가 `null` 입니다.
- 오류의 모양은 [오류](#오류)에 있습니다.
- 마지막 칸의 주소도 계속 쓸 수 있고 응답도 예전 그대로이며, `Deprecation` 헤더가 붙습니다. 1.0.0 에서 없어지므로 새로 만드는 스크립트에는 새 주소를 쓰세요.
- 1.0.0 까지 이 API 는 미리 보기입니다. 주소와 응답이 바뀔 수 있습니다.

#### 노트와 조직의 것

| 메서드 | 주소 | 본문·쿼리 | 설명 | 0.15.1 까지 |
| --- | --- | --- | --- | --- |
| GET | `principals/current` |  | 이름과 권한 표. 하위 토큰이면 `issuedBy` 도 붙습니다 | `/api/whoami` |
| GET | `agent-tokens` |  | 내가 발급한 하위 토큰 → `data[{name, rules, createdAt, lastUsed}]`. 에이전트 토큰만 | `/api/tokens` |
| POST | `agent-tokens` | `{name, rules}` | 토큰 `<내 이름>-<name>` 발급(`issue` 필요) → `{name, token, mcp: {url, headers}}`, 한 번만 보입니다. 에이전트 토큰만 되고 소유자는 403 `issue_agent_only` 입니다. [하위 토큰](#하위-토큰)을 보세요 | `/api/tokens` |
| POST | `agent-tokens/:name/rotate` |  | 내가 발급한 하위 토큰 재발급 → `{name, token, mcp}`. 이전 토큰은 바로 쓸 수 없게 됩니다. 내가 발급하지 않은 이름은 404 | `/api/tokens/:name/rotate` |
| DELETE | `agent-tokens/:name` |  | 내가 발급한 하위 토큰 지우기. 내가 발급하지 않은 이름은 404 | `/api/tokens/:name` |
| GET | `nodes/tree` · `documents` | `?folder=` | 트리 / 평면 목록 | `/api/tree` · `/api/documents` |
| GET | `nodes` | `?path=` | 노드의 하위. 경로를 비우면 워크스페이스 목록 | `/api/children` |
| GET | `files/content` | `?path=` | 노트 내용과 `hash`(sha256) | `/api/file` |
| GET | `files/outline` | `?path=` | 노트 개요 | `/api/outline` |
| GET | `files/section` | `?path=&heading=` 또는 `&start=&end=` | 섹션 읽기 | `/api/section` |
| GET | `documents/frontmatter` | `?folder=&fields=a,b` | 프런트매터 목록 | `/api/frontmatter` |
| GET | `documents/properties` |  | 볼 수 있는 노트의 속성 이름·종류·노트 수·자주 쓴 값 | `/api/properties` |
| GET | `documents/search` | `?q=&folder=&tag=&lines=&limit=` | 검색. `tag` 를 여러 번 주면 그 태그를 모두 가진 노트만 찾습니다. `lines` 를 주면 노트마다 일치 줄을 그만큼(0 이상의 정수, 최대 50) 붙입니다 | `/api/search` |
| GET | `documents/semantic-search` · `documents/semantic-search/status` | `?q=&folder=&limit=` | 의미 검색 / 상태 | `/api/semantic` · `/api/semantic/status` |
| GET | `documents/tags` | `?folder=` | 태그와 노트 수(폴더·노드 범위) | `/api/tags` |
| GET | `documents/backlinks` | `?path=` | 백링크. 첨부면 그 첨부를 가리키거나 임베드한 노트: 위키링크, 임베드, 상대 경로 마크다운 링크·이미지, `sources` | `/api/backlinks` |
| GET | `documents/mentions` | `?path=` | 연결되지 않은 언급(볼 수 있는 노트만) | `/api/mentions` |
| GET | `documents/sources` | `?path=` | 출처, 인용, 백링크 | `/api/sources` |
| GET | `documents/graph` | `?folder=` | 그래프(노드·링크) | `/api/graph` |
| GET | `documents/lint` | `?folder=&staleDays=` | 정리 점검 | `/api/lint` |
| POST | `widget-queries` | `{source}` | 위젯 YAML 실행 | `/api/widget` |
| POST | `tasks` | `{path, line, done, baseHash}` | 할 일 체크 | `/api/task` |
| PUT | `files/content` | `{path, content, baseHash, coalesce?}` | 쓰기. 새 노트는 `baseHash: null`. `coalesce: true`(웹 자동 저장, 소유자만)면 같은 노트의 잇단 저장을 10분 동안 한 커밋으로 묶습니다 | `/api/file` |
| POST | `files/append` | `{path, content, baseHash?}` | 끝에 덧붙이기 | `/api/append` |
| POST | `files/edit` | `{path, baseHash, edits: [...]}` | 노트 일부만 고치기([노트 일부만 고치기](#노트-일부만-고치기)). 편집은 `{oldText, newText}` 또는 `{heading, action, content?}`. `write` 권한이 필요합니다. 노트가 없으면 404 → 노트, `changed[{startLine, endLine}]` | `/api/edit` |
| DELETE | `files/content` | `{path, baseHash}` | 지우기(첨부 포함). 첨부의 `baseHash` 는 바이트의 sha256 | `/api/file` |
| POST | `files/move` | `{from, to, baseHash, updateLinks?}` | 노트·첨부 옮기기·이름 바꾸기. 링크는 기본으로 고칩니다 → `linksUpdated`(고친 노트), `linkCount`, `linksLeft`([남은 링크](#남은-링크) 참고) | `/api/move` |
| POST | `files/move` | `{from, to, node: true, updateLinks?}` | 노드 옮기기·이름 바꾸기: `A.md` 와 `A/` 안 전체를 한 커밋으로 → `moved[[from, to]]`, `linksUpdated`, `linkCount`, `linksLeft` | `/api/move` |
| POST | `nodes/delete` | `{path, files[{path, baseHash}]}` | 노드를 하위째 한 커밋으로 지우기. 클라이언트가 본 파일 목록·해시와 다르면 409 | `/api/node/delete` |
| GET | `nodes/zip` | `?path=` | 노드를 ZIP 파일로 받기: 노트와 그 아래 전체, 그리고 그 노트들이 링크하거나 임베드한 볼트 다른 곳의 첨부. 파일 이름은 볼트 경로입니다. 읽을 수 있는 것만 들어갑니다. 볼 수 없는 노드면 404 | `/api/node/zip` |
| POST | `files/batch` | `{message?, operations: [{op, ...}], updateLinks?}` | 일괄 쓰기. `op` 는 `write`, `edit`(`edits` 는 `files/edit` 와 같음), `append`, `delete`, `move`, `put`(`data` 는 base64, `baseHash` 를 주면 있는 첨부의 내용 교체). 같은 일괄 쓰기의 연쇄 이동(A→B→C)은 합쳐서 링크를 고칩니다. `files` 에는 실제로 바뀐 파일만 | `/api/batch` |
| POST | `attachments` | `?path=` 파일 바이트, 헤더 `x-keyring-upload: 1` | 첨부 새로 만들기(50MB 까지). 이미 있으면 409 | `/api/attachment` |
| PUT | `attachments` | `?path=&baseHash=` 파일 바이트, 헤더 `x-keyring-upload: 1` | 같은 경로에 첨부 내용만 바꾸기(링크가 그대로 이어집니다). `baseHash` 는 지금 바이트의 sha256: 바뀌었으면 `currentHash` 와 함께 409, 파일이 없으면 404. `write` 권한이 필요합니다. 옛 바이트는 이력에 남습니다 → `path`, `hash` | `/api/attachment` |
| GET | `files/raw` | `?path=` | 첨부 원본 파일 | `/api/raw` |
| GET | `revisions` | `?path=` | 노트의 커밋 목록(작성자 포함). `path` 는 패턴이 아니라 글자 그대로의 경로 하나입니다 | `/api/history` |
| GET | `revisions/content` | `?path=&rev=` | 특정 리비전의 내용. 그 리비전에 그 경로의 파일이 없거나 `rev` 가 지금 이력의 커밋이 아니면 `content` 는 `null` 입니다 | `/api/revision` |
| GET | `revisions/previous` | `?path=&rev=` | `rev` 가 노트를 바꾸기 바로 앞의 내용 → `path`, `content`. `rev` 에서 이름이 바뀌었으면 `path` 는 옛 경로입니다. 첫 버전이거나 옛 경로가 숨김이면 `content` 는 `null` 입니다. 노트의 이력에 없는 `rev` 는 404 `rev_missing` 입니다. 자동 저장이 버전을 다음 버전에 합치면 이렇게 됩니다 | `/api/revision/previous` |
| POST | `revisions/rollback` | `{path, rev, baseHash}` | 과거 리비전으로 되돌리기(새 커밋) | `/api/rollback` |
| GET | `trash-items` | `?folder=&cursor=` | 휴지통(소유자만): 삭제를 최근 것부터 → `items[{id, date, author, node, notes, attachments, lost}]`, `next`(마지막으로 읽은 커밋. 더 오래된 삭제를 볼 때 `cursor` 로 넘김, 끝이면 `null`). 서버에서 옮긴 노트와 지금 쓰이는 경로는 빠집니다 | `/api/trash` |
| GET | `trash-items/preview` | `?id=&path=` | 지운 노트의 지우기 직전 내용(소유자만) | `/api/trash/preview` |
| GET | `trash-items/raw` | `?id=&path=` | 지운 첨부의 지우기 직전 바이트. 머리는 `files/raw` 와 같습니다(소유자만) | `/api/trash/raw` |
| POST | `trash-items/restore` | `{id, paths?}` | 한 번의 삭제를 한 커밋으로 복원하기. 자리에 파일이 있으면 덮어쓰지 않고 ` 2` 를 붙임 → `restored[[from, to]]`, `lost`(복원하지 못한 첨부 수). 소유자만 | `/api/trash/restore` |
| GET | `attachments/unused` | `?folder=` | 어디에서도 쓰지 않는 첨부를 큰 것부터, 잠긴 노트 아래의 것은 빼고(소유자만) → `checkedAt`, `folder`, `items[{path, size, mtime, restorable}]`, `unreadable[{path, reason, code?}]`(읽지 못한 파일. `reason` 은 `permission`·`trash`·`failed`. 하나라도 있으면 `items` 는 비어 있음). `folder` 는 보일 범위만 줄이고, 쓰는지는 볼트 전체에서 봄 | `/api/unused-attachments` |
| POST | `attachments/unused/delete` | `{files: [{path, size, mtime, restorable}]}` | 받은 항목을 다시 판정해 여전히 안 쓰는 것만 휴지통으로. 한 커밋에 500개까지 → `deleted`, `kept`(그사이 쓰이게 됐거나 잠겼거나 바뀌었거나 지우지 못한 것). 소유자만 | `/api/unused-attachments/delete` |
| GET · POST | `topics` | `{name}` | 토픽 목록 / 위키 토픽 만들기(소유자) | `/api/topics` |
| POST | `ingestions` | `{kind: url\|html\|text, topic, ...}` | 원본 수집 | `/api/ingest` |
| POST | `ingestions/file` | `?topic=&name=` 파일 바이트, 헤더 `x-keyring-upload: 1` | 올린 파일 수집 | `/api/ingest/file` |
| GET · PUT | `proposals/settings` | `{reviewPaths}` | 검토 대상 폴더(소유자) | `/api/review/settings` |
| GET | `proposals` · `proposals/:id` | `?status=pending` | 제안 목록 / 상세(소유자). 기다리는 제안의 상세는 현재 노트를 기준으로 다시 계산한 변경(`preview`)과 그 표(`seen`)입니다. 지금 적용할 수 없으면 이유(`blocked`)와 제안할 때의 변경을 돌려줍니다 | `/api/review` · `/api/review/:id` |
| POST | `proposals/:id/approve` · `proposals/:id/reject` | `{seen?}` · `{reason?}` | 승인 / 거절(소유자). 승인할 때 에이전트의 지금 권한으로 다시 확인합니다. 상세에서 받은 `seen` 을 보내면 그사이 노트나 바뀔 파일이 달라졌을 때 409 `proposal_changed` 이고 아무것도 쓰지 않습니다. 보내는 것을 권합니다. 보내지 않으면 제안을 읽은 뒤에 바뀐 노트에도 덧붙이기와 링크 고치기가 들어갈 수 있습니다 | `/api/review/:id/approve` · `/api/review/:id/reject` |
| POST | `device-approvals` | `{challenge}` | 앱이 사람의 허락을 요청합니다 → `{id, code, expiresAt}`. `challenge` 는 앱이 메모리에만 두는 비밀의 SHA-256(16진수)입니다. 기기 토큰만 받습니다. 기기마다 기다리는 요청은 하나고, 10분 뒤 끝납니다 | |
| GET | `device-approvals/:id` | | 요청한 앱이 결과를 묻습니다 → `{state, expiresAt}`. `state` 는 `pending`, `approved`, `denied` 입니다. 기기 토큰만 받습니다 | |
| POST | `device-approvals/:id/cancel` | `{secret}` | 기다리는 요청을 거둡니다. 기기 토큰만 받습니다 | |
| GET | `device-approvals` | | 기다리는 요청 → `[{id, device, code, expiresAt}]`. 브라우저의 로그인만 받습니다 | |
| POST | `device-approvals/:id/approve` · `device-approvals/:id/deny` | `{}` | 허용하거나 거부합니다. 브라우저의 로그인만 받습니다. 허용하면 앱이 `x-keyring-approval` 헤더에 비밀을 담아 12시간 동안 공유할 수 있습니다 | |
| GET | `shares` | | [공유한 노트](how-to/share-notes.md) → `[{id, path, title, address, url, pinned, pinnedAt, access, expiresAt, expired, paused, notes, differs, added, exists, createdAt}]`. `address` 는 `/s/` 로 시작하고, `url` 은 전체 주소입니다(`PUBLIC_URL` 이 없으면 `null`). 에이전트의 토큰은 모든 `shares` 주소에서 403 입니다. 기기 토큰은 목록, 미리보기, 중지에 쓸 수 있고, 만들거나 바꾸거나 다시 고정하려면 허락(`device-approvals`)이 있어야 합니다 | |
| GET | `shares/preview` | `?path=` | 이 노트를 공유하면 보이는 것: `notes[{path, title, depth, broken, files, links, hiddenLinks, hiddenEmbeds, external, widgets}]`, `agents`, `share` | |
| POST | `shares` | `{path, notes, pinned, access, password?, days?}` | 노트 공유. `notes` 는 함께 공유할 하위 노트, `access` 는 `link` 나 `password`, `days` 는 `1`·`7`·`30`·`null`(중지할 때까지) | |
| PUT | `shares/:id` | `POST shares` 와 같음 | 공유 변경. 멈춘 공유는 다시 열립니다. `password` 나 `days` 를 빼면 지금 값을 유지합니다. 노트를 더하지 않으면 고정한 내용은 그대로입니다 | |
| POST | `shares/:id/pin` | `POST shares` 와 같음 | 같은 주소에 지금 내용을 고정 | |
| POST | `shares/:id/stop` · `shares/stop-all` | `{}` | 공유 중지. 그 주소는 다시 열리지 않습니다 | |
| GET | `sync-manifests/current` |  | 동기화용 파일 목록 `{files: [{path, hash, size}]}`. 소유자와 기기. 서버가 만드는 위키 index·log 는 뺍니다 | `/api/sync/manifest` |
| GET | `events` |  | 변경 알림(Server-Sent Events). 이어지면 `hello`(`{rev}`, 지금 커밋), 커밋 뒤에 `change`(`{revs, paths, all?}`), 25초마다 `ping` 을 보냅니다. `all: true` 면 경로가 너무 많거나 알 수 없어 싣지 않은 것입니다. 이어진 변경은 모아서 보냅니다. 한 세션은 연결을 네 개까지 가집니다. 다섯째가 이어지면 가장 오래된 연결에 `full` 을 보내고 닫으며, 그 연결은 스스로 다시 잇지 않아야 합니다. 세션이 끝나거나 비밀번호를 바꾸거나 기기를 끊어도 연결을 닫습니다. 소유자와 기기. 에이전트는 403 `events_owner_only` | `/api/events` |
| POST | `files/states` | `{paths}`(500개까지) | 노트나 첨부마다 지금 해시 → `data[{path, hash, movedTo?, locked?}]`. `hash: null` 은 파일이 없다는 뜻입니다. Keyring Notes 에서 옮긴 파일이면 `movedTo` 가 새 경로입니다. `locked` 는 잠근 노트입니다(이 노트나 상위 노트). 소유자와 기기 | `/api/file/state` |
| GET | `plugins` · `/plugins/<이름>.js` |  | 위젯 플러그인 목록 / 모듈(소유자 로그인) | `/api/plugins` |
| GET | `packages/index` | `?repo=` | 서버가 받아 검사한 마켓플레이스 저장소의 `index.json` → `{repo, index, ignored, error?}`. 5분 동안 캐시하고, 실패는 30초 동안 다시 묻지 않습니다. `&fresh=1` 을 붙이면 그 캐시를 건너뛰되 저장소마다 10초에 한 번까지만 새로 받습니다. 소유자와 기기 | `/api/market/index` |
| POST | `packages/ensure` | `{id, entry: {version, repo, sha256}, sizes?}` | 패키지 버전 하나를 서버 캐시에 받게 하고 파일마다 sha256 을 확인합니다 → `{ok: true}`. 잠금은 바꾸지 않습니다. 소유자와 기기 | `/api/market/ensure` |
| GET | `packages/file` | `?id=&version=&path=&sha256=` | 캐시의 패키지 파일. `sha256` 이 맞을 때만 줍니다. 브라우저가 실행하지 않게 `application/octet-stream`, `content-disposition: attachment`, sandbox CSP 로 보냅니다. 소유자와 기기 | `/api/market/file` |
| GET | `packages/status` |  | 잠금의 패키지별 캐시 상태 → `{<id>: {state: ready\|fetching\|error, version, error?}}`. 서버가 읽지 못한 항목은 `market_lock_invalid` 인 `error` 로 보입니다. 캐시 파일의 바이트가 맞지 않으면 다시 받을 때까지 그 패키지가 `error` 입니다. 소유자와 기기 | `/api/market/status` |
| GET · PUT | `vault-settings/language` | `{language, agentLanguage}` | 서버 언어와 에이전트에게 가는 글의 언어 | `/api/admin/language` |
| GET · POST | `agents` | `{name}` | 에이전트 목록 / 만들고 토큰 발급 | `/api/admin/agents` |
| POST | `agents/:name/rotate` |  | 에이전트 토큰 재발급 | `/api/admin/agents/:name/rotate` |
| PUT | `agents/:name/rules` | `{rules}` | 에이전트의 권한 표를 통째로 바꾸기 | `/api/admin/agents/:name/rules` |
| DELETE | `agents/:name` |  | 에이전트와 그것이 발급한 토큰 삭제 → `removed` | `/api/admin/agents/:name` |
| GET | `automations` |  | 웹훅, 정기 작업, 최근 전송 | `/api/admin/automation` |
| PUT | `automations/webhooks` | `{webhooks}` | 웹훅을 통째로 바꾸기. 새 서명 키는 `newSecrets` 에 한 번만 나옵니다 | `/api/admin/automation/webhooks` |
| PUT | `automations/jobs` | `{jobs}` | 정기 작업을 통째로 바꾸기 | `/api/admin/automation/jobs` |
| POST | `automations/webhooks/:id/test` |  | 시험 이벤트 보내기 | `/api/admin/automation/webhooks/:id/test` |
| POST | `automations/jobs/:id/run` |  | 정기 작업을 지금 실행 | `/api/admin/automation/jobs/:id/run` |
| GET · POST | `backups` | `{includeConfig?}` | 백업 목록 / 만들기 | `/api/admin/backups` |
| GET · PUT | `backups/settings` | 백업 설정 | 자동 백업 설정 | `/api/admin/backups/settings` |
| POST | `backups/upload` | 파일 바이트, 헤더 `x-keyring-upload: 1` | 백업 파일 올리기 | `/api/admin/backups/upload` |
| GET · DELETE | `backups/:name` |  | 백업 다운로드 / 삭제 | `/api/admin/backups/:name` |
| POST | `backups/:name/restore` | `{restoreConfig?}` | 백업 복원 | `/api/admin/backups/:name/restore` |
| POST | `backups/:name/push` |  | 백업을 S3 에 올리기 | `/api/admin/backups/:name/push` |
| GET | `backups/remote` |  | S3 에 있는 백업 | `/api/admin/backups/remote` |
| POST | `backups/remote/:name/fetch` |  | S3 의 백업을 서버로 받기 | `/api/admin/backups/remote/:name/fetch` |

#### 로그인과 서버

조직에 속하지 않는 것입니다. 주소가 그대로입니다.

| 메서드 | 주소 | 본문·쿼리 | 설명 |
| --- | --- | --- | --- |
| GET | `/api/health` | | 헬스 체크(인증 없음). `/health` 도 같고, `/ready` 는 데이터베이스·볼트·인덱스까지 봅니다(하나라도 안 되면 503) |
| GET | `/api/auth/status` | | 로그인 상태 |
| POST | `/api/auth/setup` | `{code, password}` | 처음 설정. 비밀번호가 없을 때만. 설정 코드는 서버 로그에 있습니다 |
| POST | `/api/auth/login` · `/api/auth/logout` | `{password}` | 소유자 로그인 / 로그아웃 |
| POST | `/api/auth/passkey/options` · `/api/auth/passkey/login` | `{}` · `{id, response}` | 패스키 로그인: 도전값을 받고 서명을 보냅니다. 맞으면 로그인 쿠키 |
| POST | `/api/auth/device` | `{password, name}` | 앱 기기 등록 → `{id, name, token}`. 토큰은 한 번만 보입니다 |
| GET·POST·DELETE | `/api/admin/passkeys` · `/api/admin/passkeys/options` · `/api/admin/passkeys/:id` | | 패스키 목록·등록(`{id, response, name}`)·삭제. 소유자 웹 로그인만 |
| * | `/api/admin/…` | | 서버와 로그인 설정, 소유자 웹 로그인 전용: `status`, `update`, `devices`(와 `DELETE devices/:id`), `password` |

### 남은 링크

`linksLeft` 는 옮긴 뒤에도 옛 이름의 링크가 남은 노트 가운데 읽을 수 있는 것입니다. 이럴 때 남습니다.

- 새 이름을 그 자리에 안전하게 적을 수 없을 때. 이름에 `|` 나 `%%` 가 있거나, 잠긴 노트인데 이름에 특수 글자가 있을 때가 그렇습니다.
- 그 노트에 쓸 권한이 없을 때.

고치지도 않고 여기에 나오지도 않는 링크가 있습니다. 표 안의 `[[노트\|별칭]]`, `[[[완료] 계획]]` 처럼 이름에 대괄호가 든 위키링크, 참조 정의(`[ref]: 노트.md`), 제목을 괄호로 적었거나 글에 대괄호가 든 마크다운 링크, `sources` 말고 다른 속성에 적은 위키링크입니다. 정리 점검(`documents/lint`)도 이런 링크는 제대로 찾지 못하니, 옮긴 뒤에 직접 확인하세요.

### 오류

| 상태 | 뜻 |
| --- | --- |
| `401` | 인증 없음 |
| `403` | 권한 없음 |
| `404` | 없음(숨김 경로 포함) |
| `409` | 충돌. 본문에 `currentHash` 가 있습니다 |
| `421` | 받지 않는 호스트 이름으로 온 요청(`PUBLIC_URL`, `KEYRING_ALLOWED_HOSTS` 참고) |

본문은 `application/problem+json`([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457))입니다: `{type, title, status, code, reason, params, userMessage, requestId}`.

- `code` 는 오류의 종류입니다: `bad_request`, `unauthenticated`, `permission_denied`, `not_found`, `conflict`, `internal_error`.
- `reason` 은 정확한 원인입니다. 언어와 상관없이 같고, 끼워 넣을 값은 `params` 에 있습니다.
- `userMessage` 는 서버 언어의 글입니다.
- `500` 이면 서버 로그에도 `requestId` 가 남습니다.

로그인 주소와 0.15.1 까지의 주소는 `{error, code, params, message}` 로 답합니다. 그 `code` 가 여기의 `reason` 입니다. `421` 응답은 평문입니다.

[잠긴 노트](how-to/organize-notes.md#노트-잠그기)에 쓰면 `403` 과 다음 `reason` 중 하나를 돌려줍니다. 오류에는 요청한 경로만 있고, 잠근 노트의 이름은 없습니다.

| `reason` | 뜻 |
| --- | --- |
| `locked` | 노트나 파일이 잠겼거나, 옮기거나 지우려는 노드 아래에 잠긴 노트가 있습니다. 소유자도 같습니다. `locked` 만 바꾸는 쓰기는 됩니다 |
| `lock_person_only` | 에이전트의 쓰기가 `locked` 필드를 더하거나 바꾸거나 지웁니다 |

기기 동기화로 온 쓰기는 거부하지 않습니다. 기기가 이미 잠금을 확인했습니다.

## 위젯 문법

위젯은 언어를 `widget` 으로 단 코드 블록 안의 YAML 입니다.

````markdown
```widget
type: query          # query | table | cards | kanban | tasks | chart | plugin
from: Work/ProjectA  # a folder, "#tag", or a list. Omit for the whole vault
where: status != done # one condition or a list (all must match)
show: [title, due]
sort: due            # -due or "due desc" for descending; a list for several keys
limit: 50
```
````

| 항목 | 설명 |
| --- | --- |
| 필드 | 프런트매터 키와 내장 필드 `path`, `title`(프런트매터 `title` → 첫 `#` 제목 → 파일 이름), `folder`, `name`, `tags`, `modified` |
| 조건 | `=` `!=` `>` `>=` `<` `<=` `contains` `!contains`, `필드`(값 있음), `!필드`(값 없음). 값 `today` 는 오늘 날짜(`YYYY-MM-DD`) |
| `group` | `group: status` 는 `query`, `table`, `cards` 를 그 필드로 묶습니다 |
| `tasks` | `status: open`(기본), `done`, `all` |
| `chart` | `chart: bar`(기본) 또는 `line`, `x: <묶을 필드>`, `y: <숫자 필드>`, `agg: sum`(`y` 가 있으면 기본), `count`, `avg`. 또는 `data: [{label, value}]` 로 직접 줍니다 |
| `cards` | 노트마다 카드 하나: 제목, 요약, `show` 필드 |
| `kanban` | `group`(기본 `status`) 값이 칸입니다. `lanes: [할 일, 진행, 완료]` 로 칸 순서를 정합니다 |
| `plugin` | `plugin: <이름>` 과 같은 `from`, `where`, `show`, `sort`. `options:` 는 플러그인에 그대로 넘어갑니다. [examples/plugins](../../../examples/plugins/README.ko.md) 참고 |

위젯도 권한 계층을 지나므로 에이전트가 같은 쿼리(MCP `query`)를 돌려도 읽을 수 있는 노트만 나옵니다.

### keyring-widget 블록

노트 안 위젯은 언어를 `keyring-widget` 으로 단 코드 블록 안의 JSON 객체 하나입니다. JSON 은 엄격해야 합니다. 주석, 끝 쉼표, 따옴표 없는 키를 쓸 수 없습니다.

````markdown
```keyring-widget
{"widget": "keyring/dday@1", "display": "inline", "state": {"targetDate": "2026-12-25", "label": "Christmas"}}
```
````

| 키 | 설명 |
| --- | --- |
| `widget` | `<id>@<판>`. 예: `keyring/dday@1`. 버전은 상태 형식의 판입니다 |
| `display` | `block`(본문 너비) 또는 `inline`(내용 너비). 없으면 위젯이 정한 값 |
| `editable` | `false` 면 위젯이 블록을 바꾸지 않습니다. 없으면 `true` |
| `state` | 위젯의 상태. 필드는 위젯마다 다릅니다. 없으면 위젯의 기본 상태로 시작합니다 |

앱이 블록을 다시 쓸 때는 키를 `widget`, `display`, `editable`, `state` 순서로 쓰고, 다른 키는 그 뒤에 둡니다. 블록 전체가 80자 안이면 한 줄로 씁니다. 넘으면 키마다 한 줄씩 두 칸 들여쓰고, `state` 도 펼칩니다. 손으로 쓴 블록은 앱이 다시 쓰기 전까지 모양을 그대로 둡니다.

블록의 버전이 위젯보다 새것이면 원문과 「이 위젯을 업데이트하세요」 가 보입니다. 옛 버전은 그릴 때 올려 보이고, 파일은 다음에 고친 내용을 적용할 때 바뀝니다.

데이터를 파일에 두는 위젯(Excalidraw 스케치 등)의 상태에는 `state.file` 하나만 있습니다. 볼트 맨 위에서부터의 파일 경로입니다(예: `"업무/_첨부/스케치-3f9a.excalidraw.json"`). 경로는 이미 정규형이어야 하고(`..`, 맨 앞 `/`, 숨긴 폴더, 빈 칸, 백슬래시 없음) 위젯의 확장자로 끝나야 합니다. 아니면 위젯은 「위젯의 데이터 파일 경로가 올바르지 않습니다」 를 보이고 어떤 파일도 읽거나 쓰지 않습니다. 이 경로는 첨부 링크로 칩니다. 파일을 옮기거나 이름을 바꾸면 경로도 고쳐지고, 파일 삭제 확인창에 그 노트가 나옵니다.

## 웹훅 이벤트

웹훅은 JSON `{event, id, time, data}` 를 헤더 `X-Keyring-Signature: sha256=<HMAC-SHA256(secret, 본문)>` 과 함께 POST 합니다.

| 이벤트 | 언제 | `data` |
| --- | --- | --- |
| `raw.added` | 위키 토픽 `raw/` 에 새 원본이 들어온 직후(수집, 에이전트 쓰기, 승인) | `topic, path, rev, author, message` |
| `doc.changed` | 노트가 마지막 저장 뒤 90초 동안 조용하면 한 번. 그때까지의 커밋을 묶어 보냅니다. 만들고 고친 노트는 `A`, 만들고 지운 노트는 보내지 않습니다. 서버를 끌 때 남은 것은 바로 보냅니다 | `rev, author, message`(마지막 커밋), `commits`(묶인 커밋 수), `files[{status, path}]` |
| `proposal.created` | 검토 대기열에 새 제안 | `id, agent, message, topic, files` |
| `schedule` | 정기 작업 실행 | `job, topic, instructions, lint?{counts, issues, total}` |
| `ping` | 설정 → **자동화**의 시험 버튼 | `message` |

`5xx`·`429` 응답과 연결 실패는 1·5·25초 뒤에 다시 보냅니다. 정기 작업은 서버 시간대의 cron 문법(`분 시 일 월 요일`)을 씁니다.

## 마크다운 문법

Keyring Notes 는 Obsidian 과 같은 문법을 읽습니다.

| 문법 | 예 |
| --- | --- |
| 위키링크 | `[[노트]]`, `[[폴더/노트]]`, `[[노트#제목\|별칭]]` |
| 임베드 | `![[이미지.png\|300]]`, `![[노트]]`, `![[노트#제목]]`, `![[노트#^블록]]`(노트 임베드는 3단계 깊이까지) |
| 블록 ID | 문단·목록 항목 끝의 ` ^id`(표는 다음 줄에 `^id` 만). `[[노트#^id]]` 로 링크 |
| 날짜 링크 | `[[2026-10-07]]` 은 그날 데일리 노트를 가리킵니다. 이름이 정확히 같은 노트가 있으면 그것이 먼저입니다 |
| 콜아웃 | `> [!note] 제목`. 종류는 note, tip, warning, danger, question, example, quote 등. `[!tip]-` 는 접힌 채, `[!tip]+` 는 펼친 채로 시작 |
| 하이라이트 | `==글==` |
| 각주 | `본문[^1]` … `[^1]: 내용` |
| 수식 | `$E=mc^2$`, `$$ … $$`(KaTeX). `$5와 $6` 처럼 `$` 바로 뒤가 공백이면 수식이 아닙니다 |
| 다이어그램 | 언어를 `mermaid` 로 단 코드 블록 |
| 목차 | 문단에 `[TOC]` 만(대소문자 무관). 인용·목록·코드 안에서는 글 그대로입니다. 한 노트에서 앞의 10개까지만 그립니다 |
| 주석 | `%%…%%`(여러 줄 가능). 안의 링크·태그·할 일은 색인하지 않습니다 |
| 할 일 | `- [ ] 할 일`, `- [x] 끝남` |
| 상대 링크 | `[x](폴더/노트.md#제목)` 도 노트로 열립니다 |

## 템플릿 변수

| 변수 | 값 |
| --- | --- |
| `{{title}}` | 노트 제목 |
| `{{date}}` | 오늘 날짜 |
| `{{time}}` | 지금 시각 |
| `{{date:<형식>}}` | 형식에 맞춘 오늘 날짜. 예: `{{date:YYYY년 M월 D일 dddd}}` |
| `{{yesterday}}` · `{{tomorrow}}` | 어제 / 내일 |

## 데일리 노트 형식 토큰

`YYYY YY M MM MMMM D DD W WW GGGG ddd dddd H HH m mm s ss [글자]`

- `MMMM` 은 월 이름, `ddd`·`dddd` 는 짧은·긴 요일 이름입니다. 볼트 언어를 따릅니다.
- `W`·`WW` 는 주차, `GGGG` 는 주 기준 연도입니다.
- `[글자]` 는 글자 그대로, `/` 는 하위 폴더입니다.

## 단축키

`Ctrl/Cmd+/` 로 전체 목록을 보고, 설정 → **단축키**에서 바꾸세요. 웹 앱에서는 브라우저가 가로채는 키 대신 `Alt` 조합을 씁니다. 데스크톱 앱은 원래 키를 씁니다.

| 동작 | 단축키 |
| --- | --- |
| 새 노트 | `Alt+N`(데스크톱 앱: `Ctrl/Cmd+N`) |
| 탭 닫기 | `Alt+W`(데스크톱 앱: `Ctrl/Cmd+W`) |
| 창 닫기 | 데스크톱 앱만: `Ctrl/Cmd+Shift+W` |
| 닫은 탭 다시 열기 | `Alt+Shift+T`(데스크톱 앱: `Ctrl/Cmd+Shift+T`) |
| 이전 / 다음 탭 | `Alt+[` / `Alt+]`(데스크톱 앱: `Ctrl+Shift+Tab` / `Ctrl+Tab`) |
| N번째 탭 | `Alt+1` … `Alt+9`(데스크톱 앱: `Ctrl/Cmd+1` … `Ctrl/Cmd+9`) |
| N번째 워크스페이스 / 모든 워크스페이스 | macOS: `Ctrl+1` … `Ctrl+9` / `Ctrl+0`. Windows·Linux: `Alt+Shift+1` … `Alt+Shift+9` / `Alt+Shift+0`. 순서는 전환기와 같고 10번째부터는 키가 없습니다 |
| 노트 빠르게 열기 | `Ctrl/Cmd+O` |
| 명령 팔레트 | `Ctrl/Cmd+P` |
| 검색 | `Ctrl/Cmd+Shift+F` |
| 노트에서 찾기 | `Ctrl/Cmd+F`. 다음 / 이전 결과: Enter / Shift+Enter 또는 `Ctrl/Cmd+G` / `Ctrl/Cmd+Shift+G`. 바꾸기: `Ctrl/Cmd+Alt+F` |
| 지금 저장 | `Ctrl/Cmd+S` |
| 편집 ↔ 미리보기 | `Ctrl/Cmd+E` |
| 뒤로 / 앞으로 | `Ctrl/Cmd+Alt+←` / `Ctrl/Cmd+Alt+→` |
| 왼쪽 / 오른쪽 패널 | `Ctrl/Cmd+Shift+E` / `Ctrl/Cmd+Alt+B` |
| 집중 모드 | `Ctrl/Cmd+.`. 나갈 때는 Esc 도 됩니다 |
| 오늘 노트 | `Ctrl/Cmd+Shift+D` |
| 설정 | `Ctrl/Cmd+,` |
| 이름 바꾸기 | F2 |
| 노트 위로 / 아래로(직접 정한 순서) | `Alt+Shift+↑` / `Alt+Shift+↓` |
| 오른쪽 / 아래로 분할 | `Ctrl/Cmd+\` / `Ctrl/Cmd+Shift+\` |
| 이웃 칸 / 다음 칸으로 포커스 | `Ctrl/Cmd+Alt+Shift+방향키` / `Ctrl/Cmd+Shift+,` |
| 탭을 이웃 칸 / 다음 칸으로 | `Cmd+Ctrl+방향키`(macOS) / `Ctrl/Cmd+Shift+.` |
| 현재 위치 접기 / 펴기 | `Ctrl+Shift+[` / `Ctrl+Shift+]`(macOS: `Cmd+Alt+[` / `Cmd+Alt+]`) |
| 모두 접기 / 펴기 | `Ctrl+Alt+[` / `Ctrl+Alt+]` |
| 굵게, 기울임, 링크, 형광펜 | `Ctrl/Cmd+B`, `Ctrl/Cmd+I`, `Ctrl/Cmd+K`, `Ctrl/Cmd+Shift+H` |
| 할 일 체크 | `Ctrl/Cmd+Enter` |
| 표 셀: 다음 / 이전 셀, 아래 셀, 줄바꿈 | `Tab` / `Shift+Tab`, `Enter`, `Shift+Enter`([표 편집](how-to/edit-notes.md#표-편집) 참고) |

한글처럼 입력기(IME)로 글자를 조합하는 중에는 단축키를 받지 않습니다.

## 공통 설정 파일

볼트 맨 위의 `keyring-settings.md` 는 모든 기기가 함께 쓰는 설정을 프런트매터에 담습니다. 설정 화면이 만들고 고칩니다.

```yaml
---
vault:
  language: ko            # vault language (text saved into the vault: Untitled, conflict copies, default folders, wiki index/log/SCHEMA, commit messages)
  linkFormat: shortest    # shortest | full
  workspaceOrder: [업무, 개인]
workspaces:
  업무:
    daily: { enabled: true, folder: 데일리 노트, format: "GGGG/[W]WW/YYYY-MM-DD", template: 템플릿/데일리.md, weekStart: monday, icon: "📅" }
    templateFolder: 템플릿
    attachmentFolder: _첨부
  개인:
    daily: { enabled: false }
ui:
  theme: dark
  language: ko
  editorSize: 17
  keys: { daily: "Mod+Shift+J" }
marketplace:
  repos:
    - url: https://keyring-notes-marketplace.develma.com/
    - url: https://me.github.io/my-widgets/
  packages:
    "@me/clock": { version: 1.0.0, repo: https://me.github.io/my-widgets/, sha256: { keyring-package.json: "…", frame.js: "…" } }
---
```

`marketplace` 에는 마켓플레이스 저장소 목록과 잠금이 있습니다.

- `repos` 는 순서가 우선순위입니다. 없으면 공식 저장소를 씁니다. 빈 목록이면 저장소가 없는 것입니다.
- `packages` 는 잠금입니다. 모든 기기와 서버가 이 버전·이 파일을 그대로 씁니다. 파일을 손으로 고쳤거나 동기화로 바뀐 것이 와도 서버는 잠금에 적힌 것을 받고, 잠금에서 빠진 것은 24시간 뒤에 지웁니다.
- 항목은 자기 `repo` 에서만 받습니다. 그 저장소가 `repos` 에 없어도 마찬가지입니다.
- id·버전·주소·파일 이름·체크섬이 잘못된 항목은 건너뜁니다. 그 항목으로는 아무것도 받거나 쓰거나 지우지 않고, `GET /api/market/status` 에 `market_lock_invalid` 로 보입니다. 다른 항목은 그대로 씁니다.
- 두 기기가 같은 항목을 바꾸면 버전이 높은 쪽의 항목이 통째로 남습니다. 한 기기가 지우고 다른 기기가 업데이트했으면 업데이트가 이깁니다.

## 백업 파일 형식

백업은 `keyring-<시각>-<auto|manual|pre-restore>.tar.gz` 파일 하나이고, 안에 다음이 들어 있습니다.

- `manifest.json`
- `vault.bundle`: `git bundle --all`. 모든 노트와 첨부, 전체 이력
- `config.json`(선택): 비밀번호·토큰 해시, 권한 표

검색 인덱스와 위키 index·log 는 서버가 다시 만들므로 넣지 않습니다.

## 저장 구조

| 경로 | 내용 |
| --- | --- |
| `vault/**.md` | 원본. YAML 프런트매터가 붙은 순수 마크다운. 맨 위 폴더와 노트가 워크스페이스입니다. 노드 `A` 는 노트 `A.md` 와 폴더 `A/` 입니다. 예: `업무.md`, `업무/프로젝트.md`, `업무/프로젝트/회의.md`, `업무/_첨부/도식.png`. 앱은 워크스페이스 자체의 노트(`업무.md`)를 열지 않습니다. 이 파일은 워크스페이스 표시이고 아이콘을 담습니다 |
| `vault/keyring-settings.md` | 모든 기기 공통 설정([공통 설정 파일](#공통-설정-파일) 참고) |
| `vault/.history/` | Git 저장소(`--git-dir`). 작업 트리가 볼트 자체라서 다른 편집기에서 `.git` 이 보이지 않습니다 |
| `vault/.keyring/index.db` | SQLite 인덱스: 본문 전체 텍스트 검색(FTS5 trigram), 태그, 링크, 할 일, 프런트매터. Git 이 추적하지 않습니다 |
| `vault/.keyring/tmp/` | 쓰는 중인 노트의 새 글. 다 쓴 뒤 원래 파일과 바꿔 끼우므로, 읽는 쪽이 반만 쓴 노트를 받지 않습니다. 서버가 켜질 때 비웁니다. Git 이 추적하지 않습니다. 파일을 바꿔 끼우는 것이라 하드 링크, Finder 태그, ACL, 만든 날짜는 이어지지 않습니다 |
| `vault/.keyring-app/` | 데스크톱·모바일 앱 메타데이터: 변경 기록(`journal.jsonl`), 내용 스냅샷(`objects/`), 동기화 기준점(`sync.json`, `sync.next.json`) |
| `config/keyring.json` | 파일 권한 0600. 비밀번호는 scrypt 해시, 토큰은 sha256 해시, 패스키는 공개 키만 |
| `packages/@<scope>/<name>/<version>/` | 받은 마켓플레이스 패키지. 잠금의 sha256 과 대조한 것입니다(`KEYRING_PACKAGES_DIR`). 캐시라서 지우면 서버가 잠금에 있는 패키지를 다시 받습니다 |
| `shares/` | 처음 노트를 공유할 때 생깁니다. 공유 주소를 만드는 키(`key`), 닫은 주소의 해시(`closed`), 공유가 마지막으로 본 커밋(`seen`), 고정한 내용(`blobs/`). 백업에는 들어가지 않습니다. 공유의 목록은 PostgreSQL 에 있고 노트의 경로가 들어 있습니다 |

점으로 시작하는 폴더(`.obsidian`, `.trash`, `.history`)는 트리에서 숨기고 API 로 닿을 수 없습니다.

## 다음 단계

- [에이전트 연결하기](how-to/connect-agents.md)
- [설정값](configuration.md)

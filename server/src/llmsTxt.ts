/**
 * GET /llms.txt: 이 앱을 쓰려는 LLM 에이전트에게 주는 정적 안내(llms.txt 관례).
 * 인증 없이 열리므로 볼트 내용·설정·토큰 등 이 서버의 상태는 절대 넣지 않는다. 바뀌는 것은 주소 접두(base)뿐이다.
 * 사람이 읽는 언어와 무관하게 영어로 쓴다(에이전트 글의 기본 언어와 같다).
 */
const DOCS = "https://github.com/jang2162/keyring-notes#readme";

/**
 * 앱의 index.html 에 /llms.txt 를 가리키는 표시를 넣는다. 본문의 문장은 <noscript> 에 둔다 — 화면은 스크립트가 그리므로 사람에게는
 * 보이지 않고, 스크립트를 돌리지 않는 에이전트의 웹 읽기 도구에는 본문의 유일한 글이 된다. 데스크톱 앱도 같은 index.html 을 쓰므로 파일이 아니라 서버가 넣는다
 */
export function withLlmsPointer(html: string): string {
  return html
    .replace("</head>", '  <link rel="alternate" type="text/markdown" href="/llms.txt" />\n  </head>')
    .replace(
      /<body[^>]*>/,
      (body) =>
        `${body}\n    <noscript><p>Keyring Notes needs JavaScript. If you are an agent, read <a href="/llms.txt">/llms.txt</a> to use this server over MCP or REST.</p></noscript>`,
    );
}

/**
 * Accept 가 HTML 보다 글(text/markdown·text/plain)을 먼저 원하는가. q 가 같으면 먼저 적힌 쪽이다 — 에이전트의 웹 읽기 도구는 마크다운을,
 * 브라우저는 text/html 을 맨 앞에 둔다. 없거나 와일드카드뿐이면 false(HTML)
 */
export function prefersText(accept: string | undefined): boolean {
  let best: { text: boolean; q: number } | null = null;
  for (const part of (accept ?? "").split(",")) {
    const [type, ...params] = part.split(";").map((s) => s.trim().toLowerCase());
    const text = type === "text/markdown" || type === "text/plain";
    if (!text && type !== "text/html") continue;
    const given = params.find((p) => p.startsWith("q="));
    const q = given === undefined ? 1 : Number(given.slice(2)) || 0;
    if (q > (best?.q ?? 0)) best = { text, q };
  }
  return best?.text ?? false;
}

/** base: PUBLIC_URL(끝 슬래시 없음). 없으면 상대 경로로 적는다. */
export function llmsTxt(base = ""): string {
  return `# Keyring Notes

> A self-hosted notes app whose source of truth is plain Markdown files in a Git-backed vault. People edit in the browser; agents (you) get in through per-folder permission tokens over MCP or a REST API.

Notes form a tree of nodes: a node "A" is the note \`A.md\` plus its children under \`A/\`. Top-level nodes are workspaces. A workspace child that contains \`SCHEMA.md\` is an LLM Wiki topic (\`raw/\` sources, \`wiki/\` pages maintained by agents).

## Connect

- [MCP endpoint](${base}/mcp): Streamable HTTP (stateless, JSON responses). Send \`Authorization: Bearer <agent token>\`.
- [REST API](${base}/api/v1/orgs/default/principals/current): the same vault over HTTP. REST addresses below are relative to \`${base}/api/v1/orgs/default\`, for example \`${base}/api/v1/orgs/default/files/content?path=\`. Lists come as \`{data, nextCursor}\`. Send \`Authorization: Bearer <agent token>\` and, for every POST/PUT/DELETE, \`Content-Type: application/json\` (file uploads send raw bytes instead, see Attachments below).
- [Health check](${base}/api/health): no authentication.

Agent tokens are issued by the vault owner (admin console, or \`keyring agent add <name>\` on the server). The token is shown once. This page is public and static; it holds no vault data.

## Permissions

Each token has a per-path permission table: \`hidden\` < \`read\` < \`append\` < \`write\` < \`delete\` < \`issue\`.

- \`read\`: read, search, view history. \`append\`: also create new notes and append to the end of existing ones. \`write\`: also edit and roll back. \`delete\`: also delete and move. \`issue\`: also issue tokens for other agents (below).
- Paths without a rule are \`hidden\`: they do not show up in lists, search, links or history, and reads fail as "not found".
- The most specific (longest) path rule wins. A rule on \`Work/Project\` covers \`Work/Project/…\` and the node note \`Work/Project.md\`.
- A wiki topic's \`SCHEMA.md\` and the vault's \`keyring-settings.md\` are read-only for agents.
- Call \`whoami\` (MCP) or \`GET /principals/current\` first to see your table.
- Marketplace endpoints (\`/packages/*\`) are owner only: agent tokens get 403 \`market_owner_only\`. Packages are installed by editing the lock in \`keyring-settings.md\`, which agents cannot write. \`GET /packages/index?repo=\` is cached for 5 minutes; \`&fresh=1\` skips that cache, at most once per 10 seconds per repository.
- The change feed (\`GET /events\`, Server-Sent Events) and \`POST /files/states\` keep the owner's open screens current. They are owner only: agent tokens get 403 \`events_owner_only\`. Agents are notified through webhooks, which the owner sets up.

## Main tasks

- Read: \`list_children\`, \`list_topics\`, \`list_documents\`, \`read_outline\`, \`read_section\`, \`read_document\`, \`list_frontmatter\` (REST: \`GET /nodes/tree\`, \`/files/content?path=\`, \`/files/outline\`, \`/files/section\`, \`/documents/frontmatter\`).
- Search and relations: \`search\` (words of 3+ characters; a \`#tag\` word is a tag filter), \`semantic_search\` (only when the server has an embedding model), \`backlinks\`, \`unlinked_mentions\`, \`list_tags\`, \`sources\`, \`query\` (YAML queries, as in widgets).
- Write: \`write_document\`, \`edit_document\`, \`append_document\`, \`move_document\` (updates links to the note in the same commit), \`delete_document\`, \`batch_write\` (several operations in one commit; all or nothing). REST: \`PUT /files/content\`, \`POST /files/edit\`, \`POST /files/append\`, \`POST /files/move\`, \`DELETE /files/content\`, \`POST /files/batch\`.
- Edit part of a note: \`edit_document\` takes \`path\`, \`base_hash\` and \`edits\`, applied in order, all or nothing. An edit is \`{old_text, new_text}\` (the old text must appear exactly once) or \`{heading, action, content}\`, where \`heading\` is as in \`read_section\` and must match one place, and \`action\` is \`replace\`, \`append\`, \`insert_before\`, \`insert_after\` or \`delete\`. It needs \`write\`, never creates a note, and returns the new hash and the \`changed\` line ranges. REST: \`POST /files/edit\` with \`{path, baseHash, edits}\` (\`oldText\`, \`newText\`). In a batch the operation is \`edit\`.
- Attachments (REST only): \`POST /attachments?path=\` creates a new file (409 if it exists). \`PUT /attachments?path=&baseHash=\` replaces the bytes at the same path, so links to it keep working; it needs \`write\` there and \`baseHash\` is the sha256 of the current bytes. Send the bytes with \`Content-Type: application/octet-stream\` and \`x-keyring-upload: 1\`. \`DELETE /files/content\` deletes an attachment; check \`GET /documents/backlinks?path=\` first, which lists the notes that link to or embed it.
- Download a node (REST only): \`GET /nodes/zip?path=\` returns a ZIP file of the note, everything under it and the attachments its notes link to, limited to what you can read.
- Collect sources: \`ingest_url\` (web page or PDF) and \`ingest_text\` save a source under \`<topic>/raw/\` (needs \`append\` there). REST: \`POST /ingestions\`.
- Check structure: \`lint\` (broken links, orphan wiki pages, pages without sources, stale pages).
- Issue tokens for other agents (needs \`issue\`): \`issue_token\` (\`name\`, \`rules\`), \`list_issued_tokens\`, \`rotate_issued_token\`, \`revoke_issued_token\`. REST: \`POST /agent-tokens\` (\`{name, rules}\`), \`GET /agent-tokens\`, \`POST /agent-tokens/<name>/rotate\`, \`DELETE /agent-tokens/<name>\`. The new token is named \`<your name>-<name>\`. Each rule's path must be under a path where you have \`issue\`, at \`delete\` or lower and no higher than your own level there; issued tokens cannot issue. They stay tied to you: on every request their permission is capped by your current one (at most \`delete\`), and they are removed when you are. The token and an MCP config are returned once; owners (session or device tokens) get 403 \`issue_agent_only\`.
- Review queue: writes under folders the owner marked for review return \`pending\` and the vault is unchanged until a person approves. Check the outcome with \`my_proposals\`.

## Rules to follow

- Optimistic concurrency: pass the \`hash\` you last read as \`base_hash\` (REST: \`baseHash\`) when you write; use \`null\` for a new note. On a mismatch you get 409 / \`conflict\` with the current hash (\`current_hash\` in MCP, \`currentHash\` in REST) and nothing is written. Read again, merge, retry.
- Locked notes: a person can lock a note, which also locks everything under it. Every write there (edit, append, move, delete, new notes, attachments) and every move or delete of a node that contains it fails with 403 and \`locked\`. Only people lock and unlock: a write that adds, changes or removes the frontmatter field \`locked\` fails with \`lock_person_only\`. Do not retry or work around it with a copy or another path; tell the user. Reading and searching still work.
- For long notes, read \`read_outline\` first and then only the sections you need. Change them with \`edit_document\` instead of sending the whole note again.
- In a wiki topic, read \`<topic>/SCHEMA.md\` first and follow it; start from \`<topic>/wiki/index.md\`.
- Prefer \`batch_write\` when several notes must change together.
- Errors: 401 not authenticated, 403 forbidden, 404 not found (also for hidden paths), 409 conflict. The language-independent name of the exact cause is \`code\` in MCP and \`reason\` in REST (a problem+json body whose \`code\` is only the general kind).
- The addresses used up to 0.15.1 (\`/api/file\`, \`/api/search\` and so on) still work until 1.0.0.
- Your commits are recorded with your agent name as author. Commits that touch paths you cannot see have their messages masked in history.

## Docs

- [README](${DOCS}): what Keyring Notes is and how to install it.
- [Reference](https://github.com/jang2162/keyring-notes/blob/main/docs/manual/en/reference.md): permission rules, the full MCP tool list, the REST API table, webhook events and file formats.
- [Connect agents](https://github.com/jang2162/keyring-notes/blob/main/docs/manual/en/how-to/connect-agents.md): tokens, MCP setup and the rules agents follow.
- [Build an LLM Wiki](https://github.com/jang2162/keyring-notes/blob/main/docs/manual/en/how-to/build-an-llm-wiki.md): wiki topic layout and source collection.
`;
}

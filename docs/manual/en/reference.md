# Reference

This page lists the exact commands, APIs and file formats of Keyring Notes.

It is for people who script the server, connect agents or edit vault files by hand. For step-by-step tasks, start from the how-to guides.

## Command-line interface

Run the admin CLI with `pnpm keyring <command>` from a source checkout, or `docker compose exec keyring keyring <command>` with Docker.

| Command | Description |
| --- | --- |
| `passwd` | Set the owner (web login) password |
| `agent list` | List agents and their permissions. An issued token shows the agent that issued it |
| `agent add <name>` | Create an agent and issue a token. The token is shown only once |
| `agent rotate <name>` | Reissue the token. The old token stops working immediately |
| `agent remove <name>` | Delete an agent. If it issued tokens, they are deleted too, and their names are printed after the delete |
| `agent grant <name> <path> <level>` | Set access to a folder or note. The path `/` means the whole vault. An issued token cannot get `issue` |
| `agent revoke <name> <path>` | Remove a rule. The parent rule, or `hidden`, applies again |
| `serve` | Start the server |
| `migrate` | Bring the database up to date |
| `migrate status` | Show applied and remaining migrations. Changes nothing |
| `grant-app-login <login>` | Give a database login the permissions the server needs. If `PGPASSWORD` is set, the login is created when missing and gets that password |
| `config check` | Check the environment variables |
| `data relocate [--dry-run] [--undo]` | [Move the data folders](how-to/back-up-and-restore.md#move-the-data-folders) |

The server re-reads the config file on the next request after it changes, so no restart is needed.

Checking packages, building `index.json` and serving a marketplace use the `keyring-market check|index|serve` command from the separate repository keyring-notes-marketplace. See [Check and index packages](https://github.com/jang2162/keyring-notes-marketplace/blob/main/docs/manual/en/how-to/check-and-index-packages.md). The package and repository formats are in [Publish marketplace packages](how-to/publish-packages.md). Installing packages in the app is in [Install packages](how-to/install-packages.md).

## Permissions

| Level | What it allows |
| --- | --- |
| `hidden` | Nothing. The path is also left out of lists, search and link resolution, and reads fail with the same error as a missing note |
| `read` | Read, search, view history |
| `append` | `read`, plus create new notes and append to the end of existing notes. No editing, deleting or moving existing content |
| `write` | `append`, plus edit existing content and roll back |
| `delete` | `write`, plus delete and move elsewhere |
| `issue` | `delete`, plus issue tokens for other agents under this path. See [Issued tokens](#issued-tokens) |

Rules:

- Paths without a rule are `hidden`. A rule for the whole vault uses the path `/`.
- When several rules match a note, the most specific (longest) path wins.
- A rule on a node covers both its folder and its note. `Work/Project` covers `Work/Project/…` and `Work/Project.md`, unless a more specific `Work/Project.md` rule exists. With `Work/Secret: hidden`, the note `Work/Secret.md` never shows up in lists, search, backlinks, link resolution, tags, graph, widgets, wiki index and log, or history.
- Rules and paths are compared after Unicode normalization. A rule matches a name whether it is stored in composed (NFC) or decomposed (NFD) form.
- Letter case must match the name on disk. A path that differs only in letter case is a missing path, even on a volume that ignores case, such as the macOS default.
- A rule that restricts applies whatever the letter case. With `Secret: hidden`, the folders `secret/` and `SECRET/` are hidden too, for reading, listing and writing.
- A different letter case never widens access. A rule that grants more, such as `Work: write`, applies only to the name spelled as in the rule. Write such a rule with the letter case of the name on disk.
- On a volume that keeps `secret/` and `Secret/` as separate folders, a `hidden` rule on either one hides both.
- A commit that touches even one path the agent cannot see has its message replaced with "(change involving hidden paths)". This is decided by the commit's actual list of changed paths, including the old and new paths of moved nodes.
- A wiki topic's `SCHEMA.md` and the vault's `keyring-settings.md` are read-only for agents, whatever the rules. The same holds for names that differ from these only in letter case.
- Commits made by an agent are recorded with the agent's name as author.

### Issued tokens

An agent with `issue` on a path (the issuer) can create tokens for other agents with MCP `issue_token` or REST `POST /api/tokens`. The owner cannot use these. The owner manages agents in the admin console and the CLI.

- The new token is named `<issuer>-<name>`. The issuer sends only `<name>`. The full name must match the agent name rule: lowercase letters, digits, `-` or `_`, starting with a letter or digit, at most 64 characters.
- An existing agent with the same name is never replaced. Issuing fails instead.
- The full name cannot fall under another agent's name with a longer name than the issuer. For example, if agents `a` and `a-b` both exist, `a` cannot issue `b-x`, because `a-b-x` would read as a token issued by `a-b`. Issuing fails with `agent_exists`.
- Each rule's path must be under a rule where the issuer has `issue`. That `issue` rule must be spelled with the same letter case as the path.
- Each rule's level must be `delete` or lower, and no higher than the issuer's own level on that path. Narrowing is allowed: with `Work: issue` and `Work/x: write`, the issuer can give `Work/x: read` or `Work/x: hidden`, but not `Work/x: delete`.
- If any rule breaks these limits, no token is created, and the error lists the paths.
- An agent with no `issue` rule at all, or an issued token, gets `issue_none`. The error has no path, because no path would work.
- An issued token cannot have `issue`, so issuing goes only one level deep.
- One issuer can have at most 50 issued tokens.
- The issuer can list, reissue and delete only its own issued tokens. It cannot change their rules. A name it did not issue gets the same error as a missing agent.
- The issuer gets the token and an MCP config once. The `mcp.url` in it is absolute when the server has `PUBLIC_URL`, and the relative path `/mcp` otherwise.
- Issuing a token is not a vault change, so it does not go through the review queue.

An issued token stays tied to its issuer:

- On every request, its real level on a path is the lowest of its own rule, the issuer's current level there, and `delete`. If the owner narrows the issuer, its issued tokens narrow from the next request.
- `whoami` shows the issued token's own rules, plus `issuedBy` with the issuer's name. The real permission is narrowed again by the issuer's current permission, as above.
- When the owner deletes the issuer, its issued tokens are deleted too.
- Reissuing the issuer's token keeps its issued tokens. If the issuer's token leaked, check its issued tokens and delete the ones you do not recognize.
- If the issuer is missing from the config, for example after a backup restore or a hand edit, the issued token is rejected. When an agent with that issuer's name is created again, those leftover issued tokens are deleted, so they never attach to the new agent.

## MCP tools

The MCP endpoint is `http://<server>/mcp` over Streamable HTTP (stateless, JSON responses). Send `Authorization: Bearer <token>`.

Tool descriptions and error text follow the server's **Agent language** setting (English by default). Errors also carry a language-independent `code`.

| Tool | Description |
| --- | --- |
| `whoami` | Your name and permission table. An issued token also gets `issuedBy` |
| `list_children` | A node's children (notes, child nodes, attachment count). Empty path lists the workspaces |
| `list_topics` | Topics (`<workspace>/<topic>`). `wiki: true` marks LLM Wiki topics |
| `ingest_url` | Fetch a URL (web page or PDF) and save it to `<topic>/raw/` |
| `ingest_text` | Save text you have as a source in `<topic>/raw/` |
| `list_documents` | Readable notes and the permission for each |
| `read_outline` | Hash, line count, frontmatter, headings (with line ranges) and wikilinks. No body |
| `read_section` | Read part of a note by heading (`Parent > Child`, or a block ID like `^p3`) or by line range |
| `read_document` | Read the whole note |
| `list_frontmatter` | Frontmatter of every note in a folder |
| `search` | Full-text search. `#tag` words become tag filters |
| `backlinks` | Notes that link to this note |
| `unlinked_mentions` | Notes where this note's name appears without a link, with line, position and context |
| `list_tags` | Tags and note counts |
| `query` | The same YAML query as widgets (`query`, `table`, `cards`, `kanban`, `tasks`, `chart`, `plugin`) |
| `sources` | Sources (frontmatter `sources`), pages citing this note, body backlinks |
| `lint` | Structure check |
| `semantic_search` | Semantic search, when the server has an embedding model |
| `my_proposals` | Results of the change proposals you submitted |
| `write_document` / `append_document` | Write / append to the end |
| `edit_document` | Change parts of an existing note without sending the rest. Needs `write`. See [Edit part of a note](#edit-part-of-a-note) |
| `move_document` / `delete_document` | Move / delete. Moving updates links to the note in the same commit (turn off with `update_links: false`). Results include `linksUpdated`, `linkCount` and `linksLeft` (see [Links left behind](#links-left-behind)) |
| `batch_write` | Several write, edit, append, delete and move operations in one commit. If any fails, none is applied. Moves update links too (`update_links`) |
| `issue_token` | Issue a token `<your name>-<name>` with `name` and `rules` (needs `issue`). Returns `{name, token, mcp}` once. See [Issued tokens](#issued-tokens) |
| `list_issued_tokens` | Your issued tokens, as an array of `{name, rules, createdAt, lastUsed}`. No token values |
| `rotate_issued_token` | Reissue one of your issued tokens by its full `name`. The old token stops working immediately. Returns `{name, token, mcp}` once |
| `revoke_issued_token` | Delete one of your issued tokens by its full `name` |

For writes, pass the last read `hash` as `base_hash` (`null` for a new note). If it differs from the server version, the result is `conflict` with `current_hash`, and nothing is written. A write into a review-target folder returns `pending`. The vault stays unchanged. After approval the hash differs from the returned one, because the edit time is written again: read the note before the next write.

### Edit part of a note

`edit_document` takes `path`, `base_hash` and `edits`, a list of one or more edits:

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

- **Replace text:** `old_text` must appear exactly once in the note. Otherwise the edit is rejected, and the error lists the lines where it appears. An empty `new_text` deletes it.
- **Edit a section:** `heading` is written as in `read_section`: a heading, a `Parent > Child` path or a block ID like `^p3`. The section is the range `read_section` returns, with its heading line and subheadings. If `heading` matches more than one place, the edit is rejected, and the error lists the line and heading path of each. A block ID works only when the block stands clearly on its own: a paragraph, a list item without nested content, or the code block, table, quote or list above a separate `^id` line. Otherwise the edit is rejected with the line range, and you replace text with `old_text` instead.

| `action` | Result |
| --- | --- |
| `replace` | `content` replaces the whole section, heading line included |
| `append` | `content` goes right after the section's last non-blank line |
| `insert_before` / `insert_after` | `content` goes before / after the whole section |
| `delete` | The whole section is removed |

Section content is inserted as whole lines. Add blank lines yourself where a new paragraph needs them. If a block ID stands on its own line below the block, `insert_after` goes below that line and `delete` removes it too.

Edits apply in order, each on the result of the previous ones. If one fails, nothing changes. `base_hash` is always required, and the note must already exist. In a CRLF note, line endings are ignored when matching, and new text uses CRLF.

The result has the new `hash` and `changed`, the line ranges that changed (`[{startLine, endLine}]`). For deleted text, the range is the line now at that place.

`batch_write` accepts the same edits as the operation `{op: "edit", path, base_hash, edits}`. A batch can have up to 500 operations, and each edit counts as one.

## REST API

### Authentication

- The web app uses the cookie from `POST /api/auth/login` (HttpOnly, SameSite=Strict).
- Agents and app devices send `Authorization: Bearer <token>`.
- Every mutating request must be `Content-Type: application/json`. File uploads send raw bytes with the header `x-keyring-upload: 1` instead.
- CORS responses are sent only for requests with an `Authorization` header, device registration and `/api/health`.

`GET /llms.txt` needs no authentication. It returns a short static guide for LLM agents in Markdown: how to connect, the permission levels, the main tasks and the `baseHash` conflict rule. It contains nothing from your vault or config. Links are absolute when `PUBLIC_URL` is set, relative otherwise. The root address (`/`) points to it, and returns the guide itself when a request prefers `text/markdown` or `text/plain` over `text/html`.

### Endpoints

The addresses in this table are under `/api/v1/orgs/default/`. For example, `files/content` is `/api/v1/orgs/default/files/content`. Only the organization `default` exists for now, and any other name returns 404.

- A list comes as `{data: [...], nextCursor}`. `nextCursor` is `null` when there is nothing more.
- Errors are described in [Errors](#errors).
- The addresses in the last column still work and answer as before, with a `Deprecation` header. They will be removed in 1.0.0, so use the new ones in new scripts.
- Until 1.0.0 this API is a preview: addresses and responses can still change.

#### Notes and everything in an organization

| Method | Address | Body / query | Description | Up to 0.15.1 |
| --- | --- | --- | --- | --- |
| GET | `principals/current` |  | Name and permission table. An issued token also gets `issuedBy` | `/api/whoami` |
| GET | `agent-tokens` |  | Your issued tokens → `data[{name, rules, createdAt, lastUsed}]`. Agent tokens only | `/api/tokens` |
| POST | `agent-tokens` | `{name, rules}` | Issue a token `<your name>-<name>` (needs `issue`) → `{name, token, mcp: {url, headers}}`, shown once. Agent tokens only: the owner gets 403 `issue_agent_only`. See [Issued tokens](#issued-tokens) | `/api/tokens` |
| POST | `agent-tokens/:name/rotate` |  | Reissue one of your issued tokens → `{name, token, mcp}`. The old token stops working immediately. 404 for a name you did not issue | `/api/tokens/:name/rotate` |
| DELETE | `agent-tokens/:name` |  | Delete one of your issued tokens. 404 for a name you did not issue | `/api/tokens/:name` |
| GET | `nodes/tree` · `documents` | `?folder=` | Tree / flat list | `/api/tree` · `/api/documents` |
| GET | `nodes` | `?path=` | A node's children. Empty path lists the workspaces | `/api/children` |
| GET | `files/content` | `?path=` | Note content and `hash` (sha256) | `/api/file` |
| GET | `files/outline` | `?path=` | Note outline | `/api/outline` |
| GET | `files/section` | `?path=&heading=` or `&start=&end=` | Read a section | `/api/section` |
| GET | `documents/frontmatter` | `?folder=&fields=a,b` | Frontmatter list | `/api/frontmatter` |
| GET | `documents/properties` |  | Property names, types, note counts and frequent values across visible notes | `/api/properties` |
| GET | `documents/search` | `?q=&folder=&tag=&lines=&limit=` | Search. Repeat `tag` to require several tags. `lines` adds up to that many matching lines per note (a whole number, at most 50) | `/api/search` |
| GET | `documents/semantic-search` · `documents/semantic-search/status` | `?q=&folder=&limit=` | Semantic search / status | `/api/semantic` · `/api/semantic/status` |
| GET | `documents/tags` | `?folder=` | Tags and note counts, within a folder or node | `/api/tags` |
| GET | `documents/backlinks` | `?path=` | Backlinks. For an attachment, the notes that link to or embed it: wikilinks, embeds, relative Markdown links and images, and `sources` | `/api/backlinks` |
| GET | `documents/mentions` | `?path=` | Unlinked mentions, visible notes only | `/api/mentions` |
| GET | `documents/sources` | `?path=` | Sources, citations, backlinks | `/api/sources` |
| GET | `documents/graph` | `?folder=` | Graph (nodes and links) | `/api/graph` |
| GET | `documents/lint` | `?folder=&staleDays=` | Structure check | `/api/lint` |
| POST | `widget-queries` | `{source}` | Run widget YAML | `/api/widget` |
| POST | `tasks` | `{path, line, done, baseHash}` | Toggle a task | `/api/task` |
| PUT | `files/content` | `{path, content, baseHash, coalesce?}` | Write. `baseHash: null` for a new note. With `coalesce: true` (web autosave, owner only), consecutive saves of the same note are grouped into one commit for 10 minutes | `/api/file` |
| POST | `files/append` | `{path, content, baseHash?}` | Append to the end | `/api/append` |
| POST | `files/edit` | `{path, baseHash, edits: [...]}` | Edit part of a note, as in [Edit part of a note](#edit-part-of-a-note). An edit is `{oldText, newText}` or `{heading, action, content?}`. Needs `write`. 404 if the note is missing → the note, `changed[{startLine, endLine}]` | `/api/edit` |
| DELETE | `files/content` | `{path, baseHash}` | Delete, attachments included. For attachments `baseHash` is the sha256 of the bytes | `/api/file` |
| POST | `files/move` | `{from, to, baseHash, updateLinks?}` | Move or rename a note or attachment. Links update by default → `linksUpdated` (updated notes), `linkCount`, `linksLeft` (see [Links left behind](#links-left-behind)) | `/api/move` |
| POST | `files/move` | `{from, to, node: true, updateLinks?}` | Move or rename a node: `A.md` and everything in `A/` in one commit → `moved[[from, to]]`, `linksUpdated`, `linkCount`, `linksLeft` | `/api/move` |
| POST | `nodes/delete` | `{path, files[{path, baseHash}]}` | Delete a node with its children in one commit. 409 if the files differ from the list and hashes the client saw | `/api/node/delete` |
| GET | `nodes/zip` | `?path=` | Download a node as a ZIP file: the note, everything under it, and the attachments its notes link to or embed elsewhere in the vault. Entry names are vault paths. Only what you can read is included. 404 for a node you can't see | `/api/node/zip` |
| POST | `files/batch` | `{message?, operations: [{op, ...}], updateLinks?}` | Batch write. `op` is `write`, `edit` (`edits` as in `files/edit`), `append`, `delete`, `move` or `put` (`data` in base64; with `baseHash` it replaces an existing attachment). Chained moves (A→B→C) in one batch are combined for link updates. `files` lists only files that changed | `/api/batch` |
| POST | `attachments` | `?path=` file bytes, header `x-keyring-upload: 1` | Create a new attachment, up to 50 MB. 409 if it exists | `/api/attachment` |
| PUT | `attachments` | `?path=&baseHash=` file bytes, header `x-keyring-upload: 1` | Replace an attachment's bytes at the same path, so links keep working. `baseHash` is the sha256 of the current bytes: 409 with `currentHash` if it changed, 404 if the file is missing. Needs `write`. The old bytes stay in history → `path`, `hash` | `/api/attachment` |
| GET | `files/raw` | `?path=` | Raw attachment file | `/api/raw` |
| GET | `revisions` | `?path=` | A note's commits, with authors. `path` is one literal path, not a pattern | `/api/history` |
| GET | `revisions/content` | `?path=&rev=` | Content at a revision. `content` is `null` when the path is not a file at that revision, or when `rev` is not a commit in the current history | `/api/revision` |
| GET | `revisions/previous` | `?path=&rev=` | Content right before `rev` changed the note → `path`, `content`. `path` is the earlier path when `rev` renamed the note. `content` is `null` for the first version, or when the earlier path is hidden from you. A `rev` that is not in the note's history returns 404 `rev_missing`. Autosave can merge a version into a newer one | `/api/revision/previous` |
| POST | `revisions/rollback` | `{path, rev, baseHash}` | Roll back to a past revision, as a new commit | `/api/rollback` |
| GET | `trash-items` | `?folder=&cursor=` | Trash, owner only: deletes newest first → `items[{id, date, author, node, notes, attachments, lost}]`, `next` (the last commit read; pass it as `cursor` for older deletes, `null` when done). Moves made on the server and paths in use are left out | `/api/trash` |
| GET | `trash-items/preview` | `?id=&path=` | A deleted note's content just before the delete. Owner only | `/api/trash/preview` |
| GET | `trash-items/raw` | `?id=&path=` | A deleted attachment's bytes just before the delete, with the same headers as `files/raw`. Owner only | `/api/trash/raw` |
| POST | `trash-items/restore` | `{id, paths?}` | Restore one delete in one commit. A taken path gets ` 2` instead of being overwritten → `restored[[from, to]]`, `lost` (attachments that could not be restored). Owner only | `/api/trash/restore` |
| GET | `attachments/unused` | `?folder=` | Attachments nothing uses, largest first, without those under a locked note, owner only → `checkedAt`, `folder`, `items[{path, size, mtime, restorable}]`, `unreadable[{path, reason, code?}]` (files that could not be read, `reason` is `permission`, `trash` or `failed`; if there are any, `items` is empty). `folder` limits what is listed, not where uses are looked for | `/api/unused-attachments` |
| POST | `attachments/unused/delete` | `{files: [{path, size, mtime, restorable}]}` | Check the listed items again and move the ones still unused to the trash, up to 500 per commit → `deleted`, `kept` (now in use, locked, changed or could not be deleted). Owner only | `/api/unused-attachments/delete` |
| GET · POST | `topics` | `{name}` | List topics / create a wiki topic (owner) | `/api/topics` |
| POST | `ingestions` | `{kind: url\|html\|text, topic, ...}` | Collect a source | `/api/ingest` |
| POST | `ingestions/file` | `?topic=&name=` file bytes, header `x-keyring-upload: 1` | Collect an uploaded file | `/api/ingest/file` |
| GET · PUT | `proposals/settings` | `{reviewPaths}` | Review target folders (owner) | `/api/review/settings` |
| GET | `proposals` · `proposals/:id` | `?status=pending` | Proposal list / details (owner). For a waiting proposal, the details hold the changes recalculated against the current notes (`preview`) and their marks (`seen`). If it can't be applied now, they hold the reason (`blocked`) and the changes as proposed | `/api/review` · `/api/review/:id` |
| POST | `proposals/:id/approve` · `proposals/:id/reject` | `{seen?}` · `{reason?}` | Approve / reject (owner). Approval checks the agent's current permission again. If you send the `seen` from the details and the notes or the set of changed files differ by then, the answer is 409 `proposal_changed` and nothing is written. Sending it is recommended. Without it, an append or a link update can land on a note that changed after you read the proposal | `/api/review/:id/approve` · `/api/review/:id/reject` |
| POST | `device-approvals` | `{challenge}` | An app asks a person for approval → `{id, code, expiresAt}`. `challenge` is the SHA-256 (hex) of a secret the app keeps in memory only. Device tokens only. A device has one waiting request at a time, and it ends after 10 minutes | |
| GET | `device-approvals/:id` | | The app checks its request → `{state, expiresAt}`. `state` is `pending`, `approved` or `denied`. Device tokens only | |
| POST | `device-approvals/:id/cancel` | `{secret}` | Withdraw a waiting request. Device tokens only | |
| GET | `device-approvals` | | Waiting requests → `[{id, device, code, expiresAt}]`. Browser sign-in only | |
| POST | `device-approvals/:id/approve` · `device-approvals/:id/deny` | `{}` | Allow or deny. Browser sign-in only. Once allowed, the app can share for 12 hours by sending the secret in the `x-keyring-approval` header | |
| GET | `shares` | | [Shared notes](how-to/share-notes.md) → `[{id, path, title, address, url, pinned, pinnedAt, access, expiresAt, expired, paused, notes, differs, added, exists, createdAt}]`. `address` starts with `/s/`; `url` is the full address, or `null` without `PUBLIC_URL`. Agent tokens get 403 on every `shares` endpoint. Device tokens can list, preview and stop; creating, changing or re-pinning also needs approval (`device-approvals`) | |
| GET | `shares/preview` | `?path=` | What sharing this note would show: `notes[{path, title, depth, broken, files, links, hiddenLinks, hiddenEmbeds, external, widgets}]`, `agents`, `share` | |
| POST | `shares` | `{path, notes, pinned, access, password?, days?}` | Share a note. `notes` lists the sub-notes to include, `access` is `link` or `password`, and `days` is `1`, `7`, `30`, or `null` (until you stop) | |
| PUT | `shares/:id` | same as `POST shares` | Change a share, and reopen a paused one. Omit `password` or `days` to keep the current value. Pinned content stays unless you add notes | |
| POST | `shares/:id/pin` | same as `POST shares` | Pin the current content at the same address | |
| POST | `shares/:id/stop` · `shares/stop-all` | `{}` | Stop sharing. The address never opens again | |
| GET | `sync-manifests/current` |  | File list for sync, `{files: [{path, hash, size}]}`. Owner and devices. Leaves out the server-generated wiki index and log | `/api/sync/manifest` |
| GET | `events` |  | Change feed as Server-Sent Events. `hello` (`{rev}`, the current commit) when connected, `change` (`{revs, paths, all?}`) after commits, `ping` every 25 seconds. With `all: true` the paths are left out, because there were too many or they are not known. Changes that follow each other are sent together. A session can hold four connections. When a fifth opens, the oldest receives `full` and is closed, and it should not reconnect by itself. The connection also closes when the session ends, the password changes or the device is removed. Owner and devices. Agents get 403 `events_owner_only` | `/api/events` |
| POST | `files/states` | `{paths}` (up to 500) | The current hash of each note or attachment → `data[{path, hash, movedTo?, locked?}]`. `hash: null` means the file is gone. `movedTo` is its new path if it was moved through Keyring Notes. `locked` is the note that holds the lock: this one or one above it. Owner and devices | `/api/file/state` |
| GET | `plugins` · `/plugins/<name>.js` |  | Widget plugin list / module (owner login) | `/api/plugins` |
| GET | `packages/index` | `?repo=` | A marketplace repository's `index.json`, downloaded and checked by the server → `{repo, index, ignored, error?}`. Cached for 5 minutes, failures for 30 seconds. With `&fresh=1` the server skips that cache, but downloads each repository at most once per 10 seconds. Owner and devices | `/api/market/index` |
| POST | `packages/ensure` | `{id, entry: {version, repo, sha256}, sizes?}` | Make the server download one package version into its cache and check every file's sha256 → `{ok: true}`. It does not change the lock. Owner and devices | `/api/market/ensure` |
| GET | `packages/file` | `?id=&version=&path=&sha256=` | A cached package file, only when `sha256` matches. Sent as `application/octet-stream` with `content-disposition: attachment` and a sandbox CSP, so the browser never runs it. Owner and devices | `/api/market/file` |
| GET | `packages/status` |  | Cache state per locked package → `{<id>: {state: ready\|fetching\|error, version, error?}}`. Entries the server cannot read show as `error` with `market_lock_invalid`. A cached file whose bytes no longer match turns its package to `error` until the server downloads it again. Owner and devices | `/api/market/status` |
| GET · PUT | `vault-settings/language` | `{language, agentLanguage}` | Server language and the language of text sent to agents | `/api/admin/language` |
| GET · POST | `agents` | `{name}` | List agents / create one and issue its token | `/api/admin/agents` |
| POST | `agents/:name/rotate` |  | Reissue an agent token | `/api/admin/agents/:name/rotate` |
| PUT | `agents/:name/rules` | `{rules}` | Replace an agent's permission table | `/api/admin/agents/:name/rules` |
| DELETE | `agents/:name` |  | Delete an agent and the tokens it issued → `removed` | `/api/admin/agents/:name` |
| GET | `automations` |  | Webhooks, scheduled jobs and recent deliveries | `/api/admin/automation` |
| PUT | `automations/webhooks` | `{webhooks}` | Replace the webhooks. New secrets are returned once in `newSecrets` | `/api/admin/automation/webhooks` |
| PUT | `automations/jobs` | `{jobs}` | Replace the scheduled jobs | `/api/admin/automation/jobs` |
| POST | `automations/webhooks/:id/test` |  | Send a test event | `/api/admin/automation/webhooks/:id/test` |
| POST | `automations/jobs/:id/run` |  | Run a job now | `/api/admin/automation/jobs/:id/run` |
| GET · POST | `backups` | `{includeConfig?}` | List backups / make one | `/api/admin/backups` |
| GET · PUT | `backups/settings` | backup settings | Automatic backup settings | `/api/admin/backups/settings` |
| POST | `backups/upload` | file bytes, header `x-keyring-upload: 1` | Upload a backup file | `/api/admin/backups/upload` |
| GET · DELETE | `backups/:name` |  | Download / delete a backup | `/api/admin/backups/:name` |
| POST | `backups/:name/restore` | `{restoreConfig?}` | Restore a backup | `/api/admin/backups/:name/restore` |
| POST | `backups/:name/push` |  | Upload a backup to S3 | `/api/admin/backups/:name/push` |
| GET | `backups/remote` |  | Backups in S3 | `/api/admin/backups/remote` |
| POST | `backups/remote/:name/fetch` |  | Download a backup from S3 | `/api/admin/backups/remote/:name/fetch` |

#### Login and server

These are not part of an organization. Their addresses stay as they are.

| Method | Address | Body / query | Description |
| --- | --- | --- | --- |
| GET | `/api/health` | | Health check (no authentication). `/health` answers the same question, and `/ready` also checks the database, the vault and the index (503 if one fails) |
| GET | `/api/auth/status` | | Login status |
| POST | `/api/auth/setup` | `{code, password}` | First-time setup, only while no password is set. The setup code is in the server log |
| POST | `/api/auth/login` · `/api/auth/logout` | `{password}` | Owner login / logout |
| POST | `/api/auth/passkey/options` · `/api/auth/passkey/login` | `{}` · `{id, response}` | Passkey login: get a challenge, then send the signature. Success sets the login cookie |
| POST | `/api/auth/device` | `{password, name}` | Register an app device → `{id, name, token}`. The token is shown once |
| GET·POST·DELETE | `/api/admin/passkeys` · `/api/admin/passkeys/options` · `/api/admin/passkeys/:id` | | List, register (`{id, response, name}`) and delete passkeys. Owner web login only |
| * | `/api/admin/…` | | Server and login settings, owner web login only: `status`, `update`, `devices` (and `DELETE devices/:id`), `password` |

### Links left behind

`linksLeft` lists the notes you can read that still link to the old name after a move. A link is left when:

- The new name can't be written there safely, for example a name with `|` or `%%`, or special characters in a locked note.
- You can't write the note.

Some links are not updated and not listed: `[[note\|alias]]` in a table, wikilinks to names with brackets such as `[[[Done] Plan]]`, reference definitions (`[ref]: note.md`), Markdown links with a title in parentheses or with brackets in their text, and wikilinks in properties other than `sources`. The structure check (`documents/lint`) doesn't report these reliably either, so check them yourself after a move.

### Errors

| Status | Meaning |
| --- | --- |
| `401` | Not authenticated |
| `403` | Forbidden |
| `404` | Not found, hidden paths included |
| `409` | Conflict. The body includes `currentHash` |
| `421` | The request's host name is not accepted (see `PUBLIC_URL` and `KEYRING_ALLOWED_HOSTS`) |

The body is `application/problem+json` ([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457)): `{type, title, status, code, reason, params, userMessage, requestId}`.

- `code` is the kind of error: `bad_request`, `unauthenticated`, `permission_denied`, `not_found`, `conflict` or `internal_error`.
- `reason` is the exact cause, the same in every language, with its values in `params`.
- `userMessage` is the text in the server language.
- `requestId` is also in the server log for a `500`.

Login addresses and the addresses up to 0.15.1 answer `{error, code, params, message}` instead, where `code` is what `reason` is here. A `421` response is plain text.

A write to a [locked note](how-to/organize-notes.md#lock-a-note) returns `403` with one of these reasons. The error names only the path you asked for, not the note that holds the lock.

| `reason` | Meaning |
| --- | --- |
| `locked` | The note or file is locked, or the node you move or delete contains a locked note. This also applies to the owner, except for a write that only changes `locked` |
| `lock_person_only` | An agent's write would add, change or remove the `locked` field |

Writes made by device sync are not refused, because the device already checked the lock.

## Widget syntax

A widget is a fenced code block with the language `widget` and YAML inside.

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

| Item | Description |
| --- | --- |
| Fields | Frontmatter keys, plus the built-in fields `path`, `title` (frontmatter `title`, then the first `#` heading, then the file name), `folder`, `name`, `tags`, `modified` |
| Conditions | `=` `!=` `>` `>=` `<` `<=` `contains` `!contains`, `field` (has a value), `!field` (no value). The value `today` is today's date (`YYYY-MM-DD`) |
| `group` | `group: status` groups `query`, `table` and `cards` by that field |
| `tasks` | `status: open` (default), `done` or `all` |
| `chart` | `chart: bar` (default) or `line`, `x: <field to group by>`, `y: <numeric field>`, `agg: sum` (default when `y` is set), `count` or `avg`. Or give data directly with `data: [{label, value}]` |
| `cards` | One card per note: title, summary and the `show` fields |
| `kanban` | The values of `group` (default `status`) are the columns. `lanes: [To do, Doing, Done]` sets the column order |
| `plugin` | `plugin: <name>` with the same `from`, `where`, `show` and `sort`. `options:` is passed to the plugin as is. See [examples/plugins](../../../examples/plugins/README.md) |

Widgets go through the permission layer, so an agent running the same query (MCP `query`) sees only notes it can read.

### keyring-widget blocks

A note widget is a fenced code block with the language `keyring-widget` and one JSON object inside. The JSON must be strict: no comments, no trailing commas, and quoted keys.

````markdown
```keyring-widget
{"widget": "keyring/dday@1", "display": "inline", "state": {"targetDate": "2026-12-25", "label": "Christmas"}}
```
````

| Key | Description |
| --- | --- |
| `widget` | `<id>@<version>`, such as `keyring/dday@1`. The version is the version of the state format |
| `display` | `block` (full width) or `inline` (as wide as its content). Defaults to the widget's own setting |
| `editable` | `false` keeps the widget from changing the block. Defaults to `true` |
| `state` | The widget's state. Each widget defines its fields. When missing, the widget starts from its default state |

When the app rewrites a block, it writes the keys in the order `widget`, `display`, `editable`, `state`, and keeps other keys after them. The whole block stays on one line if it fits in 80 characters. Otherwise each key goes on its own line with two-space indentation, and `state` is expanded too. A block you wrote by hand keeps its layout until the app rewrites it.

If the block's version is newer than the widget, the source is shown with "This widget needs a newer version". An older version is upgraded when shown, and the file is updated the next time you apply a change.

A widget that keeps its data in a file, such as the Excalidraw sketch, has only `state.file` in its state. The value is the file's path from the vault root, such as `"Work/_attachments/sketch-3f9a.excalidraw.json"`. The path must end with the widget's extension and already be in normal form. That means no `..`, no leading `/`, no hidden folders, no empty parts and no backslashes. Otherwise the widget shows "The widget's data file path is invalid" and doesn't read or write any file. The path counts as an attachment link: moving or renaming the file updates it, and the file's delete dialog lists the note.

## Webhook events

Webhooks POST JSON `{event, id, time, data}` with the header `X-Keyring-Signature: sha256=<HMAC-SHA256(secret, body)>`.

| Event | When | `data` |
| --- | --- | --- |
| `raw.added` | Right after a new source lands in a wiki topic's `raw/` (collection, agent write or approval) | `topic, path, rev, author, message` |
| `doc.changed` | Once a note has been quiet for 90 seconds after its last save. The commits up to then are sent as one batch. A note created then edited is `A`. A note created then deleted is not sent. Pending events are sent when the server shuts down | `rev, author, message` (last commit), `commits` (number of batched commits), `files[{status, path}]` |
| `proposal.created` | New proposal in the review queue | `id, agent, message, topic, files` |
| `schedule` | A scheduled job runs | `job, topic, instructions, lint?{counts, issues, total}` |
| `ping` | The test button in Settings → **Automation** | `message` |

Responses `5xx` and `429`, and connection failures, are retried after 1, 5 and 25 seconds. Scheduled jobs use cron syntax (`minute hour day month weekday`) in the server time zone.

## Markdown syntax

Keyring Notes reads the same syntax as Obsidian.

| Syntax | Example |
| --- | --- |
| Wikilink | `[[Note]]`, `[[Folder/Note]]`, `[[Note#Heading\|alias]]` |
| Embed | `![[image.png\|300]]`, `![[Note]]`, `![[Note#Heading]]`, `![[Note#^block]]` (note embeds go up to 3 levels deep) |
| Block ID | ` ^id` at the end of a paragraph or list item (`^id` alone on the next line for tables), linked as `[[Note#^id]]` |
| Daily link | `[[2026-10-07]]` points to that day's daily note. A note with exactly that name takes precedence |
| Callout | `> [!note] Title`. Types include note, tip, warning, danger, question, example and quote. `[!tip]-` starts folded, `[!tip]+` expanded |
| Highlight | `==text==` |
| Footnote | `text[^1]` … `[^1]: content` |
| Math | `$E=mc^2$`, `$$ … $$` (KaTeX). A `$` followed by a space, as in `$5 and $6`, is not math |
| Diagram | A fenced code block with the language `mermaid` |
| Table of contents | `[TOC]` alone in its paragraph, in upper or lower case. Not inside quotes, lists or code. Only the first 10 in a note are drawn |
| Comment | `%%…%%`, across lines too. Links, tags and tasks inside are not indexed |
| Task | `- [ ] task`, `- [x] done` |
| Relative link | `[x](Folder/Note.md#Heading)` opens the note |

## Template variables

| Variable | Value |
| --- | --- |
| `{{title}}` | Note title |
| `{{date}}` | Today's date |
| `{{time}}` | Current time |
| `{{date:<format>}}` | Today's date in a format, for example `{{date:MMMM D, YYYY dddd}}` |
| `{{yesterday}}` · `{{tomorrow}}` | The day before / after |

## Daily note format tokens

`YYYY YY M MM MMMM D DD W WW GGGG ddd dddd H HH m mm s ss [text]`

- `MMMM` is the month name, `ddd` and `dddd` are the short and long weekday names. They follow the vault language.
- `W` and `WW` are the week number, and `GGGG` is the week-based year.
- `[text]` is literal text, and `/` makes a subfolder.

## Keyboard shortcuts

Press `Ctrl/Cmd+/` to see the full list, and change shortcuts in Settings → **Shortcuts**. In the web app, keys the browser reserves use `Alt` instead. The desktop app uses the original keys.

| Action | Shortcut |
| --- | --- |
| New note | `Alt+N` (desktop app: `Ctrl/Cmd+N`) |
| Close tab | `Alt+W` (desktop app: `Ctrl/Cmd+W`) |
| Close window | desktop app only: `Ctrl/Cmd+Shift+W` |
| Reopen closed tab | `Alt+Shift+T` (desktop app: `Ctrl/Cmd+Shift+T`) |
| Previous / next tab | `Alt+[` / `Alt+]` (desktop app: `Ctrl+Shift+Tab` / `Ctrl+Tab`) |
| Nth tab | `Alt+1` … `Alt+9` (desktop app: `Ctrl/Cmd+1` … `Ctrl/Cmd+9`) |
| Nth workspace / all workspaces | macOS: `Ctrl+1` … `Ctrl+9` / `Ctrl+0`. Windows and Linux: `Alt+Shift+1` … `Alt+Shift+9` / `Alt+Shift+0`. Workspaces follow the switcher's order, from the 10th on there is no key |
| Quick open | `Ctrl/Cmd+O` |
| Command palette | `Ctrl/Cmd+P` |
| Search | `Ctrl/Cmd+Shift+F` |
| Find in note | `Ctrl/Cmd+F`. Next / previous match: Enter / Shift+Enter or `Ctrl/Cmd+G` / `Ctrl/Cmd+Shift+G`. Replace: `Ctrl/Cmd+Alt+F` |
| Save now | `Ctrl/Cmd+S` |
| Edit ↔ preview | `Ctrl/Cmd+E` |
| Back / forward | `Ctrl/Cmd+Alt+←` / `Ctrl/Cmd+Alt+→` |
| Left / right panel | `Ctrl/Cmd+Shift+E` / `Ctrl/Cmd+Alt+B` |
| Focus mode | `Ctrl/Cmd+.`. Esc also leaves it |
| Today's note | `Ctrl/Cmd+Shift+D` |
| Settings | `Ctrl/Cmd+,` |
| Rename | F2 |
| Move note up / down (custom order) | `Alt+Shift+↑` / `Alt+Shift+↓` |
| Split right / down | `Ctrl/Cmd+\` / `Ctrl/Cmd+Shift+\` |
| Focus neighbouring pane / next pane | `Ctrl/Cmd+Alt+Shift+arrow` / `Ctrl/Cmd+Shift+,` |
| Move tab to neighbouring pane / next pane | `Cmd+Ctrl+arrow` (macOS) / `Ctrl/Cmd+Shift+.` |
| Fold / unfold here | `Ctrl+Shift+[` / `Ctrl+Shift+]` (macOS: `Cmd+Alt+[` / `Cmd+Alt+]`) |
| Fold / unfold all | `Ctrl+Alt+[` / `Ctrl+Alt+]` |
| Bold, italic, link, highlight | `Ctrl/Cmd+B`, `Ctrl/Cmd+I`, `Ctrl/Cmd+K`, `Ctrl/Cmd+Shift+H` |
| Toggle task | `Ctrl/Cmd+Enter` |
| Table cell: next / previous cell, cell below, line break | `Tab` / `Shift+Tab`, `Enter`, `Shift+Enter` (see [Edit tables](how-to/edit-notes.md#edit-tables)) |

Shortcuts are ignored while an input method (IME) is composing text.

## Shared settings file

`keyring-settings.md` at the top of the vault holds the settings every device shares, in its frontmatter. The Settings screen creates and edits it.

```yaml
---
vault:
  language: en            # vault language (text saved into the vault: Untitled, conflict copies, default folders, wiki index/log/SCHEMA, commit messages)
  linkFormat: shortest    # shortest | full
  workspaceOrder: [Work, Personal]
workspaces:
  Work:
    daily: { enabled: true, folder: Daily, format: "GGGG/[W]WW/YYYY-MM-DD", template: Templates/Daily.md, weekStart: monday, icon: "📅" }
    templateFolder: Templates
    attachmentFolder: _attachments
  Personal:
    daily: { enabled: false }
ui:
  theme: dark
  language: en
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

`marketplace` holds the marketplace repositories and the lock:

- `repos` is in priority order. When it is missing, the official repository is used. An empty list means no repositories.
- `packages` is the lock: every device and the server use exactly this version and these files. The server downloads what the lock lists, even when you edit the file by hand or the change arrives through sync. It removes what the lock no longer lists after 24 hours.
- An entry stays tied to its `repo`, even when that repository is no longer in `repos`.
- An entry with a bad id, version, address, file name or checksum is skipped. Nothing is downloaded, written or deleted for it, and `GET /api/market/status` shows it as `market_lock_invalid`. Other entries keep working.
- When two devices change the same entry, the higher version wins as a whole entry. When one device removes it and another updates it, the update wins.

## Backup file format

A backup is one file, `keyring-<timestamp>-<auto|manual|pre-restore>.tar.gz`, containing:

- `manifest.json`
- `vault.bundle`: `git bundle --all`, every note and attachment with full history
- `config.json` (optional): password and token hashes, permission tables

The search index and the wiki index and log are not included, because the server rebuilds them.

## Storage layout

| Path | Contents |
| --- | --- |
| `vault/**.md` | The source of truth: plain Markdown with YAML frontmatter. Top-level folders and notes are workspaces. Node `A` is the note `A.md` plus the folder `A/`, for example `Work.md`, `Work/Project.md`, `Work/Project/Meeting.md`, `Work/_attachments/diagram.png`. The app doesn't open a workspace's own note (`Work.md`); it marks the workspace and holds its icon |
| `vault/keyring-settings.md` | Settings shared by all devices (see [Shared settings file](#shared-settings-file)) |
| `vault/.history/` | The Git repository (`--git-dir`). The work tree is the vault itself, so no `.git` shows up in other editors |
| `vault/.keyring/index.db` | SQLite index: body full-text search (FTS5 trigram), tags, links, tasks, frontmatter. Not tracked by Git |
| `vault/.keyring/tmp/` | New note text while it is being written. The server then swaps it in, so a reader never gets a half-written note. Cleared at startup. Not tracked by Git. Because the file is replaced, its hard links, Finder tags, ACLs, and creation date are not kept |
| `vault/.keyring-app/` | Desktop and mobile app metadata: change journal (`journal.jsonl`), content snapshots (`objects/`) and sync baseline (`sync.json`, `sync.next.json`) |
| `config/keyring.json` | File mode 0600. Passwords as scrypt hashes, tokens as sha256 hashes, passkeys as public keys only |
| `packages/@<scope>/<name>/<version>/` | Downloaded marketplace packages, checked against the lock's sha256 (`KEYRING_PACKAGES_DIR`). A cache: delete it and the server downloads the locked packages again |
| `shares/` | Created when you first share a note. The key that makes shared addresses (`key`), the hashes of closed addresses (`closed`), the last commit sharing has seen (`seen`), and pinned content (`blobs/`). Not in backups. The list of shares is in PostgreSQL and includes note paths |

Folders whose names start with a dot (`.obsidian`, `.trash`, `.history`) are hidden from the tree and cannot be reached through the API.

## Next steps

- [Connect agents](how-to/connect-agents.md)
- [Configuration](configuration.md)

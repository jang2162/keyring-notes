# Connect agents

This guide issues a token for an agent, limits what it can see and change, and connects it over MCP or REST.

It is for people who let AI agents read or write their notes.

## Issue a token

In the browser, go to Settings → **Agents & permissions** and click **New agent**.

1. Type a name. The agent's changes carry it in the version history.
2. Choose a folder and what the agent may do there. Add more folders if you need them. The agent can't see folders you don't choose.
3. Decide for each folder whether its changes wait for your approval. [Review agent changes](review-agent-changes.md) explains what happens then.
4. Click **Create**. The token and an MCP config example are shown once.

Approval is set for the folder, not for one agent. So it is on at first when no other agent can write there. When another agent can already write in that folder, above it or below it, approval starts off and the window names that agent. If you turn it on, that agent's changes wait for approval too.

Or use the CLI:

```bash
pnpm keyring agent add wiki-work
```

With Docker, run `docker compose exec keyring keyring agent add wiki-work`. The token is shown only now. If you lose it, reissue it with `agent rotate`; the old token stops working immediately.

## Grant permissions

To change what an agent may do, click **Edit permissions** on its card. There you can also hide a folder inside one the agent can see, and let the agent issue tokens.

An agent created with the CLI sees nothing at first. Grant a level per folder or note:

```bash
pnpm keyring agent grant wiki-work Work/raw append
pnpm keyring agent grant wiki-work Work/wiki delete
pnpm keyring agent grant wiki-work Work/SCHEMA.md read
pnpm keyring agent list
```

The levels, from least to most, are `hidden`, `read`, `append`, `write`, `delete` and `issue`. The most specific rule wins, and paths without a rule are hidden. The full rules, including how node rules and history masking work, are in [Reference](../reference.md#permissions).

Changes to permissions apply from the next request. No restart is needed.

## Let an agent issue tokens

An agent with `issue` on a folder can create tokens for other agents under that folder, so it can hand work to them without you. Grant it the level:

```bash
pnpm keyring agent grant lead Work issue
```

In the admin console, pick **Write, delete & issue** for the rule.

The agent then calls MCP `issue_token` (or REST `POST /api/v1/orgs/default/agent-tokens`) with a name and rules:

```json
{ "name": "drafts", "rules": { "Work/Drafts": "write" } }
```

This creates the agent `lead-drafts` and returns its token and an MCP config once. The limits:

- Rule paths must be under a path where the issuer has `issue`.
- Levels must be `delete` or lower, and no higher than the issuer's own level on that path.
- An issued token cannot have `issue` itself.
- An existing agent with the same name is never replaced.

The issued token stays tied to its issuer:

- Its real permission is capped on every request by the issuer's current permission (at most `delete`). If you narrow the issuer, its issued tokens narrow too.
- If you delete the issuer, its issued tokens are deleted with it. The admin console lists them in the confirmation before you delete. `agent remove` prints their names after the delete.
- `whoami` for an issued token shows its own rules and `issuedBy`. Its real permission is narrowed again by the issuer's current permission.

The issuer can list (`list_issued_tokens`), reissue (`rotate_issued_token`) and delete (`revoke_issued_token`) only the tokens it issued. It cannot change their rules. You can see and delete issued tokens in **Agents & permissions**, where they are grouped under their issuer, and with `agent list` and `agent remove`. The full rules are in [Reference](../reference.md#issued-tokens).

## Connect over MCP

Configure your MCP client with:

- URL: `http://127.0.0.1:8787/mcp` (use your server's address)
- Header: `Authorization: Bearer <YOUR_AGENT_TOKEN>`

The transport is Streamable HTTP (stateless, JSON responses). Tool descriptions and errors follow the server's **Agent language** setting.

The tool list is in [Reference](../reference.md#mcp-tools). Agents can also read `GET /llms.txt`, a short public guide to connecting and the main rules.

## Rules your agent must follow

- **Pass the last hash when writing.** Send the `hash` from the last read as `base_hash` (`null` for a new note). If the note changed since, the write returns `conflict` with `current_hash`, and nothing is written. Read again, merge and retry.
- **Read long notes in parts.** Call `read_outline` first, then `read_section` for the parts you need.
- **Change long notes in parts.** `edit_document` replaces one piece of text or edits one section, so the agent does not send the whole note again. On a conflict, read only that section again and retry. See [Edit part of a note](../reference.md#edit-part-of-a-note).
- **Change related notes together.** `batch_write` applies several operations in one commit, all or nothing.
- **Expect review.** Writes into a review-target folder return `pending` until a person approves them. See [Review agent changes](review-agent-changes.md).
- **Leave locked notes alone.** You can [lock a note](organize-notes.md#lock-a-note) with everything under it. Every write there returns `forbidden` with `code` `locked`, whatever the permission. The agent can't change the `locked` field either. It should tell you instead of writing a copy elsewhere.

Commits made by an agent are recorded with the agent's name as author.

If you have the note open, the agent's change appears on your screen by itself. See [When someone else changed the note](edit-notes.md#when-someone-else-changed-the-note).

## Use the REST API instead

The same vault is available under `/api/*` with the same token in `Authorization: Bearer <token>`. Every mutating request must be `Content-Type: application/json`. The endpoints are in [Reference](../reference.md#rest-api).

## Next steps

- [Review agent changes](review-agent-changes.md)
- [Build an LLM Wiki](build-an-llm-wiki.md)

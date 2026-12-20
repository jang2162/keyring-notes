import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { withoutEdited } from "@keyring-notes/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { BackupService } from "../src/backup.js";
import { ConfigStore } from "../src/config.js";
import type { NoteIndex } from "../src/noteindex.js";
import { ReviewQueue } from "../src/review.js";
import { ScopedVault } from "../src/scoped.js";
import type { Vault } from "../src/vault.js";
import { openVault, ownerPrincipal, tempDir } from "./helpers.js";

const NOTE = "업무/계획.md";
const BODY = "# 계획\n\n## 배경\n배경 글\n\n## 할 일\n- 하나\n\n## 참고\n끝\n";

let cleanup: () => Promise<void>;
let vault: Vault;
let index: NoteIndex;
let config: ConfigStore;
let review: ReviewQueue;
let owner: ScopedVault;
let app: ReturnType<typeof createApp>;
let token = "";

beforeEach(async () => {
  const t = await tempDir("keyring-edit-");
  cleanup = t.cleanup;
  const opened = await openVault(path.join(t.dir, "vault"));
  ({ vault, index } = opened);
  config = new ConfigStore(path.join(t.dir, "config.json"));
  token = config.issueToken("editor");
  config.setRules("editor", { 업무: "write", 추가: "append", 읽기: "read", 비밀: "hidden" });
  review = new ReviewQueue(vault, config);
  owner = new ScopedVault(vault, ownerPrincipal, index, opened.wiki, review);
  app = createApp({
    ...opened,
    config,
    review,
    admin: { backups: new BackupService(vault, config, path.join(vault.root, ".keyring", "backups"), () => opened.wiki.resync()) },
  });
  for (const p of [NOTE, "추가/노트.md", "읽기/노트.md", "비밀/노트.md"]) await owner.write(p, BODY, null);
});

afterEach(async () => {
  index.close();
  await cleanup();
});

async function rest(method: string, url: string, body?: unknown) {
  const res = await app.request(url, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function call(name: string, args: Record<string, unknown>) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: async (url, init) => app.request(String(url), init as RequestInit),
    }),
  );
  const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  await client.close();
  const text = res.content[0].text;
  return { error: res.isError === true, text, data: text.startsWith("{") ? JSON.parse(text) : null };
}

const commits = async () => (await vault.git.log()).length;
const lines = (content: string, r: { startLine: number; endLine: number }) =>
  content
    .split("\n")
    .slice(r.startLine - 1, r.endLine)
    .join("\n");

describe("edit_document · /api/edit", () => {
  it("MCP: 일부만 고치고 새 해시와 바뀐 줄 범위를 준다. 본문은 돌려주지 않는다", async () => {
    const { hash } = await owner.read(NOTE);
    const r = await call("edit_document", {
      path: NOTE,
      base_hash: hash,
      edits: [
        { old_text: "배경 글", new_text: "고친 글" },
        { heading: "계획 > 할 일", action: "append", content: "- 둘\n- 셋" },
      ],
    });
    expect(r.error, r.text).toBe(false);
    const now = await owner.read(NOTE);
    expect(withoutEdited(now.content)).toBe(BODY.replace("배경 글", "고친 글").replace("- 하나\n", "- 하나\n- 둘\n- 셋\n"));
    expect(r.data).toMatchObject({ path: NOTE, hash: now.hash });
    expect(r.data).not.toHaveProperty("content");
    expect(r.data.changed.map((c: { startLine: number; endLine: number }) => lines(now.content, c))).toEqual(["고친 글", "- 둘\n- 셋"]);
    expect((await vault.git.log())[0]).toMatchObject({ author: "editor", message: vault.text().commit.modify(NOTE) });
    // 돌려준 해시로 바로 이어 고칠 수 있다
    expect((await call("edit_document", { path: NOTE, base_hash: r.data.hash, edits: [{ heading: "참고", action: "delete" }] })).error).toBe(false);
  });

  it("프런트매터가 없던 파일도 시각을 적은 뒤의 줄 번호를 준다", async () => {
    await writeFile(path.join(vault.root, NOTE), "하나\n둘\n");
    const { hash } = await owner.read(NOTE);
    const r = await rest("POST", "/api/edit", { path: NOTE, baseHash: hash, edits: [{ oldText: "둘", newText: "셋" }] });
    expect(r.status).toBe(200);
    expect(r.data.content).toMatch(/^---\nedited: .*\n---\n하나\n셋\n$/);
    expect(r.data.changed).toEqual([{ startLine: 5, endLine: 5 }]);
  });

  it("프런트매터 바로 아래 블록을 고쳐도 속성이 남는다", async () => {
    const fm = "---\ntitle: 계획\ntags: [중요]\nsources: [a]\n";
    for (const [edit, body] of [
      [{ action: "replace", content: "새 문단 ^p1" }, "새 문단 ^p1\n\n끝\n"],
      [{ action: "delete" }, "\n끝\n"],
      [{ action: "insert_before", content: "앞 글" }, "앞 글\n문단 ^p1\n\n끝\n"],
    ] as const) {
      await writeFile(path.join(vault.root, NOTE), `${fm}---\n문단 ^p1\n\n끝\n`);
      const { hash } = await owner.read(NOTE);
      const r = await rest("POST", "/api/edit", { path: NOTE, baseHash: hash, edits: [{ heading: "^p1", ...edit }] });
      expect(r.status).toBe(200);
      expect(r.data.content.replace(/^edited: .*\n/m, "")).toBe(`${fm}---\n${body}`);
    }
  });

  it("블록의 범위가 분명하지 않으면 거부하고 문서는 그대로다", async () => {
    await writeFile(path.join(vault.root, NOTE), "> [!todo] 이번 주\n> - [ ] 예약 ^x\n> - [ ] 결제\n");
    const before = await owner.read(NOTE);
    const n = await commits();
    for (const action of ["replace", "append", "insert_before", "insert_after", "delete"]) {
      const edit = { heading: "^x", action, ...(action === "delete" ? {} : { content: "새 글" }) };
      expect(await rest("POST", "/api/edit", { path: NOTE, baseHash: before.hash, edits: [edit] })).toMatchObject({
        status: 400,
        data: { code: "edit_block_unclear", params: { path: NOTE, n: 1, heading: "^x", lines: "1-3" } },
      });
      const mcp = await call("edit_document", { path: NOTE, base_hash: before.hash, edits: [edit] });
      expect(mcp.error).toBe(true);
      expect(mcp.text).toContain("old_text");
    }
    expect(await owner.read(NOTE)).toEqual(before);
    expect(await commits()).toBe(n);
  });

  it("CRLF 문서는 CRLF 그대로 남는다", async () => {
    await writeFile(path.join(vault.root, NOTE), BODY.replace(/\n/g, "\r\n"));
    const { hash } = await owner.read(NOTE);
    const r = await rest("POST", "/api/edit", { path: NOTE, baseHash: hash, edits: [{ oldText: "배경 글\n\n## 할 일", newText: "고침\n\n## 할 일" }] });
    expect(r.status).toBe(200);
    expect(r.data.content).not.toMatch(/[^\r]\n/);
    expect(withoutEdited(r.data.content)).toBe(BODY.replace("배경 글", "고침").replace(/\n/g, "\r\n"));
  });

  it("편집 하나라도 실패하면 아무것도 바뀌지 않는다", async () => {
    const before = await owner.read(NOTE);
    const n = await commits();
    const r = await rest("POST", "/api/edit", {
      path: NOTE,
      baseHash: before.hash,
      edits: [
        { oldText: "배경 글", newText: "고침" },
        { oldText: "없는 글", newText: "" },
      ],
    });
    expect(r).toMatchObject({ status: 400, data: { code: "edit_text_missing", params: { path: NOTE, n: 2 } } });
    expect(await owner.read(NOTE)).toEqual(before);
    expect(await commits()).toBe(n);
  });

  it("내용이 그대로면 커밋하지 않는다", async () => {
    const { hash } = await owner.read(NOTE);
    const n = await commits();
    const r = await rest("POST", "/api/edit", { path: NOTE, baseHash: hash, edits: [{ oldText: "배경 글", newText: "배경 글" }] });
    expect(r).toMatchObject({ status: 200, data: { hash, rev: null, changed: [] } });
    expect(await commits()).toBe(n);
  });

  it("base_hash 는 늘 필요하고, 다르면 고칠 자리가 그대로여도 conflict", async () => {
    const { hash } = await owner.read(NOTE);
    const edits = [{ oldText: "배경 글", newText: "고침" }];
    expect(await rest("POST", "/api/edit", { path: NOTE, edits })).toMatchObject({ status: 400, data: { code: "field_required" } });
    expect(await rest("POST", "/api/edit", { path: NOTE, edits, baseHash: null })).toMatchObject({ status: 400 });
    const now = await owner.append(NOTE, "딴 곳\n");
    expect(await rest("POST", "/api/edit", { path: NOTE, edits, baseHash: hash })).toMatchObject({
      status: 409,
      data: { code: "conflict_path", currentHash: now.hash },
    });
    expect((await call("edit_document", { path: NOTE, base_hash: hash, edits: [{ old_text: "배경 글", new_text: "" }] })).data).toMatchObject({
      error: "conflict",
      current_hash: now.hash,
    });
  });

  it("MCP 는 두 종류의 키를 섞은 편집과 빈 목록을 거부한다", async () => {
    const before = await owner.read(NOTE);
    for (const edits of [[], [{ old_text: "배경 글", new_text: "", heading: "배경" }], [{ heading: "배경" }], [{ old_text: "", new_text: "a" }]])
      expect((await call("edit_document", { path: NOTE, base_hash: before.hash, edits })).error).toBe(true);
    expect(await owner.read(NOTE)).toEqual(before);
  });

  it("오류 글은 후보 자리를 알린다(에이전트 언어)", async () => {
    const { hash } = await owner.read(NOTE);
    const r = await call("edit_document", { path: NOTE, base_hash: hash, edits: [{ old_text: "##", new_text: "" }] });
    const at = (await owner.read(NOTE)).content.split("\n").flatMap((l, i) => (l.startsWith("##") ? [i + 1] : []));
    expect(r.data).toMatchObject({ error: "bad_request", code: "edit_text_multiple" });
    expect(r.data.message).toContain(`Lines: ${at.join(", ")}.`);
  });
});

describe("edit 의 권한", () => {
  const edits = [{ heading: "참고", action: "append", content: "더" }];

  it("덧붙이기·읽기 권한으로는 끝에 넣는 편집도 안 된다", async () => {
    for (const [p, code] of [
      ["추가/노트.md", "forbidden_append_only"],
      ["읽기/노트.md", "forbidden_level"],
    ]) {
      const before = await owner.read(p);
      expect(await rest("POST", "/api/edit", { path: p, baseHash: before.hash, edits })).toMatchObject({ status: 403, data: { code } });
      expect(await call("batch_write", { operations: [{ op: "edit", path: p, base_hash: before.hash, edits }] })).toMatchObject({
        error: true,
        data: { error: "forbidden", code },
      });
      expect(await owner.read(p)).toEqual(before);
    }
    // 같은 토큰의 append 는 된다
    expect((await rest("POST", "/api/append", { path: "추가/노트.md", content: "더" })).status).toBe(200);
  });

  it("숨김 경로의 응답은 있는 문서든 없는 문서든 같고, 편집이 맞는지도 드러나지 않는다", async () => {
    const real = (await owner.read("비밀/노트.md")).hash;
    const answer = async (p: string, baseHash: string, e: unknown[]) => {
      const r = await rest("POST", "/api/edit", { path: p, baseHash, edits: e });
      const b = await rest("POST", "/api/batch", { operations: [{ op: "edit", path: p, baseHash, edits: e }] });
      return JSON.stringify([r, b]).replaceAll(p, "<경로>");
    };
    const missing = await answer("비밀/없음.md", real, edits);
    expect(missing).toContain('"status":403');
    expect(await answer("비밀/노트.md", real, edits)).toBe(missing);
    expect(await answer("비밀/노트.md", "0".repeat(64), edits)).toBe(missing);
    expect(await answer("비밀/노트.md", real, [{ oldText: "없는 글", newText: "" }])).toBe(missing);
    // 규칙이 없는 경로도 숨김이다
    expect(await answer("딴곳/노트.md", real, edits)).toBe(missing);
  });

  it("새 문서는 만들지 않는다", async () => {
    const r = await rest("POST", "/api/edit", { path: "업무/새.md", baseHash: "0".repeat(64), edits });
    expect(r).toMatchObject({ status: 404, data: { code: "doc_missing" } });
    await expect(owner.read("업무/새.md")).rejects.toThrow();
  });

  it("위키 SCHEMA.md 는 에이전트가 고칠 수 없다", async () => {
    const { schema } = await owner.createTopic("업무/주제");
    const { hash } = await owner.read(schema);
    expect((await rest("POST", "/api/edit", { path: schema, baseHash: hash, edits: [{ oldText: "#", newText: "" }] })).status).toBe(403);
  });
});

describe("일괄 쓰기의 edit", () => {
  it("다른 연산과 한 커밋으로, 실패하면 전체 취소. 같은 문서의 앞 연산 위에서 줄 범위를 잇는다", async () => {
    const doc = await owner.read(NOTE);
    const n = await commits();
    const ops = (last: string) => [
      { op: "write", path: "업무/새.md", content: "새 글\n", base_hash: null },
      { op: "edit", path: NOTE, base_hash: doc.hash, edits: [{ heading: "배경", action: "insert_after", content: "## 중간\n글\n\n" }] },
      { op: "append", path: NOTE, content: last },
    ];
    const bad = await call("batch_write", {
      operations: [...ops("끝 줄"), { op: "edit", path: "업무/없음.md", base_hash: doc.hash, edits: [{ old_text: "a", new_text: "" }] }],
    });
    expect(bad).toMatchObject({ error: true, data: { code: "doc_missing" } });
    expect(await commits()).toBe(n);

    const ok = await call("batch_write", { message: "함께", operations: ops("끝 줄") });
    expect(ok.error, ok.text).toBe(false);
    expect(await commits()).toBe(n + 1);
    const now = await owner.read(NOTE);
    expect(withoutEdited(now.content)).toBe(`${BODY.replace("## 할 일", "## 중간\n글\n\n## 할 일")}끝 줄`);
    const file = ok.data.files.find((f: { path: string }) => f.path === NOTE);
    expect(file.hash).toBe(now.hash);
    expect(file.changed.map((c: { startLine: number; endLine: number }) => lines(now.content, c))).toEqual(["## 중간\n글\n"]);
    expect(ok.data.files.find((f: { path: string }) => f.path === "업무/새.md")).not.toHaveProperty("changed");
  });

  it("REST 도 받는다. 편집은 하나하나 500 의 한도에 든다", async () => {
    const { hash } = await owner.read(NOTE);
    const edit = { oldText: "배경 글", newText: "배경 글" };
    expect((await rest("POST", "/api/batch", { operations: [{ op: "edit", path: NOTE, baseHash: hash, edits: Array(500).fill(edit) }] })).status).toBe(200);
    const over = await rest("POST", "/api/batch", {
      operations: [
        { op: "edit", path: NOTE, baseHash: hash, edits: Array(500).fill(edit) },
        { op: "append", path: NOTE, content: "" },
      ],
    });
    expect(over).toMatchObject({ status: 400, data: { code: "ops_too_many" } });
  });
});

describe("검토 대기열의 edit", () => {
  const edits = [{ oldText: "배경 글", newText: "고친 글" }];
  beforeEach(() => config.update((c) => void (c.reviewPaths = ["업무"])));

  it("edit 연산 그대로 저장하고, 승인하면 그대로 적용한다", async () => {
    const before = await owner.read(NOTE);
    const r = await rest("POST", "/api/edit", { path: NOTE, baseHash: before.hash, edits });
    expect(r).toMatchObject({ status: 200, data: { rev: null, pending: { proposal: expect.stringMatching(/^[0-9a-f]{16}$/) } } });
    expect(lines(r.data.content, r.data.changed[0])).toBe("고친 글");
    expect(await owner.read(NOTE)).toEqual(before);

    const p = await review.get(r.data.pending.proposal);
    expect(p.ops).toEqual([{ op: "edit", path: NOTE, baseHash: before.hash, edits }]);
    expect(p.preview).toMatchObject([{ path: NOTE, before: before.content, beforeHash: before.hash }]);

    expect((await review.approve(p.id, "me")).status).toBe("approved");
    expect(withoutEdited((await owner.read(NOTE)).content)).toBe(BODY.replace("배경 글", "고친 글"));
    expect((await vault.git.log())[0].author).toBe("editor");
  });

  it("그사이 문서가 바뀌었으면 고칠 자리가 그대로여도 승인을 거부하고 제안은 남는다", async () => {
    const { hash } = await owner.read(NOTE);
    const { pending } = (await rest("POST", "/api/edit", { path: NOTE, baseHash: hash, edits })).data;
    const now = await owner.append(NOTE, "딴 곳\n");
    expect((await review.summarize(await review.get(pending.proposal))).stale).toBe(true);
    await expect(review.approve(pending.proposal, "me")).rejects.toMatchObject({ code: "conflict_path", currentHash: now.hash });
    expect((await owner.read(NOTE)).hash).toBe(now.hash);
    expect((await review.get(pending.proposal)).status).toBe("pending");
  });

  it("승인 전에 권한이 덧붙이기로 줄었으면 거부한다", async () => {
    const before = await owner.read(NOTE);
    const { pending } = (await rest("POST", "/api/edit", { path: NOTE, baseHash: before.hash, edits })).data;
    config.setRules("editor", { 업무: "append" });
    await expect(review.approve(pending.proposal, "me")).rejects.toMatchObject({ code: "forbidden_append_only" });
    expect(await owner.read(NOTE)).toEqual(before);
  });
});

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { setLocked, withoutEdited, type TreeNode } from "@keyring-notes/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { BackupService } from "../src/backup.js";
import { ConfigStore } from "../src/config.js";
import type { NoteIndex } from "../src/noteindex.js";
import { ReviewQueue } from "../src/review.js";
import { ScopedVault } from "../src/scoped.js";
import { hashContent, type Op, type Vault } from "../src/vault.js";
import { agentPrincipal, openVault, ownerPrincipal, tempDir } from "./helpers.js";

let cleanup: () => Promise<void>;
let vault: Vault;
let index: NoteIndex;
let config: ConfigStore;
let review: ReviewQueue;
let owner: ScopedVault;
let device: ScopedVault;
let agent: ScopedVault;
let backups: BackupService;
let app: ReturnType<typeof createApp>;
let token = "";

const LOCKED = "---\nlocked: true\n---\n";
const A = "업무/A.md";

/** 볼트: 업무/A(잠김)·업무/A/하위·업무/A/그림.png, 잠기지 않은 업무/B·업무/B/속(잠김)·업무/자유 */
beforeEach(async () => {
  const t = await tempDir("keyring-lock-");
  cleanup = t.cleanup;
  const opened = await openVault(path.join(t.dir, "vault"));
  ({ vault, index } = opened);
  config = new ConfigStore(path.join(t.dir, "config.json"));
  token = config.issueToken("bot");
  config.setRules("bot", { 업무: "delete" });
  review = new ReviewQueue(vault, config);
  const as = (p: ConstructorParameters<typeof ScopedVault>[1]) => new ScopedVault(vault, p, index, opened.wiki, review);
  owner = as(ownerPrincipal);
  device = as({ ...ownerPrincipal, device: "노트북" } as typeof ownerPrincipal);
  agent = as(agentPrincipal("bot", { 업무: "delete" }));
  backups = new BackupService(vault, config, path.join(vault.root, ".keyring", "backups"), () => opened.wiki.resync());
  app = createApp({ ...opened, config, review, admin: { backups } });
  await owner.batch([
    { op: "write", path: "업무/A/하위.md", content: "# 하위\n- [ ] 할 일\n", baseHash: null },
    { op: "put", path: "업무/A/그림.png", data: new Uint8Array([1, 2, 3]) },
    { op: "write", path: "업무/B.md", content: "# B\n", baseHash: null },
    { op: "write", path: "업무/자유.md", content: "# 자유\n", baseHash: null },
    { op: "write", path: "업무/B/속.md", content: LOCKED + "# 속\n", baseHash: null },
    { op: "write", path: A, content: LOCKED + "# A\n\n- [ ] 일\n[[업무/자유]]\n", baseHash: null },
  ]);
});

afterEach(async () => {
  index.close();
  await cleanup();
});

const hash = async (p: string) => hashContent(await readFile(path.join(vault.root, p)));
const disk = (p: string) => readFile(path.join(vault.root, p), "utf8").catch(() => null);
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: { code?: string }) => e.code ?? String(e),
  );
const snapshot = async () => {
  const out: Record<string, string> = {};
  const walk = async (ns: TreeNode[]) => {
    for (const n of ns) {
      if (n.type === "dir") await walk(n.children ?? []);
      else out[n.path] = await hash(n.path);
    }
  };
  await walk(await vault.tree());
  return { files: out, commits: (await vault.git.log()).length };
};

async function rest(method: string, url: string, body?: unknown) {
  const raw = body instanceof Uint8Array;
  const res = await app.request(url, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": raw ? "application/octet-stream" : "application/json", "x-keyring-upload": "1" },
    body: body === undefined ? undefined : raw ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function mcp(name: string, args: Record<string, unknown>) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
      fetch: async (url, init) => app.request(String(url), init as RequestInit),
    }),
  );
  const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  await client.close();
  return { error: res.isError === true, data: JSON.parse(res.content[0].text) };
}

describe("잠긴 노트: 에이전트의 모든 길", () => {
  it("일괄 쓰기의 모든 연산을 거부하고 디스크·이력이 그대로다", async () => {
    const before = await snapshot();
    const a = await hash(A);
    const sub = await hash("업무/A/하위.md");
    const png = await hash("업무/A/그림.png");
    const free = await hash("업무/자유.md");
    const b = await hash("업무/B.md");
    const cases: Op[][] = [
      [{ op: "write", path: A, content: "x", baseHash: a }],
      [{ op: "write", path: A, content: setLocked((await disk(A))!, false), baseHash: a }],
      [{ op: "append", path: A, content: "x" }],
      [{ op: "edit", path: A, baseHash: a, edits: [{ oldText: "# A", newText: "# Z" }] }],
      [{ op: "edit", path: A, baseHash: a, edits: [{ oldText: "locked: true\n", newText: "" }] }],
      // 충돌보다 잠금을 먼저 알린다
      [{ op: "edit", path: A, baseHash: "0".repeat(64), edits: [{ oldText: "# A", newText: "# Z" }] }],
      [{ op: "delete", path: A, baseHash: a }],
      [{ op: "move", from: A, to: "업무/Z.md", baseHash: a }],
      [{ op: "write", path: "업무/A/하위.md", content: "x", baseHash: sub }],
      [{ op: "append", path: "업무/A/하위.md", content: "x" }],
      [{ op: "delete", path: "업무/A/하위.md", baseHash: sub }],
      [{ op: "move", from: "업무/A/하위.md", to: "업무/밖.md", baseHash: sub }],
      [{ op: "write", path: "업무/A/새.md", content: "x", baseHash: null }],
      [{ op: "append", path: "업무/A/깊이/새.md", content: "x" }],
      [{ op: "move", from: "업무/자유.md", to: "업무/A/자유.md", baseHash: free }],
      [{ op: "put", path: "업무/A/새.png", data: new Uint8Array([9]) }],
      [{ op: "put", path: "업무/A/그림.png", data: new Uint8Array([9]), baseHash: png }],
      [{ op: "delete", path: "업무/A/그림.png", baseHash: png }],
      [{ op: "move", from: "업무/A/그림.png", to: "업무/그림.png", baseHash: png }],
      // 잠긴 노트를 다른 이름으로 옮기고 같은 자리에 새로 쓰기
      [
        { op: "move", from: A, to: "업무/옛A.md", baseHash: a },
        { op: "write", path: A, content: "새 글", baseHash: null },
      ],
      // 한 묶음 안에서 풀고 고치기
      [
        { op: "edit", path: A, baseHash: a, edits: [{ oldText: "locked: true", newText: "locked: false" }] },
        { op: "append", path: A, content: "x" },
      ],
      // 지우고 되살리기
      [
        { op: "delete", path: A, baseHash: a },
        { op: "write", path: A, content: "# A\n", baseHash: null },
      ],
      // 잠긴 것을 품은 상위 노드를 옮기거나 지우기(노트만이어도)
      [{ op: "move", from: "업무/B.md", to: "업무/C.md", baseHash: b }],
      [{ op: "delete", path: "업무/B.md", baseHash: b }],
      // 앞의 되는 연산도 함께 취소된다
      [
        { op: "append", path: "업무/자유.md", content: "x" },
        { op: "append", path: A, content: "x" },
      ],
    ];
    for (const [i, ops] of cases.entries()) expect([i, await code(agent.batch(ops))]).toEqual([i, "locked"]);
    expect(await snapshot()).toEqual(before);
  });

  it("노드 옮기기·지우기: 잠긴 노드, 그 하위, 잠긴 것을 품은 상위", async () => {
    const before = await snapshot();
    for (const who of [agent, owner]) {
      expect(await code(who.moveNode("업무/A", "업무/Z"))).toBe("locked");
      expect(await code(who.deleteNode("업무/A"))).toBe("locked");
      expect(await code(who.moveNode("업무/A/하위", "업무/하위"))).toBe("locked");
      expect(await code(who.moveNode("업무/자유", "업무/A/자유"))).toBe("locked");
      expect(await code(who.moveNode("업무/B", "업무/C"))).toBe("locked");
      expect(await code(who.deleteNode("업무/B"))).toBe("locked");
      expect(await code(who.deleteNode("업무"))).toBe("locked");
    }
    expect(await snapshot()).toEqual(before);
  });

  it("REST 와 MCP 로도 막고, 충돌이 아니라 잠김이라고 답한다", async () => {
    const before = await snapshot();
    const a = await hash(A);
    const png = await hash("업무/A/그림.png");
    const q = encodeURIComponent;
    const calls: [string, string, unknown?][] = [
      ["PUT", "/api/file", { path: A, content: "x", baseHash: a }],
      ["POST", "/api/append", { path: A, content: "x" }],
      ["POST", "/api/edit", { path: A, baseHash: a, edits: [{ oldText: "# A", newText: "# Z" }] }],
      ["DELETE", "/api/file", { path: A, baseHash: a }],
      ["POST", "/api/move", { from: A, to: "업무/Z.md", baseHash: a }],
      ["POST", "/api/move", { from: "업무/A", to: "업무/Z", node: true }],
      ["POST", "/api/node/delete", { path: "업무/A" }],
      ["POST", "/api/task", { path: A, line: 7, done: true, baseHash: a }],
      ["POST", "/api/task", { path: "업무/A/하위.md", line: 5, done: true, baseHash: await hash("업무/A/하위.md") }],
      ["POST", "/api/rollback", { path: A, rev: (await vault.git.head())!, baseHash: a }],
      ["POST", `/api/attachment?path=${q("업무/A/새.png")}`, new Uint8Array([1])],
      ["PUT", `/api/attachment?path=${q("업무/A/그림.png")}&baseHash=${png}`, new Uint8Array([1])],
      ["POST", "/api/batch", { operations: [{ op: "append", path: A, content: "x" }] }],
    ];
    for (const [m, u, body] of calls) {
      const r = await rest(m, u, body);
      expect([u, r.status, r.data.code]).toEqual([u, 403, "locked"]);
    }
    const tools: [string, Record<string, unknown>][] = [
      ["write_document", { path: A, content: "x", base_hash: a }],
      ["append_document", { path: A, content: "x" }],
      ["edit_document", { path: A, base_hash: a, edits: [{ old_text: "# A", new_text: "# Z" }] }],
      ["move_document", { from: A, to: "업무/Z.md", base_hash: a }],
      ["delete_document", { path: A, base_hash: a }],
      ["batch_write", { operations: [{ op: "append", path: "업무/A/하위.md", content: "x" }] }],
    ];
    for (const [name, args] of tools) {
      const r = await mcp(name, args);
      expect([name, r.error, r.data.error, r.data.code]).toEqual([name, true, "forbidden", "locked"]);
    }
    expect(await snapshot()).toEqual(before);
    // 읽기·찾기·이력은 된다
    expect((await mcp("read_document", { path: A })).data.hash).toBe(a);
    expect((await agent.search("하위")).map((h) => h.path)).toContain("업무/A/하위.md");
    expect((await agent.history(A)).length).toBe(1);
  });

  it("철자(NFD·대소문자)가 달라도 새 노트를 만들 수 없다", async () => {
    await owner.write("업무/Lock.md", LOCKED, null);
    const before = await snapshot();
    for (const p of ["업무/A/새.md".normalize("NFD"), "업무/a/새.md", "업무/lock.md", "업무/LOCK/새.md", "업무/Lock/새.md"]) {
      expect([p, ["locked", "doc_missing"].includes(await code(agent.write(p, "x", null)))]).toEqual([p, true]);
    }
    expect(await code(agent.write("업무/Lock/새.md".normalize("NFD"), "x", null))).toBe("locked");
    expect(await snapshot()).toEqual(before);
    // 노드 노트는 NFD, 폴더는 NFC 로 있는 볼트(macOS 에서 만든 것)
    const nfd = "업무/회의.md".normalize("NFD");
    await writeFile(path.join(vault.root, nfd), LOCKED);
    expect(await code(agent.write("업무/회의/12월.md".normalize("NFC"), "x", null))).toBe("locked");
  });

  it("locked 를 더하거나 바꾸거나 지우는 쓰기를 거부한다. 값·모양이 이상해도 같다", async () => {
    const free = "업무/자유.md";
    const before = await snapshot();
    for (const y of [
      "locked: true",
      'locked: "true"',
      "locked: yes",
      "locked: false",
      "locked:",
      "locked: true\nlocked: false",
      "a: [1\nlocked: true",
      '"\\u006cocked": true',
    ]) {
      const content = `---\n${y}\n---\n# 자유\n`;
      expect([y, await code(agent.write(free, content, await hash(free)))]).toEqual([y, "lock_person_only"]);
      expect([y, await code(agent.write("업무/새.md", content, null))]).toEqual([y, "lock_person_only"]);
      expect([y, await code(agent.append("업무/새.md", content))]).toEqual([y, "lock_person_only"]);
      expect([y, await code(agent.edit(free, [{ oldText: "edited:", newText: `${y}\nedited:` }], await hash(free)))]).toEqual([y, "lock_person_only"]);
    }
    // 노드 노트를 새로 만들며 넣기
    expect(await code(agent.write("업무/A2.md", LOCKED, null))).toBe("lock_person_only");
    expect(await snapshot()).toEqual(before);
    // 끔으로 적힌 필드도 에이전트는 못 지운다. 그대로 두면 고칠 수 있다
    await owner.write("업무/끔.md", "---\nlocked: false\n---\n글\n", null);
    expect(await code(agent.write("업무/끔.md", "글\n", await hash("업무/끔.md")))).toBe("lock_person_only");
    expect(await code(agent.edit("업무/끔.md", [{ oldText: "글", newText: "새 글" }], await hash("업무/끔.md")))).toBe("ok");
  });

  it("YAML 이 깨진 잠긴 노트도 잠긴 것이고, 서버 밖에서 방금 잠근 것도 바로 막는다", async () => {
    await writeFile(path.join(vault.root, "업무/자유.md"), "---\ntitle: [a\nlocked: true\n---\n글\n");
    expect(await code(agent.append("업무/자유.md", "x"))).toBe("locked");
    expect(await code(agent.write("업무/자유/새.md", "x", null))).toBe("locked");
  });

  it("볼트 안의 심볼릭 링크로 돌아가도 막는다", async () => {
    await symlink(path.join(vault.root, A), path.join(vault.root, "업무/링크.md"));
    await symlink(path.join(vault.root, "업무/A"), path.join(vault.root, "업무/링크폴더"));
    expect(await code(agent.append("업무/링크.md", "x"))).toBe("locked");
    expect(await code(agent.write("업무/링크폴더/새.md", "x", null))).toBe("locked");
  });

  it("다른 노트가 옮겨져 링크를 고치는 것은 잠긴 노트에도 한다", async () => {
    const r = await agent.move("업무/자유.md", "업무/옮긴 자유.md", await hash("업무/자유.md"));
    expect(r.linksUpdated).toContain(A);
    expect(await disk(A)).toContain("[[업무/옮긴 자유]]");
    expect(await disk(A)).toContain("locked: true");
  });

  it("다른 노트의 이름으로 잠긴 노트에 글을 넣거나 숨기거나 잠금을 풀 수 없다", async () => {
    const note = (src: string, wiki: string, url: string) =>
      `---\nsources: ${src}\nlocked: !!bool true\n---\n앞 [[${wiki}]] 중요한 글 [글](<${url}>) 뒤 %% 비밀 %%\n`;
    const free = "업무/자유.md";
    /** [새 이름, 출처, 위키링크, 마크다운 링크] — 허용한 글자로 적을 수 없는 것은 옛 이름 그대로다 */
    const cases: [string, string, string, string][] = [
      ["업무/자유]]. 넣은 글 [[끝.md", "업무/자유.md", "업무/자유", "자유%5D%5D. 넣은 글 %5B%5B끝.md"],
      ['업무/자유> "t") 넣은 글 [x](<끝.md', "업무/자유.md", "업무/자유", "자유.md"],
      ["업무/자유%%.md", "업무/자유.md", "업무/자유", "자유%25%25.md"],
      ["업무/자유|승인됨.md", "업무/자유.md", "업무/자유", "자유%7C승인됨.md"],
      ["업무/b: {x.md", "업무/자유.md", "업무/자유", "./b%3A %7Bx.md"],
      ["업무/<script x>.md", "업무/자유.md", "업무/자유", "%3Cscript x%3E.md"],
      ["업무/자유\u202E.md", "업무/자유.md", "업무/자유", "자유%E2%80%AE.md"],
      ["업무/자\u2028유.md", "업무/자유.md", "업무/자유", "자%E2%80%A8유.md"],
      ["업무/자유&lt;b.md", "업무/자유.md", "업무/자유", "자유%26lt%3Bb.md"],
    ];
    for (const [i, [to, ...expected]] of cases.entries()) {
      await device.batch([{ op: "write", path: A, content: note(free, "업무/자유", "자유.md"), baseHash: await hash(A) }]);
      const res =
        i % 2
          ? await mcp("move_document", { from: free, to, base_hash: await hash(free) })
          : await rest("POST", "/api/move", { from: free, to, baseHash: await hash(free) });
      expect(res.data.linksLeft, to).toEqual([A]);
      expect(withoutEdited((await disk(A))!), to).toBe(note(...(expected as [string, string, string])));
      expect(await code(agent.batch([{ op: "append", path: A, content: "x" }])), to).toBe("locked");
      await device.batch([{ op: "move", from: to, to: free, baseHash: await hash(to) }]);
    }
  }, 30_000); // 커밋을 수십 번 만들어 혼자서도 2초쯤 걸린다. 다른 시험과 같이 돌면 기본 5초로는 빠듯하다

  it("잠겼는지는 상위까지, 이 묶음이 끝난 뒤의 상태로 본다", async () => {
    const free = "업무/자유.md";
    const to = "업무/R&D.md";
    const text = "[[업무/자유]]\n";
    for (const p of ["업무/묶음.md", "업무/묶음/속.md", "업무/밖.md"]) await owner.write(p, text, null);
    const body = async (p: string) => withoutEdited((await disk(p))!);
    // 같은 묶음에서 상위를 잠그고, 다른 노트를 그 아래로 옮긴다
    const r = await owner.batch([
      { op: "write", path: "업무/묶음.md", content: LOCKED + text, baseHash: await hash("업무/묶음.md") },
      { op: "move", from: "업무/밖.md", to: "업무/묶음/밖.md", baseHash: await hash("업무/밖.md") },
      { op: "move", from: free, to, baseHash: await hash(free) },
    ]);
    const under = ["업무/묶음.md", "업무/묶음/밖.md", "업무/묶음/속.md"];
    expect(r.linksLeft.sort()).toEqual([A, ...under]);
    expect([await body(under[0]), await body(under[1]), await body(under[2])]).toEqual([LOCKED + text, text, text]);
    await owner.move(to, free, await hash(to));
    // 같은 묶음에서 풀면 잠그지 않은 노트다
    const back = await owner.batch([
      { op: "write", path: "업무/묶음.md", content: text, baseHash: await hash("업무/묶음.md") },
      { op: "move", from: free, to, baseHash: await hash(free) },
    ]);
    expect(back.linksLeft).toEqual([A]);
    expect([await body(under[0]), await body(under[2])]).toEqual(["[[R&D]]\n", "[[R&D]]\n"].map((s) => s.replace("R&D", "업무/R&D")));
  });

  it("상위의 링크가 먼저 고쳐져도 하위는 잠긴 노트다", async () => {
    const free = "업무/자유.md";
    const top = "업무/규정.md";
    const under = ["업무/규정/속.md", "업무/규정/속/더 속.md", "업무/규정/속/더 속/끝.md"];
    const text = "본문 [[업무/자유#기밀]] 끝\n";
    await owner.batch([
      { op: "write", path: "업무/미끼.md", content: "", baseHash: null },
      { op: "write", path: top, content: `${LOCKED}[글](자유.md) [글](미끼.md)\n`, baseHash: null },
      // 가운데의 노트도 링크가 고쳐진다(잠금은 맨 위에만)
      { op: "write", path: under[0], content: `[글](../자유.md)\n${text}`, baseHash: null },
      { op: "write", path: under[1], content: text, baseHash: null },
      { op: "write", path: under[2], content: text, baseHash: null },
    ]);
    const tags = () => JSON.stringify(index.tagRows());
    const before = tags();
    const check = async (res: { data: { linksUpdated: string[]; linksLeft: string[] } }, url: string) => {
      expect(res.data.linksLeft.sort()).toEqual([A, ...under].sort());
      expect(res.data.linksUpdated).toContain(top);
      expect(await disk(top)).toContain(`[글](${url})`);
      for (const p of under) expect(withoutEdited((await disk(p))!), p).toContain(text);
      expect(tags()).toBe(before);
    };
    // 이동 한 번: 상위의 주소는 퍼센트 인코딩이라 고쳐지고, 하위의 위키링크에는 적을 수 없다
    const to = "업무/a\u{E0061}\u200B\u00ADb.md";
    await check(await rest("POST", "/api/move", { from: free, to, baseHash: await hash(free) }), "a%F3%A0%81%A1%E2%80%8B%C2%ADb.md");
    await device.batch([{ op: "move", from: to, to: free, baseHash: await hash(to) }], undefined, { updateLinks: false });
    await device.batch([{ op: "write", path: top, content: `${LOCKED}[글](자유.md) [글](미끼.md)\n`, baseHash: await hash(top) }]);
    await device.batch([{ op: "write", path: under[0], content: `[글](../자유.md)\n${text}`, baseHash: await hash(under[0]) }]);
    // 묶음: 상위는 다른 노트의 이동을 따라 고쳐진다
    const operations = [
      { op: "move", from: free, to: "업무/참고 (.md", baseHash: await hash(free) },
      { op: "move", from: "업무/미끼.md", to: "업무/미끼2.md", baseHash: await hash("업무/미끼.md") },
    ];
    await check(await rest("POST", "/api/batch", { operations }), "미끼2.md");
  });

  it("상위 노드가 같은 묶음에서 잠기거나 풀리거나 옮겨져도 묶음이 끝난 뒤의 잠금으로 본다", async () => {
    const free = "업무/자유.md";
    const to = "업무/R&D.md";
    const link = "[[업무/자유]]\n";
    const moved = "[[업무/R&D]]\n";
    /** 상위의 마크다운 링크는 늘 고쳐져 하위보다 먼저 묶음에 든다 */
    const top = "[글](자유.md)\n";
    for (const p of ["업무/위.md", "업무/위/속.md", "업무/위/속/끝.md"]) await owner.write(p, p === "업무/위.md" ? top : link, null);
    const relink = async () => ({ op: "move" as const, from: free, to, baseHash: await hash(free) });
    const body = async (...ps: string[]) => Promise.all(ps.map(async (p) => withoutEdited((await disk(p))!)));
    const steps: { name: string; who: ScopedVault; ops: () => Promise<Op[]>; under: string[]; locked: boolean }[] = [
      {
        name: "잠근다",
        who: owner,
        ops: async () => [{ op: "write", path: "업무/위.md", content: LOCKED + top, baseHash: await hash("업무/위.md") }, await relink()],
        under: ["업무/위/속.md", "업무/위/속/끝.md"],
        locked: true,
      },
      {
        name: "잠긴 채 옮긴다(기기)",
        who: device,
        ops: async () => [
          { op: "move", from: "업무/위.md", to: "업무/새 위.md", baseHash: await hash("업무/위.md") },
          { op: "move", from: "업무/위/속.md", to: "업무/새 위/속.md", baseHash: await hash("업무/위/속.md") },
          { op: "move", from: "업무/위/속/끝.md", to: "업무/새 위/속/끝.md", baseHash: await hash("업무/위/속/끝.md") },
          await relink(),
        ],
        under: ["업무/새 위/속.md", "업무/새 위/속/끝.md"],
        locked: true,
      },
      {
        name: "푼다",
        who: owner,
        ops: async () => [
          { op: "write", path: "업무/새 위.md", content: setLocked((await disk("업무/새 위.md"))!, false), baseHash: await hash("업무/새 위.md") },
          await relink(),
        ],
        under: ["업무/새 위/속.md", "업무/새 위/속/끝.md"],
        locked: false,
      },
    ];
    for (const s of steps) {
      const r = await s.who.batch(await s.ops());
      expect(await body(...s.under), s.name).toEqual(s.under.map(() => (s.locked ? link : moved)));
      expect(
        r.linksLeft.filter((p) => s.under.includes(p)),
        s.name,
      ).toEqual(s.locked ? s.under : []);
      await device.batch([{ op: "move", from: to, to: free, baseHash: await hash(to) }], undefined, { updateLinks: false });
    }
  });

  it("읽을 수만 있는 노트의 링크가 남으면 알리고, 숨긴 노트는 이름도 수도 알리지 않는다", async () => {
    await owner.batch([
      { op: "write", path: "업무/비밀.md", content: LOCKED + "[[업무/자유]]\n", baseHash: null },
      { op: "write", path: "업무/읽기.md", content: LOCKED + "[[업무/자유]]\n", baseHash: null },
    ]);
    const partial = new ScopedVault(vault, agentPrincipal("부분", { 업무: "delete", "업무/비밀": "hidden", "업무/읽기": "read" }), index, undefined, review);
    const visible = [A, "업무/읽기.md"];
    expect((await partial.move("업무/자유.md", "업무/R&D.md", await hash("업무/자유.md"))).linksLeft.sort()).toEqual(visible);
    const back = await owner.move("업무/R&D.md", "업무/자유.md", await hash("업무/R&D.md"));
    expect(back.linksLeft).toEqual([]);
    expect((await owner.move("업무/자유.md", "업무/R&D.md", await hash("업무/자유.md"))).linksLeft.sort()).toEqual([A, "업무/비밀.md", "업무/읽기.md"].sort());
    // 검토를 거치는 볼트에서도 같다(이동은 먼저 미리 돌려 본다)
    config.update((c) => {
      c.reviewPaths = ["개인"];
    });
    await owner.move("업무/R&D.md", "업무/자유.md", await hash("업무/R&D.md"));
    expect((await partial.move("업무/자유.md", "업무/R&D.md", await hash("업무/자유.md"))).linksLeft.sort()).toEqual(visible);
    // 안전하게 적을 수 있는 이름이어도 고칠 권한이 없으면 링크가 남는다. 링크를 고치지 않는 이동에는 알릴 것이 없다
    await owner.move("업무/R&D.md", "업무/자유.md", await hash("업무/R&D.md"));
    const plain = await partial.move("업무/자유.md", "업무/옮긴 자유.md", await hash("업무/자유.md"));
    expect([plain.linksUpdated, plain.linksLeft]).toEqual([[A], ["업무/읽기.md"]]);
    expect((await partial.move("업무/옮긴 자유.md", "업무/끝.md", await hash("업무/옮긴 자유.md"), { updateLinks: false })).linksLeft).toEqual([]);
  });

  it("거부 메시지에 잠근 상위 노드의 이름이 없다", async () => {
    const limited = new ScopedVault(vault, agentPrincipal("좁은", { "업무/A/하위": "delete" }), index);
    const e = await limited.append("업무/A/하위.md", "x").catch((x: Error & { params: unknown }) => x);
    expect(e).toMatchObject({ code: "locked", params: { path: "업무/A/하위.md" } });
    // 보이지 않는 하위가 잠겨 있어도 노드를 옮기거나 지울 수 없다(노트 없는 폴더여도)
    await owner.batch([
      { op: "write", path: "업무/묶음/공개.md", content: "x", baseHash: null },
      { op: "write", path: "업무/묶음/비밀.md", content: LOCKED, baseHash: null },
    ]);
    const partial = new ScopedVault(vault, agentPrincipal("부분", { 업무: "delete", "업무/묶음/비밀": "hidden" }), index);
    expect(await code(partial.moveNode("업무/묶음", "업무/딴곳"))).toBe("locked");
    expect(await code(partial.deleteNode("업무/묶음"))).toBe("locked");
  });
});

describe("검토 승인", () => {
  it("제안 뒤에 잠기면 승인이 거부되고 제안은 남는다", async () => {
    config.update((c) => {
      c.reviewPaths = ["업무"];
    });
    const free = "업무/자유.md";
    const r = await agent.edit(free, [{ oldText: "# 자유", newText: "# 고침" }], await hash(free));
    const made = await agent.write("업무/B/새.md", "x", null);
    // 이미 잠긴 것은 제안도 되지 않는다
    expect(await code(agent.append(A, "x"))).toBe("locked");
    const cur = (await disk(free))!;
    await writeFile(path.join(vault.root, "업무/B.md"), LOCKED);
    expect(await code(review.approve(made.pending!.proposal, "me"))).toBe("locked");
    await owner.write(free, setLocked(cur, true), hashContent(cur));
    const before = await snapshot();
    expect(await code(review.approve(r.pending!.proposal, "me"))).toBe("locked");
    expect(await snapshot()).toEqual(before);
    expect((await review.get(r.pending!.proposal)).status).toBe("pending");
    expect((await review.reject(r.pending!.proposal, "me")).status).toBe("rejected");
  });
});

describe("사람", () => {
  it("잠그고 풀 수 있지만, 잠긴 노트에는 잠금만 바꾸는 쓰기만 된다", async () => {
    const cur = (await disk(A))!;
    expect(await code(owner.write(A, setLocked(cur, false).replace("# A", "# Z"), hashContent(cur)))).toBe("locked");
    expect(await code(owner.append(A, "x"))).toBe("locked");
    expect(await code(owner.append("업무/A/하위.md", "x"))).toBe("locked");
    expect(await code(owner.putAttachment("업무/A/새.png", new Uint8Array([1])))).toBe("locked");
    expect(
      await code(
        owner.batch([
          { op: "write", path: A, content: setLocked(cur, false), baseHash: hashContent(cur) },
          { op: "append", path: "업무/A/하위.md", content: "x" },
        ]),
      ),
    ).toBe("locked");
    expect(await disk(A)).toBe(cur);
    await owner.write(A, setLocked(cur, false), hashContent(cur));
    expect(withoutEdited((await disk(A))!)).toBe("# A\n\n- [ ] 일\n[[업무/자유]]\n");
    expect(await code(owner.append("업무/A/하위.md", "x"))).toBe("ok");
    expect(await code(agent.append(A, "x"))).toBe("ok");
  });

  it("상위가 잠갔으면 하위의 잠금은 상위를 풀어야 바꿀 수 있다", async () => {
    await owner.write("업무.md", LOCKED, null);
    const cur = (await disk(A))!;
    expect(await code(owner.write(A, setLocked(cur, false), hashContent(cur)))).toBe("locked");
    expect(await code(owner.createTopic("업무/위키"))).toBe("locked");
    const ws = (await disk("업무.md"))!;
    await owner.write("업무.md", setLocked(ws, false), hashContent(ws));
    expect(await code(owner.write(A, setLocked(cur, false), hashContent(cur)))).toBe("ok");
  });

  it("휴지통: 잠긴 노드 안으로는 되살리지 못하고, 잠긴 채 지워진 노드는 통째로 되살린다", async () => {
    const del = await device.deleteNode("업무/A");
    const page = await owner.trash();
    expect(await code(agent.restoreTrash(page.items[0].id))).toBe("trash_owner_only");
    expect(del.deleted).toHaveLength(3);
    await owner.restoreTrash(page.items[0].id);
    expect(await disk(A)).toContain("locked: true");
    expect(await disk("업무/A/하위.md")).toContain("할 일");
    expect(await code(agent.append("업무/A/하위.md", "x"))).toBe("locked");
    const h = await hash("업무/A/하위.md");
    await device.delete("업무/A/하위.md", h);
    expect(await code(owner.restoreTrash((await owner.trash()).items[0].id))).toBe("locked");
  });

  it("트리에 스스로 잠긴 노트만 표시한다(YAML 이 깨진 것도)", async () => {
    await owner.write("업무/깨짐.md", "---\na: [1\nlocked: true\n---\n", null);
    const marked: string[] = [];
    const walk = (ns: TreeNode[]) => {
      for (const n of ns) {
        if (n.locked) marked.push(n.path);
        walk(n.children ?? []);
      }
    };
    walk(await owner.tree());
    expect(marked.sort()).toEqual([A, "업무/B/속.md", "업무/깨짐.md"].sort());
  });
});

describe("막지 않는 길(E5)", () => {
  it("기기 동기화는 잠긴 노트에도 쓴다", async () => {
    const cur = (await disk(A))!;
    expect(await code(device.write(A, cur + "기기에서\n", hashContent(cur)))).toBe("ok");
    expect(await code(device.putAttachment("업무/A/기기.png", new Uint8Array([1])))).toBe("ok");
  });

  it("위키 생성 문서는 잠긴 토픽에서도 다시 만든다", async () => {
    await owner.createTopic("업무/위키");
    await owner.write("업무/위키/wiki/글.md", "---\ntitle: 첫 글\nsummary: s\n---\n", null);
    await owner.write("업무/위키.md", LOCKED, null);
    await device.write("업무/위키/wiki/둘.md", "---\ntitle: 둘째 글\nsummary: s\n---\n", null);
    expect(await disk("업무/위키/wiki/index.md")).toContain("둘째 글");
    // 원본 수집은 막는다
    expect((await mcp("ingest_text", { topic: "업무/위키", title: "t", text: "x" })).data.code).toBe("locked");
  });

  it("백업 복원은 잠긴 노트를 백업 때로 되돌린다", async () => {
    const was = await disk(A);
    const b = await backups.create("manual");
    await device.write(A, "기기에서 바꿈\n", await hash(A));
    await backups.restore(b.name);
    expect(await disk(A)).toBe(was);
  });

  it("한 폴더에 파일이 많아도 파일마다 폴더를 다시 훑지 않는다", async () => {
    const dir = path.join(vault.root, "업무/많음");
    await mkdir(dir);
    const names = Array.from({ length: 6000 }, (_, i) => `그림 ${i}.png`);
    for (let i = 0; i < names.length; i += 500) await Promise.all(names.slice(i, i + 500).map((n) => writeFile(path.join(dir, n), "")));
    // 부른 횟수만 센다(vi.spyOn 은 부른 기록을 모두 쥔다)
    const { normalize } = String.prototype;
    let calls = 0;
    String.prototype.normalize = function (this: string, form?: string) {
      calls++;
      return normalize.call(this, form);
    };
    const locked = await vault.lockedAmong(names.map((n) => `업무/많음/${n}`)).finally(() => (String.prototype.normalize = normalize));
    expect(locked.size).toBe(0);
    // 이름마다 몇 번씩 접는 것은 되지만 6000×6000 은 아니다
    expect(calls).toBeLessThan(6000 * 20);
  }, 30000);

  it("폴더만 있고 노트가 없어도 판정이 돈다", async () => {
    await mkdir(path.join(vault.root, "업무/빈"), { recursive: true });
    expect(await code(agent.write("업무/빈/새.md", "x", null))).toBe("ok");
  });
});

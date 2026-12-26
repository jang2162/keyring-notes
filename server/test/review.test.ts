import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withoutEdited } from "@keyring-notes/core";
import { createApp } from "../src/app.js";
import { BackupService } from "../src/backup.js";
import { ConfigStore } from "../src/config.js";
import type { Ingestor } from "../src/ingest.js";
import type { NoteIndex } from "../src/noteindex.js";
import { ReviewQueue } from "../src/review.js";
import { ScopedVault } from "../src/scoped.js";
import { ConflictError, hashContent, type Vault } from "../src/vault.js";
import type { Wiki } from "../src/wiki.js";
import { agentPrincipal, openVault, ownerPrincipal, tempDir } from "./helpers.js";

let root: string;
let cleanup: () => Promise<void>;
let vault: Vault;
let index: NoteIndex;
let wiki: Wiki;
let ingestor: Ingestor;
let config: ConfigStore;
let review: ReviewQueue;
let owner: ScopedVault;
let agent: ScopedVault;
const RULES = { "업무/경제/raw": "append", "업무/경제/wiki": "delete", 메모: "write" } as const;

beforeEach(async () => {
  const t = await tempDir("keyring-review-");
  root = t.dir;
  cleanup = t.cleanup;
  ({ vault, index, wiki, ingestor } = await openVault(path.join(root, "vault")));
  config = new ConfigStore(path.join(root, "config.json"));
  config.update((c) => {
    c.reviewPaths = ["업무/경제/wiki", "업무/경제/raw/"];
  });
  // 승인은 설정에 있는 에이전트의 지금 정책으로 다시 판정한다 — 테스트 에이전트도 설정에 둔다
  config.issueToken("wiki-work");
  config.setRules("wiki-work", { ...RULES });
  review = new ReviewQueue(vault, config);
  owner = new ScopedVault(vault, ownerPrincipal, index, wiki, review);
  agent = new ScopedVault(vault, agentPrincipal("wiki-work", { ...RULES }), index, wiki, review);
  await owner.createTopic("업무/경제");
  await owner.batch([{ op: "write", path: "업무/경제/wiki/금리.md", content: "# 금리\n원래 설명\n", baseHash: null }]);
});

afterEach(async () => {
  vi.useRealTimers();
  index.close();
  await cleanup();
});

const git = (...args: string[]) =>
  execFileSync("git", ["--git-dir", path.join(vault.root, ".history"), "--work-tree", vault.root, "-c", "core.quotePath=false", ...args], {
    encoding: "utf8",
  }).trim();

describe("변경 검토 대기열", () => {
  /** 노트를 옮기면 수정 시각(edited)이 초 단위로 새로 적힌다. 시험이 1초 안에 끝나면 그 길을 지나지 않으므로 시계를 넘긴다 */
  const later = () => vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 90_000 });
  const RATE = "업무/경제/wiki/금리.md";
  const FX = "업무/경제/wiki/환율.md";
  const away = async (from = RATE) => {
    later();
    const to = from.replace("업무/경제/", "업무/메모/");
    await owner.move(from, to, (await owner.read(from)).hash);
    later();
    await owner.move(to, from, (await owner.read(to)).hash);
  };
  const stale = async () => (await review.list({ status: "pending" }))[0]!.stale;

  it("wiki 폴더의 노트가 토픽 밖에 있으면 승인할 수 없고, 폴더를 도로 옮기면 승인된다", async () => {
    const cur = await owner.read(RATE);
    const r = await agent.write(RATE, "# 금리\n고친 설명\n", cur.hash);
    later();
    await owner.move(RATE, "업무/메모/wiki/금리.md", cur.hash);
    expect(await stale()).toBe(true);
    await expect(review.approve(r.pending!.proposal, "me")).rejects.toThrow();
    later();
    await owner.moveNode("업무/메모/wiki", "업무/경제/wiki");
    expect((await owner.read(RATE)).hash).not.toBe(cur.hash);
    expect(await stale()).toBe(false);
    await review.approve(r.pending!.proposal, "me");
    expect((await owner.read(RATE)).content).toContain("고친 설명");
  });

  describe("제안 뒤에 수정 시각만 새로 적힌 노트", () => {
    beforeEach(() => owner.batch([{ op: "write", path: FX, content: "# 환율\n원래 환율\n", baseHash: null }]));
    const hashes = async () => [(await owner.read(RATE)).hash, (await owner.read(FX)).hash] as const;

    it("여러 노트를 한꺼번에 바꾸는 제안: 하나라도 정말 바뀌었으면 전체를 거절한다", async () => {
      const [a, b] = await hashes();
      const ops = [
        { op: "edit", path: RATE, edits: [{ oldText: "원래 설명", newText: "고친 설명" }], baseHash: a },
        { op: "write", path: FX, content: "# 환율\n고친 환율\n", baseHash: b },
      ] as Parameters<typeof agent.batch>[0];
      const first = (await agent.batch(ops)).pending!.proposal;
      const second = (await agent.batch(ops)).pending!.proposal;
      await away();
      await away(FX);
      await review.approve(first, "me");
      expect((await owner.read(RATE)).content).toContain("고친 설명");
      expect((await owner.read(FX)).content).toContain("고친 환율");
      // 이제 두 노트가 정말 바뀌었다
      expect(await stale()).toBe(true);
      await expect(review.approve(second, "me")).rejects.toThrow(ConflictError);
    });

    it("하나는 시각만, 하나는 본문이 바뀌었으면 아무것도 바꾸지 않는다", async () => {
      const [a, b] = await hashes();
      const { pending } = await agent.batch([
        { op: "write", path: RATE, content: "# 금리\n고친 설명\n", baseHash: a },
        { op: "write", path: FX, content: "# 환율\n고친 환율\n", baseHash: b },
      ]);
      await away();
      await owner.write(FX, "# 환율\n사람이 고침\n", (await owner.read(FX)).hash);
      const before = await hashes();
      expect(await stale()).toBe(true);
      await expect(review.approve(pending!.proposal, "me")).rejects.toThrow(ConflictError);
      expect(await hashes()).toEqual(before);
    });

    it("이름을 바꾸고 이어 고치는 제안", async () => {
      const [a] = await hashes();
      const { pending } = await agent.batch([
        { op: "move", from: RATE, to: "업무/경제/wiki/기준 금리.md", baseHash: a },
        { op: "edit", path: "업무/경제/wiki/기준 금리.md", edits: [{ oldText: "원래 설명", newText: "고친 설명" }], baseHash: a },
      ] as Parameters<typeof agent.batch>[0]);
      await away();
      expect(await stale()).toBe(false);
      await review.approve(pending!.proposal, "me");
      expect((await owner.read("업무/경제/wiki/기준 금리.md")).content).toContain("고친 설명");
      await expect(owner.read(RATE)).rejects.toThrow();
    });

    it("지우는 제안", async () => {
      const [a, b] = await hashes();
      const kept = (await agent.batch([{ op: "delete", path: FX, baseHash: b }])).pending!.proposal;
      const gone = (await agent.batch([{ op: "delete", path: RATE, baseHash: a }])).pending!.proposal;
      await away();
      await review.approve(gone, "me");
      await expect(owner.read(RATE)).rejects.toThrow();
      await owner.write(FX, "# 환율\n사람이 고침\n", b);
      await expect(review.approve(kept, "me")).rejects.toThrow(ConflictError);
      expect((await owner.read(FX)).content).toContain("사람이 고침");
    });

    it("그 자리에 같은 글의 다른 노트가 있어도 제 노트의 해시로 견준다", async () => {
      later();
      const same = "# 같은 글\n";
      await owner.batch(["가", "나"].map((n) => ({ op: "write" as const, path: `업무/경제/wiki/${n}.md`, content: same, baseHash: null })));
      const { hash } = await owner.read("업무/경제/wiki/가.md");
      expect((await owner.read("업무/경제/wiki/나.md")).hash).toBe(hash);
      const { pending } = await agent.batch(
        ["가", "나"].map((n) => ({ op: "write" as const, path: `업무/경제/wiki/${n}.md`, content: `# ${n}\n`, baseHash: hash })),
      );
      await away("업무/경제/wiki/가.md");
      await review.approve(pending!.proposal, "me");
      expect((await owner.read("업무/경제/wiki/나.md")).content).toContain("# 나");
    });

    it("견준 뒤 쓰기 전에 바뀌면 거절한다", async () => {
      const [a] = await hashes();
      const { pending } = await agent.write(RATE, "# 금리\n고친 설명\n", a);
      await away();
      const batch = vault.batch.bind(vault);
      vi.spyOn(vault, "batch").mockImplementationOnce(async (...args) => {
        await owner.write(RATE, "# 금리\n그사이 사람이 고침\n", (await owner.read(RATE)).hash);
        return batch(...args);
      });
      await expect(review.approve(pending!.proposal, "me")).rejects.toThrow(ConflictError);
      expect((await owner.read(RATE)).content).toContain("그사이 사람이 고침");
      expect((await review.get(pending!.proposal)).status).toBe("pending");
    });
  });

  it("검토 대상 경로에 에이전트가 쓰면 바로 반영하지 않고 제안으로 쌓는다", async () => {
    const before = git("rev-parse", "HEAD");
    const cur = await owner.read("업무/경제/wiki/금리.md");
    const r = await agent.write("업무/경제/wiki/금리.md", "# 금리\n에이전트가 고친 설명\n", cur.hash);
    expect(r.pending?.proposal).toMatch(/^[0-9a-f]{16}$/);
    expect(r.rev).toBeNull();
    expect(r.content).toContain("에이전트가 고친"); // 승인 뒤 모습
    // 아직 그대로(수정 시각 줄까지 글자 그대로)
    expect((await owner.read("업무/경제/wiki/금리.md")).content).toBe(cur.content);
    expect(withoutEdited(cur.content)).toBe("# 금리\n원래 설명\n");
    expect(git("rev-parse", "HEAD")).toBe(before);

    const list = await review.list({ status: "pending" });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ agent: "wiki-work", stale: false, files: [{ path: "업무/경제/wiki/금리.md", change: "modify", binary: false }] });
    const full = await review.get(list[0].id);
    // 미리보기는 적용될 내용 그대로다 — 쓰기 계층이 적을 수정 시각(edited)도 들어 있다
    expect(withoutEdited(full.preview[0].before!)).toBe("# 금리\n원래 설명\n");
    expect(full.preview[0].after).toContain("edited: ");
    expect(withoutEdited(full.preview[0].after!)).toBe("# 금리\n에이전트가 고친 설명\n");
  });

  it("승인하면 에이전트 이름으로 커밋하고 승인자를 남긴다", async () => {
    const cur = await owner.read("업무/경제/wiki/금리.md");
    const res = await agent.batch(
      [
        { op: "write", path: "업무/경제/wiki/금리.md", content: "# 금리\n고침\n", baseHash: cur.hash },
        { op: "write", path: "업무/경제/wiki/환율.md", content: "# 환율\n", baseHash: null },
      ],
      "수집: 기사",
    );
    const p = await review.approve(res.pending!.proposal, "me");
    expect(p.status).toBe("approved");
    expect(git("log", "-1", "--format=%an|%s")).toBe("wiki-work|수집: 기사");
    expect(git("log", "-1", "--format=%b")).toContain(`승인: me (제안 ${p.id})`);
    expect(withoutEdited((await owner.read("업무/경제/wiki/환율.md")).content)).toBe("# 환율\n");
    // 승인해 적용한 쓰기에도 수정 시각을 적는다
    expect((await owner.read("업무/경제/wiki/환율.md")).content).toMatch(/^---\nedited: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\n---\n/);
    expect((await owner.search("고침")).map((h) => h.path)).toContain("업무/경제/wiki/금리.md"); // 인덱스도 갱신
    expect((await agent.myProposals()).map((x) => x.status)).toEqual(["approved"]);
    await expect(review.approve(p.id, "me")).rejects.toThrow(/이미 처리/);
  });

  it("에이전트의 첨부 교체도 제안으로 쌓이고, 승인하면 같은 경로에 교체(「첨부 교체」 커밋), 그 사이 바뀌었으면 덮지 않는다", async () => {
    const p = "업무/경제/wiki/그림.png";
    const h = (b: number[]) => hashContent(Buffer.from(b));
    await owner.batch([{ op: "put", path: p, data: new Uint8Array([1]) }]);
    const res = await agent.replaceAttachment(p, new Uint8Array([2]), h([1]));
    expect(res.pending?.proposal).toMatch(/^[0-9a-f]{16}$/);
    expect([...(await owner.readRaw(p)).data]).toEqual([1]);
    const ok = await review.approve(res.pending!.proposal, "me");
    expect(ok.status).toBe("approved");
    expect([...(await owner.readRaw(p)).data]).toEqual([2]);
    expect(git("log", "-1", "--format=%an|%s")).toBe(`wiki-work|${vault.text().commit.replaceAttachment(p)}`);
    // 그 사이 소유자가 먼저 바꾸면 승인은 충돌로 거부되고 소유자의 내용 그대로
    const again = await agent.replaceAttachment(p, new Uint8Array([3]), h([2]));
    await owner.replaceAttachment(p, new Uint8Array([4]), h([2]));
    await expect(review.approve(again.pending!.proposal, "me")).rejects.toThrow();
    expect([...(await owner.readRaw(p)).data]).toEqual([4]);
  });

  it("그 사이 문서가 바뀌면 stale로 표시되고, 승인은 충돌로 거부된다", async () => {
    const cur = await owner.read("업무/경제/wiki/금리.md");
    const res = await agent.write("업무/경제/wiki/금리.md", "# 금리\n에이전트\n", cur.hash);
    const human = await owner.write("업무/경제/wiki/금리.md", "# 금리\n사람이 먼저 고침\n", cur.hash);
    expect((await review.list())[0].stale).toBe(true);
    await expect(review.approve(res.pending!.proposal, "me")).rejects.toThrow(/먼저 변경/);
    expect((await review.get(res.pending!.proposal)).status).toBe("pending");
    const rejected = await review.reject(res.pending!.proposal, "me", "사람 수정과 충돌");
    expect(rejected).toMatchObject({ status: "rejected", reason: "사람 수정과 충돌" });
    // 거절해도 사람의 내용 그대로(수정 시각 줄까지 글자 그대로)
    expect((await owner.read("업무/경제/wiki/금리.md")).content).toBe(human.content);
    expect(withoutEdited(human.content)).toBe("# 금리\n사람이 먼저 고침\n");
  });

  it("권한·충돌은 제안을 만들 때 이미 검사한다", async () => {
    const cur = await owner.read("업무/경제/wiki/금리.md");
    await expect(agent.write("업무/경제/wiki/금리.md", "x", "0".repeat(64))).rejects.toThrow(/먼저 변경/);
    await expect(agent.write("업무/경제/SCHEMA.md", "x", (await owner.read("업무/경제/SCHEMA.md")).hash)).rejects.toThrow(/권한/);
    const raw = await ingestor.ingest(owner, { kind: "text", topic: "업무/경제", title: "원본", text: "본문" });
    const rawDoc = await owner.read(raw.path);
    await expect(agent.write(raw.path, "왜곡", rawDoc.hash)).rejects.toThrow(/끝에 추가하는 것만/);
    expect(await review.list()).toEqual([]);
    expect(cur.hash).toBeTruthy();
  });

  it("검토 대상이 아닌 경로·소유자 쓰기는 바로 반영된다", async () => {
    const r = await agent.write("메모/a.md", "바로", null);
    expect(r.pending).toBeUndefined();
    expect(r.rev).toBeTruthy();
    const cur = await owner.read("업무/경제/wiki/금리.md");
    expect((await owner.write("업무/경제/wiki/금리.md", "# 사람\n", cur.hash)).pending).toBeUndefined();
  });

  it("첨부 파일이 든 수집도 제안으로 쌓였다가 승인 때 파일까지 쓴다", async () => {
    const r = await ingestor.ingest(agent, { kind: "file", topic: "업무/경제", filename: "그림.png", data: new Uint8Array([9, 8, 7]) });
    expect(r.rev).toBeNull();
    const [p] = await review.list({ status: "pending" });
    expect(p.files.map((f) => f.change).sort()).toEqual(["add", "add"]);
    await expect(readFile(path.join(vault.root, r.asset!))).rejects.toThrow();
    await review.approve(p.id, "me");
    expect(await readFile(path.join(vault.root, r.asset!))).toEqual(Buffer.from([9, 8, 7]));
  });

  it("승인 전 권한을 줄이면 승인이 거부되고 제안은 pending", async () => {
    const cur = await owner.read("업무/경제/wiki/금리.md");
    const res = await agent.write("업무/경제/wiki/금리.md", "# 금리\n고침\n", cur.hash);
    const id = res.pending!.proposal;
    config.setRule("wiki-work", "업무/경제/wiki", "read");
    await expect(review.approve(id, "me")).rejects.toMatchObject({ code: "forbidden_level", params: { path: "업무/경제/wiki/금리.md" } });
    expect((await review.get(id)).status).toBe("pending");
    expect((await owner.read("업무/경제/wiki/금리.md")).content).toBe(cur.content);
    // 쓰기는 남고 고치기만 못 하게 줄이면 연산별 판정(guard)에서 막힌다
    config.setRule("wiki-work", "업무/경제/wiki", "append");
    await expect(review.approve(id, "me")).rejects.toMatchObject({ code: "forbidden_append_only" });
    expect((await review.get(id)).status).toBe("pending");
    // 사람이 다시 넓히면 승인된다
    config.setRule("wiki-work", "업무/경제/wiki", "write");
    expect((await review.approve(id, "me")).status).toBe("approved");
  });

  it("발급자를 지우면 하위 토큰의 제안 승인은 proposal_agent_missing", async () => {
    config.setRules("wiki-work", { ...RULES, "업무/경제/wiki": "issue" });
    const { token } = config.createChild("wiki-work", "w1", { "업무/경제/wiki": "write" });
    const child = new ScopedVault(vault, config.agentByToken(token)!, index, wiki, review);
    const cur = await owner.read("업무/경제/wiki/금리.md");
    const res = await child.write("업무/경제/wiki/금리.md", "# 금리\n하위\n", cur.hash);
    const id = res.pending!.proposal;
    config.removeAgent("wiki-work");
    await expect(review.approve(id, "me")).rejects.toMatchObject({ code: "proposal_agent_missing", params: { name: "wiki-work-w1" } });
    expect((await review.get(id)).status).toBe("pending");
    expect((await owner.read("업무/경제/wiki/금리.md")).content).toBe(cur.content);
  });

  it("사람이 만든 에이전트를 지우면 그 에이전트의 제안 승인은 proposal_agent_missing", async () => {
    const cur = await owner.read("업무/경제/wiki/금리.md");
    const res = await agent.write("업무/경제/wiki/금리.md", "# 금리\n지움\n", cur.hash);
    config.removeAgent("wiki-work");
    await expect(review.approve(res.pending!.proposal, "me")).rejects.toMatchObject({ code: "proposal_agent_missing", params: { name: "wiki-work" } });
    expect((await review.get(res.pending!.proposal)).status).toBe("pending");
  });

  it("하위 토큰의 제안은 발급자의 지금 규칙에 깎인 권한으로 판정한다", async () => {
    config.setRules("wiki-work", { ...RULES, "업무/경제/wiki": "issue" });
    const { token } = config.createChild("wiki-work", "w1", { "업무/경제/wiki": "write" });
    const child = new ScopedVault(vault, config.agentByToken(token)!, index, wiki, review);
    const cur = await owner.read("업무/경제/wiki/금리.md");
    const res = await child.write("업무/경제/wiki/금리.md", "# 금리\n하위\n", cur.hash);
    config.setRule("wiki-work", "업무/경제/wiki", "read");
    await expect(review.approve(res.pending!.proposal, "me")).rejects.toMatchObject({ code: "forbidden_level" });
    expect((await review.get(res.pending!.proposal)).status).toBe("pending");
  });

  it("권한이 그대로면 지금처럼 승인된다", async () => {
    const cur = await owner.read("업무/경제/wiki/금리.md");
    const res = await agent.write("업무/경제/wiki/금리.md", "# 금리\n그대로\n", cur.hash);
    expect((await review.approve(res.pending!.proposal, "me")).status).toBe("approved");
    expect(withoutEdited((await owner.read("업무/경제/wiki/금리.md")).content)).toBe("# 금리\n그대로\n");
  });

  it("REST: 소유자만 목록·승인·거절·설정, 에이전트는 403", async () => {
    config.setPassword("correct horse");
    const token = config.issueToken("wiki-work");
    config.setRules("wiki-work", { ...RULES });
    const app = createApp({
      vault,
      index,
      config,
      wiki,
      ingestor,
      review,
      admin: { backups: new BackupService(vault, config, path.join(root, "backups"), () => wiki.resync()) },
    });
    const login = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "correct horse" }),
    });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const json = { "content-type": "application/json" };
    const cur = await owner.read("업무/경제/wiki/금리.md");
    const put = await app.request("/api/file", {
      method: "PUT",
      headers: { ...json, authorization: `Bearer ${token}` },
      body: JSON.stringify({ path: "업무/경제/wiki/금리.md", content: "# 금리\nREST\n", baseHash: cur.hash }),
    });
    const body = await put.json();
    expect(body.pending.proposal).toBeTruthy();
    expect((await app.request("/api/review", { headers: { authorization: `Bearer ${token}` } })).status).toBe(403);
    const list = await (await app.request("/api/review?status=pending", { headers: { cookie } })).json();
    expect(list.proposals).toHaveLength(1);
    const detail = await (await app.request(`/api/review/${body.pending.proposal}`, { headers: { cookie } })).json();
    expect(withoutEdited(detail.preview[0].after)).toBe("# 금리\nREST\n");
    const ok = await app.request(`/api/review/${body.pending.proposal}/approve`, { method: "POST", headers: { ...json, cookie }, body: "{}" });
    expect((await ok.json()).status).toBe("approved");
    const s = await app.request("/api/review/settings", { method: "PUT", headers: { ...json, cookie }, body: JSON.stringify({ reviewPaths: ["/"] }) });
    expect((await s.json()).reviewPaths).toEqual(["/"]);
    const bad = await app.request("/api/review/settings", { method: "PUT", headers: { ...json, cookie }, body: JSON.stringify({ reviewPaths: ["../x"] }) });
    expect(bad.status).toBe(400);
  });
});

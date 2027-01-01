import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withoutEdited } from "@keyring-notes/core";
import { ConfigStore } from "../src/config.js";
import type { NoteIndex } from "../src/noteindex.js";
import { ReviewQueue } from "../src/review.js";
import { ScopedVault } from "../src/scoped.js";
import { hashContent, type Vault } from "../src/vault.js";
import type { Wiki } from "../src/wiki.js";
import { agentPrincipal, openVault, ownerPrincipal, tempDir } from "./helpers.js";

let cleanup: () => Promise<void>;
let vault: Vault;
let index: NoteIndex;
let wiki: Wiki;
let config: ConfigStore;
let review: ReviewQueue;
let owner: ScopedVault;
let agent: ScopedVault;
const LOG = "일지/기록.md";
const all = () => true;
/** 수정 시각은 초 단위다. 시험이 1초 안에 끝나도 시각이 새로 적히게 시계를 넘긴다 */
const later = () => vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 90_000 });
const body = async (p: string) => withoutEdited((await owner.read(p)).content);
const write = async (p: string, content: string) => owner.write(p, content, (await owner.read(p)).hash);
const append = async (text: string, p = LOG) => (await agent.append(p, text)).pending!.proposal;

beforeEach(async () => {
  const t = await tempDir("keyring-seen-");
  cleanup = t.cleanup;
  ({ vault, index, wiki } = await openVault(path.join(t.dir, "vault")));
  config = new ConfigStore(path.join(t.dir, "config.json"));
  config.update((c) => {
    c.reviewPaths = ["일지"];
  });
  config.issueToken("writer");
  config.setRules("writer", { "/": "delete" });
  review = new ReviewQueue(vault, config);
  owner = new ScopedVault(vault, ownerPrincipal, index, wiki, review);
  agent = new ScopedVault(vault, agentPrincipal("writer", { "/": "delete" }), index, wiki, review);
  await owner.batch([{ op: "write", path: LOG, content: "첫 줄\n", baseHash: null }]);
});
afterEach(async () => {
  vi.useRealTimers();
  index.close();
  await cleanup();
});

describe("승인은 사람이 본 변경에 묶인다", () => {
  it("기다리는 제안은 지금 노트 위에서 다시 계산한 변경을 준다", async () => {
    const id = await append("에이전트 줄\n");
    await write(LOG, "첫 줄\n사람 줄\n");
    const { preview, blocked } = await review.open(id, all);
    expect(blocked).toBeUndefined();
    expect(preview.map((f) => [f.path, withoutEdited(f.before!), withoutEdited(f.after!)])).toEqual([
      [LOG, "첫 줄\n사람 줄\n", expect.stringMatching(/^첫 줄\n사람 줄\n\n?에이전트 줄\n$/)],
    ]);
  });

  it("같은 노트에 덧붙이기가 둘이면 하나를 승인한 뒤 나머지는 새로 본 뒤에 승인된다", async () => {
    const [a, b] = [await append("하나\n"), await append("둘\n")];
    const [seenA, seenB] = [(await review.open(a, all)).seen, (await review.open(b, all)).seen];
    await review.approve(a, "me", seenA);
    await expect(review.approve(b, "me", seenB)).rejects.toMatchObject({ code: "proposal_changed" });
    expect(await body(LOG)).not.toContain("둘");
    expect((await review.get(b)).status).toBe("pending");
    const again = await review.open(b, all);
    expect(again.preview[0]!.before).toContain("하나");
    await review.approve(b, "me", again.seen);
    expect(await body(LOG)).toMatch(/첫 줄\n+하나\n+둘\n/);
  });

  it("본 뒤에 사람이 고쳤으면 쓰지 않는다", async () => {
    const id = await append("에이전트 줄\n");
    const { seen } = await review.open(id, all);
    const human = await write(LOG, "첫 줄\n사람 줄\n");
    await expect(review.approve(id, "me", seen)).rejects.toMatchObject({ code: "proposal_changed" });
    expect((await owner.read(LOG)).hash).toBe(human.hash);
  });

  it("수정 시각만 새로 적힌 것은 바뀐 것이 아니다", async () => {
    const id = await append("에이전트 줄\n");
    const { seen } = await review.open(id, all);
    const before = (await owner.read(LOG)).hash;
    later();
    await owner.move(LOG, "일지/잠깐.md", before);
    later();
    await owner.move("일지/잠깐.md", LOG, (await owner.read("일지/잠깐.md")).hash);
    expect((await owner.read(LOG)).hash).not.toBe(before);
    await review.approve(id, "me", seen);
    expect(await body(LOG)).toContain("에이전트 줄");
  });

  it("새로 만드는 노트: 본 뒤에 그 자리에 생겼으면 쓰지 않는다", async () => {
    const id = await append("새 글\n", "일지/새 노트.md");
    const { seen, preview } = await review.open(id, all);
    expect(preview[0]!.before).toBeNull();
    expect(seen[0]).toMatchObject({ path: "일지/새 노트.md", before: null });
    await owner.batch([{ op: "write", path: "일지/새 노트.md", content: "사람이 먼저\n", baseHash: null }]);
    await expect(review.approve(id, "me", seen)).rejects.toMatchObject({ code: "proposal_changed" });
    expect(await body("일지/새 노트.md")).toBe("사람이 먼저\n");
  });

  describe("이동이 고치는 링크", () => {
    const TO = "일지/옛 기록.md";
    const LINKER = "일지/차례.md";
    const move = async () => (await agent.move(LOG, TO, (await owner.read(LOG)).hash)).pending!.proposal;
    const paths = (o: { preview: { path: string }[] }) => o.preview.map((f) => f.path).sort();

    it("본 뒤에 가리키는 노트가 생겼으면 쓰지 않고, 새로 본 뒤에는 그 노트의 링크까지 고친다", async () => {
      const id = await move();
      const first = await review.open(id, all);
      expect(paths(first)).toEqual([LOG, TO].sort());
      await owner.batch([{ op: "write", path: LINKER, content: "[[일지/기록]]\n", baseHash: null }]);
      await expect(review.approve(id, "me", first.seen)).rejects.toMatchObject({ code: "proposal_changed" });
      expect(await body(LOG)).toBe("첫 줄\n");
      const again = await review.open(id, all);
      expect(paths(again)).toEqual([LOG, TO, LINKER].sort());
      await review.approve(id, "me", again.seen);
      expect(await body(LINKER)).toBe("[[일지/옛 기록]]\n");
    });

    it("본 뒤에 가리키던 노트가 없어졌으면 쓰지 않는다", async () => {
      await owner.batch([{ op: "write", path: LINKER, content: "[[일지/기록]]\n", baseHash: null }]);
      const id = await move();
      const { seen } = await review.open(id, all);
      await owner.batch([{ op: "delete", path: LINKER, baseHash: (await owner.read(LINKER)).hash }]);
      await expect(review.approve(id, "me", seen)).rejects.toMatchObject({ code: "proposal_changed" });
      expect(await body(LOG)).toBe("첫 줄\n");
    });

    it("seen 을 보내지 않는 옛 화면은 제안 때 보인 노트의 링크만 고친다", async () => {
      const id = await move();
      await owner.batch([{ op: "write", path: LINKER, content: "[[일지/기록]]\n", baseHash: null }]);
      await review.approve(id, "me");
      expect(await body(LINKER)).toBe("[[일지/기록]]\n");
    });
  });

  it("여러 노트를 바꾸는 제안은 하나라도 다르면 아무것도 쓰지 않는다", async () => {
    const other = "일지/둘째.md";
    await owner.batch([{ op: "write", path: other, content: "둘째\n", baseHash: null }]);
    const { pending } = await agent.batch([
      { op: "append", path: LOG, content: "가\n" },
      { op: "append", path: other, content: "나\n" },
    ]);
    const { seen } = await review.open(pending!.proposal, all);
    await write(other, "둘째를 고침\n");
    await expect(review.approve(pending!.proposal, "me", seen)).rejects.toMatchObject({ code: "proposal_changed" });
    expect([await body(LOG), await body(other)]).toEqual(["첫 줄\n", "둘째를 고침\n"]);
  });

  it("보낸 것에 빠진 노트나 남는 노트가 있으면 거절한다", async () => {
    const id = await append("에이전트 줄\n");
    const { seen } = await review.open(id, all);
    for (const wrong of [[], [...seen, { path: "일지/없는 것.md", before: null, after: null }], [...seen, seen[0]!]])
      await expect(review.approve(id, "me", wrong)).rejects.toMatchObject({ code: "proposal_changed" });
    for (const broken of [null, "x", [{ path: LOG }], [{ path: 1, before: null, after: null }]])
      await expect(review.approve(id, "me", broken)).rejects.toMatchObject({ code: "proposal_seen_invalid" });
    expect(await body(LOG)).toBe("첫 줄\n");
  });

  it("둘이 동시에 승인해도 한 번만 들어간다", async () => {
    const id = await append("한 번만\n");
    const { seen } = await review.open(id, all);
    for (const args of [[seen], []] as const) {
      const which = args.length ? id : await append("옛 화면\n");
      const done = await Promise.allSettled([review.approve(which, "me", ...args), review.approve(which, "me", ...args)]);
      expect(done.map((d) => d.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(done.find((d) => d.status === "rejected")).toMatchObject({ reason: { code: "proposal_done" } });
    }
    expect((await body(LOG)).match(/한 번만|옛 화면/g)).toEqual(["한 번만", "옛 화면"]);
  });

  it("승인과 거절이 겹치면 먼저 온 것만 된다", async () => {
    const id = await append("에이전트 줄\n");
    const done = await Promise.allSettled([review.reject(id, "me"), review.approve(id, "me")]);
    expect(done.map((d) => d.status)).toEqual(["fulfilled", "rejected"]);
    expect(await body(LOG)).toBe("첫 줄\n");
    expect((await review.get(id)).status).toBe("rejected");
  });

  it("지금은 적용할 수 없으면 이유와 제안 때의 변경을 준다", async () => {
    const id = (await agent.write(LOG, "통째로 고침\n", (await owner.read(LOG)).hash)).pending!.proposal;
    await write(LOG, "사람이 고침\n");
    const open = await review.open(id, all);
    expect(open.blocked).toMatchObject({ code: "conflict_path", params: { path: LOG } });
    expect(withoutEdited(open.preview[0]!.before!)).toBe("첫 줄\n");
    config.setRule("writer", "일지", "read");
    expect((await review.open(id, all)).blocked?.code).toBe("forbidden_level");
    config.removeAgent("writer");
    expect((await review.open(id, all)).blocked?.code).toBe("proposal_agent_missing");
  });

  it("보는 사람이 읽을 수 없는 노트의 글은 주지 않는다. 승인은 지금 규칙대로 된다", async () => {
    const id = await append("에이전트 줄\n");
    const open = await review.open(id, () => false);
    expect(open.preview).toEqual([expect.objectContaining({ path: LOG, before: null, after: null, hidden: true })]);
    // 에이전트가 쓴 글은 연산에도 들어 있다
    expect(JSON.stringify(open)).not.toContain("에이전트 줄");
    await review.approve(id, "me", open.seen);
    expect(await body(LOG)).toContain("에이전트 줄");
    const late = (await agent.write(LOG, "통째로\n", (await owner.read(LOG)).hash)).pending!.proposal;
    await write(LOG, "사람\n");
    const blocked = await review.open(late, () => false);
    expect(blocked.preview[0]).toMatchObject({ before: null, after: null, hidden: true });
    expect(JSON.stringify(blocked)).not.toMatch(/통째로|사람/);
  });

  it("처리한 제안은 그때의 변경을 그대로 준다", async () => {
    const id = await append("에이전트 줄\n");
    await review.approve(id, "me", (await review.open(id, all)).seen);
    await write(LOG, "다 바꿈\n");
    const done = await review.open(id, all);
    expect([done.blocked, done.seen]).toEqual([undefined, []]);
    expect(withoutEdited(done.preview[0]!.before!)).toBe("첫 줄\n");
  });

  it("첨부는 글 대신 크기를 준다", async () => {
    const file = "일지/그림.png";
    await owner.batch([{ op: "put", path: file, data: new Uint8Array(3) }]);
    const { pending } = await agent.replaceAttachment(file, new Uint8Array(7), hashContent((await owner.readRaw(file)).data));
    const { preview, seen } = await review.open(pending!.proposal, all);
    expect(preview).toEqual([expect.objectContaining({ path: file, binary: true, before: null, after: null, size: { before: 3, after: 7 } })]);
    await review.approve(pending!.proposal, "me", seen);
    expect((await owner.readRaw(file)).data.length).toBe(7);
  });
});

import { mkdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UNUSED_MIN_AGE_MS } from "@keyring-notes/core";
import { createApp } from "../src/app.js";
import { BlobStore } from "../src/blobs.js";
import { ConfigStore } from "../src/config.js";
import { ReviewQueue } from "../src/review.js";
import { S3Client } from "../src/s3.js";
import { ScopedVault } from "../src/scoped.js";
import { startFakeS3 } from "./fakeS3.js";
import { BackupService } from "../src/backup.js";
import type { Op } from "../src/vault.js";
import { agentPrincipal, openVault, ownerPrincipal, tempDir } from "./helpers.js";

let cleanup: () => Promise<void>;
let env: Awaited<ReturnType<typeof setup>>;

async function setup() {
  const t = await tempDir("keyring-unused-");
  cleanup = t.cleanup;
  const v = await openVault(path.join(t.dir, "vault"));
  const config = new ConfigStore(path.join(t.dir, "config", "keyring.json"));
  const review = new ReviewQueue(v.vault, config);
  const owner = new ScopedVault(v.vault, ownerPrincipal, v.index, v.wiki, review);
  return { ...v, config, review, owner, root: v.vault.root, dir: t.dir };
}
beforeEach(async () => {
  env = await setup();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(async () => {
  vi.useRealTimers();
  env.index.close();
  await cleanup();
});

/** ctime 은 되돌릴 수 없으므로 시계를 앞으로 보낸다 */
const later = () => vi.setSystemTime(Date.now() + UNUSED_MIN_AGE_MS + 60_000);
const put = (p: string, text = "x") => ({ op: "put" as const, path: p, data: new TextEncoder().encode(text) });
const note = (p: string, content: string) => ({ op: "write" as const, path: p, content, baseHash: null });
const found = async (folder?: string) => (await env.owner.unusedAttachments({ folder })).items.map((i) => i.path).sort();
const exists = (p: string) =>
  readFile(path.join(env.root, p)).then(
    () => true,
    () => false,
  );

describe("안 쓰는 첨부 찾기", { timeout: 60_000 }, () => {
  it("범위 안의 안 쓰는 것만 낸다. 다른 워크스페이스의 노트가 쓰는 것도 쓰는 것이고, 위키 raw/ 는 뺀다", async () => {
    await env.owner.batch([
      note("W/n.md", "![[a.png]]"),
      note("V/n.md", "%% W/b.png %%"),
      ...["W/a.png", "W/b.png", "W/c.png", "V/d.png"].map((p) => put(p)),
      put("W/big.png", "xxx"),
      note("W/T/SCHEMA.md", "# T"),
      put("W/T/raw/assets/r.png"),
    ]);
    expect(await found()).toEqual([]);
    later();
    const r = await env.owner.unusedAttachments({ folder: "W" });
    expect(r.items).toMatchObject([
      { path: "W/big.png", size: 3, restorable: true },
      { path: "W/c.png", size: 1, restorable: true },
    ]);
    expect(await found()).toEqual(["V/d.png", "W/big.png", "W/c.png"]);
  });

  it("휴지통의 노트·글 첨부가 쓰는 것은 남기고, 이력의 옛 버전만 쓰는 것은 낸다", async () => {
    const { owner } = env;
    await owner.batch([
      note("W/n.md", "![[a.png]]"),
      note("W/m.md", "![[old.png]] ![[p.html]]"),
      put("W/a.png"),
      put("W/old.png"),
      put("W/in.png"),
      put("W/p.html", "<img src='in.png'>"),
    ]);
    await owner.delete("W/n.md", (await owner.read("W/n.md")).hash);
    await owner.write("W/m.md", "빈 글", (await owner.read("W/m.md")).hash);
    later();
    expect(await found()).toEqual(["W/old.png", "W/p.html"]);
    await owner.deleteUnusedAttachments((await owner.unusedAttachments()).items);
    expect(await found()).toEqual([]);
  });

  it("검토를 기다리는 제안이 쓰는 것은 남기고, 거절하면 낸다", async () => {
    const { owner, config, review, vault, index, wiki } = env;
    await owner.batch([put("W/a b.png"), put("W/x.png")]);
    config.update((c) => void (c.reviewPaths = ["W"]));
    const agent = new ScopedVault(vault, agentPrincipal("bot", { "/": "write" }), index, wiki, review);
    const { pending } = await agent.batch([{ op: "write", path: "W/n.md", content: "![](a%20b.png)", baseHash: null }]);
    later();
    expect(await found()).toEqual(["W/x.png"]);
    await review.reject(pending!.proposal, "나", "");
    expect(await found()).toEqual(["W/a b.png", "W/x.png"]);
  });

  it("서버 밖에서 넣어 아직 이력에 없는 첨부와 고친 첨부는 되살릴 수 없음이다", async () => {
    await env.owner.batch([put("W/a.png"), put("W/b.png")]);
    await writeFile(path.join(env.root, "W/out.png"), "o");
    await writeFile(path.join(env.root, "W/b.png"), "고침");
    // 복사해 넣은 파일처럼 옛 수정 시각이어도 들어온 때를 본다
    await utimes(path.join(env.root, "W/out.png"), 1, 1);
    expect(await found()).toEqual([]);
    later();
    const items = (await env.owner.unusedAttachments()).items;
    expect(Object.fromEntries(items.map((i) => [i.path, i.restorable]))).toEqual({ "W/a.png": true, "W/b.png": false, "W/out.png": false });
    // 그래도 사람이 고르면 지금 내용을 이력에 담은 뒤 지운다
    expect(await env.owner.deleteUnusedAttachments(items)).toMatchObject({ kept: [] });
    expect(await exists("W/out.png")).toBe(false);
    const [item] = (await env.owner.trash()).items;
    await env.owner.restoreTrash(item.id, []);
    expect(await readFile(path.join(env.root, "W/b.png"), "utf8")).toBe("고침");
  });

  it("볼트의 .gitignore 때문에 이력에 담지 못하는 파일은 지우지 않고 남긴다", async () => {
    await env.owner.batch([put("W/a.png")]);
    await writeFile(path.join(env.root, ".gitignore"), "*.tmp\n");
    await writeFile(path.join(env.root, "W/x.tmp"), "x");
    later();
    const { items } = await env.owner.unusedAttachments();
    expect(await env.owner.deleteUnusedAttachments(items)).toEqual({ deleted: ["W/a.png"], kept: ["W/x.tmp"] });
    expect(await exists("W/x.tmp")).toBe(true);
  });

  it("읽지 못한 노트가 있으면 하나도 내지 않고 지우지도 않는다", async () => {
    await env.owner.batch([put("W/a.png"), note("W/n.md", "")]);
    later();
    const { items } = await env.owner.unusedAttachments();
    expect(items).toHaveLength(1);
    const cleaner = vi.spyOn(env.vault, "tree").mockImplementation(async () => [
      // 폴더를 노트로 읽으면 EISDIR — 권한 오류처럼 「없음」 이 아닌 실패
      { name: "d.md", path: "W/d.md", type: "file" },
      { name: "a.png", path: "W/a.png", type: "file" },
    ]);
    await mkdir(path.join(env.root, "W/d.md"));
    expect(await env.owner.unusedAttachments()).toMatchObject({ items: [], unreadable: ["W/d.md"] });
    await expect(env.owner.deleteUnusedAttachments(items)).rejects.toMatchObject({ code: "unused_unreadable" });
    cleaner.mockRestore();
    expect(await exists("W/a.png")).toBe(true);
  });

  it("에이전트는 찾지도 지우지도 못한다. 소유자는 REST 로 한다", async () => {
    const { vault, index, wiki, review, owner, config, ingestor } = env;
    const agent = new ScopedVault(vault, agentPrincipal("bot", { "/": "delete" }), index, wiki, review);
    await expect(async () => agent.unusedAttachments()).rejects.toMatchObject({ code: "unused_owner_only" });
    await expect(async () => agent.deleteUnusedAttachments([])).rejects.toMatchObject({ code: "unused_owner_only" });
    await owner.batch([put("W/a.png")]);
    later();
    const backups = new BackupService(vault, config, path.join(env.dir, "backups"), () => wiki.resync());
    const app = createApp({ vault, index, wiki, ingestor, config, review, admin: { backups } });
    const call = (token: string, method: string, url: string, body?: unknown) =>
      app.request(url, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const { token } = config.issueDeviceToken("폰");
    const { items } = await (await call(token, "GET", "/api/unused-attachments?folder=W")).json();
    expect(items).toMatchObject([{ path: "W/a.png" }]);
    expect((await call(token, "POST", "/api/unused-attachments/delete", { files: [{ path: "W/a.png" }] })).status).toBe(400);
    expect(await (await call(token, "POST", "/api/unused-attachments/delete", { files: items })).json()).toEqual({ deleted: ["W/a.png"], kept: [] });
    const bot = config.issueToken("bot");
    expect((await call(bot, "GET", "/api/unused-attachments")).status).toBe(403);
  });
});

describe("안 쓰는 첨부 지우기", { timeout: 120_000 }, () => {
  it("그사이 쓰이거나 바뀐 것은 남기고, 나머지는 한 번에 휴지통으로 가서 되살아난다", async () => {
    const { owner } = env;
    await owner.batch(["a", "b", "c", "d"].map((n) => put(`W/${n}.png`, n)));
    later();
    const { items } = await owner.unusedAttachments();
    await owner.write("W/n.md", "![[a.png]]", null);
    await writeFile(path.join(env.root, "W/b.png"), "달라짐");
    const r = await owner.deleteUnusedAttachments(items);
    expect({ deleted: r.deleted.sort(), kept: r.kept.sort() }).toEqual({ deleted: ["W/c.png", "W/d.png"], kept: ["W/a.png", "W/b.png"] });
    const [item] = (await owner.trash()).items;
    expect(item).toMatchObject({ attachments: ["W/c.png", "W/d.png"], lost: 0 });
    await owner.restoreTrash(item.id, []);
    expect(await readFile(path.join(env.root, "W/c.png"), "utf8")).toBe("c");
  });

  it("판정한 뒤 커밋 직전에 끼어든 저장이 쓰게 된 것도 남긴다", async () => {
    const { owner, vault } = env;
    await owner.batch([put("W/a.png"), put("W/b.png")]);
    later();
    const { items } = await owner.unusedAttachments();
    const batch = vault.batch.bind(vault);
    let calls = 0;
    vi.spyOn(vault, "batch").mockImplementation(async (ops: Op[], author, opts) => {
      if (calls++ === 0) await batch([note("W/n.md", "![[a.png]]")], author);
      return batch(ops, author, opts);
    });
    expect(await owner.deleteUnusedAttachments(items)).toEqual({ deleted: ["W/b.png"], kept: ["W/a.png"] });
    expect(calls).toBe(2);
    expect(await exists("W/a.png")).toBe(true);
  });

  it("일괄 쓰기 한도(500)를 넘으면 나눠 지우고, 모두 되살릴 수 있다", async () => {
    const { owner } = env;
    const all = Array.from({ length: 620 }, (_, i) => `W/${i}.png`);
    for (let i = 0; i < all.length; i += 500) await owner.batch(all.slice(i, i + 500).map((p) => put(p, p)));
    await owner.write("W/n.md", "", null);
    later();
    const r = await owner.deleteUnusedAttachments((await owner.unusedAttachments()).items);
    expect(r).toMatchObject({ kept: [] });
    expect(r.deleted).toHaveLength(620);
    const { items } = await owner.trash();
    expect(items.map((i) => i.attachments.length).sort()).toEqual([120, 500]);
    for (const i of items) await owner.restoreTrash(i.id, []);
    expect(await readFile(path.join(env.root, "W/619.png"), "utf8")).toBe("W/619.png");
    expect((await owner.trash()).items).toEqual([]);
  });

  it("사라진 파일은 남긴 것으로 센다", async () => {
    await env.owner.batch([put("W/a.png"), put("W/b.png")]);
    later();
    const { items } = await env.owner.unusedAttachments();
    await rm(path.join(env.root, "W/a.png"));
    expect(await env.owner.deleteUnusedAttachments(items)).toEqual({ deleted: ["W/b.png"], kept: ["W/a.png"] });
  });
});

describe("S3 에 둔 첨부", { timeout: 60_000 }, () => {
  it("올라간 것은 되살릴 수 있고, S3 를 끄거나 아직 못 올렸으면 되살릴 수 없음이다", async () => {
    const fake = await startFakeS3();
    const v = await openVault(path.join(env.dir, "s3"), { init: false });
    const blobs = new BlobStore(v.vault, new S3Client(fake.config), 10);
    await v.wiki.prepare();
    await blobs.attach();
    await v.vault.init();
    const owner = new ScopedVault(v.vault, ownerPrincipal, v.index, v.wiki);
    await owner.batch([put("W/big.bin", "0123456789abcdef")]);
    await fake.close();
    await owner.batch([put("W/late.bin", "fedcba9876543210")]);
    later();
    const restorable = async () => Object.fromEntries((await owner.unusedAttachments()).items.map((i) => [i.path, i.restorable]));
    expect(await restorable()).toEqual({ "W/big.bin": true, "W/late.bin": false });
    const { items } = await owner.unusedAttachments();
    v.vault.blobSource = null;
    expect(await restorable()).toEqual({ "W/big.bin": false, "W/late.bin": false });
    // 되살릴 수 있다고 보고 고른 것은 이제 그렇지 않으면 남긴다
    expect(await owner.deleteUnusedAttachments(items.filter((i) => i.restorable))).toEqual({ deleted: [], kept: ["W/big.bin"] });
    v.index.close();
  });
});

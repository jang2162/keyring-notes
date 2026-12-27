import { describe, expect, it } from "vitest";
import { ConflictError, LocalVault, MemoryStore, SyncEngine } from "../src/index.js";
import { FakeServer } from "./fakeServer.js";

/**
 * 동기화한 뒤에도 서버의 노트는 같은 노트다. 서버는 링크로 공유한 노트를 이동으로 따라가고, 지우면 닫는다.
 * 노트마다 바뀌지 않는 표시(#id)를 글에 넣고, 공유가 다른 표시의 글을 보이는지 본다. 닫히는 것은 괜찮다
 */
const ID = /#(n\d+)/;
const idOf = (text: string) => ID.exec(text)?.[1] ?? "?";

/** 공유를 흉내 내는 서버: 이동을 따라가고, 지우면 닫힌다. 바뀔 때마다 보이는 글이 그 노트의 것인지 본다 */
class SharingServer extends FakeServer {
  /** 공유한 노트의 표시 → 지금 자리 */
  shares = new Map<string, string>();
  wrong: string[] = [];
  hook: () => Promise<void> = async () => undefined;
  share(path: string) {
    this.shares.set(idOf(this.text(path)!), path);
  }
  look(what: string) {
    for (const [id, p] of this.shares) {
      const seen = idOf(this.text(p) ?? "");
      if (seen !== id) this.wrong.push(`${what}: ${id} 의 공유(${p})에 ${seen} 이 보인다`);
    }
  }
  close(path: string) {
    for (const [id, p] of this.shares) if (p === path) this.shares.delete(id);
  }
  override async manifest() {
    await this.hook();
    return super.manifest();
  }
  override async write(path: string, content: string, baseHash: string | null) {
    await this.hook();
    const r = await super.write(path, content, baseHash);
    this.look(`쓰기 ${path}`);
    return r;
  }
  override async remove(path: string, baseHash: string) {
    await this.hook();
    await super.remove(path, baseHash);
    this.close(path);
  }
  override async move(moves: { from: string; to: string; baseHash: string }[]) {
    await this.hook();
    await super.move(moves);
    const to = new Map(moves.map((m) => [m.from, m.to]));
    for (const [id, p] of this.shares) if (to.has(p)) this.shares.set(id, to.get(p)!);
    this.look(`이동 ${moves.map((m) => `${m.from}→${m.to}`).join()}`);
  }
}

async function start(paths: string[]) {
  const server = new SharingServer();
  let n = 0;
  const text = (more = "") => `#n${n++} ${more}\n\n가운데\n\n끝\n`;
  for (const p of paths) await server.put(p, text());
  const store = new MemoryStore();
  const open = async () => {
    const v = new LocalVault(store, { author: "맥" });
    await v.open();
    return { v, sync: new SyncEngine(v, server) };
  };
  return { server, store, open, text, ...(await open()) };
}
const clean = async (sync: SyncEngine) => {
  const r = await sync.run();
  expect([r.pulled, r.pushed, r.deletedLocal, r.deletedRemote, r.conflicts, r.skipped, r.errors].flat()).toEqual([]);
};

describe("서버의 노트는 언제나 같은 노트다", () => {
  it("옮긴 자리를 다시 만들어 그것도 옮기면, 처음 노트가 처음 옮긴 자리로 간다", async () => {
    const { server, v, sync, text } = await start(["모임.md"]);
    await sync.run();
    server.share("모임.md");
    await v.moveNode("모임", "지난 모임");
    await v.write("모임.md", text("비공개"), null);
    await v.moveNode("모임", "이번 모임");
    await sync.run();
    expect(server.moved).toEqual([["모임.md", "지난 모임.md"]]);
    expect([idOf(server.text("지난 모임.md")!), idOf(server.text("이번 모임.md")!)]).toEqual(["n0", "n1"]);
    expect([server.wrong, [...server.shares]]).toEqual([[], [["n0", "지난 모임.md"]]]);
    await clean(sync);
  });

  it("이미 동기화한 옛 이동을 다시 쓰지 않는다", async () => {
    const { server, v, sync, text } = await start(["모임.md"]);
    await sync.run();
    await v.moveNode("모임", "지난 모임");
    await sync.run();
    await v.write("모임.md", text(), null);
    await sync.run();
    server.share("모임.md");
    await v.moveNode("모임", "이번 모임");
    await sync.run();
    expect(server.moved.at(-1)).toEqual(["모임.md", "이번 모임.md"]);
    expect([server.wrong, [...server.shares]]).toEqual([[], [["n1", "이번 모임.md"]]]);
  });

  it("일부만 된 동기화 뒤에도 앞의 이동을 다시 쓰지 않는다", async () => {
    const { server, v, sync, text } = await start(["모임.md"]);
    await sync.run();
    await v.moveNode("모임", "지난 모임");
    await v.write("모임.md", text(), null);
    await v.write("힣.md", text(), null);
    // 이동과 새 모임까지는 가고, 맨 뒤의 노트에서 끊긴다
    const { write } = server;
    server.write = async (p, c, b) => {
      if (p === "힣.md") throw new TypeError("fetch failed");
      return write.call(server, p, c, b);
    };
    await expect(sync.run()).rejects.toThrow();
    server.write = write;
    server.share("모임.md");
    server.share("지난 모임.md");
    await v.moveNode("지난 모임", "더 지난 모임");
    await sync.run();
    expect(server.moved).toEqual([
      ["모임.md", "지난 모임.md"],
      ["지난 모임.md", "더 지난 모임.md"],
    ]);
    expect([server.wrong, server.shares.get("n1"), server.shares.get("n0")]).toEqual([[], "모임.md", "더 지난 모임.md"]);
    await clean(sync);
  });

  it.each(["지우고", "옮기고 옮길 자리는 막힌 채"])("%s 같은 이름으로 새로 만든 노트는 고친 것으로 보내지 않는다", async (how) => {
    const { server, v, sync, text } = await start(["모임.md"]);
    await sync.run();
    server.share("모임.md");
    if (how === "지우고") await v.remove("모임.md", (await v.read("모임.md")).hash);
    else {
      await v.moveNode("모임", "지난 모임");
      server.move = async () => {
        throw new ConflictError(null);
      };
    }
    await v.write("모임.md", text("비공개"), null);
    await sync.run();
    expect([server.wrong, [...server.shares]]).toEqual([[], []]);
    expect(idOf(server.text("모임.md")!)).toBe("n1");
    await clean(sync);
  });

  it("새로 만든 노트와 서버에서 고친 앞의 노트를 합치지 않는다", async () => {
    const { server, v, sync, text } = await start(["모임.md"]);
    await sync.run();
    server.share("모임.md");
    await v.remove("모임.md", (await v.read("모임.md")).hash);
    await v.write("모임.md", text(), null);
    await server.put("모임.md", `${server.text("모임.md")}서버가 덧붙임\n`);
    const r = await sync.run();
    expect(server.wrong).toEqual([]);
    expect(r.conflicts).toHaveLength(1);
    expect(idOf(server.text(r.conflicts[0].copy)!)).toBe("n1");
  });

  it("옮길 자리를 비워 주는 이동이 먼저 간다", async () => {
    const { server, v, sync } = await start(["a.md", "b.md", "c.md"]);
    await sync.run();
    for (const p of ["a.md", "b.md", "c.md"]) server.share(p);
    await v.moveNode("c", "d");
    await v.moveNode("b", "c");
    await v.moveNode("a", "b");
    await sync.run();
    expect(Object.fromEntries(server.shares)).toEqual({ n0: "b.md", n1: "c.md", n2: "d.md" });
    expect(server.wrong).toEqual([]);
    await clean(sync);
  });

  it("보내는 사이에 옮기고 새로 만든 것은 다음 동기화로 미룬다", async () => {
    const { server, v, sync, text } = await start(["a.md", "모임.md"]);
    await sync.run();
    server.share("모임.md");
    for (const p of ["a.md", "모임.md"]) await v.write(p, (await v.read(p)).content + "고침\n", (await v.read(p)).hash);
    let done = false;
    server.hook = async () => {
      if (done || idOf(server.text("a.md")!) === "?" || !server.text("a.md")!.includes("고침")) return;
      done = true;
    };
    const { write } = server;
    server.write = async (p, c, b) => {
      const r = await write.call(server, p, c, b);
      if (p === "a.md") {
        await v.moveNode("모임", "지난 모임");
        await v.write("모임.md", text("비공개"), null);
      }
      return r;
    };
    await sync.run();
    server.write = write;
    expect(server.wrong).toEqual([]);
    await sync.run();
    expect([server.wrong, [...server.shares]]).toEqual([[], [["n1", "지난 모임.md"]]]);
    await clean(sync);
  });

  it.each(["옛 상태", "잘린 기록", "깨진 줄"])("%s 라 어디까지 보냈는지 모르면 이동으로 보내지 않는다", async (why) => {
    const s = await start(["모임.md"]);
    await s.sync.run();
    s.server.share("모임.md");
    if (why === "옛 상태") {
      const { server, base, lastSync } = JSON.parse(s.store.meta.get("sync.json")!);
      s.store.meta.set("sync.json", JSON.stringify({ server, base, lastSync }));
    }
    if (why === "잘린 기록") s.store.meta.set("journal.jsonl", "");
    if (why === "깨진 줄") s.store.meta.set("journal.jsonl", `${s.store.meta.get("journal.jsonl")}{"id":"x","fi\n`);
    const { v, sync } = await s.open();
    await v.moveNode("모임", "지난 모임");
    await sync.run();
    expect([s.server.moved, [...s.server.files.keys()], [...s.server.shares]]).toEqual([[], ["지난 모임.md"], []]);
    // 한 번 동기화한 뒤로는 다시 따라간다
    s.server.share("지난 모임.md");
    await v.moveNode("지난 모임", "옛 모임");
    await sync.run();
    expect([s.server.moved, [...s.server.shares]]).toEqual([[["지난 모임.md", "옛 모임.md"]], [["n0", "옛 모임.md"]]]);
  });

  it("옛 버전의 앱이 그 사이에 동기화했으면 앞에 적어 둔 자리를 믿지 않는다", async () => {
    const s = await start(["모임.md"]);
    await s.sync.run();
    const before = JSON.parse(s.store.meta.get("sync.json")!);
    await s.v.moveNode("모임", "지난 모임");
    await s.v.write("모임.md", s.text(), null);
    await s.sync.run();
    s.server.share("모임.md");
    // 옛 버전은 모르는 값을 그대로 두고 base 와 lastSync 만 새로 적는다
    const { base } = JSON.parse(s.store.meta.get("sync.json")!);
    s.store.meta.set("sync.json", JSON.stringify({ ...before, base, lastSync: "2099-01-01T00:00:00.000Z" }));
    const { v, sync } = await s.open();
    await v.moveNode("지난 모임", "더 지난 모임");
    const n = s.server.moved.length;
    await v.write("모임.md", `${(await v.read("모임.md")).content}고침\n`, (await v.read("모임.md")).hash);
    await sync.run();
    expect(s.server.moved.slice(n)).toEqual([]);
    expect([s.server.wrong, [...s.server.shares]]).toEqual([[], [["n1", "모임.md"]]]);
    await clean(sync);
  });

  it("앱의 기록에 없던 노트를 밖에서 지우고 앱에서 같은 이름으로 만들어도 다른 노트로 안다", async () => {
    const s = await start(["a.md"]);
    s.store.touch("a.md", s.server.text("a.md")!);
    await s.v.rescan();
    await s.sync.run();
    s.server.share("a.md");
    await s.store.remove("a.md");
    await s.v.rescan();
    await s.v.write("a.md", s.text("비공개"), null);
    await s.sync.run();
    expect([s.server.wrong, [...s.server.shares]]).toEqual([[], []]);
    await clean(s.sync);
  });

  it("다른 창에서 옮기고 새로 만든 것도 따라간다", async () => {
    const s = await start(["모임.md"]);
    await s.sync.run();
    s.server.share("모임.md");
    const other = await s.open();
    await other.v.moveNode("모임", "지난 모임");
    await other.v.write("모임.md", s.text("비공개"), null);
    await s.sync.run();
    expect([s.server.wrong, [...s.server.shares]]).toEqual([[], [["n0", "지난 모임.md"]]]);
    await clean(s.sync);
  });

  it("고치기만 한 노트의 공유는 닫히지 않는다. 앱 밖에서 고치거나 처음부터 양쪽에 있던 것도 같다", async () => {
    const s = await start(["a.md", "b.md", "c.md"]);
    // 연결하기 전부터 같은 파일이 있었다. 앱의 기록에는 없다
    for (const p of ["a.md", "b.md", "c.md"]) s.store.touch(p, s.server.text(p)!);
    await s.v.rescan();
    await s.sync.run();
    for (const p of ["a.md", "b.md", "c.md"]) s.server.share(p);
    s.store.touch("a.md", `${s.server.text("a.md")}밖에서\n`);
    await s.v.rescan();
    await s.v.write("a.md", `${(await s.v.read("a.md")).content}앱에서\n`, (await s.v.read("a.md")).hash);
    s.store.touch("b.md", `${s.server.text("b.md")}밖에서\n`);
    await s.v.moveNode("c", "c2");
    await s.sync.run();
    expect(s.server.text("a.md")).toContain("앱에서");
    expect(s.server.text("b.md")).toContain("밖에서");
    expect(Object.fromEntries(s.server.shares)).toEqual({ n0: "a.md", n1: "b.md", n2: "c2.md" });
    await clean(s.sync);
  });

  it("무작위로 옮기고, 만들고, 지우고, 고치고, 되돌리고, 끊겨도 공유에 다른 노트가 보이지 않는다", async () => {
    // 더 많이 돌릴 때: KEYRING_SYNC_SEEDS=20000
    const { env } = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process;
    const seeds = Number(env.KEYRING_SYNC_SEEDS ?? 400);
    const total = { moved: 0, open: 0, rolled: 0 };
    for (let seed = 1; seed <= seeds; seed++) await play(seed, total);
    // 시험이 정말로 이동과 공유를 겪었는가
    expect(total.moved).toBeGreaterThan(seeds);
    expect(total.open).toBeGreaterThan(seeds);
    expect(total.rolled).toBeGreaterThan(seeds / 10);
  }, 600_000);
});

/** 자리가 몇 개뿐이라 같은 이름이 자주 겹친다 */
const PLACES = ["a", "b", "c", "묶음", "묶음/a", "묶음/b"];
const SPARE = [...PLACES, "d", "e", "묶음/c", "상자/a"];
async function play(seed: number, total: { moved: number; open: number; rolled: number }) {
  let x = seed * 2654435761;
  const rnd = (n: number) => {
    x = (Math.imul(x ^ (x >>> 15), 2246822519) + 0x9e3779b9) | 0;
    return ((x ^ (x >>> 13)) >>> 0) % n;
  };
  const pick = <T>(list: readonly T[]) => list[rnd(list.length)]!;
  const s = await start(["a.md", "b.md", "묶음.md", "묶음/a.md"]);
  let { v, sync } = s;
  const log: string[] = [];
  const at = (p: string) => `${p}.md`;
  const local = async () => [...(await v.snapshot()).keys()].filter((p) => p.endsWith(".md"));

  const edit = async () => {
    const all = await local();
    if (all.length === 0) return;
    const p = pick(all);
    const d = await v.read(p);
    log.push(`고침 ${p}`);
    await v.write(p, rnd(2) ? d.content.replace("끝", `끝${rnd(100)}`) : d.content.replace("가운데", `가운데${rnd(100)}`), d.hash);
  };
  const act = async (): Promise<void> => {
    const kind = rnd(12);
    if (kind < 4) {
      const all = await local();
      const [from, to] = [all.length > 0 && rnd(3) ? pick(all).slice(0, -3) : pick(PLACES), pick(SPARE)];
      log.push(`옮김 ${from}→${to}`);
      await v.moveNode(from, to);
    } else if (kind < 6) {
      const p = pick(PLACES);
      const content = s.text();
      log.push(`만듦 ${p} ${idOf(content)}`);
      await v.write(at(p), content, null);
    } else if (kind === 6) {
      const p = pick(PLACES);
      log.push(`지움 ${p}`);
      await v.deleteNode(p);
    } else if (kind === 7) {
      const { items } = v.trash();
      log.push("되살림");
      if (items?.length) await v.restoreTrash(pick(items).id);
    } else if (kind === 8) {
      const p = pick(await local());
      const [rev] = v.history(p).slice(1);
      log.push(`되돌림 ${p}`);
      // 이력은 자리의 것이라 전에 거기 있던 다른 노트의 글도 고를 수 있다. 그것은 사람이 글을 바꾼 것이라 보지 않는다
      const now = await v.read(p);
      const then = rev ? await v.revision(p, rev.rev) : null;
      if (rev && then && idOf(then) === idOf(now.content)) {
        total.rolled++;
        await v.rollback(p, rev.rev, now.hash);
      }
    } else if (kind === 9) {
      log.push("다시 켬");
      ({ v, sync } = await s.open());
    } else await edit();
  };
  /** 규칙에 걸려 못 하는 일(빈 자리, 찬 자리)은 넘어간다 */
  const attempt = (f: () => Promise<void>) => f().catch((e) => void log.push(`  못 함: ${(e as { code?: string }).code ?? e}`));

  const serverSide = async () => {
    const files = [...s.server.files.keys()];
    if (files.length === 0) return;
    const p = pick(files);
    if (rnd(4) === 0) {
      log.push(`서버가 지움 ${p}`);
      s.server.files.delete(p);
      s.server.close(p);
    } else {
      log.push(`서버가 고침 ${p}`);
      await s.server.put(p, s.server.text(p)!.replace("끝", `끝s${rnd(100)}`));
    }
  };
  let left = Infinity;
  let during = 0;
  s.server.hook = async () => {
    if (left-- <= 0) throw new TypeError("fetch failed");
    if (during > 0 && rnd(3) === 0) {
      during--;
      await attempt(rnd(4) ? act : serverSide);
    }
  };
  const run = async (mode: number) => {
    left = mode === 0 ? rnd(6) : Infinity;
    during = mode === 1 ? 2 : 0;
    log.push(`동기화${mode === 0 ? `(${left} 번 뒤 끊김)` : mode === 1 ? "(사이에 바뀜)" : ""}`);
    await sync.run().catch((e) => {
      if (!(e instanceof TypeError)) throw e;
    });
    during = 0;
    for (const p of s.server.files.keys())
      if (rnd(3) === 0 && ![...s.server.shares.values()].includes(p) && !s.server.shares.has(idOf(s.server.text(p)!))) s.server.share(p);
  };

  await run(9);
  for (let i = 0; i < 25; i++) {
    const kind = rnd(10);
    if (kind < 6) await attempt(act);
    else if (kind < 7) await attempt(serverSide);
    else await run(rnd(4));
    if (s.server.wrong.length > 0) break;
  }
  if (s.server.wrong.length === 0) {
    for (let i = 0; i < 4; i++) await run(9);
    const r = await sync.run();
    const same = async () => Object.fromEntries((await Promise.all([...(await v.snapshot())].map(async ([p, f]) => [p, f.hash]))) as [string, string][]);
    expect([[r.pushed, r.pulled, r.conflicts, r.errors, r.skipped].flat(), await same()], `seed ${seed}\n${log.join("\n")}`).toEqual([
      [],
      Object.fromEntries([...s.server.files].map(([p, f]) => [p, f.hash])),
    ]);
  }
  total.moved += s.server.moved.length;
  total.open += s.server.shares.size;
  expect(s.server.wrong, `seed ${seed}\n${log.join("\n")}`).toEqual([]);
}

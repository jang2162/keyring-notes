import { readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { BackupService } from "../src/backup.js";
import { ConfigStore } from "../src/config.js";
import { ChangeFeed } from "../src/events.js";
import { ScopedVault } from "../src/scoped.js";
import { openVault, ownerPrincipal, tempDir } from "./helpers.js";

interface Message {
  event: string;
  data: { rev?: string | null; revs?: string[]; paths?: string[]; all?: boolean };
}

/** SSE 응답을 하나씩 읽는다 */
function reader(res: Response) {
  const r = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  return {
    /** 다음 알림. 끊겼으면 null */
    async next(): Promise<Message | null> {
      for (;;) {
        const end = buf.indexOf("\n\n");
        if (end >= 0) {
          const [event, data] = buf
            .slice(0, end)
            .split("\n")
            .map((l) => l.slice(l.indexOf(": ") + 2));
          buf = buf.slice(end + 2);
          return { event, data: JSON.parse(data) };
        }
        const { done, value } = await r.read();
        if (done) return null;
        buf += decoder.decode(value, { stream: true });
      }
    },
    cancel: () => r.cancel(),
  };
}

const json = { "content-type": "application/json" };
let env: Awaited<ReturnType<typeof setup>>;

async function setup() {
  const t = await tempDir("keyring-events-");
  const dir = path.join(t.dir, "vault");
  const v = await openVault(dir);
  const config = new ConfigStore(path.join(t.dir, "config", "keyring.json"));
  config.setPassword("correct horse");
  const feed = new ChangeFeed({ quietMs: 20, maxWaitMs: 100 });
  v.vault.onAnnounce((c) => feed.publish(c));
  config.onSave = () => feed.recheck();
  const backups = new BackupService(v.vault, config, path.join(t.dir, "backups"), () => v.wiki.resync());
  const app = createApp({ ...v, config, admin: { backups }, feed });
  const owner = new ScopedVault(v.vault, ownerPrincipal, v.index, v.wiki);
  const login = async () => {
    const res = await app.request("/api/auth/login", { method: "POST", headers: json, body: JSON.stringify({ password: "correct horse" }) });
    return { cookie: res.headers.get("set-cookie")!.split(";")[0] };
  };
  const listen = async (headers: Record<string, string>) => reader(await app.request("/api/events", { headers }));
  const states = async (headers: Record<string, string>, paths: unknown, hashes?: Record<string, string>) =>
    app.request("/api/file/state", { method: "POST", headers: { ...json, ...headers }, body: JSON.stringify({ paths, hashes }) });
  return { ...v, dir, config, feed, app, owner, login, listen, states, cleanup: t.cleanup };
}

beforeEach(async () => {
  env = await setup();
});
afterEach(async () => {
  env.feed.close();
  await env.cleanup();
});

describe("GET /api/events", () => {
  it("소유자에게 바뀐 경로와 커밋만 알린다", async () => {
    const { login, listen, owner, vault, app } = env;
    const cookie = await login();
    const res = await app.request("/api/events", { headers: cookie });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("cache-control")).toContain("no-transform");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    await reader(res).cancel();

    const s = await listen(cookie);
    expect(await s.next()).toEqual({ event: "hello", data: { rev: await vault.git.head() } });
    const a = await owner.write("W/a.md", "비밀 글", null);
    expect(await s.next()).toEqual({ event: "change", data: { revs: [a.rev], paths: ["W/a.md"] } });
    const m = await owner.move("W/a.md", "W/b.md", a.hash);
    const moved = await s.next();
    expect(moved?.data.revs).toEqual([m.rev]);
    expect([...(moved?.data.paths ?? [])].sort()).toEqual(["W/a.md", "W/b.md"]);
  });

  it("자동 저장이 앞 커밋을 고쳐 써도 응답의 커밋과 알림의 커밋이 같다(이 창의 저장을 가리는 근거)", async () => {
    const { login, listen, owner } = env;
    const first = await owner.write("W/a.md", "하나", null, { coalesce: true });
    const s = await listen(await login());
    await s.next();
    const second = await owner.write("W/a.md", "하나 둘", first.hash, { coalesce: true });
    expect((await s.next())?.data.revs).toEqual([second.rev]);
  });

  it("에이전트 토큰과 로그인하지 않은 요청은 거절한다", async () => {
    const { app, config, states, feed } = env;
    const token = config.issueToken("bot");
    config.setRules("bot", { "/": "delete" });
    const auth = { authorization: `Bearer ${token}` };
    const res = await app.request("/api/events", { headers: auth });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("events_owner_only");
    expect((await states(auth, ["W/a.md"])).status).toBe(403);
    expect((await app.request("/api/events")).status).toBe(401);
    expect(feed.size).toBe(0);
  });

  it("로그아웃은 그 세션만, 비밀번호를 바꾸면 세션 전부를 끊는다", async () => {
    const { app, login, listen, config, feed } = env;
    const one = await login();
    const two = await login();
    const a = await listen(one);
    const b = await listen(two);
    await a.next();
    await b.next();
    await app.request("/api/auth/logout", { method: "POST", headers: { ...json, ...one }, body: "{}" });
    expect(await a.next()).toBeNull();
    expect(feed.size).toBe(1);
    config.setPassword("battery staple");
    expect(await b.next()).toBeNull();
    expect(feed.size).toBe(0);
  });

  it("같은 세션 쿠키의 연결만 넷까지 함께 센다", async () => {
    const { login, listen, feed } = env;
    const one = await login();
    const other = await listen(await login());
    await other.next();
    const windows = [];
    for (let i = 0; i < 5; i++) {
      windows.push(await listen(one));
      await windows[i].next();
    }
    expect((await windows[0].next())?.event).toBe("full");
    expect(await windows[0].next()).toBeNull();
    expect(feed.size).toBe(5);
    await env.owner.write("W/a.md", "글", null);
    for (const s of [other, ...windows.slice(1)]) expect((await s.next())?.event).toBe("change");
  });

  it("기기 토큰은 받고, 기기를 끊으면 끊는다", async () => {
    const { app, listen, config } = env;
    const res = await app.request("/api/auth/device", { method: "POST", headers: json, body: JSON.stringify({ password: "correct horse", name: "노트북" }) });
    const { token, id } = await res.json();
    const s = await listen({ authorization: `Bearer ${token}` });
    expect((await s.next())?.event).toBe("hello");
    config.removeDevice(id);
    expect(await s.next()).toBeNull();
  });

  it("한 커밋의 큰 일괄 쓰기와 이어진 쓰기를 모아 보낸다", async () => {
    const { login, listen, owner } = env;
    const s = await listen(await login());
    await s.next();
    await owner.batch(Array.from({ length: 500 }, (_, i) => ({ op: "write" as const, path: `W/n${i}.md`, content: `글 ${i}`, baseHash: null })));
    const big = await s.next();
    expect(big?.data.all).toBe(true);
    expect(big?.data.paths).toEqual([]);
    const revs = [];
    for (let i = 0; i < 3; i++) revs.push((await owner.write(`W/x${i}.md`, "글", null)).rev);
    const got: string[] = [];
    let messages = 0;
    while (got.length < 3) {
      got.push(...((await s.next())?.data.revs ?? []));
      messages++;
    }
    expect(got).toEqual(revs);
    expect(messages).toBeLessThanOrEqual(3);
  });

  it("서버 밖에서 고친 파일은 서버가 알아채 커밋할 때 알린다", async () => {
    const { login, listen, owner, vault, dir } = env;
    await owner.write("W/a.md", "글", null);
    const s = await listen(await login());
    await s.next();
    await writeFile(path.join(dir, "W/a.md"), "밖에서 고침");
    await writeFile(path.join(dir, "W/한글 이름.md"), "새 글");
    const rev = await vault.absorbOutsideChanges();
    expect(await s.next()).toEqual({ event: "change", data: { revs: [rev], paths: ["W/a.md", "W/한글 이름.md"] } });
  });
});

describe("ChangeFeed", () => {
  const open = (feed: ChangeFeed, extra: Partial<Parameters<ChangeFeed["open"]>[0]> = {}) =>
    reader(feed.open({ allowed: () => true, head: async () => "r0", ...extra }));
  afterEach(() => vi.useRealTimers());

  it("전체 한도를 넘으면 가장 오래된 연결에 알리고 끊고, 새 연결은 받는다", async () => {
    const feed = new ChangeFeed({ maxClients: 2 });
    const first = open(feed);
    await first.next();
    open(feed);
    const last = open(feed);
    expect((await first.next())?.event).toBe("full");
    expect(await first.next()).toBeNull();
    expect((await last.next())?.event).toBe("hello");
    expect(feed.size).toBe(2);
    feed.close();
  });

  it("세션이 없는 연결(기기)은 세션 한도에 걸리지 않고, 남의 세션의 자리를 빼앗지 않는다", async () => {
    const feed = new ChangeFeed({ maxPerSession: 2 });
    for (let i = 0; i < 5; i++) open(feed);
    expect(feed.size).toBe(5);
    open(feed, { session: "a" });
    for (let i = 0; i < 4; i++) open(feed, { session: "b" });
    expect(feed.size).toBe(8);
    feed.close();
  });

  it("받는 쪽이 끊으면 자리를 비우고, 남은 연결이 없으면 타이머도 멈춘다", async () => {
    vi.useFakeTimers();
    const feed = new ChangeFeed();
    const a = open(feed);
    await a.next();
    expect(vi.getTimerCount()).toBe(1);
    await a.cancel();
    expect(feed.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    feed.publish({ rev: "r1", paths: ["a.md"] });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("조용해도 주기적으로 신호를 보내고, 그때 끝난 세션을 끊는다", async () => {
    vi.useFakeTimers();
    let ok = true;
    const feed = new ChangeFeed({ pingMs: 1000 });
    const s = open(feed, { allowed: () => ok });
    await s.next();
    await vi.advanceTimersByTimeAsync(1000);
    expect((await s.next())?.event).toBe("ping");
    ok = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(await s.next()).toBeNull();
  });

  it("읽지 않는 연결은 쌓아 두지 않고 끊는다", async () => {
    vi.useFakeTimers();
    const feed = new ChangeFeed({ quietMs: 1 });
    open(feed);
    for (let i = 0; i < 100; i++) {
      feed.publish({ rev: `r${i}`, paths: ["a.md"] });
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(feed.size).toBe(0);
  });

  it("쓰기가 이어져도 정한 시간을 넘겨 미루지 않는다", async () => {
    vi.useFakeTimers();
    const feed = new ChangeFeed({ quietMs: 100, maxWaitMs: 300 });
    const s = open(feed);
    await s.next();
    for (let i = 0; i < 5; i++) {
      feed.publish({ rev: `r${i}`, paths: [`${i}.md`] });
      await vi.advanceTimersByTimeAsync(80);
    }
    expect((await s.next())?.data.revs).toEqual(["r0", "r1", "r2", "r3"]);
    feed.close();
  });

  it("끄면 열린 응답을 모두 끝낸다", async () => {
    const feed = new ChangeFeed();
    const s = open(feed);
    await s.next();
    feed.close();
    expect(await s.next()).toBeNull();
    expect(await open(feed).next()).toBeNull();
  });
});

describe("POST /api/file/state", () => {
  const files = async (paths: string[]) => (await (await env.states(await env.login(), paths)).json()).files;

  it("지금 해시, 지운 것, 옮겨 간 자리", async () => {
    const { owner } = env;
    const a = await owner.write("W/a.md", "가", null);
    const b = await owner.write("W/b.md", "나", null);
    const c = await owner.write("W/c.md", "다", null);
    await owner.delete("W/b.md", b.hash);
    const c2 = await owner.move("W/c.md", "W/d.md", c.hash);
    await owner.move("W/d.md", "X/e.md", c2.hash);
    expect(await files(["W/a.md", "W/b.md", "W/c.md", "W/없음.md"])).toEqual([
      { path: "W/a.md", hash: a.hash },
      { path: "W/b.md", hash: null },
      { path: "W/c.md", hash: null, movedTo: "X/e.md" },
      { path: "W/없음.md", hash: null },
    ]);
  });

  it("옮긴 뒤 그 자리에서 지웠으면 옮겨 간 자리를 말하지 않는다", async () => {
    const { owner } = env;
    const a = await owner.write("W/a.md", "가", null);
    const moved = await owner.move("W/a.md", "W/b.md", a.hash);
    await owner.delete("W/b.md", moved.hash);
    expect(await files(["W/a.md"])).toEqual([{ path: "W/a.md", hash: null }]);
  });

  it("노드를 옮기면 하위 노트도 따라간다", async () => {
    const { owner } = env;
    await owner.write("W/a.md", "가", null);
    await owner.write("W/a/b.md", "나", null);
    await owner.moveNode("W/a", "W/z");
    expect(await files(["W/a.md", "W/a/b.md"])).toEqual([
      { path: "W/a.md", hash: null, movedTo: "W/z.md" },
      { path: "W/a/b.md", hash: null, movedTo: "W/z/b.md" },
    ]);
  });

  describe("화면이 아는 해시를 함께 보내면 그 자리에 다른 노트가 왔는지 답한다", () => {
    const replaced = async (path: string, hash: string) => (await (await env.states(await env.login(), [path], { [path]: hash })).json()).files[0].replaced;

    it("고치기만 한 노트는 아니다. 자동 저장으로 묶여 이력에 없는 해시여도 같다", async () => {
      const { owner } = env;
      const a = await owner.write("W/a.md", "가", null, { coalesce: true });
      const a2 = await owner.write("W/a.md", "가나", a.hash, { coalesce: true });
      const a3 = await owner.write("W/a.md", "가나다", a2.hash, { coalesce: true });
      await owner.write("W/a.md", "가나다라", a3.hash);
      for (const h of [a.hash, a2.hash, a3.hash]) expect(await replaced("W/a.md", h)).toBeUndefined();
    });

    it("지우고 새로 만들었거나 다른 노트를 옮겨 왔으면 그렇다. 새 노트를 본 화면에는 아니다", async () => {
      const { owner } = env;
      const a = await owner.write("W/a.md", "가", null);
      const c = await owner.write("W/c.md", "다", null);
      await owner.delete("W/a.md", a.hash);
      const moved = await owner.move("W/c.md", "W/a.md", c.hash);
      expect(await replaced("W/a.md", a.hash)).toBe(true);
      const next = await owner.write("W/a.md", "다라", moved.hash);
      expect(await replaced("W/a.md", a.hash)).toBe(true);
      expect(await replaced("W/a.md", moved.hash)).toBeUndefined();
      expect(await replaced("W/a.md", next.hash)).toBeUndefined();
    });

    it("한 커밋에 자리를 맞바꾼 두 노트도 그렇다", async () => {
      const { owner } = env;
      const a = await owner.write("W/a.md", "가", null);
      const b = await owner.write("W/b.md", "나", null);
      await owner.batch(
        [
          { op: "move", from: "W/a.md", to: "W/t.md", baseHash: a.hash },
          { op: "move", from: "W/b.md", to: "W/a.md", baseHash: b.hash },
          { op: "move", from: "W/t.md", to: "W/b.md", baseHash: a.hash },
        ],
        "바꿈",
      );
      expect(await replaced("W/a.md", a.hash)).toBe(true);
      expect(await replaced("W/b.md", b.hash)).toBe(true);
    });
  });

  it("잠근 노트를 함께 답한다. 상위가 잠갔으면 하위의 해시는 그대로다", async () => {
    const { owner } = env;
    const a = await owner.write("W/a.md", "가", null);
    const b = await owner.write("W/a/b.md", "나", null);
    await owner.write("W/ab.md", "다", null);
    const on = await owner.write("W/a.md", "---\nlocked: true\n---\n가", a.hash);
    const [self, child, other] = await files(["W/a.md", "W/a/b.md", "W/ab.md"]);
    expect(self).toMatchObject({ hash: on.hash, locked: "W/a.md" });
    expect(child).toEqual({ path: "W/a/b.md", hash: b.hash, locked: "W/a.md" });
    expect(other).not.toHaveProperty("locked");
    await owner.write("W/a.md", "가", on.hash);
    expect((await files(["W/a/b.md"]))[0]).not.toHaveProperty("locked");
  });

  it("서버 밖에서 고친 파일은 커밋 전에도 디스크의 해시로 답한다", async () => {
    const { owner, dir } = env;
    const a = await owner.write("W/a.md", "가", null);
    await writeFile(path.join(dir, "W/a.md"), "밖에서");
    const [s] = await files(["W/a.md"]);
    expect(s.hash).not.toBe(a.hash);
    expect(await readFile(path.join(dir, "W/a.md"), "utf8")).toBe("밖에서");
    await rename(path.join(dir, "W/a.md"), path.join(dir, "W/b.md"));
    expect(await files(["W/a.md"])).toEqual([{ path: "W/a.md", hash: null }]);
    await rm(path.join(dir, "W/b.md"));
  });

  it("형식이 틀리거나 너무 많으면 400", async () => {
    const cookie = await env.login();
    expect((await env.states(cookie, "W/a.md")).status).toBe(400);
    expect(
      (
        await env.states(
          cookie,
          Array.from({ length: 501 }, (_, i) => `${i}.md`),
        )
      ).status,
    ).toBe(400);
  });
});

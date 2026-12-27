import { createHash, randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { HttpRemote, LocalVault, MemoryStore, SyncEngine } from "@keyring-notes/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { APPROVAL_HOURS, POLL_LIMIT, REQUEST_LIMIT } from "../src/approvals.js";
import { ConfigStore } from "../src/config.js";
import { makeSite, ORG, shareDb, type Site } from "./shareHelpers.js";

/** 앱(기기 토큰)에서 하는 공유. 토큰은 그 컴퓨터의 다른 프로그램도 읽을 수 있어, 여는 일에는 사람이 브라우저에서 허용한 비밀이 더 있어야 한다 */
const NOTE = "작업실/커피.md";
const OTHER = "작업실/독서 모임.md";
const ORIGIN = "http://localhost";
let db: Awaited<ReturnType<typeof shareDb>>;
let s: Site;
beforeAll(async () => {
  db = await shareDb();
});
beforeEach(async () => {
  await s?.cleanup();
  await db.query("DELETE FROM public.shares");
  s = await makeSite(db.url);
});
afterAll(() => s.cleanup());

const input = { path: NOTE, notes: [], pinned: false, access: "link", days: null };
const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex");
const newSecret = () => randomBytes(32).toString("base64url");
/** 브라우저에 로그인한 사람이 누른다 */
const decide = (id: string, what: "approve" | "deny", headers: Record<string, string> = {}) =>
  s.request("POST", `/device-approvals/${id}/${what}`, {}, { cookie: s.cookie, origin: ORIGIN, ...headers });
const waiting = async () => (await s.request("GET", "/device-approvals")).body.data;

const device = (name = "맥") => {
  const { id, token } = s.org.config.issueDeviceToken(name);
  const auth = { authorization: `Bearer ${token}` };
  return {
    id,
    auth,
    request: (challenge: unknown) => s.request("POST", "/device-approvals", { challenge }, auth),
    state: (id: string) => s.request("GET", `/device-approvals/${id}`, undefined, auth),
    cancel: (id: string, secret?: unknown) => s.request("POST", `/device-approvals/${id}/cancel`, { secret }, auth),
    /** 요청하고 사람이 허용한 뒤, 앱이 함께 보내는 머리 */
    async allowed() {
      const secret = newSecret();
      const r = await this.request(hashOf(secret));
      expect(r.status).toBe(201);
      expect((await decide(r.body.id, "approve")).status).toBe(200);
      return { ...auth, "x-keyring-approval": secret };
    },
  };
};
/** 여는 일 셋. 고치기와 다시 고정은 브라우저에서 만든 공유로 본다 */
const opening = async (headers: Record<string, string>) => {
  const made = (await s.list()).find((x: { path: string }) => x.path === OTHER) ?? (await s.share(OTHER));
  const body = { ...input, path: OTHER };
  const out = [
    await s.request("POST", "/shares", input, headers),
    await s.request("PUT", `/shares/${made.id}`, { ...body, pinned: true }, headers),
    await s.request("POST", `/shares/${made.id}/pin`, body, headers),
  ];
  return out.map((r) => `${r.status} ${r.body.reason ?? ""}`.trim());
};
const CLOSED = Array(3).fill("403 approval_required");
const OPENED = ["201", "200", "200"];

describe("기기 토큰으로 하는 공유", () => {
  it("허가 없이는 시작하거나 고치거나 다시 고정하지 못하고, 공유는 그대로다", async () => {
    expect(await opening(device().auth)).toEqual(CLOSED);
    expect(await s.list()).toMatchObject([{ path: OTHER, pinned: false }]);
  });

  it("허용하기 전에는 요청을 만들었어도 못 하고, 허용한 뒤에는 셋 다 된다", async () => {
    const a = device();
    const secret = newSecret();
    const { body } = await a.request(hashOf(secret));
    const headers = { ...a.auth, "x-keyring-approval": secret };
    expect(body).toEqual({ id: expect.any(String), code: expect.stringMatching(/^\d{6}$/), expiresAt: expect.any(String) });
    expect((await a.state(body.id)).body).toMatchObject({ state: "pending" });
    expect(await opening(headers)).toEqual(CLOSED);
    expect(await waiting()).toEqual([{ ...body, device: "맥" }]);
    expect((await decide(body.id, "approve")).status).toBe(200);
    expect((await a.state(body.id)).body).toMatchObject({ state: "approved" });
    expect(await waiting()).toEqual([]);
    expect(await opening(headers)).toEqual(OPENED);
  });

  it("거부하면 앱에 거부로 보이고, 한 번 정한 요청은 다시 정하지 못한다", async () => {
    const a = device();
    const secret = newSecret();
    const { id } = (await a.request(hashOf(secret))).body;
    expect((await decide(id, "deny")).status).toBe(200);
    expect((await a.state(id)).body).toMatchObject({ state: "denied" });
    for (const again of ["approve", "deny"] as const) expect((await decide(id, again)).body).toMatchObject({ status: 404, reason: "approval_missing" });
    expect(await opening({ ...a.auth, "x-keyring-approval": secret })).toEqual(CLOSED);
    const b = (await a.request(hashOf(secret))).body;
    await decide(b.id, "approve");
    expect((await decide(b.id, "deny")).status).toBe(404);
    expect(await opening({ ...a.auth, "x-keyring-approval": secret })).toEqual(OPENED);
  });

  it("미리보기, 목록, 중지, 모두 중지는 허가 없이 된다", async () => {
    const { auth } = device();
    const a = await s.share(NOTE);
    expect((await s.request("GET", `/shares/preview?path=${encodeURIComponent(NOTE)}`, undefined, auth)).body.share.id).toBe(a.id);
    expect((await s.request("GET", "/shares", undefined, auth)).body.data).toHaveLength(1);
    expect((await s.request("POST", `/shares/${a.id}/stop`, {}, auth)).status).toBe(200);
    expect((await s.get(a.address)).status).toBe(404);
    const b = await s.share(NOTE);
    expect((await s.request("POST", "/shares/stop-all", {}, auth)).status).toBe(200);
    expect((await s.get(b.address)).status).toBe(404);
  });

  it("토큰만 가진 쪽은 허용된 뒤에도 하지 못한다. 요청의 응답 어디에도 쓸 것이 없다", async () => {
    const a = device();
    const secret = newSecret();
    const made = await a.request(hashOf(secret));
    await decide(made.body.id, "approve");
    const seen = [made.body, (await a.state(made.body.id)).body, await waiting()];
    expect(JSON.stringify(seen)).not.toMatch(/challenge|secret/);
    for (const guess of [hashOf(secret), made.body.id, made.body.code, "", " ", secret.slice(1), `${secret}x`])
      expect(await opening({ ...a.auth, "x-keyring-approval": guess }), guess).toEqual(CLOSED);
    expect(await opening({ ...a.auth, "x-keyring-approval": secret })).toEqual(OPENED);
  });

  it("다른 기기의 요청을 보거나 거두지 못하고, 다른 기기의 허가로는 열지 못한다", async () => {
    const [a, b] = [device("맥"), device("다른 맥")];
    const secret = newSecret();
    const { id } = (await a.request(hashOf(secret))).body;
    expect((await b.state(id)).status).toBe(404);
    expect((await b.cancel(id, secret)).status).toBe(404);
    await b.allowed();
    await decide(id, "approve");
    expect(await opening({ ...b.auth, "x-keyring-approval": secret })).toEqual(CLOSED);
    expect(await opening({ ...a.auth, "x-keyring-approval": secret })).toEqual(OPENED);
  });

  it("기다리는 요청이 있으면 같은 토큰으로 새 요청을 넣지 못하고, 비밀 없이는 거두지도 못한다", async () => {
    const a = device();
    const secret = newSecret();
    const { id } = (await a.request(hashOf(secret))).body;
    expect((await a.request(hashOf("남의 비밀"))).body).toMatchObject({ status: 403, reason: "approval_waiting", params: { minutes: 10 } });
    for (const bad of [undefined, null, "", hashOf(secret), "남의 비밀"]) expect((await a.cancel(id, bad)).status).toBe(404);
    expect(await waiting()).toMatchObject([{ id }]);
    expect((await a.cancel(id, secret)).status).toBe(200);
    expect(await waiting()).toEqual([]);
    expect((await decide(id, "approve")).status).toBe(404);
    expect((await a.request(hashOf(secret))).status).toBe(201);
  });

  it("요청은 10분, 허가는 12시간이면 끝나고, 새로 허용하면 앞의 허가는 듣지 않는다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
    try {
      const a = device();
      const late = (await a.request(hashOf("늦음"))).body;
      expect(Date.parse(late.expiresAt) - Date.now()).toBe(600_000);
      pass(600_000);
      expect((await decide(late.id, "approve")).status).toBe(404);
      expect((await a.state(late.id)).body).toMatchObject({ status: 404, reason: "approval_missing" });
      expect(await waiting()).toEqual([]);

      const first = await a.allowed();
      pass(APPROVAL_HOURS * 3600_000 - 1000);
      expect(await opening(first)).toEqual(OPENED);
      await s.request("POST", "/shares/stop-all", {});
      pass(1000);
      expect(await opening(first)).toEqual(CLOSED);
      const second = await a.allowed();
      const third = await a.allowed();
      expect(await opening(second)).toEqual(CLOSED);
      expect(await opening(third)).toEqual(OPENED);
    } finally {
      vi.useRealTimers();
    }
  });

  it("비밀번호를 바꾸면 허가도 기다리던 요청도 끝난다. 서버 밖의 명령줄이 같은 비밀번호로 다시 정한 것도 같다", async () => {
    const [a, b] = [device("맥"), device("다른 맥")];
    const first = await a.allowed();
    const { id } = (await b.request(hashOf("기다림"))).body;
    s.org.config.setPassword("새 비밀번호 1234");
    s.login();
    expect(await opening(first)).toEqual(CLOSED);
    expect((await decide(id, "approve")).status).toBe(404);

    const second = await a.allowed();
    new ConfigStore(s.org.config.file).setPassword("새 비밀번호 1234");
    s.login();
    expect(await opening(second)).toEqual(CLOSED);
  });

  it("기기를 끊으면 토큰도 허가도 듣지 않고, 그 기기가 설정에 다시 나타나도 허가는 돌아오지 않는다", async () => {
    const a = device();
    const granted = await a.allowed();
    const { id } = (await a.request(hashOf("기다림"))).body;
    const row = s.org.config.get().devices[0]!;
    expect((await s.request("DELETE", `/api/admin/devices/${a.id}`, {})).status).toBe(200);
    expect(await opening(granted)).toEqual(Array(3).fill("401 login_required"));
    s.org.config.update((c) => void c.devices.push(row));
    expect(await opening(granted)).toEqual(CLOSED);
    expect((await decide(id, "approve")).status).toBe(404);
  });

  it("서버를 다시 켜면 허가도 기다리던 요청도 없어진다", async () => {
    const a = device();
    const granted = await a.allowed();
    const { id } = (await a.request(hashOf("기다림"))).body;
    await s.stop();
    await s.start();
    expect(await opening(granted)).toEqual(CLOSED);
    expect((await decide(id, "approve")).status).toBe(404);
  });

  it("에이전트의 토큰은 공유를 보지도 못하고, 남의 허가로 하지도 못한다", async () => {
    const granted = await device().allowed();
    const agent = s.agent();
    const a = await s.share(OTHER);
    const at: [string, string, unknown?][] = [
      ["GET", "/shares"],
      ["GET", `/shares/preview?path=${encodeURIComponent(NOTE)}`],
      ["POST", "/shares", input],
      ["PUT", `/shares/${a.id}`, input],
      ["POST", `/shares/${a.id}/pin`, input],
      ["POST", `/shares/${a.id}/stop`, {}],
      ["POST", "/shares/stop-all", {}],
    ];
    for (const [method, url, body] of at)
      for (const headers of [agent, { ...granted, ...agent }])
        expect((await s.request(method, url, body, headers)).body, `${method} ${url}`).toMatchObject({ status: 403, reason: "share_person_only" });
    expect((await s.get(a.address)).status).toBe(200);
  });

  it("허가는 토큰을 대신하지 않는다", async () => {
    const { authorization: _, ...only } = await device().allowed();
    expect((await s.request("POST", "/shares", input, only)).status).toBe(401);
  });
});

describe("허락을 받는 요청", () => {
  it("허용과 거부와 목록은 브라우저에 로그인한 사람만, 만들기와 묻기는 앱만 한다", async () => {
    const a = device();
    const secret = newSecret();
    const allowed = { ...(await a.allowed()) };
    const { id } = (await a.request(hashOf(secret))).body;
    const person: [string, string, unknown?][] = [
      ["GET", "/device-approvals"],
      ["POST", `/device-approvals/${id}/approve`, {}],
      ["POST", `/device-approvals/${id}/deny`, {}],
    ];
    const app: [string, string, unknown?][] = [
      ["POST", "/device-approvals", { challenge: hashOf(secret) }],
      ["GET", `/device-approvals/${id}`],
      ["POST", `/device-approvals/${id}/cancel`, { secret }],
    ];
    const agent = s.agent();
    const expected = async (at: typeof app, who: Record<string, string>, status: number) => {
      for (const [method, url, body] of at) expect((await s.request(method, url, body, { origin: ORIGIN, ...who })).status, `${method} ${url}`).toBe(status);
    };
    for (const who of [a.auth, allowed, agent, { ...agent, cookie: s.cookie }, { ...a.auth, cookie: s.cookie }]) await expected(person, who, 403);
    for (const who of [agent, { cookie: s.cookie }]) await expected(app, who, 403);
    for (const at of [person, app]) await expected(at, {}, 401);
    expect(await waiting()).toMatchObject([{ id }]);
  });

  it("다른 사이트에서 온 허용은 받지 않는다", async () => {
    const { id } = (await device().request(hashOf("a"))).body;
    for (const origin of ["https://evil.example", "http://localhost.evil.example", "http://localhost:9999", "null"])
      expect((await decide(id, "approve", { origin })).status, origin).toBe(400);
    expect((await s.request("POST", `/device-approvals/${id}/approve`, {})).status).toBe(400);
    const form = await s.org.app.request(`/api/v1/orgs/default/device-approvals/${id}/approve`, {
      method: "POST",
      headers: { cookie: s.cookie, origin: ORIGIN, "content-type": "text/plain" },
      body: "{}",
    });
    expect(form.status).toBe(415);
    // 미리 묻기(preflight)가 쿠키를 실은 요청을 허락하지 않는다
    const pre = await s.org.app.request(`/api/v1/orgs/default/device-approvals/${id}/approve`, {
      method: "OPTIONS",
      headers: { origin: "https://evil.example" },
    });
    expect(pre.headers.get("access-control-allow-credentials")).toBeNull();
    expect(pre.headers.get("access-control-allow-headers")).not.toContain("x-keyring-approval");
    expect(await waiting()).toHaveLength(1);
  });

  it("해시의 모양이 아니면 받지 않는다", async () => {
    const a = device();
    for (const bad of [undefined, null, 1, "", "abc", hashOf("a").toUpperCase(), `${hashOf("a")}0`, [hashOf("a")]])
      expect((await a.request(bad)).status).toBe(400);
    expect(await waiting()).toEqual([]);
  });

  it("만들기와 묻기에 한도가 있고, 기기마다 따로 센다", async () => {
    const [a, b] = [device("맥"), device("다른 맥")];
    for (let i = 0; i < REQUEST_LIMIT; i++) {
      const { id } = (await a.request(hashOf(`${i}`))).body;
      expect((await a.cancel(id, `${i}`)).status).toBe(200);
    }
    expect((await a.request(hashOf("a"))).body).toMatchObject({ status: 429, reason: "too_many_requests", params: { minutes: 15 } });
    const { id } = (await b.request(hashOf("b"))).body;
    const codes = [];
    for (let i = 0; i < POLL_LIMIT + 1; i++) codes.push((await b.state(id)).status);
    expect(codes.filter((c) => c === 200)).toHaveLength(POLL_LIMIT);
    const r = await s.org.app.request(`/api/v1/orgs/default/device-approvals/${id}`, { headers: b.auth });
    expect(r.status).toBe(429);
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(50);
    expect((await decide(id, "approve")).status).toBe(200);
  });
});

it("앱의 비밀은 디스크, DB, 서버 로그에 없다", async () => {
  const logged: unknown[] = [];
  const spies = (["log", "info", "warn", "error"] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a) => void logged.push(...a)));
  try {
    const a = device();
    const granted = await a.allowed();
    await opening(granted);
    await opening(a.auth);
    const files = (await readdir(s.root, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
    expect(files.length).toBeGreaterThan(5);
    const text = await Promise.all(files.map((f) => readFile(path.join(f.parentPath, f.name), "latin1")));
    const rows = JSON.stringify(await db.query("SELECT * FROM public.shares"));
    const secret = granted["x-keyring-approval"];
    for (const mark of [secret, hashOf(secret)]) for (const place of [...text, rows, logged.map(String).join("\n")]) expect(place.includes(mark)).toBe(false);
  } finally {
    for (const x of spies) x.mockRestore();
  }
});

it("다른 조직의 허가로는 열지 못한다", async () => {
  const granted = await device().allowed();
  const other = await makeSite(db.url, { id: ORG.replace(/a$/, "b") });
  try {
    const row = s.org.config.get().devices[0]!;
    // 두 조직의 설정에 같은 기기가 있어도 허가는 받은 조직의 것이다
    other.org.config.update((c) => void c.devices.push(row));
    expect((await other.request("POST", "/shares", input, granted)).body).toMatchObject({ status: 403, reason: "approval_required" });
  } finally {
    await other.cleanup();
  }
});

describe("앱에서 이름을 바꾸거나 옮긴 노트", () => {
  const ROOT = "작업실/봄 워크숍.md";
  const KID = "작업실/봄 워크숍/일정.md";
  async function mac() {
    const { token } = s.org.config.issueDeviceToken("맥");
    const vault = new LocalVault(new MemoryStore(), { author: "맥" });
    await vault.open();
    const fetchFn = ((url: string, init?: RequestInit) => s.org.app.request(url.replace("https://notes.example", ""), init)) as typeof fetch;
    const engine = new SyncEngine(vault, new HttpRemote("https://notes.example", token, fetchFn));
    const sync = async () => {
      const r = await engine.run();
      expect([r.errors, r.conflicts, r.skipped].flat()).toEqual([]);
      return r;
    };
    await sync();
    return { vault, sync };
  }

  it("고정하지 않은 공유와 함께 공유한 하위 노트가 같은 주소로 이어지고, 고친 것도 보인다", async () => {
    const a = await s.share(ROOT, [KID]);
    const { vault, sync } = await mac();
    await vault.moveNode("작업실/봄 워크숍", "작업실/여름 워크숍");
    const kid = await vault.read("작업실/여름 워크숍/일정.md");
    await vault.write(kid.path, "이제 9시에 모입니다.\n", kid.hash);
    await sync();
    expect(await s.list()).toMatchObject([
      { id: a.id, path: "작업실/여름 워크숍.md", notes: ["작업실/여름 워크숍.md", "작업실/여름 워크숍/일정.md"], exists: true },
    ]);
    const pages = Object.values(await s.crawl(a.address)).join("\n");
    expect(pages).toContain("여름 워크숍");
    expect(pages).toContain("이제 9시에 모입니다");
    await sync();
    expect((await s.get(a.address)).status).toBe(200);
  });

  it("옮긴 자리에 만든 새 노트는 공유되지 않는다", async () => {
    const a = await s.share(NOTE);
    const { vault, sync } = await mac();
    await vault.moveNode("작업실/커피", "작업실/차");
    await vault.write(NOTE, "새로-만든-비공개-글\n", null);
    await sync();
    const page = await s.get(a.address);
    expect(page.text).toContain("물 온도 92도");
    expect(page.text).not.toContain("새로-만든-비공개-글");
  });

  it("앱에서 지운 노트의 공유는 전처럼 닫힌다", async () => {
    const a = await s.share(NOTE);
    const { vault, sync } = await mac();
    const { hash, content } = await vault.read(NOTE);
    await vault.write("작업실/커피 사본.md", content, null);
    await vault.remove(NOTE, hash);
    await sync();
    expect((await s.get(a.address)).status).toBe(404);
  });

  it("공유한 노트의 아래에서 밖으로 옮긴 하위 노트는 빠진다", async () => {
    const a = await s.share(ROOT, [KID]);
    const { vault, sync } = await mac();
    await vault.moveNode("작업실/봄 워크숍/일정", "작업실/일정");
    await sync();
    expect(await s.list()).toMatchObject([{ id: a.id, notes: [ROOT] }]);
  });
});

import { serve } from "@hono/node-server";
import type { AddressInfo, Server } from "node:net";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { BackupService } from "../src/backup.js";
import { ConfigStore } from "../src/config.js";
import { openVault, tempDir } from "./helpers.js";

const PASSWORD = "correct horse";
const LIMIT = 10;
let cleanup: () => Promise<void>;
let config: ConfigStore;
let server: Server;
let base: string;
let app: ReturnType<typeof createApp>;
let make: () => ReturnType<typeof createApp>;
let setupCode: string | null;

const listen = async () => {
  app = make();
  server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }) as Server;
  if (!server.listening) await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};
beforeEach(async () => {
  const t = await tempDir("keyring-login-");
  cleanup = t.cleanup;
  const { vault, index, wiki, ingestor } = await openVault(path.join(t.dir, "vault"));
  config = new ConfigStore(path.join(t.dir, "config", "keyring.json"));
  setupCode = null;
  make = () =>
    createApp({
      vault,
      index,
      config,
      wiki,
      ingestor,
      setupCode: () => setupCode,
      admin: { backups: new BackupService(vault, config, path.join(t.dir, "backups"), () => wiki.resync()) },
    });
  await listen();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise((r) => server.close(r));
  await cleanup();
});

const post = (at: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + at, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const login = (password: string, cookie = "") => post("/api/auth/login", { password }, cookie ? { cookie } : {});
const cookies = (r: Response) => Object.fromEntries(r.headers.getSetCookie().map((c) => c.split(";")[0].split("=", 2) as [string, string]));
const count = (rs: Response[], status: number) => rs.filter((r) => r.status === status).length;
const fill = () => Promise.all(Array.from({ length: LIMIT }, (_, i) => login(`틀림 ${i}`)));

describe("로그인의 한도", () => {
  beforeEach(() => config.setPassword(PASSWORD));

  it("함께 온 요청도 정한 수만 비교하고 나머지는 기다릴 시간을 받는다", async () => {
    const compare = vi.spyOn(config, "checkPassword");
    // 소켓 200개는 운영체제의 대기 줄에서 끊길 수 있어 소켓 없이 부른다
    const send = async (password: string) =>
      app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
    const rs = await Promise.all([...Array.from({ length: 199 }, (_, i) => send(`틀림 ${i}`)), send(PASSWORD)]);
    expect(compare).toHaveBeenCalledTimes(LIMIT);
    expect(count(rs, 429)).toBe(200 - LIMIT);
    const limited = rs.find((r) => r.status === 429)!;
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(890);
    expect(await limited.json()).toMatchObject({ error: "too_many_attempts", code: "too_many_attempts", params: { minutes: 15 } });
  });

  it("차례를 기다리다 연결이 끊긴 요청은 비교하지 않는다", async () => {
    let free = () => {};
    const compare = vi.spyOn(config, "checkPassword").mockImplementationOnce(() => new Promise((r) => (free = () => r(false))));
    const slow = login("틀림");
    await vi.waitFor(() => expect(compare).toHaveBeenCalledTimes(1));
    const stop = new AbortController();
    const gone = fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: PASSWORD }),
      signal: stop.signal,
    });
    await new Promise((r) => setTimeout(r, 50));
    stop.abort();
    await expect(gone).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 50));
    free();
    expect((await slow).status).toBe(401);
    expect((await login(PASSWORD)).status).toBe(200);
    expect(compare).toHaveBeenCalledTimes(2);
  });

  it("맞게 입력한 것은 몇 번이든 된다", async () => {
    for (let i = 0; i < LIMIT * 2; i++) expect((await login(PASSWORD)).status).toBe(200);
  });

  it("앱 연결도 같은 한도를 쓰고, 오래된 앱도 보일 수 있게 글로 답한다", async () => {
    const rs = await Promise.all(Array.from({ length: LIMIT + 1 }, () => post("/api/auth/device", { password: "틀림", name: "맥" })));
    expect(count(rs, 401)).toBe(LIMIT);
    const limited = rs.find((r) => r.status === 429)!;
    expect(limited.headers.get("retry-after")).toBeTruthy();
    const body = await limited.json();
    expect(body.code).toBeUndefined();
    expect(body.message).toMatch(/15/);
    expect((await login(PASSWORD)).status).toBe(429);
  });

  it("한도가 찬 동안에도 이미 로그인한 것과 토큰은 그대로 된다", async () => {
    const { keyring_session: session } = cookies(await login(PASSWORD));
    const device = config.issueDeviceToken("맥").token;
    const agent = config.issueToken("helper");
    config.setRule("helper", "/", "read");
    await fill();
    expect((await login(PASSWORD)).status).toBe(429);
    expect((await fetch(`${base}/api/whoami`, { headers: { cookie: `keyring_session=${session}` } })).status).toBe(200);
    for (const token of [device, agent]) expect((await fetch(`${base}/api/whoami`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
  });

  it("전에 로그인한 브라우저는 따로 세고, 거기서 틀린 것도 센다", async () => {
    const first = await login(PASSWORD);
    const mark = `keyring_browser=${cookies(first).keyring_browser}`;
    expect(first.headers.getSetCookie().find((c) => c.startsWith("keyring_browser="))).toMatch(/Path=\/api\/auth; HttpOnly; SameSite=Strict/);
    await fill();
    expect((await login(PASSWORD)).status).toBe(429);
    expect((await login(PASSWORD, mark)).status).toBe(200);
    const own = await Promise.all(Array.from({ length: LIMIT + 5 }, () => login("틀림", mark)));
    expect(count(own, 401)).toBe(LIMIT);
    expect(count(own, 429)).toBe(5);
    // 지어낸 표는 처음 보는 브라우저와 같다
    expect((await login(PASSWORD, "keyring_browser=" + "A".repeat(22) + "." + "A".repeat(43))).status).toBe(429);
  });

  it("표가 없던 때 로그인한 브라우저는 상태를 물을 때 표를 받는다. 로그인하지 않은 쪽은 받지 못한다", async () => {
    const { keyring_session: session } = cookies(await login(PASSWORD));
    expect(cookies(await fetch(`${base}/api/auth/status`, { headers: { cookie: `keyring_session=${session}` } })).keyring_browser).toBeTruthy();
    expect(cookies(await fetch(`${base}/api/auth/status`)).keyring_browser).toBeUndefined();
  });

  it("전달된 주소를 바꿔 보내도 한도는 하나다", async () => {
    const rs = await Promise.all(
      Array.from({ length: LIMIT * 2 }, (_, i) => post("/api/auth/login", { password: "틀림" }, { "x-forwarded-for": `203.0.113.${i}` })),
    );
    expect(count(rs, 401)).toBe(LIMIT);
  });

  it("서버를 다시 켜면 센 횟수가 지워지고, 브라우저의 표는 남는다", async () => {
    const mark = `keyring_browser=${cookies(await login(PASSWORD)).keyring_browser}`;
    await fill();
    expect((await login(PASSWORD)).status).toBe(429);
    await new Promise((r) => server.close(r));
    await listen();
    expect((await login(PASSWORD)).status).toBe(200);
    await fill();
    expect((await login(PASSWORD, mark)).status).toBe(200);
  });

  it("비밀번호 바꾸기는 로그인과 따로 센다", async () => {
    const cookie = `keyring_session=${cookies(await login(PASSWORD)).keyring_session}`;
    await fill();
    const change = (current: string) => post("/api/admin/password", { current, next: "new password" }, { cookie });
    const rs = await Promise.all(Array.from({ length: LIMIT + 3 }, () => change("틀림")));
    expect(count(rs, 403)).toBe(LIMIT);
    expect(count(rs, 429)).toBe(3);
    expect((await fetch(`${base}/api/whoami`, { headers: { cookie } })).status).toBe(200);
  });

  it("비밀번호의 한도가 차도 패스키 로그인은 걸리지 않는다", async () => {
    await fill();
    const at = { origin: "http://localhost" };
    // 등록한 패스키가 없어 400 이지만 429 가 아니다. 등록한 패스키로 끝까지 가는 것은 passkeys.test.ts 가 본다
    expect((await post("/api/auth/passkey/options", {}, at)).status).toBe(400);
    expect((await post("/api/auth/passkey/login", { id: "x", response: {} }, at)).status).toBe(400);
  });
});

it("설정 코드도 센다. 동시에 온 요청 가운데 하나만 비밀번호를 정한다", async () => {
  setupCode = "ABCD-EF01-2345";
  const wrong = await Promise.all(Array.from({ length: 20 }, () => post("/api/auth/setup", { code: "0000", password: "new password" })));
  expect(count(wrong, 401)).toBe(20);
  const rs = await Promise.all(["하나 번호", "둘 번호 번호"].map((p) => post("/api/auth/setup", { code: "abcd ef01 2345", password: p.padEnd(8, "!") })));
  expect(rs.map((r) => r.status).sort()).toEqual([200, 403]);
});

import { serve } from "@hono/node-server";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeSite, shareDb, type Site } from "./shareHelpers.js";

/**
 * 데스크톱 앱에서 공유하는 길 전체. 빌드한 화면(web/dist)을 앱처럼 연다: Tauri 의 파일과 HTTP 명령만 흉내 내고 서버는 진짜다.
 * 브라우저를 여는 명령은 주소만 적고, 시험이 다른 컨텍스트로 연다(사람의 브라우저다).
 */
const DIST = path.resolve(import.meta.dirname, "../../web/dist");
const NOTE = "작업실/봄 모임.md";
const SHOTS = process.env.KEYRING_SHOTS;
let db: Awaited<ReturnType<typeof shareDb>>;
let s: Site;
let http: ReturnType<typeof serve>;
let base: string;
let browser: Browser;
let context: BrowserContext;
let app: Page;
/** 앱이 기본 브라우저로 연 주소 */
let opened: string[];
/** 앱의 HTTP 명령을 지난 요청 */
let sent: { method: string; path: string; headers: Record<string, string>; body: string }[];
/** 앱의 명령 전체. 비밀이 다른 곳으로 가지 않는지 본다 */
let invoked: string[];
let offline: boolean;

beforeAll(async () => {
  if (!existsSync(path.join(DIST, "index.html"))) throw new Error("web/dist 가 없다. 먼저 `pnpm build` 를 돌린다");
  db = await shareDb();
  browser = await chromium.launch();
});
beforeEach(async () => {
  await db.query("DELETE FROM public.shares");
  s = await makeSite(db.url, { notes: { [NOTE]: "토요일에 만납니다.\n", "작업실/봄 모임/준비물.md": "돗자리\n", "작업실/다른 노트.md": "[[봄 모임]]\n" } });
  await new Promise<void>((r) => {
    http = serve({ fetch: s.org.app.fetch, hostname: "127.0.0.1", port: 0 }, ({ port }) => ((base = `http://127.0.0.1:${port}`), r()));
  });
  opened = [];
  sent = [];
  invoked = [];
  offline = false;
  app = await openApp();
});
afterEach(async (c) => {
  if (SHOTS && c.task.result?.state === "fail") await app.screenshot({ path: path.join(SHOTS, "fail.png") }).catch(() => undefined);
  await context.close();
  await new Promise((r) => http.close(r));
  await s.cleanup();
});
afterAll(() => browser.close());

async function openApp(options: { token?: string; files?: Record<string, string>; dark?: boolean } = {}): Promise<Page> {
  context = await browser.newContext({
    locale: "ko-KR",
    viewport: { width: 1100, height: 760 },
    serviceWorkers: "block",
    colorScheme: options.dark ? "dark" : "light",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await context.exposeFunction("__http", async (method: string, url: string, headers: [string, string][], data: number[] | null) => {
    if (offline) throw new Error("offline");
    const body = data ? Buffer.from(data) : undefined;
    sent.push({ method, path: decodeURIComponent(new URL(url).pathname), headers: Object.fromEntries(headers), body: body?.toString("utf8") ?? "" });
    const r = await fetch(url, { method, headers, body });
    return { status: r.status, statusText: r.statusText, url, headers: [...r.headers], body: [...new Uint8Array(await r.arrayBuffer())] };
  });
  await context.exposeFunction("__opened", (url: string) => void opened.push(url));
  await context.exposeFunction("__invoked", (text: string) => void invoked.push(text));
  const token = options.token ?? s.org.config.issueDeviceToken("작업실 맥북").token;
  await context.addInitScript(tauri, {
    sync: JSON.stringify({ server: base, token, device: "작업실 맥북", auto: true }),
    files: options.files ?? {},
  });
  await page.goto(base);
  await page.locator(".shell").waitFor();
  return page;
}

/** 앱의 명령을 흉내 낸다. 파일은 이 화면의 메모리에 있다 */
function tauri({ sync, files }: { sync: string; files: Record<string, string> }) {
  const w = window as unknown as Record<string, unknown> & {
    __http: (...a: unknown[]) => Promise<{ status: number; statusText: string; url: string; headers: [string, string][]; body: number[] }>;
    __opened: (u: string) => void;
    __invoked: (t: string) => void;
    __files: Map<string, { data: Uint8Array; mtime: number }>;
  };
  w.isTauri = true;
  localStorage.setItem("keyring:sync", sync);
  localStorage.setItem("keyring:vaultDir", "/v");
  const store = (w.__files = new Map<string, { data: Uint8Array; mtime: number }>());
  for (const [p, text] of Object.entries(files)) store.set(`/v/${p}`, { data: new TextEncoder().encode(text), mtime: Date.now() });
  const isDir = (p: string) => p === "/v" || [...store.keys()].some((k) => k.startsWith(`${p}/`));
  const requests = new Map<number, Promise<Awaited<ReturnType<typeof w.__http>>>>();
  const bodies = new Map<number, number[] | null>();
  let seq = 1;
  const run = async (cmd: string, args: Record<string, unknown> | Uint8Array, options?: { headers?: Record<string, string> }): Promise<unknown> => {
    const a = args as Record<string, never>;
    const p = a?.path as string;
    switch (cmd) {
      case "plugin:fs|exists":
        return store.has(p) || isDir(p);
      case "plugin:fs|mkdir":
        return null;
      case "plugin:fs|read_dir": {
        const names = new Map<string, boolean>();
        for (const k of store.keys()) if (k.startsWith(`${p}/`)) names.set(k.slice(p.length + 1).split("/")[0]!, k.slice(p.length + 1).includes("/"));
        return [...names].map(([name, dir]) => ({ name, isDirectory: dir, isFile: !dir, isSymlink: false }));
      }
      case "plugin:fs|read_file":
      case "plugin:fs|read_text_file": {
        const f = store.get(p);
        if (!f) throw new Error("no such file");
        return [...f.data];
      }
      case "plugin:fs|stat": {
        const f = store.get(p);
        if (!f) throw new Error("no such file");
        return { isFile: true, isDirectory: false, isSymlink: false, size: f.data.length, mtime: f.mtime, atime: null, birthtime: null };
      }
      case "plugin:fs|write_file":
      case "plugin:fs|write_text_file": {
        const at = decodeURIComponent(options!.headers!.path!);
        const old = (JSON.parse(options!.headers!.options ?? "null") as { append?: boolean } | null)?.append
          ? (store.get(at)?.data ?? new Uint8Array())
          : new Uint8Array();
        const next = new Uint8Array(args as Uint8Array);
        const data = new Uint8Array(old.length + next.length);
        data.set(old);
        data.set(next, old.length);
        store.set(at, { data, mtime: Date.now() });
        return null;
      }
      case "plugin:fs|remove":
        store.delete(p);
        return null;
      case "plugin:http|fetch": {
        const c = a.clientConfig as { method: string; url: string; headers: unknown; data: unknown };
        requests.set(seq, w.__http(c.method, c.url, c.headers, c.data));
        return seq++;
      }
      case "plugin:http|fetch_send": {
        const r = await requests.get(a.rid)!;
        bodies.set(seq, r.body);
        return { ...r, rid: seq++ };
      }
      case "plugin:http|fetch_read_body": {
        const body = bodies.get(a.rid);
        bodies.set(a.rid, null);
        return body ? [...body, 0] : [1];
      }
      case "open_server_page":
        return w.__opened(a.url);
      case "plugin:event|listen":
        return seq++;
      default:
        return null;
    }
  };
  w.__TAURI_INTERNALS__ = {
    invoke: (cmd: string, args: Record<string, unknown> | Uint8Array, options?: { headers?: Record<string, string> }) => {
      if (!cmd.startsWith("plugin:http")) {
        const body = args instanceof Uint8Array ? new TextDecoder().decode(args) : JSON.stringify(args);
        w.__invoked(`${cmd} ${JSON.stringify(options?.headers ?? {})} ${body}`);
      }
      return run(cmd, args, options);
    },
    transformCallback: () => seq++,
    unregisterCallback: () => undefined,
    convertFileSrc: (p: string) => `asset://localhost/${encodeURIComponent(p)}`,
    metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    plugins: { path: { sep: "/", delimiter: ":" } },
  };
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => undefined };
}

const dialog = () => app.getByRole("dialog");
const press = (name: string) => dialog().getByRole("button", { name, exact: true }).click();
const code = () => dialog().locator(".approve-code").innerText();
async function openShareWindow(note = "봄 모임") {
  await app.locator(".tree").getByText(note, { exact: true }).first().click();
  await app.locator(".cm-content").first().waitFor();
  await docMenu("공유");
  await dialog().getByText("공유되는 내용").waitFor();
}
async function docMenu(name: string) {
  await app.getByRole("button", { name: "노트 메뉴", exact: true }).first().click();
  await app.getByRole("menuitem", { name, exact: true }).click();
}
/** 사람의 브라우저. 앱이 연 주소를 연다 */
async function person(options: { login?: boolean; mobile?: boolean; dark?: boolean } = {}): Promise<Page> {
  await expect.poll(() => opened.length).toBeGreaterThan(0);
  const c = await browser.newContext({
    locale: "ko-KR",
    serviceWorkers: "block",
    viewport: options.mobile ? { width: 390, height: 780 } : { width: 1000, height: 700 },
    colorScheme: options.dark ? "dark" : "light",
  });
  if (options.login !== false) await c.addCookies([{ name: "keyring_session", value: s.cookie.split("=")[1]!, url: base }]);
  const p = await c.newPage();
  p.setDefaultTimeout(15_000);
  await p.goto(opened.at(-1)!);
  return p;
}
/** KEYRING_SHOTS 에 폴더를 주면 그림을 남긴다. 밝게와 어둡게, phone 이면 휴대폰 폭도 */
async function shot(p: Page, name: string, phone = false) {
  if (!SHOTS) return;
  const size = p.viewportSize()!;
  for (const [suffix, view] of [["", size], ...(phone ? [["-phone", { width: 390, height: 780 }]] : [])] as [string, typeof size][])
    for (const colorScheme of ["dark", "light"] as const) {
      await p.setViewportSize(view);
      await p.emulateMedia({ colorScheme });
      await p.waitForTimeout(400);
      await p.screenshot({ path: path.join(SHOTS, `${name}${suffix}-${colorScheme}.png`) });
    }
  await p.setViewportSize(size);
}

describe("앱에서 공유하기", () => {
  it("브라우저에서 로그인하고 같은 번호를 허용하면, 입력하던 것 그대로 공유가 시작된다", async () => {
    await openShareWindow();
    await dialog().getByText("현재 버전으로 고정").click();
    await dialog().locator("select").first().selectOption("password");
    await dialog().locator("input[type=password]").fill("돗자리-챙기기-12");
    await press("공유 시작");
    await dialog().locator(".approve-code").waitFor();
    const number = await code();
    expect(opened).toEqual([`${base}/?approve`]);
    await shot(app, "app-waiting");

    const b = await person({ login: false });
    await b.locator("input[type=password]").fill("correct horse");
    await b.keyboard.press("Enter");
    await b.getByText("작업실 맥북").waitFor();
    // 로그인하며 누른 Enter 가 이어져도 허용되지 않는다
    for (let i = 0; i < 5; i++) await b.keyboard.press("Enter");
    const allow = b.getByRole("button", { name: "허용", exact: true });
    expect(await allow.isDisabled()).toBe(true);
    expect(await b.evaluate(() => document.activeElement?.tagName)).toBe("DIV");
    expect(await b.locator(".approve-code").innerText()).toBe(number);
    expect(await s.list()).toEqual([]);
    await expect.poll(() => allow.isEnabled(), { timeout: 5000 }).toBe(true);
    await shot(b, "browser-approve", true);
    await allow.click();
    await b.getByText("허용했습니다").waitFor();
    await shot(b, "browser-allowed", true);
    await b.context().close();

    await dialog().locator("input[readonly]").first().waitFor();
    expect(await s.list()).toMatchObject([{ path: NOTE, pinned: true, access: "password" }]);
    const [{ address }] = await s.list();
    expect((await s.enter(address, "돗자리-챙기기-12")).status).toBe(303);
    expect(await dialog().locator("input[readonly]").first().inputValue()).toBe(`${base}${address}`);
    await shot(app, "app-shared");
  });

  const start = async () => {
    await openShareWindow();
    await press("공유 시작");
    await dialog().locator(".approve-code").waitFor();
  };
  /** 화면을 거치지 않고 정한다 */
  const decide = async (what: "approve" | "deny") => {
    const [r] = (await s.ok("GET", "/device-approvals")).data;
    expect((await s.request("POST", `/device-approvals/${r.id}/${what}`, {}, { cookie: s.cookie, origin: "http://localhost" })).status).toBe(200);
  };
  const shared = () => dialog().locator("input[readonly]").first().waitFor();

  it("거부하면 앱에 거부로 보이고 옵션이 남는다. 취소하면 서버의 요청도 없어진다", async () => {
    await openShareWindow();
    await dialog().getByText("현재 버전으로 고정").click();
    await press("공유 시작");
    const b = await person({ mobile: true });
    await b.locator(".approve-code").waitFor();
    await b.getByRole("button", { name: "거부", exact: true }).click();
    await b.getByText("거부했습니다").waitFor();
    await b.context().close();
    await dialog().getByText("브라우저에서 거부했습니다").waitFor();
    expect(await dialog().getByRole("switch").first().isChecked()).toBe(true);
    await press("공유 시작");
    await dialog().locator(".approve-code").waitFor();
    expect((await s.ok("GET", "/device-approvals")).data).toHaveLength(1);
    await press("취소");
    await dialog().getByRole("button", { name: "공유 시작" }).waitFor();
    await expect.poll(async () => (await s.ok("GET", "/device-approvals")).data).toEqual([]);
    expect(await dialog().getByRole("alert").count()).toBe(0);
    expect(await s.list()).toEqual([]);
  });

  it("창을 닫으면 기다리던 요청을 거둔다", async () => {
    await start();
    await app.keyboard.press("Escape");
    await expect.poll(async () => (await s.ok("GET", "/device-approvals")).data).toEqual([]);
  });

  it("허용은 앱을 끌 때까지 이어지고, 끝나면 입력하던 것을 두고 다시 묻는다", async () => {
    await start();
    await decide("approve");
    await shared();
    await dialog().getByText("현재 버전으로 고정").click();
    await press("저장");
    await expect.poll(async () => (await s.list())[0].pinned).toBe(true);
    await dialog().getByRole("button", { name: "저장" }).waitFor({ state: "detached" });
    expect(opened).toHaveLength(1);
    // 서버를 다시 켠 것과 같다: 허가가 없어진다
    const { passwordHash } = s.org.config.get().owner;
    s.org.config.setPassword("새 비밀번호 1234");
    s.login();
    expect(passwordHash).not.toBeNull();
    await dialog().locator("select").first().selectOption("password");
    await dialog().locator("input[type=password]").fill("돗자리-챙기기-12");
    await press("저장");
    await dialog().locator(".approve-code").waitFor();
    expect(opened).toHaveLength(2);
    await decide("approve");
    await expect.poll(async () => (await s.list())[0].access, { timeout: 10_000 }).toBe("password");
  });

  it("같은 기기의 다른 요청이 기다리고 있으면 번호를 보이지 않고, 브라우저에서 거부하게 한다", async () => {
    const [d] = s.org.config.get().devices;
    expect(d).toBeDefined();
    const auth = Object.fromEntries([["authorization", sent.find((x) => x.headers.authorization)!.headers.authorization!]]);
    expect((await s.request("POST", "/device-approvals", { challenge: "a".repeat(64) }, auth)).status).toBe(201);
    await openShareWindow();
    await press("공유 시작");
    await dialog().getByText("직접 요청하지 않았으면 브라우저에서 거부하세요").waitFor();
    expect(await dialog().locator(".approve-code").count()).toBe(0);
    await shot(app, "app-blocked");
    expect(opened).toEqual([]);
    await press("브라우저 열기");
    const b = await person();
    await b.getByRole("button", { name: "거부", exact: true }).click();
    await b.getByText("거부했습니다").waitFor();
    await b.reload();
    await b.getByText("기다리는 요청이 없습니다").waitFor();
    await b.context().close();
    await press("공유 시작");
    await dialog().locator(".approve-code").waitFor();
  });

  it("기기마다 따로 보이고, 하나를 정해도 다른 하나는 남는다", async () => {
    await start();
    const other = s.org.config.issueDeviceToken("거실 아이맥");
    await s.request("POST", "/device-approvals", { challenge: "b".repeat(64) }, { authorization: `Bearer ${other.token}` });
    const b = await person();
    await expect.poll(() => b.locator(".approve section").count()).toBe(2);
    await b.locator("section", { hasText: "거실 아이맥" }).getByRole("button", { name: "거부" }).click();
    await expect.poll(() => b.locator(".approve section").count()).toBe(1);
    await b.getByText("작업실 맥북").waitFor();
    await b.context().close();
  });

  it("비밀은 허락의 머리와 거두는 본문으로만 나가고, 파일, localStorage, 앱의 다른 명령, 주소에 없다", async () => {
    await start();
    await decide("approve");
    await shared();
    const withSecret = sent.filter((x) => x.headers["x-keyring-approval"]);
    expect(withSecret.map((x) => `${x.method} ${x.path}`)).toEqual(["POST /api/v1/orgs/default/shares"]);
    const secret = withSecret[0]!.headers["x-keyring-approval"]!;
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    const stored = await app.evaluate(() => {
      const files = (window as unknown as { __files: Map<string, { data: Uint8Array }> }).__files;
      return [
        JSON.stringify({ ...localStorage }),
        JSON.stringify({ ...sessionStorage }),
        location.href,
        document.documentElement.outerHTML,
        ...[...files.values()].map((f) => new TextDecoder().decode(f.data)),
      ];
    });
    const others = sent.filter((x) => x !== withSecret[0]).map((x) => JSON.stringify(x));
    for (const place of [...stored, ...invoked, ...opened, ...others]) expect(place).not.toContain(secret);
  });

  it("공유를 중지하는 것은 허락 없이 되고, 설정의 목록과 「공유 중」 표시가 앱에 보인다", async () => {
    await s.share(NOTE);
    await app.reload();
    await app.locator(".tree").getByText("봄 모임", { exact: true }).first().click();
    await app.locator(".share-chip").click();
    await dialog().getByText("공유되는 내용").waitFor();
    await app.keyboard.press("Escape");
    await app.keyboard.press("ControlOrMeta+,");
    await dialog().getByText("공유한 노트", { exact: true }).first().click();
    await dialog().getByText("링크가 있는 누구나").waitFor();
    await shot(app, "app-list");
    await dialog().getByRole("button", { name: "공유 중지" }).click();
    await app.getByRole("alertdialog").getByRole("button", { name: "공유 중지" }).click();
    await dialog().getByText("공유한 노트가 없습니다").waitFor();
    expect(await s.list()).toEqual([]);
    expect(opened).toEqual([]);
  });
});

describe("공유하기 전의 동기화", () => {
  const edit = (p: string, text: string) =>
    app.evaluate(
      ([at, content]) => {
        (window as unknown as { __files: Map<string, unknown> }).__files.set(`/v/${at}`, { data: new TextEncoder().encode(content), mtime: Date.now() + 5000 });
      },
      [p, text] as const,
    );
  const allow = async () => {
    await dialog().locator(".approve-code").waitFor();
    const [r] = (await s.ok("GET", "/device-approvals")).data;
    await s.request("POST", `/device-approvals/${r.id}/approve`, {}, { cookie: s.cookie, origin: "http://localhost" });
  };

  it("앱에서 고친 것을 먼저 보내고 공유한다. 허용을 기다리는 사이에 고친 것도 들어간다", async () => {
    await app.locator(".tree").getByText("봄 모임", { exact: true }).first().waitFor();
    await edit(NOTE, "일요일로 바꿨습니다.\n");
    await openShareWindow();
    await dialog().getByText("현재 버전으로 고정").click();
    await press("공유 시작");
    await dialog().locator(".approve-code").waitFor();
    await edit(NOTE, "다시 월요일입니다.\n");
    await allow();
    await dialog().locator("input[readonly]").first().waitFor();
    const [{ address }] = await s.list();
    expect((await s.get(address)).text).toContain("다시 월요일입니다");
  });

  it("연결이 끊겨 동기화하지 못하면 공유하지 않고 까닭을 보인다", async () => {
    await openShareWindow();
    offline = true;
    await press("공유 시작");
    await dialog().getByRole("alert").getByText("동기화하지 못해 공유할 수 없습니다").waitFor();
    expect(opened).toEqual([]);
    expect(await s.list()).toEqual([]);
  });

  it("서버와 충돌하면 공유하지 않고 어느 노트인지 보인다", async () => {
    await openShareWindow();
    await dialog().getByText("현재 버전으로 고정").click();
    await press("공유 시작");
    await dialog().locator(".approve-code").waitFor();
    await edit(NOTE, "앱에서 고친 글\n");
    await s.write(NOTE, "서버에서 고친 글\n");
    await allow();
    await dialog().getByRole("alert").getByText("‘봄 모임’의 변경이 서버와 충돌해").waitFor();
    expect(await s.list()).toEqual([]);
  });
});

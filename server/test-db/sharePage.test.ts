import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PASSWORD_LIMIT } from "../src/loginLimit.js";
import { closedAnswer, KIDS, makeSite, NOWHERE, ROOT, shareDb, type Site } from "./shareHelpers.js";

let db: Awaited<ReturnType<typeof shareDb>>;
let s: Site;
beforeEach(async () => {
  db = await shareDb();
  s = await makeSite(db.url);
});
afterEach(() => s.cleanup());

const text = async (at: string) => (await s.get(at)).text;

describe("바깥에 보이는 것", () => {
  it("고른 노트와 그 첨부만 보인다. 비공개의 이름, 폴더, 속성, 주석은 어디에도 없다", async () => {
    const a = await s.share(ROOT, KIDS);
    const all = await s.crawl(a.address);
    // 맨 위, 하위 셋, 첨부 둘
    expect(Object.keys(all)).toHaveLength(6);
    for (const body of Object.values(all)) expect(body).toMatch(/^200 /);
    const everything = Object.values(all).join("\n");
    for (const shown of ["올해 워크숍", "챙길 것", "첫날 10시", "신발", "바다 앞 숙소", "지난해 평가"]) expect(everything).toContain(shown);
    for (const secret of ["비공개-", "010-0000", "연봉", "작년 평가", "인사", "작업실", "없는 노트", "keyring_"]) expect(everything).not.toContain(secret);
  });

  it("비공개 노트를 고치거나 지우거나 이름을 바꿔도 응답이 글자까지 같다", async () => {
    const a = await s.share(ROOT, KIDS);
    const before = await s.crawl(a.address);
    await s.write("작업실/인사/연봉 협상 기록.md", "x".repeat(50_000));
    expect(await s.crawl(a.address)).toEqual(before);
    await s.remove("작업실/인사/작년 평가.md");
    expect(await s.crawl(a.address)).toEqual(before);
    await s.moveNode("작업실/인사/연봉 협상 기록", "작업실/인사/새비공개이름");
    // 앱이 이 노트의 링크 글자까지 고쳤다
    expect(await readFile(path.join(s.paths.vault, ROOT), "utf8")).toContain("새비공개이름");
    expect(await s.crawl(a.address)).toEqual(before);
  });

  it("빼고 공유한 하위 노트로 가는 링크는 글자가 되고, 그 첨부도 나가지 않는다", async () => {
    const a = await s.share(ROOT, [KIDS[0]!]);
    const all = await s.crawl(a.address);
    expect(Object.keys(all)).toHaveLength(3);
    expect(Object.values(all).join("")).not.toMatch(/준비물|숙소/);
    expect(Object.values(all).join("")).toContain("챙길 것");
  });

  it("없음, 중지, 만료, 멈춤, 뺀 노트, 틀린 모양, 다른 경로가 모두 같은 404 다", async () => {
    const a = await s.share(ROOT, KIDS);
    const stopped = await s.share("작업실/커피.md");
    await s.ok("POST", `/shares/${stopped.id}/stop`, {});
    const expired = await s.share("작업실/독서 모임.md", [], { days: 1 });
    expect((await s.get(expired.address)).status).toBe(200);
    await s.stop();
    await db.query("UPDATE public.shares SET expires_at = now() - interval '1 second' WHERE id = $1", [expired.id]);
    await s.start();
    expect((await s.list()).find((x: { id: string }) => x.id === expired.id)).toMatchObject({ expired: true });

    const gone = await s.get(NOWHERE);
    expect(gone.status).toBe(404);
    expect(gone.text).toContain("이 링크는 열 수 없습니다");
    for (const at of [
      stopped.address,
      expired.address,
      "/s",
      "/s/abc",
      "/s/_/nope.js",
      `${a.address}/zzzzzzzzzzzz`,
      `${a.address}/f/zzzzzzzzzzzzzzzz`,
      `${a.address}/${encodeURIComponent("작업실/인사/작년 평가.md")}`,
      `${a.address}/f/..%2f..%2fkeyring.json`,
      `${a.address}/a/b/c`,
    ]) {
      expect(closedAnswer(await s.get(at)), at).toBe(closedAnswer(gone));
    }
    // 멈춘 것
    await db.query("UPDATE public.shares SET state = 'paused', reason = 'restored' WHERE id = $1", [a.id]);
    expect(closedAnswer(await s.get(a.address))).toBe(closedAnswer(gone));
  });

  it("머리글: 캐시하지 않고, 검색에 안 올라가고, 주소를 넘기지 않고, 출처 없이 돈다", async () => {
    const a = await s.share(ROOT);
    const { headers } = await s.get(a.address);
    expect(headers.get("cache-control")).toBe("private, no-store");
    expect(headers.get("referrer-policy")).toBe("no-referrer");
    expect(headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive");
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("set-cookie")).toBeNull();
    const csp = headers.get("content-security-policy")!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toMatch(/script-src 'nonce-[^']+';/);
    expect(csp).toMatch(/sandbox allow-scripts/);
    expect(csp).not.toMatch(/allow-same-origin|connect-src|unsafe-eval|form-action/);
  });

  it("첨부: 이미지만 화면에 열리고, SVG 와 나머지는 내려받는다", async () => {
    await s.put("작업실/assets/그림.svg", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>"));
    await s.put("작업실/assets/표.html", Buffer.from("<script>1</script>"));
    await s.write("작업실/커피.md", "![[assets/해안.png]] ![[assets/그림.svg]] [[assets/표.html]]\n");
    const a = await s.share("작업실/커피.md");
    const files = [...(await text(a.address)).matchAll(/(?:src|href)="(\/s\/[^"]+\/f\/[^"]+)"/g)].map((m) => m[1]!);
    expect(files).toHaveLength(3);
    const [png, svg, page] = await Promise.all(files.map((f) => s.get(f)));
    expect(png!.headers.get("content-disposition")).toMatch(/^inline/);
    expect(svg!.headers.get("content-disposition")).toMatch(/^attachment/);
    expect(page!.headers.get("content-type")).toBe("application/octet-stream");
    for (const r of [png, svg, page]) expect(r!.headers.get("content-security-policy")).toMatch(/default-src 'none'.*sandbox$/);
  });

  it("서버에서 끄면 이미 보낸 링크와 API 가 모두 닫히고, 다시 켜면 열린다", async () => {
    const a = await s.share(ROOT);
    const gone = closedAnswer(await s.get(NOWHERE));
    await s.stop();
    await s.start({ KEYRING_SHARING: "0" });
    expect(closedAnswer(await s.get(a.address))).toBe(gone);
    expect((await s.request("GET", "/shares")).status).toBe(404);
    await s.stop();
    await s.start();
    expect((await s.get(a.address)).status).toBe(200);
  });
});

describe("비밀번호", () => {
  const PASSWORD = "바다-1234-abcd";
  const wrongBody = (r: string) => /제목숨김|독서/.test(r);

  it("입력하기 전에는 제목도 보이지 않고, 입력한 브라우저만 읽는다. 첨부는 주소의 서명으로만 열린다", async () => {
    const a = await s.share("작업실/독서 모임.md", [], { access: "password", password: PASSWORD });
    const ask = await s.get(a.address);
    expect(ask).toMatchObject({ status: 200, text: expect.stringContaining("비밀번호가 필요합니다") });
    expect(wrongBody(ask.text)).toBe(false);

    const wrong = await s.enter(a.address, "틀린 비밀번호");
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("set-cookie")).toBeNull();
    const right = await s.enter(a.address, PASSWORD);
    expect(right.status).toBe(303);
    const set = right.headers.get("set-cookie")!;
    expect(set).toMatch(new RegExp(`Path=${a.address};.*HttpOnly;.*SameSite=Lax`));
    const cookie = set.split(";")[0]!;

    const page = await s.get(a.address, { cookie });
    expect(page.text).toContain("제목숨김본문");
    const file = /src="([^"]+\/f\/[^"]+)"/.exec(page.text)![1]!;
    expect(file).toMatch(/\?t=[\w.-]+$/);
    expect((await s.get(file)).status).toBe(200);
    expect((await s.get(file.split("?")[0]!)).status).toBe(404);
    expect((await s.get(file.split("?")[0]!, { cookie })).status).toBe(404);
    expect((await s.get(`${file.slice(0, -2)}xx`)).status).toBe(404);
    // 쿠키의 표를 첨부에, 첨부의 서명을 쿠키에 쓰지 못한다
    expect((await s.get(`${file.split("?")[0]}?t=${cookie.split("=")[1]}`)).status).toBe(404);
    expect(wrongBody((await s.get(a.address, { cookie: `${cookie.split("=")[0]}=${file.split("?t=")[1]}` })).text)).toBe(false);
  });

  it("한글 비밀번호는 기기가 다르게 나눠 보내도 맞는다", async () => {
    const a = await s.share("작업실/독서 모임.md", [], { access: "password", password: PASSWORD.normalize("NFD") });
    expect((await s.enter(a.address, PASSWORD.normalize("NFC"))).status).toBe(303);
    expect((await s.enter(a.address, PASSWORD.normalize("NFD"))).status).toBe(303);
  });

  it("앱의 로그인과 섞이지 않는다", async () => {
    const a = await s.share("작업실/독서 모임.md", [], { access: "password", password: PASSWORD });
    const cookie = (await s.enter(a.address, PASSWORD)).headers.get("set-cookie")!.split(";")[0]!;
    expect((await s.request("GET", "/shares", undefined, { cookie })).status).toBe(401);
    expect(wrongBody((await s.get(a.address, { cookie: s.cookie })).text)).toBe(false);
    // 다른 공유의 표로 열지 못한다
    const b = await s.share("작업실/커피.md", [], { access: "password", password: PASSWORD });
    const value = cookie.split("=")[1];
    expect((await s.get(b.address, { cookie: `kn_share_${b.id.slice(0, 8)}=${value}` })).text).not.toContain("92도");
  });

  it("바꾸면 이미 입력한 사람도 다시 입력하고, 옛 첨부 주소도 닫힌다. 다른 것만 바꾸면 그대로다", async () => {
    const a = await s.share("작업실/독서 모임.md", [], { access: "password", password: PASSWORD });
    const cookie = (await s.enter(a.address, PASSWORD)).headers.get("set-cookie")!.split(";")[0]!;
    const file = /src="([^"]+\/f\/[^"]+)"/.exec((await s.get(a.address, { cookie })).text)![1]!;
    await s.change(a, { access: "password", days: 7 });
    expect((await s.get(a.address, { cookie })).text).toContain("제목숨김본문");
    await s.change(a, { access: "password", password: "새-비밀번호-5678" });
    expect(wrongBody((await s.get(a.address, { cookie })).text)).toBe(false);
    expect((await s.get(file)).status).toBe(404);
    expect((await s.enter(a.address, PASSWORD)).status).toBe(401);
    expect((await s.enter(a.address, "새-비밀번호-5678")).status).toBe(303);
    // 풀었다가 같은 비밀번호를 다시 걸어도 옛 표는 못 쓴다
    await s.change(a);
    await s.change(a, { access: "password", password: PASSWORD });
    expect(wrongBody((await s.get(a.address, { cookie })).text)).toBe(false);
  });

  it("짧은 비밀번호를 거절하고, 값과 해시를 어디에도 다시 내지 않는다", async () => {
    const short = await s.request("POST", "/shares", { path: "작업실/커피.md", notes: [], pinned: false, access: "password", password: "short" });
    expect(short).toMatchObject({ status: 400, body: { reason: "share_password" } });
    const none = await s.request("POST", "/shares", { path: "작업실/커피.md", notes: [], pinned: false, access: "password" });
    expect(none.status).toBe(400);
    await s.share("작업실/커피.md", [], { access: "password", password: PASSWORD });
    expect(JSON.stringify([await s.list(), await s.ok("GET", `/shares/preview?path=${encodeURIComponent("작업실/커피.md")}`)])).not.toMatch(/scrypt|바다-1234/);
    const [row] = await db.query<{ password_hash: string }>("SELECT password_hash FROM public.shares");
    expect(row!.password_hash).toMatch(/^scrypt\$/);
  });

  it("한꺼번에 보내도 한도까지만 비교하고, 막힌 동안은 맞는 값도 429 다", async () => {
    const a = await s.share("작업실/독서 모임.md", [], { access: "password", password: PASSWORD });
    const codes = await Promise.all(Array.from({ length: 40 }, (_, i) => s.enter(a.address, `틀림 ${i}`).then((r) => r.status)));
    expect(codes.filter((c) => c === 401)).toHaveLength(PASSWORD_LIMIT);
    expect(codes.filter((c) => c === 429)).toHaveLength(40 - PASSWORD_LIMIT);
    const right = await s.enter(a.address, PASSWORD);
    expect(right.status).toBe(429);
    expect(Number(right.headers.get("retry-after"))).toBeGreaterThan(0);
    // 다른 공유는 걸리지 않는다
    const b = await s.share("작업실/커피.md", [], { access: "password", password: PASSWORD });
    expect((await s.enter(b.address, PASSWORD)).status).toBe(303);
  });

  it("여러 공유에 마구 보내는 동안에도 주인은 429 없이 로그인한다", async () => {
    const all = [];
    for (let i = 0; i < 6; i++) {
      await s.write(`작업실/표적 ${i}.md`, "글\n");
      all.push(await s.share(`작업실/표적 ${i}.md`, [], { access: "password", password: PASSWORD }));
    }
    const flood = all.flatMap((a) => Array.from({ length: 10 }, (_, i) => s.enter(a.address, `틀림 ${i}`)));
    const at = performance.now();
    const login = await s.org.app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "correct horse" }),
    });
    const took = performance.now() - at;
    expect(login.status).toBe(200);
    // 줄이 하나였으면 앞에 밀린 스무 번을 기다린다
    let left = 0;
    await Promise.all(flood.map((f) => Promise.race([f.then(() => 0), Promise.resolve(1)]).then((n) => (left += n))));
    expect(left, `login took ${took.toFixed(0)}ms`).toBeGreaterThan(0);
    await Promise.all(flood);
  });
});

describe("누가 할 수 있는가", () => {
  it("브라우저에 로그인한 사람만 한다. 에이전트와 기기는 403, 로그인하지 않으면 401", async () => {
    const a = await s.share(ROOT);
    const agent = s.agent();
    const device = { authorization: `Bearer ${s.org.config.issueDeviceToken("mac").token}` };
    const input = { path: "작업실/커피.md", notes: [], pinned: false, access: "link" };
    for (const [method, at, body] of [
      ["GET", "/shares"],
      ["GET", `/shares/preview?path=${encodeURIComponent(ROOT)}`],
      ["POST", "/shares", input],
      ["PUT", `/shares/${a.id}`, input],
      ["POST", `/shares/${a.id}/pin`, input],
      ["POST", `/shares/${a.id}/stop`, {}],
      ["POST", "/shares/stop-all", {}],
    ] as const) {
      const codes = [];
      for (const who of [agent, device, {}]) codes.push((await s.request(method, at, body, who as Record<string, string>)).status);
      expect(codes, `${method} ${at}`).toEqual([403, 403, 401]);
    }
    expect(await s.list()).toHaveLength(1);
    // 옛 주소는 만들지 않는다
    expect((await s.request("GET", "/api/shares")).status).toBe(404);
  });

  it("MCP 에 공유를 다루는 도구가 없다", async () => {
    const r = await s.org.app.request("/mcp", {
      method: "POST",
      headers: { ...s.agent(), "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const names = [...(await r.text()).matchAll(/"name":"([^"]+)"/g)].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(10);
    expect(names.filter((n) => /share|publish/i.test(n))).toEqual([]);
  });
});

import { DEFAULT_ORG_ID } from "@sillplate/config";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";
import { openOrg, type OrgRuntime } from "../src/org.js";
import { createRoot } from "../src/serve.js";
import { tempDir } from "./helpers.js";

const V1 = "/api/v1/orgs/default";
const json = { "content-type": "application/json" };

let org: OrgRuntime;
let root: ReturnType<typeof createRoot>;
let cleanup: () => Promise<void>;
let owner: Record<string, string>;
let agent: Record<string, string>;
let device: Record<string, string>;

const call = (method: string, url: string, body?: unknown, who = owner) =>
  root.request(url, { method, headers: { ...json, ...who }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
// eslint-disable-next-line typescript/no-explicit-any
const got = async (res: Response | Promise<Response>): Promise<any> => (await res).json();

beforeAll(async () => {
  const t = await tempDir("keyring-v1-");
  cleanup = t.cleanup;
  const env = loadEnv({
    DATABASE_URL: "postgres://unused",
    KEYRING_DATA: t.dir,
    KEYRING_SCHEDULER: "0",
    KEYRING_BACKUP_SCHEDULER: "0",
    KEYRING_UPDATE_URL: "",
  });
  const at = (p: string) => path.join(t.dir, p);
  org = await openOrg({
    id: DEFAULT_ORG_ID,
    paths: {
      vault: at("vault"),
      config: at("config/keyring.json"),
      backups: at("backups"),
      index: at("index.db"),
      packages: at("packages"),
      shares: at("shares"),
    },
    s3: null,
    env,
    log: () => undefined,
  });
  root = createRoot(org, env, []);
  org.config.setPassword("correct horse");
  owner = { cookie: `keyring_session=${org.config.issueSession().value}` };
  agent = { authorization: `Bearer ${org.config.issueToken("bot")}` };
  org.config.setRule("bot", "/", "delete");
  device = { authorization: `Bearer ${org.config.issueDeviceToken("mac").token}` };
  expect((await call("PUT", `${V1}/files/content`, { path: "W/a.md", content: "# A\n#태그 글\n", baseHash: null })).status).toBe(200);
});
afterAll(async () => {
  await org.close();
  await cleanup();
});

/** 등록된 새 주소 전부: [메서드, 경로] */
const routes = () => org.app.routes.filter((r) => r.path.startsWith("/api/v1/") && r.method !== "ALL").map((r) => [r.method, r.path] as const);
const unique = () => [...new Set(routes().map(([m, p]) => `${m} ${p}`))].map((s) => s.split(" ") as [string, string]);
const fill = (p: string, slug: string) => p.replace(":orgSlug", slug).replace(/:\w+/g, "x");

describe("새 주소 모두", () => {
  it("로그인하지 않으면 조직이 있든 없든 401 이고, 로그인했어도 다른 조직이면 404 다", async () => {
    const all = unique();
    expect(all.length).toBeGreaterThan(75);
    for (const [method, p] of all) {
      const body = method === "GET" ? undefined : {};
      for (const slug of ["default", "acme"]) {
        const res = await call(method, fill(p, slug), body, {});
        expect([method, p, res.status, (await got(res)).code]).toEqual([method, p, 401, "unauthenticated"]);
      }
      const other = await call(method, fill(p, "acme"), body);
      expect([method, p, other.status, (await got(other)).reason]).toEqual([method, p, 404, "org_missing"]);
    }
  });

  it("관리하는 것은 에이전트와 기기에 403 이다", async () => {
    const admin = unique().filter(([, p]) => /orgSlug\/(agents|automations|backups|vault-settings)\b/.test(p));
    expect(admin.length).toBeGreaterThan(18);
    for (const [method, p] of admin) {
      for (const who of [agent, device]) {
        const res = await call(method, fill(p, "default"), method === "GET" ? undefined : {}, who);
        expect([method, p, res.status, (await got(res)).code]).toEqual([method, p, 403, "permission_denied"]);
      }
    }
  });

  it("쓰는 요청은 JSON 이나 올리기 헤더가 없으면 415 다", async () => {
    for (const [method, p] of unique().filter(([m]) => m !== "GET")) {
      const res = await root.request(fill(p, "default"), { method, headers: { ...owner, "content-type": "text/plain" }, body: "x" });
      expect([method, p, res.status, (await got(res)).reason]).toEqual([method, p, 415, "json_required"]);
    }
  });

  it("두 언어의 참고 문서에 있다", () => {
    for (const lang of ["en", "ko"]) {
      const doc = readFileSync(path.join(import.meta.dirname, `../../docs/manual/${lang}/reference.md`), "utf8");
      const missing = unique().filter(([, p]) => !doc.includes(`\`${p.replace("/api/v1/orgs/:orgSlug/", "")}\``));
      expect(missing).toEqual([]);
    }
  });
});

describe("변경 검토", () => {
  const LOG = "검토/기록.md";
  const propose = async (content: string) => (await got(call("POST", `${V1}/files/append`, { path: LOG, content }, agent))).pending.proposal as string;
  const text = async () => (await got(call("GET", `${V1}/files/content?path=${encodeURIComponent(LOG)}`))).content as string;
  beforeAll(async () => {
    await call("PUT", `${V1}/proposals/settings`, { reviewPaths: ["검토"] });
    await call("PUT", `${V1}/files/content`, { path: LOG, content: "첫 줄\n", baseHash: null });
  });
  afterAll(() => call("PUT", `${V1}/proposals/settings`, { reviewPaths: [] }));

  it("본 변경과 다르면 409 이고, 다시 받아 보낸 것은 승인된다", async () => {
    const [a, b] = [await propose("하나\n"), await propose("둘\n")];
    const [openA, openB] = [await got(call("GET", `${V1}/proposals/${a}`)), await got(call("GET", `${V1}/proposals/${b}`))];
    expect((await call("POST", `${V1}/proposals/${a}/approve`, { seen: openA.seen })).status).toBe(200);
    const late = await call("POST", `${V1}/proposals/${b}/approve`, { seen: openB.seen });
    expect([late.status, (await got(late)).reason]).toEqual([409, "proposal_changed"]);
    const again = await got(call("GET", `${V1}/proposals/${b}`));
    expect(again.preview[0].before).toContain("하나");
    expect((await call("POST", `${V1}/proposals/${b}/approve`, { seen: again.seen })).status).toBe(200);
    expect(await text()).toMatch(/하나\n+둘\n/);
  });

  it("seen 을 보내지 않는 앱의 승인은 전과 같다(옛 주소도)", async () => {
    const [a, b] = [await propose("셋\n"), await propose("넷\n")];
    expect((await call("POST", `/api/review/${a}/approve`, {})).status).toBe(200);
    expect((await call("POST", `${V1}/proposals/${b}/approve`, {})).status).toBe(200);
    expect(await text()).toMatch(/셋\n+넷\n/);
  });

  it("모양이 틀린 seen 은 400 이고 승인하지 않는다", async () => {
    const id = await propose("다섯\n");
    const res = await call("POST", `${V1}/proposals/${id}/approve`, { seen: "all" });
    expect([res.status, (await got(res)).reason]).toEqual([400, "proposal_seen_invalid"]);
    expect(await text()).not.toContain("다섯");
  });
});

describe("응답의 모양", () => {
  it("목록은 { data, nextCursor } 이고, 옛 주소와 내용이 같다", async () => {
    const pairs = [
      ["nodes/tree", "tree", "tree"],
      ["nodes", "children", "children"],
      ["documents", "documents", "documents"],
      ["documents/frontmatter", "frontmatter", "documents"],
      ["documents/search?q=%23태그", "search?q=%23태그", "hits"],
      ["documents/tags", "tags", "tags"],
      ["documents/properties", "properties", "properties"],
      ["documents/backlinks?path=W/a.md", "backlinks?path=W/a.md", "backlinks"],
      ["revisions?path=W/a.md", "history?path=W/a.md", "commits"],
      ["topics", "topics", "topics"],
      ["sync-manifests/current", "sync/manifest", "files"],
      ["proposals", "review", "proposals"],
      ["plugins", "plugins", "plugins"],
      ["agents", "admin/agents", "agents"],
      ["backups", "admin/backups", "backups"],
      ["trash-items", "trash", "items"],
    ];
    for (const [to, from, name] of pairs) {
      const now = await got(call("GET", `${V1}/${to}`));
      const old = await got(call("GET", `/api/${from}`));
      expect([to, Object.keys(now)]).toEqual([to, ["data", "nextCursor"]]);
      expect([to, now.data]).toEqual([to, old[name]]);
      expect(now.nextCursor).toBeNull();
    }
  });

  it("하나는 옛 주소와 같은 몸이다", async () => {
    for (const [to, from] of [
      ["files/content?path=W/a.md", "file?path=W/a.md"],
      ["files/outline?path=W/a.md", "outline?path=W/a.md"],
      ["documents/graph", "graph"],
      ["principals/current", "whoami"],
      ["vault-settings/language", "admin/language"],
      ["automations", "admin/automation"],
      ["proposals/settings", "review/settings"],
    ]) {
      expect([to, await got(call("GET", `${V1}/${to}`))]).toEqual([to, await got(call("GET", `/api/${from}`))]);
    }
    expect(await (await call("GET", `${V1}/files/raw?path=W/a.md`)).text()).toContain("# A");
    expect((await call("GET", `${V1}/nodes/zip?path=W/a.md`)).headers.get("content-type")).toBe("application/zip");
  });

  it("오류는 RFC 9457 이고 화면이 번역할 reason·params 와 충돌의 currentHash 를 준다", async () => {
    const missing = await call("GET", `${V1}/files/content?path=W/none.md`);
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-type")).toBe("application/problem+json");
    const body = await got(missing);
    const old = await got(call("GET", "/api/file?path=W/none.md"));
    expect(body).toMatchObject({
      type: "about:blank",
      title: "Not found",
      status: 404,
      code: "not_found",
      reason: old.code,
      params: old.params,
      userMessage: old.message,
    });
    expect(body.requestId).toBe(missing.headers.get("x-request-id"));

    const doc = await got(call("GET", `${V1}/files/content?path=W/a.md`));
    const conflict = await call("PUT", `${V1}/files/content`, { path: "W/a.md", content: "x", baseHash: "0".repeat(64) });
    expect([conflict.status, await got(conflict)]).toMatchObject([409, { code: "conflict", currentHash: doc.hash }]);
    expect(await got(call("GET", `${V1}/files/content`))).toMatchObject({
      status: 400,
      code: "bad_request",
      reason: "field_required",
      params: { field: "path" },
    });
    const broken = await root.request(`${V1}/files/content`, { method: "PUT", headers: { ...json, ...owner }, body: "{" });
    expect([broken.status, (await got(broken)).reason]).toEqual([400, "bad_json"]);
    expect(await got(call("GET", `${V1}/files/nope`))).toMatchObject({ status: 404, code: "not_found", reason: "route_missing" });
    expect(await got(call("POST", `${V1}/agent-tokens`, {}))).toMatchObject({ status: 403, code: "permission_denied", reason: "issue_agent_only" });
  });
});

describe("본문", () => {
  const upload = (p: string, size: number, headers = {}) =>
    root.request(`${V1}/${p}`, {
      method: "POST",
      headers: { ...owner, "content-type": "application/octet-stream", "x-keyring-upload": "1", ...headers },
      body: new Uint8Array(size).fill(1),
    });

  it("첨부는 바이트로 50MB 까지, 다른 것은 10MB 까지 받는다", async () => {
    expect((await upload("attachments?path=W/big.bin", 11 * 1024 * 1024)).status).toBe(200);
    const big = "x".repeat(11 * 1024 * 1024);
    const over = await call("PUT", `${V1}/files/content`, { path: "W/big.md", content: big, baseHash: null });
    expect([over.status, await got(over)]).toMatchObject([413, { reason: "body_too_large", params: { max: 10 } }]);
    // 일괄 쓰기는 되살리는 첨부를 싣는다
    expect((await call("POST", `${V1}/files/batch`, { operations: [{ op: "put", path: "W/b.bin", data: Buffer.from(big).toString("base64") }] })).status).toBe(
      200,
    );
    // 올리기 헤더는 올리는 주소에서만 통한다
    expect((await upload("files/append", 1)).status).toBe(415);
  });

  it("백업 파일을 올릴 수 있다", async () => {
    const made = await got(call("POST", `${V1}/backups`, {}));
    const file = new Uint8Array(await (await call("GET", `${V1}/backups/${made.name}`)).arrayBuffer());
    const res = await root.request(`${V1}/backups/upload`, { method: "POST", headers: { ...owner, "x-keyring-upload": "1" }, body: file });
    expect(res.status).toBe(200);
    expect(await got(call("GET", `${V1}/backups/settings`))).toHaveProperty("settings.keep");
  });
});

describe("웹 화면(web/src/api.ts)", () => {
  it("부르는 주소가 모두 있고, 목록으로 읽는 것은 목록으로 온다", async () => {
    const source = readFileSync(path.join(import.meta.dirname, "../../web/src/api.ts"), "utf8");
    // `${enc(id)}` 같은 자리는 x 로, 뒤에 붙는 쿼리는 뗀다
    const clean = (p: string) => p.replace(/\$\{(?:enc|q)\(\w+\)\}/g, "x").split(/[?$]/)[0];
    const calls = [
      ...source.matchAll(
        /\b(request|list|shareSend)(?:<(?:[^()"`]|\["\w+"\]|\([^)"`]*\))*?>)?\(\s*"(GET|POST|PUT|DELETE)",\s*`\$\{ORG_API\}\/((?:\$\{(?:enc|q)\(\w+\)\}|[^`?$])*)/g,
      ),
    ].map(([, how, method, p]) => ({ how, method, p: clean(p) }));
    const direct = [...source.matchAll(/(?:fetch\(|=> |versioned\(|url = )`\$\{ORG_API\}\/((?:\$\{(?:enc|q)\(\w+\)\}|[^`?$])*)/g)].map(([, p]) => clean(p));
    expect(calls.length + direct.length).toBe(source.match(/`\$\{ORG_API\}\//g)!.length);
    const known = unique().map(([m, p]) => [m, new RegExp(`^${p.replace("/api/v1/orgs/:orgSlug/", "").replace(/:\w+/g, "[^/]+")}$`)] as const);
    expect(calls.filter((c) => !known.some(([m, re]) => m === c.method && re.test(c.p)))).toEqual([]);
    expect(direct.filter((p) => !known.some(([, re]) => re.test(p)))).toEqual([]);
    for (const c of calls.filter((x) => x.method === "GET")) {
      const res = await call("GET", `${V1}/${c.p}?path=W/a.md&q=글`);
      if (res.ok) expect([c.p, "data" in (await got(res))]).toEqual([c.p, c.how === "list" || c.p === "trash-items"]);
    }
  });
});

describe("옛 주소", () => {
  it("새 주소가 있으면 그것을 알리고, 로그인처럼 없으면 알리지 않는다", async () => {
    const res = await call("GET", "/api/file?path=W/a.md");
    expect(res.headers.get("deprecation")).toMatch(/^@\d+$/);
    expect(res.headers.get("link")).toBe(`<${V1}/files/content>; rel="successor-version"`);
    const rotated = await call("POST", "/api/admin/agents/bot/rotate", {});
    expect(rotated.headers.get("link")).toBe(`<${V1}/agents/bot/rotate>; rel="successor-version"`);
    for (const p of ["/api/health", "/api/auth/status", "/api/admin/status", `${V1}/files/content?path=W/a.md`])
      expect((await call("GET", p)).headers.get("deprecation")).toBeNull();
  });

  it("모든 옛 주소에 새 주소가 있다. 없는 것은 로그인·기기와 서버의 상태뿐이다", async () => {
    const without = org.app.routes
      .filter((r) => r.path.startsWith("/api/") && !r.path.startsWith("/api/v1/") && r.method !== "ALL")
      .map((r) => r.path.slice(5))
      .filter((p) => !/^(auth|health)\b/.test(p));
    const covered = new Set<string>();
    for (const p of new Set(without)) {
      for (const method of ["GET", "POST", "PUT", "DELETE"]) {
        const res = await call(method, `/api/${p.replace(/:\w+/g, "x")}`, method === "GET" ? undefined : {});
        if (res.headers.get("deprecation")) covered.add(p);
        await res.body?.cancel();
      }
    }
    expect([...new Set(without)].filter((p) => !covered.has(p) && !/^admin\/(status|update|devices|password|passkeys)\b/.test(p))).toEqual([]);
  });

  it("앱이 다른 출처에서 토큰으로 새 주소를 부를 수 있다", async () => {
    const headers = { ...device, origin: "tauri://localhost" };
    expect((await root.request(`${V1}/sync-manifests/current`, { headers })).headers.get("access-control-allow-origin")).toBe("*");
    const pre = await root.request(`${V1}/attachments`, { method: "OPTIONS", headers: { origin: "tauri://localhost" } });
    expect([pre.status, pre.headers.get("access-control-allow-headers")]).toEqual([204, "authorization, content-type, x-keyring-upload"]);
  });
});

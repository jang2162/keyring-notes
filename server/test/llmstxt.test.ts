import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { BackupService } from "../src/backup.js";
import { ConfigStore } from "../src/config.js";
import { mountWebApp } from "../src/webApp.js";
import { openVault, tempDir } from "./helpers.js";

let cleanup: () => Promise<void>;
let make: (admin?: { publicUrl?: string; allowedHosts?: string[] }) => ReturnType<typeof createApp>;
let token = "";

beforeEach(async () => {
  const t = await tempDir("keyring-llms-");
  cleanup = t.cleanup;
  const { vault, index, wiki, ingestor } = await openVault(path.join(t.dir, "vault"));
  await vault.batch(
    [{ op: "write", path: "비밀노트.md", content: "# 비밀노트\n개인 내용\n", baseHash: null }],
    { name: "me", email: "me@test" },
    { message: "seed" },
  );
  const config = new ConfigStore(path.join(t.dir, "config", "keyring.json"));
  config.setPassword("correct horse");
  token = config.issueToken("wiki-work");
  make = (admin = {}) =>
    createApp({
      vault,
      index,
      config,
      wiki,
      ingestor,
      admin: { backups: new BackupService(vault, config, path.join(vault.root, ".keyring", "backups"), () => wiki.resync()), ...admin },
    });
});
afterEach(() => cleanup());

describe("GET /llms.txt", () => {
  it("인증 없이 열리고 llms.txt 형식의 텍스트를 준다", async () => {
    const res = await make().request("/llms.txt");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const body = await res.text();
    expect(body.startsWith("# Keyring Notes\n\n> ")).toBe(true);
    for (const h of ["## Connect", "## Permissions", "## Rules to follow", "## Docs"]) expect(body).toContain(h);
    expect(body).toContain("/mcp");
    expect(body).toContain("base_hash");
    expect(body).toContain("409");
    expect(body).toContain("/packages/");
    expect(body).toContain("owner only");
    for (const t of ["issue_token", "list_issued_tokens", "rotate_issued_token", "revoke_issued_token", "/agent-tokens"]) expect(body).toContain(t);
  });

  it("적힌 REST 경로가 모두 등록된 라우트다", async () => {
    const app = make();
    const V1 = "/api/v1/orgs/:orgSlug";
    const routes = app.routes.filter((r) => r.method !== "ALL" && r.path.startsWith(V1)).map((r) => ({ method: r.method, path: r.path.slice(V1.length) }));
    const registered = (p: string, method?: string) =>
      routes.some((r) => {
        if (method && r.method !== method) return false;
        // 안내의 <name> 자리와 라우트의 :name 자리는 이름이 달라도 같은 자리다
        const a = p.split("/");
        const b = r.path.split("/");
        return a.length === b.length && a.every((s, i) => s === b[i] || (s.startsWith("<") && b[i]!.startsWith(":")));
      });
    const text = await (await app.request("/llms.txt")).text();
    // 안내의 주소는 조직 아래의 상대 경로다
    const found = [...text.matchAll(/`(?:(GET|POST|PUT|DELETE) )?(\/(?!api\/|mcp)[a-z][A-Za-z/<>*-]*)/g)];
    expect(found.length).toBeGreaterThan(20);
    for (const [, method, p] of found) {
      // `/packages/*` 는 묶음을 가리킨다
      const ok = p!.endsWith("/*") ? routes.some((r) => r.path.startsWith(p!.slice(0, -1))) : registered(p!, method);
      expect(ok, `${method ?? ""} ${p}`).toBe(true);
    }
    for (const [, p] of text.matchAll(/(\/api\/[A-Za-z0-9/-]+)/g)) {
      const known = app.routes.some((r) => r.path.replace(":orgSlug", "default").startsWith(p!));
      expect(known, p).toBe(true);
    }
  });

  it("등록된 MCP 도구를 빠짐없이 적고, 없는 도구를 적지 않는다", async () => {
    const app = make();
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        fetch: async (url, init) => app.request(String(url), init as RequestInit),
      }),
    );
    const tools = (await client.listTools()).tools.map((t) => t.name);
    const body = await (await app.request("/llms.txt")).text();
    const named = new Set([...body.matchAll(/`([a-z]+(?:_[a-z]+)*)`/g)].map((m) => m[1]!));
    expect(tools.filter((t) => !named.has(t))).toEqual([]);
    // 밑줄이 든 이름 중 도구가 아닌 것: 인자와 그 값·응답 키·오류 코드
    const others = [
      "base_hash",
      "current_hash",
      "insert_before",
      "insert_after",
      "market_owner_only",
      "issue_agent_only",
      "lock_person_only",
      "events_owner_only",
    ];
    expect([...named].filter((n) => n.includes("_") && !tools.includes(n) && !others.includes(n))).toEqual([]);
  });

  it("볼트 내용·토큰·비밀번호 같은 이 서버의 상태를 담지 않는다", async () => {
    const body = await (await make().request("/llms.txt")).text();
    for (const secret of [token, "correct horse", "비밀노트", "wiki-work"]) expect(body).not.toContain(secret);
    expect(body).not.toMatch(/[0-9a-f]{64}/);
  });

  it("PUBLIC_URL 이 있으면 절대 주소로, 없으면 상대 경로로 적는다", async () => {
    expect(await (await make().request("/llms.txt")).text()).toContain("[MCP endpoint](/mcp)");
    const body = await (await make({ publicUrl: "https://notes.example.com" }).request("/llms.txt")).text();
    expect(body).toContain("[MCP endpoint](https://notes.example.com/mcp)");
    expect(body).toContain("[Health check](https://notes.example.com/api/health)");
  });

  it("허용 호스트 검사를 그대로 받는다", async () => {
    const app = make({ allowedHosts: ["notes.example.com"] });
    expect((await app.request("http://notes.example.com/llms.txt")).status).toBe(200);
    expect((await app.request("http://evil.example.net/llms.txt")).status).toBe(421);
  });

  it("앱 페이지의 SPA 대체 경로가 가로채지 않는다", async () => {
    // index.ts 와 같은 순서: createApp 뒤에 모든 GET 을 index.html 로 받는 경로를 단다
    const app = make();
    app.get("*", (c) => c.html("<!doctype html>spa"));
    const res = await app.request("/llms.txt");
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await res.text()).toContain("# Keyring Notes");
  });
});

describe("앱 화면(web dist) 응답", () => {
  let web: { dir: string; cleanup: () => Promise<void> };
  beforeEach(async () => {
    web = await tempDir("keyring-webdist-");
    await mkdir(path.join(web.dir, "assets"));
    await writeFile(path.join(web.dir, "index.html"), "<!doctype html>app");
    await writeFile(path.join(web.dir, "assets", "index-a.js"), "export {};");
  });
  afterEach(() => web.cleanup());

  it("없는 /assets 파일은 index.html 이 아니라 404 — 서비스 워커가 HTML 을 조각으로 캐시하지 않게", async () => {
    const app = new Hono();
    mountWebApp(app, web.dir);
    const res = await app.request("/assets/gone-chunk-zz9.js");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type") ?? "").not.toContain("text/html");
  });

  it("있는 /assets 파일은 그대로, 화면 경로는 여전히 index.html, /api 는 404", async () => {
    const app = new Hono();
    mountWebApp(app, web.dir);
    const asset = await app.request("/assets/index-a.js");
    expect(asset.status).toBe(200);
    expect(await asset.text()).toBe("export {};");
    for (const p of ["/", "/settings", "/Hello/Note"]) {
      const res = await app.request(p);
      expect(res.status, p).toBe(200);
      expect(await res.text(), p).toBe("<!doctype html>app");
    }
    expect((await app.request("/api/nope")).status).toBe(404);
  });

  describe("루트가 /llms.txt 를 가리킨다", () => {
    const BROWSER = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";
    const root = async (accept?: string) => {
      await writeFile(
        path.join(web.dir, "index.html"),
        '<!doctype html><html><head><title>K</title></head><body class="x"><div id="root"></div></body></html>',
      );
      const app = new Hono();
      mountWebApp(app, web.dir, "https://notes.example.com");
      return app.request("/", accept === undefined ? {} : { headers: { accept } });
    };

    it.each([undefined, "*/*", BROWSER, "text/html, text/markdown", "text/markdown;q=0.5, text/html", "text/markdown;q=0"])(
      "Accept 가 %s 이면 안내를 넣은 HTML",
      async (accept) => {
        const res = await root(accept);
        expect(res.headers.get("content-type")).toContain("text/html");
        expect(res.headers.get("vary")).toBe("Accept");
        expect(res.headers.get("link")).toBe('</llms.txt>; rel="alternate"; type="text/markdown"');
        const body = await res.text();
        expect(body).toContain('<link rel="alternate" type="text/markdown" href="/llms.txt" />');
        expect(body).toMatch(/<body class="x">\s*<noscript>.*<a href="\/llms\.txt">/);
        expect(body).toContain('<div id="root"></div>');
      },
    );

    it.each(["text/markdown, text/html, */*", "text/plain", "text/html;q=0.8, text/markdown"])("Accept 가 %s 이면 llms.txt 본문", async (accept) => {
      const res = await root(accept);
      expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(res.headers.get("vary")).toBe("Accept");
      const body = await res.text();
      expect(body.startsWith("# Keyring Notes\n")).toBe(true);
      expect(body).toContain("https://notes.example.com/mcp");
    });
  });

  it("없는 /widget-frame 파일은 404, 있는 것은 그대로(iframe 묶음 — SW 가 HTML 을 묶음으로 캐시하지 않게)", async () => {
    await mkdir(path.join(web.dir, "widget-frame"));
    await writeFile(path.join(web.dir, "widget-frame", "runtime-a.js"), "1;");
    const app = new Hono();
    mountWebApp(app, web.dir);
    const gone = await app.request("/widget-frame/gone.js");
    expect(gone.status).toBe(404);
    expect(gone.headers.get("content-type") ?? "").not.toContain("text/html");
    const ok = await app.request("/widget-frame/runtime-a.js");
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("1;");
  });

  it("dist 가 없으면 아무것도 달지 않는다", async () => {
    const app = new Hono();
    expect(mountWebApp(app, path.join(web.dir, "missing"))).toBe(false);
    expect((await app.request("/")).status).toBe(404);
  });
});

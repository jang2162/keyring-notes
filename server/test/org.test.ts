import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { parseVaultSettings } from "@keyring-notes/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";
import { openOrg, OrgRegistry, type OrgRuntime } from "../src/org.js";
import { tempDir } from "./helpers.js";

// 조직 둘을 한 프로세스에서 열고, A 의 로그인·토큰으로 B 의 데이터에 닿지 못하는지 본다

const A = "00000000-0000-7000-8000-00000000000a";
const B = "00000000-0000-7000-8000-00000000000b";
const json = { "content-type": "application/json" };

let root: string;
let cleanup: () => Promise<void>;
let orgs: OrgRegistry;
let a: OrgRuntime;
let b: OrgRuntime;
let hooks: Server;
const received: { to: string; body: string }[] = [];
let as: Record<"session" | "agent" | "device", Record<string, string>>;
let bs: typeof as;

const pathsOf = (id: string) => {
  const dir = path.join(root, id);
  return {
    vault: path.join(dir, "vault"),
    config: path.join(dir, "config/keyring.json"),
    backups: path.join(dir, "backups"),
    index: path.join(dir, "vault/.keyring/index.db"),
    packages: path.join(dir, "packages"),
  };
};
const call = (org: OrgRuntime, who: Record<string, string>, url: string, method = "GET", body?: unknown) =>
  org.app.request(url, { method, headers: { ...json, ...who }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

/** 소유자 쿠키, 볼트 전체를 지울 수 있는 에이전트, 기기. 셋 다 그 조직에서는 통한다 */
function credentials(org: OrgRuntime): typeof as {
  const agent = org.config.issueToken("bot");
  org.config.setRule("bot", "/", "delete");
  return {
    session: { cookie: `keyring_session=${org.config.issueSession().value}` },
    agent: { authorization: `Bearer ${agent}` },
    device: { authorization: `Bearer ${org.config.issueDeviceToken("mac").token}` },
  };
}

beforeAll(async () => {
  const t = await tempDir("keyring-org-");
  root = t.dir;
  cleanup = t.cleanup;
  hooks = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push({ to: req.url!, body });
      res.end();
    });
  });
  await new Promise<void>((r) => hooks.listen(0, "127.0.0.1", r));
  const env = loadEnv({ KEYRING_DATA: root, KEYRING_SCHEDULER: "0", KEYRING_BACKUP_SCHEDULER: "0", KEYRING_UPDATE_URL: "" });
  orgs = new OrgRegistry((id) => openOrg({ id, paths: pathsOf(id), s3: null, env, log: () => undefined }));
  [a, b] = await Promise.all([orgs.get(A), orgs.get(B)]);
  for (const [org, name] of [
    [a, "a"],
    [b, "b"],
  ] as const) {
    org.config.setPassword(`password of ${name}`);
    const url = `http://127.0.0.1:${(hooks.address() as AddressInfo).port}/${name}`;
    org.config.update((c) => void (c.webhooks = [{ id: "h", name: "h", url, secret: "0123456789abcdef", events: ["doc.changed"], topics: [], enabled: true }]));
  }
  as = credentials(a);
  bs = credentials(b);
  for (const [org, who, word] of [
    [a, as, "살구"],
    [b, bs, "비파"],
  ] as const) {
    const r = await call(org, who.session, "/api/file", "PUT", { path: "W/note.md", content: `# ${word}\n`, baseHash: null });
    expect(r.status).toBe(200);
  }
});
afterAll(async () => {
  await orgs.close();
  hooks.close();
  await cleanup();
});

describe("조직의 경계", () => {
  const routes: [string, string, unknown?][] = [
    ["GET", "/api/tree"],
    ["GET", "/api/file?path=W/note.md"],
    ["GET", "/api/raw?path=W/note.md"],
    ["GET", "/api/search?q=비파"],
    ["GET", "/api/history?path=W/note.md"],
    ["GET", "/api/trash"],
    ["GET", "/api/sync/manifest"],
    ["GET", "/api/events"],
    ["GET", "/api/admin/status"],
    ["GET", "/api/admin/backups"],
    ["POST", "/api/admin/backups", {}],
    ["PUT", "/api/file", { path: "W/note.md", content: "바꿈\n", baseHash: null }],
    ["POST", "/api/move", { from: "W/note.md", to: "W/x.md" }],
    ["DELETE", "/api/file", { path: "W/note.md" }],
    ["POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }],
  ];

  it.each(routes)("A 의 로그인·에이전트·기기로 B 의 %s %s 는 401 이다", async (method, url, body) => {
    for (const who of Object.values(as)) expect((await call(b, who, url, method, body)).status).toBe(401);
  });

  it("같은 요청이 자기 조직에서는 통한다(위의 401 이 경로를 잘못 적어서가 아니다)", async () => {
    for (const who of Object.values(bs)) {
      const r = await call(b, who, "/api/file?path=W/note.md");
      expect(r.status).toBe(200);
      expect(((await r.json()) as { content: string }).content).toContain("비파");
    }
    expect((await call(b, bs.session, "/api/admin/status")).status).toBe(200);
  });

  it("검색·백업·이력은 자기 조직의 것만 낸다", async () => {
    expect(JSON.stringify(await (await call(a, as.session, "/api/search?q=비파")).json())).not.toContain("note.md");
    expect(JSON.stringify(await (await call(b, bs.session, "/api/search?q=비파")).json())).toContain("note.md");
    await b.backups.create("manual");
    expect(await b.backups.list()).toHaveLength(1);
    expect(await a.backups.list()).toHaveLength(0);
    expect(await a.vault.git.head()).not.toBe(await b.vault.git.head());
  });

  it("B 의 변경은 A 의 알림과 웹훅에 가지 않는다", async () => {
    const r = await call(a, as.session, "/api/events");
    const reader = r.body!.getReader();
    const chunks: string[] = [];
    const reading = (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        chunks.push(new TextDecoder().decode(value));
      }
    })();
    received.length = 0;
    await call(b, bs.session, "/api/file", "PUT", { path: "W/only-b.md", content: "b\n", baseHash: null });
    const sent = (org: OrgRuntime) => () => {
      org.automation.flushDocs(true);
      return received.map((x) => x.to);
    };
    await expect.poll(sent(b), { timeout: 4000 }).toContain("/b");
    await call(a, as.session, "/api/file", "PUT", { path: "W/only-a.md", content: "a\n", baseHash: null });
    await expect.poll(() => chunks.join(""), { timeout: 4000 }).toContain("only-a.md");
    expect(chunks.join("")).not.toContain("only-b.md");
    await expect.poll(sent(a), { timeout: 4000 }).toContain("/a");
    expect(received.filter((x) => x.to === "/a" && x.body.includes("only-b"))).toEqual([]);
    await reader.cancel();
    await reading;
  }, 15_000);

  it("A 의 마켓 캐시를 맞춰도 B 의 패키지는 남는다", async () => {
    const files = [a, b].map((o) => path.join(o.paths.packages, "@x/theme/1.0.0/theme.json"));
    for (const f of files) {
      await mkdir(path.dirname(f), { recursive: true });
      await writeFile(f, "{}");
    }
    await a.market.reconcile(parseVaultSettings(null).marketplace);
    await expect(readFile(files[0])).rejects.toThrow();
    expect(await readFile(files[1], "utf8")).toBe("{}");
  });
});

describe("OrgRegistry", () => {
  it("동시에 불러도 한 번만 열고, 열지 못한 조직은 다시 열어 본다", async () => {
    let opened = 0;
    let broken = true;
    const reg = new OrgRegistry(async (id) => {
      opened++;
      if (broken) throw new Error("no");
      return { id, close: async () => undefined } as unknown as OrgRuntime;
    });
    await expect(reg.get(A)).rejects.toThrow("no");
    broken = false;
    const [x, y] = await Promise.all([reg.get(A), reg.get(A)]);
    expect(x).toBe(y);
    expect(opened).toBe(2);
  });
});

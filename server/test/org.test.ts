import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { parseVaultSettings } from "@keyring-notes/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadEnv } from "../src/env.js";
import { orgS3 } from "../src/orgPaths.js";
import { startFakeS3 } from "./fakeS3.js";
import { DEFAULT_ORG_ID } from "@sillplate/config";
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
    shares: path.join(dir, "shares"),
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
  const env = loadEnv({ DATABASE_URL: "postgres://unused", KEYRING_DATA: root, KEYRING_SCHEDULER: "0", KEYRING_BACKUP_SCHEDULER: "0", KEYRING_UPDATE_URL: "" });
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

describe("cloud 에서 소유자에게 보이는 것", () => {
  it("selfhost 는 지금과 같고, cloud 는 서버의 자리·크기·버전·S3 주소와 플러그인이 없다", async () => {
    const plugins = path.join(root, "plugins");
    await mkdir(plugins, { recursive: true });
    await writeFile(path.join(plugins, "chart.js"), "export const render = () => {}");
    const s3 = {
      KEYRING_S3_BUCKET: "secret-bucket",
      KEYRING_S3_ENDPOINT: "http://127.0.0.1:1",
      KEYRING_S3_ACCESS_KEY_ID: "a",
      KEYRING_S3_SECRET_ACCESS_KEY: "s",
    };
    const common = { DATABASE_URL: "postgres://unused", KEYRING_DATA: root, KEYRING_SCHEDULER: "0", KEYRING_BACKUP_SCHEDULER: "0", ...s3 };
    const seen: Record<string, { text: string; plugin: number; plugins: unknown; update: number }> = {};
    for (const mode of ["selfhost", "cloud"]) {
      const env = loadEnv({
        ...common,
        DEPLOYMENT_MODE: mode,
        PUBLIC_URL: "https://notes.example.com",
        KEYRING_ALLOWED_HOSTS: "localhost",
        ...(mode === "selfhost" ? { KEYRING_UPDATE_URL: "" } : {}),
      });
      const base = path.join(root, `mode-${mode}`);
      const paths = {
        vault: path.join(base, "vault"),
        config: path.join(base, "k.json"),
        backups: path.join(base, "backups"),
        index: path.join(base, "i.db"),
        packages: path.join(base, "p"),
        shares: path.join(base, "s"),
      };
      const org = await openOrg({ id: A, paths, s3: env.s3, env, log: () => undefined });
      try {
        const who = { cookie: `keyring_session=${org.config.issueSession().value}` };
        await call(org, who, "/api/file", "PUT", { path: "W/a.md", content: "a\n", baseHash: null });
        // S3 가 닿지 않아 오류 글이 남는다
        await org.backups.create("manual");
        const texts = await Promise.all(["/api/admin/status", "/api/admin/backups/remote"].map(async (u) => (await call(org, who, u)).text()));
        seen[mode] = {
          text: texts.join("\n"),
          plugin: (await call(org, who, "/plugins/chart.js")).status,
          plugins: await (await call(org, who, "/api/plugins")).json(),
          update: (await call(org, who, "/api/admin/update")).status,
        };
      } finally {
        await org.close();
      }
    }
    const inside = [root, "secret-bucket", "127.0.0.1:1", process.version, "freeBytes"];
    for (const word of inside) expect(seen.selfhost.text).toContain(word);
    for (const word of inside) expect(seen.cloud.text).not.toContain(word);
    expect(seen.selfhost).toMatchObject({ plugin: 200, plugins: { plugins: ["chart"] }, update: 200 });
    expect(seen.cloud).toMatchObject({ plugin: 404, plugins: { plugins: [] }, update: 404 });
  }, 20_000);
});

describe("S3 자리", () => {
  it("기본 조직은 0.15.1 이 올린 백업과 첨부를 그 자리에서 읽고, 다른 조직은 그것을 보지 못한다", async () => {
    const fake = await startFakeS3();
    const opened: OrgRuntime[] = [];
    try {
      const env = loadEnv({
        DATABASE_URL: "postgres://unused",
        KEYRING_SCHEDULER: "0",
        KEYRING_BACKUP_SCHEDULER: "0",
        KEYRING_S3_BUCKET: fake.config.bucket,
        KEYRING_S3_ENDPOINT: fake.config.endpoint,
        KEYRING_S3_ACCESS_KEY_ID: fake.config.accessKeyId,
        KEYRING_S3_SECRET_ACCESS_KEY: fake.config.secretAccessKey,
        KEYRING_S3_BLOBS: "1",
        KEYRING_S3_BLOB_MIN_KB: "0",
      });
      const open = async (id: string, dir: string) => {
        const base = path.join(root, dir);
        const paths = { ...pathsOf(id), vault: path.join(base, "vault"), config: path.join(base, "keyring.json"), backups: path.join(base, "backups") };
        const org = await openOrg({ id, paths: { ...paths, index: path.join(base, "index.db") }, s3: orgS3(env.s3, id), env, log: () => undefined });
        opened.push(org);
        return org;
      };
      const mine = await open(DEFAULT_ORG_ID, "s3-default");
      const other = await open(B, "s3-other");
      await mine.vault.batch([{ op: "write", path: "W/a.md", content: "a\n", baseHash: null }], { name: "me", email: "me@t" });
      await other.vault.batch([{ op: "write", path: "W/b.md", content: "b\n", baseHash: null }], { name: "me", email: "me@t" });
      const made = await mine.backups.create("manual");
      expect([...fake.objects.keys()]).toEqual([`keyring/backups/${made.name}`]);
      expect(await other.backups.listRemote()).toEqual([]);
      await expect(other.backups.fetchRemote(made.name)).rejects.toThrow();
      const others = await other.backups.create("manual");
      expect([...fake.objects.keys()].filter((k) => !k.startsWith("keyring/backups/"))).toEqual([`keyring/orgs/${B}/backups/${others.name}`]);
      expect((await mine.backups.listRemote()).map((r) => r.name)).toEqual([made.name]);
      // 서버를 잃고 같은 S3 설정으로 새로 띄운 경우
      const fresh = await open(DEFAULT_ORG_ID, "s3-fresh");
      await fresh.backups.fetchRemote(made.name);
      await fresh.backups.restore(made.name);
      expect((await fresh.vault.read("W/a.md")).content).toContain("a");
    } finally {
      for (const org of opened) await org.close();
      await fake.close();
    }
  }, 20_000);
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

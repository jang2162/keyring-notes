import { createTestAppLogin, createTestDatabase, createTestPool, findUnprotectedTables } from "@sillplate/testing";
import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, inject, it } from "vitest";
import { ConfigStore } from "../src/config.js";
import { Vault } from "../src/vault.js";
import { tempDir } from "../test/helpers.js";
import { cli, freePort, hashes, relay, start } from "./helpers.js";

let data: string;
let url: string;
let cleanup: () => Promise<void>;
beforeEach(async () => {
  const t = await tempDir("keyring-db-");
  cleanup = t.cleanup;
  data = path.join(t.dir, "data");
  await mkdir(data);
  url = await createTestDatabase(inject("postgresUrl"));
});
afterEach(() => cleanup());

async function query<T>(sql: string): Promise<T[]> {
  const pool = createTestPool({ connectionString: url });
  try {
    return (await pool.query(sql)).rows as T[];
  } finally {
    await pool.end();
  }
}

describe("migrate", () => {
  it("빈 DB 를 roles 모드로 올리고, 다시 돌려도 같다", async () => {
    expect((await cli(["migrate", "status"], { DATABASE_URL: url })).out).toMatch(/Mode: -\nApplied: -\nLeft: \w+/);
    expect(await cli(["migrate"], { DATABASE_URL: url })).toMatchObject({ code: 0, out: expect.stringMatching(/^Applied: /) });
    expect(await cli(["migrate"], { DATABASE_URL: url })).toMatchObject({ code: 0, out: "The database is up to date.\n" });
    expect((await cli(["migrate", "status"], { DATABASE_URL: url })).out).toMatch(/Mode: roles\nApplied: \w+[^\n]*\nLeft: -/);
  });

  it("둘이 동시에 돌려도 한 번만 적용한다", async () => {
    const both = await Promise.all([cli(["migrate"], { DATABASE_URL: url }), cli(["migrate"], { DATABASE_URL: url })]);
    expect(both.map((r) => r.code)).toEqual([0, 0]);
    const rows = await query<{ n: string; u: string }>("SELECT count(*) n, count(DISTINCT (package, version)) u FROM core.schema_migrations");
    expect(Number(rows[0].n)).toBeGreaterThan(0);
    expect(rows[0].n).toBe(rows[0].u);
  });

  it("DATABASE_URL 만으로 돈다. 없으면 까닭을 알리고 1 로 끝난다", async () => {
    expect(await cli(["migrate"], {})).toMatchObject({ code: 1, out: expect.stringContaining("DATABASE_URL is required") });
  });

  it("grant-app-login: PGPASSWORD 가 있으면 로그인을 만들고, 값을 바꿔 다시 부르면 따라간다", async () => {
    await cli(["migrate"], { DATABASE_URL: url });
    const login = `keyring_app_${path.basename(new URL(url).pathname)}`;
    const connect = async (password: string) => {
      const pool = createTestPool({ connectionString: url, user: login, password });
      Object.assign(pool.options, {
        connectionString: undefined,
        host: new URL(url).hostname,
        port: Number(new URL(url).port),
        database: new URL(url).pathname.slice(1),
      });
      try {
        return (await pool.query("SELECT rolsuper OR rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user")).rows[0].bypass as boolean;
      } finally {
        await pool.end();
      }
    };
    for (const password of ["p@ss/1#'x\\", "다른 값"]) {
      expect(await cli(["grant-app-login", login], { DATABASE_URL: url, PGPASSWORD: password })).toMatchObject({ code: 0 });
      expect(await connect(password)).toBe(false);
    }
    await expect(connect("p@ss/1#'x\\")).rejects.toThrow(/password authentication failed/);
    await query(`DROP OWNED BY ${login}; DROP ROLE ${login}`);
    expect(await cli(["grant-app-login", login], { DATABASE_URL: url })).toMatchObject({ code: 1, out: expect.stringContaining("There is no database login") });
  });

  it("조직 데이터인데 행 수준 보안이 없는 테이블을 찾아낸다", async () => {
    await cli(["migrate"], { DATABASE_URL: url });
    const pool = createTestPool({ connectionString: url });
    try {
      const unprotected = () => findUnprotectedTables(pool, { withoutOrg: ["keyring_migrations"] });
      expect(await unprotected()).toEqual([]);
      await pool.query("CREATE TABLE public.leaky (org_id uuid NOT NULL); CREATE TABLE public.lost (id uuid)");
      expect(await unprotected()).toEqual([expect.stringMatching(/^leaky: RLS/), expect.stringMatching(/^lost: org_id/)]);
    } finally {
      await pool.end();
    }
    // 위의 검사는 비어 있을 수 있는 org_id 를 보지 않는다. 그런 행은 어느 조직에도 보이지 않는다
    expect(
      await query("SELECT table_name FROM information_schema.columns WHERE column_name = 'org_id' AND table_schema = 'public' AND is_nullable = 'YES'"),
    ).toEqual([]);
  });
});

describe("서버", () => {
  /** 0.15.1 까지의 자리에 노트가 있는 폴더. 서버가 볼트를 열면 커밋할, 밖에서 고친 파일도 둔다 */
  async function seed() {
    const vault = new Vault(path.join(data, "vault"));
    await vault.init();
    await vault.batch([{ op: "write", path: "W/a.md", content: "# A\n", baseHash: null }], { name: "me", email: "me@t" });
    await writeFile(path.join(data, "vault/W/outside.md"), "밖에서 고침\n");
    await writeFile(path.join(data, "vault/W/a.md"), "# A\n밖에서 고침\n");
    new ConfigStore(path.join(data, "config/keyring.json")).setPassword("correct horse");
  }

  it.each([
    ["DATABASE_URL 이 없다", () => ({}), "DATABASE_URL is required"],
    ["DB 에 닿지 않는다", () => ({ DATABASE_URL: "postgres://postgres@127.0.0.1:1/x" }), "cannot reach PostgreSQL"],
    ["비밀번호가 틀렸다", () => ({ DATABASE_URL: url.replace(/:[^:@/]+@/, ":wrong@") }), "password authentication failed"],
    ["마이그레이션이 남았다", () => ({ DATABASE_URL: url }), "Run: keyring migrate"],
    ["다른 설정이 틀렸다", () => ({ DATABASE_URL: url, KEYRING_EMBED_URL: "ollama" }), "KEYRING_EMBED_URL: use a full address"],
  ])("%s: 1 로 끝나고 데이터 폴더의 파일을 하나도 바꾸지 않는다", async (_, env, message) => {
    await seed();
    const before = await hashes(data);
    const r = await start("index.ts", [], { KEYRING_DATA: data, PORT: String(await freePort()), ...env() }).done;
    expect(r).toMatchObject({ code: 1, out: expect.stringContaining(message) });
    expect(r.out).not.toContain("wrong@");
    expect(await hashes(data)).toEqual(before);
  });

  it("DB 에 닿지 못한 까닭에 비밀번호와 주소를 남기지 않는다", async () => {
    const urls = [
      url.replace(/:[^:@/]+@/, ":s3cret-pw@"),
      "postgres://app:s3cret-pw@127.0.0.1:1/x",
      "postgres://app:s3cret-pw@db.keyring.invalid/x",
      // `#` 을 바꿔 적지 않은 비밀번호. 주소로 읽히지 않는다
      "postgres://app:s3cret-pw#1@127.0.0.1:1/x",
    ];
    const runs = urls.flatMap((DATABASE_URL) => [
      start("index.ts", [], { KEYRING_DATA: data, DATABASE_URL }).done,
      cli(["migrate"], { DATABASE_URL }),
      cli(["grant-app-login", "x"], { DATABASE_URL }),
    ]);
    for (const r of await Promise.all(runs)) {
      expect(r).toMatchObject({ code: 1, out: expect.stringMatching(/\w/) });
      for (const word of ["s3cret-pw", "postgres://", "127.0.0.1", "keyring.invalid"]) expect(r.out).not.toContain(word);
    }
  });

  it("뜨지 못한 새 설치는 폴더를 만들지 않는다", async () => {
    expect((await start("index.ts", [], { KEYRING_DATA: data, DATABASE_URL: url }).done).code).toBe(1);
    expect(await readdir(data)).toEqual([]);
  });

  async function up(databaseUrl: string, env: Record<string, string> = {}) {
    const port = await freePort();
    const s = start("index.ts", [], { KEYRING_DATA: data, PORT: String(port), DATABASE_URL: databaseUrl, ...env });
    const base = `http://127.0.0.1:${port}`;
    await expect
      .poll(
        () =>
          fetch(`${base}/health`).then(
            (r) => r.status,
            () => s.out(),
          ),
        { timeout: 30_000, interval: 100 },
      )
      .toBe(200);
    return { ...s, base };
  }

  it("권한이 적은 로그인으로 뜨고, DB 가 끊겨도 노트를 읽고 쓰며, 종료 신호에 0 으로 끝난다", async () => {
    await seed();
    expect((await cli(["migrate"], { DATABASE_URL: url })).code).toBe(0);
    const login = await createTestAppLogin(url);
    // compose 의 grant 서비스가 부르는 명령. 이미 권한이 있어도 된다
    expect((await cli(["grant-app-login", login.role], { DATABASE_URL: url })).code).toBe(0);
    const db = await relay(new URL(login.url));
    const s = await up(db.url, { PUBLIC_URL: "https://notes.example.com" });
    try {
      const get = async (p: string, headers = {}) => {
        const r = await fetch(s.base + p, { headers });
        return { status: r.status, body: (await r.json()) as Record<string, unknown> };
      };
      expect(await get("/health")).toMatchObject({ status: 200 });
      expect(await get("/api/health")).toEqual({ status: 200, body: { ok: true } });
      expect(await get("/ready")).toMatchObject({
        status: 200,
        body: { checks: { db: "ok", migrations: "ok", vault: "ok", index: "ok" } },
      });
      expect(await get("/api/config")).toEqual({ status: 200, body: { deploymentMode: "selfhost", publicUrl: "https://notes.example.com", sharing: true } });
      // 안쪽의 오류 모양은 그대로다
      expect(await get("/api/tree")).toMatchObject({ status: 401, body: { error: "unauthorized", code: "login_required" } });

      const config = new ConfigStore(path.join(data, "config/keyring.json"));
      const auth = { authorization: `Bearer ${config.issueDeviceToken("mac").token}`, "content-type": "application/json" };
      const write = (p: string) =>
        fetch(`${s.base}/api/file`, { method: "PUT", headers: auth, body: JSON.stringify({ path: p, content: "본문\n", baseHash: null }) });
      expect((await write("W/before.md")).status).toBe(200);

      await db.cut();
      await expect.poll(async () => (await get("/ready")).status, { timeout: 15_000 }).toBe(503);
      expect((await get("/health")).status).toBe(200);
      expect((await write("W/while-down.md")).status).toBe(200);
      expect((await get("/api/file?path=W/while-down.md", auth)).body.content).toContain("본문");
      await db.restore();
      await expect.poll(async () => (await get("/ready")).status, { timeout: 15_000 }).toBe(200);

      // 같은 볼트를 두 번째 서버가 열지 못한다
      const second = await start("index.ts", [], { KEYRING_DATA: data, PORT: String(await freePort()), DATABASE_URL: login.url }).done;
      expect(second).toMatchObject({ code: 1, out: expect.stringContaining("Another server is using this vault") });
    } finally {
      s.child.kill("SIGTERM");
    }
    expect((await s.done).code).toBe(0);
    await db.cut();
    // 옛 자리를 그대로 썼다
    expect((await readdir(data)).sort()).toEqual(["backups", "config", "packages", "vault"]);
    const log = execFileSync("git", ["--git-dir", path.join(data, "vault/.history"), "log", "--format=%s"], { encoding: "utf8" });
    expect(log.trim().split("\n").length).toBeGreaterThanOrEqual(3);
  });

  it("강제로 끝난 서버의 잠금이 남지 않아 바로 다시 뜬다", async () => {
    const env = { MIGRATE_ON_START: "true" };
    const first = await up(url, env);
    first.child.kill("SIGKILL");
    await first.done;
    const again = await up(url, env);
    again.child.kill("SIGTERM");
    expect((await again.done).code).toBe(0);
  });

  it("MIGRATE_ON_START 면 스스로 올리고, 새 설치는 orgs/ 아래에 만든다", async () => {
    const s = await up(url, { MIGRATE_ON_START: "true" });
    s.child.kill("SIGTERM");
    expect((await s.done).code).toBe(0);
    expect(await readdir(data)).toEqual(["orgs"]);
    expect(await readFile(path.join(data, "orgs/00000000-0000-7000-8000-000000000001/config/keyring.json"), "utf8")).toContain('"sessionKey"');
  });
});

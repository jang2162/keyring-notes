import type { ReadinessCheck } from "@sillplate/http";
import {
  coreDbSource,
  createDb,
  dbReadiness,
  getDbMode,
  getMigrationStatus,
  MigrationError,
  runMigrations,
  type DbHandle,
  type MigrationStatus,
  type ServiceMigrator,
} from "@sillplate/db";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { serverText } from "./lang.js";
import { errorLine } from "./logText.js";
import { StartError } from "./startError.js";

/**
 * PostgreSQL. core(@sillplate/db)의 마이그레이션 기록과 DB 모드, 그리고 이 앱의 테이블(server/migrations)이 있다. 이 앱의 테이블은
 * 링크로 공유한 노트의 목록뿐이고, 노트·이력·설정은 파일에 있다(orgPaths.ts).
 */
const SOURCES = [coreDbSource];

type Pool = DbHandle["pool"];
type Queryable = { query: Pool["query"] };
const SERVICE = "@keyring-notes/server";
const DIR = path.resolve(import.meta.dirname, "../migrations");

/**
 * 이 앱의 마이그레이션. `NNNN_이름.sql` 을 번호 순서로 한 번씩 적용하고 public.keyring_migrations 에 적는다.
 * **적용한 파일은 고치지 않는다.** 고친 파일을 만나면 멈춘다. DB 가 이 코드보다 앞서 있는 것은 괜찮다(앞 버전으로 되돌린 서버).
 */
async function serviceSteps(q: Queryable): Promise<{ applied: string[]; pending: { name: string; sql: string; checksum: string }[] }> {
  const { rows } = await q.query("SELECT to_regclass('public.keyring_migrations') IS NOT NULL AS ok");
  const done = new Map<string, string>(
    rows[0].ok
      ? (await q.query("SELECT name, checksum FROM public.keyring_migrations")).rows.map((r: { name: string; checksum: string }) => [r.name, r.checksum])
      : [],
  );
  const pending = [];
  for (const name of (await readdir(DIR)).filter((n) => n.endsWith(".sql")).sort()) {
    const sql = await readFile(path.join(DIR, name), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const was = done.get(name);
    if (was === undefined) pending.push({ name, sql, checksum });
    else if (was !== checksum) throw new MigrationError(`already applied migration was changed: ${SERVICE} ${name}`);
  }
  return { applied: [...done.keys()].sort(), pending };
}

/** core 의 마이그레이션 잠금 안에서 돈다(runMigrations) */
const serviceMigrator = (applied: string[] = []): ServiceMigrator => ({
  name: SERVICE,
  async migrate({ pool }) {
    const client = await pool.connect();
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS public.keyring_migrations
        (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
      // 서버의 로그인이 뜰 때와 /ready 에서 읽는다
      await client.query("GRANT SELECT ON public.keyring_migrations TO PUBLIC");
      for (const { name, sql, checksum } of (await serviceSteps(client)).pending) {
        await client.query("BEGIN");
        try {
          await client.query(sql);
          await client.query("INSERT INTO public.keyring_migrations (name, checksum) VALUES ($1, $2)", [name, checksum]);
          await client.query("COMMIT");
        } catch (e) {
          await client.query("ROLLBACK").catch(() => undefined);
          throw new MigrationError(`migration failed: ${SERVICE} ${name}: ${errorLine(e)}`, { cause: e });
        }
        applied.push(`${SERVICE} ${name}`);
      }
    } finally {
      client.release();
    }
  },
  pending: async ({ pool }) => (await serviceSteps(pool)).pending.length,
});
export const MIGRATE_COMMAND = "keyring migrate";

/** 연결을 하나 열어 일을 하고 닫는다. 닿지 못한 것은 고칠 수 있는 글로 바꾼다 */
async function using<T>(url: string, work: (db: DbHandle) => Promise<T>): Promise<T> {
  // 마이그레이션은 오래 걸릴 수 있어 질의에는 제한을 두지 않는다
  const db = createDb({ DATABASE_URL: url, DATABASE_POOL_MAX: 2 }, { onError: () => undefined, connectionTimeoutMs: 5000 });
  try {
    try {
      // 주소의 모양이 틀리면 거부가 아니라 바로 던진다
      await db.pool.query("SELECT 1");
    } catch (e) {
      throw new StartError(serverText("server.db.unreachable", { message: errorLine(e) }));
    }
    return await work(db);
  } finally {
    await db.close();
  }
}

export const migrate = (url: string, log: (line: string) => void = () => undefined): Promise<void> =>
  using(url, async ({ pool }) => {
    const own: string[] = [];
    const applied = [...(await runMigrations({ pool, sources: SOURCES, service: serviceMigrator(own) })).applied, ...own];
    log(applied.length > 0 ? serverText("cli.migrated", { names: applied.join(", ") }) : serverText("cli.migrate_nothing"));
  });

export const migrationStatus = (url: string): Promise<MigrationStatus & { mode: string | null }> =>
  using(url, async ({ pool }) => {
    const core = await getMigrationStatus({ pool, sources: SOURCES });
    const own = await serviceSteps(pool);
    const entry = (name: string) => ({ package: SERVICE, version: Number.parseInt(name, 10), name });
    return {
      ...core,
      applied: [...core.applied, ...own.applied.map(entry)],
      pending: [...core.pending, ...own.pending.map((m) => entry(m.name))],
      mode: await getDbMode(pool),
    };
  });

/**
 * 서버가 쓰는 로그인에 필요한 권한만 준다. migrate 를 돌린 로그인으로 부른다. 여러 번 불러도 같다.
 * password 를 주면 로그인이 없을 때 만들고 비밀번호를 그 값으로 맞춘다. CLI 는 PGPASSWORD(migrate 의 로그인이 쓰는 것)를 준다 —
 * 비밀번호 변수는 하나고 로그인만 둘이다
 */
export const grantAppLogin = (url: string, login: string, password?: string): Promise<void> =>
  using(url, async ({ pool }) => {
    if (password) {
      const known = await pool.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [login]);
      // CREATE·ALTER ROLE 은 매개변수를 받지 않는다. 서버가 따옴표를 붙이게 한다
      const verb = known.rows.length > 0 ? "ALTER" : "CREATE";
      const { rows } = await pool.query<{ sql: string }>("SELECT format($1, $2::text, $3::text) AS sql", [
        `${verb} ROLE %I LOGIN PASSWORD %L`,
        login,
        password,
      ]);
      await pool.query(rows[0].sql);
    }
    await pool.query("SELECT core.grant_app_login($1::text::regrole)", [`"${login.replaceAll('"', '""')}"`]);
  });

/** 닿지 못하거나 남은 마이그레이션이 있으면 던진다. 볼트를 열기 전에 부른다 */
export async function assertDbReady(url: string): Promise<void> {
  const { pending } = await migrationStatus(url);
  if (pending.length > 0) throw new StartError(serverText("server.db.pending", { count: pending.length, command: MIGRATE_COMMAND }));
}

/**
 * `/ready` 가 쓰는 연결 하나. DB 가 끊겨도 서버는 계속 돌고, 다시 켜지면 저절로 이어진다.
 * core 는 확인을 2초에 끊으므로 그 전에 포기하고 다음 확인이 새로 연결하게 한다
 */
export function openProbe(url: string): { checks: ReadinessCheck[]; close: () => Promise<void> } {
  const db = createDb({ DATABASE_URL: url, DATABASE_POOL_MAX: 1 }, { onError: () => undefined, connectionTimeoutMs: 1000, queryTimeoutMs: 800 });
  const own: ReadinessCheck = {
    name: "app_migrations",
    check: async () => {
      const { pending } = await serviceSteps(db.pool);
      if (pending.length > 0) throw new Error(`pending migrations: ${pending.length}`);
    },
  };
  return { checks: [...dbReadiness(db.pool, SOURCES), own], close: () => db.close() };
}

/** 공유의 목록(share/store.ts)이 쓰는 연결. 끊겨도 서버는 계속 돌고, 이으면 저절로 이어진다 */
export const openStore = (url: string): DbHandle =>
  createDb({ DATABASE_URL: url, DATABASE_POOL_MAX: 4 }, { onError: () => undefined, connectionTimeoutMs: 2000, queryTimeoutMs: 5000 });

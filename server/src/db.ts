import type { ReadinessCheck } from "@sillplate/http";
import { coreDbSource, createDb, dbReadiness, getDbMode, getMigrationStatus, runMigrations, type DbHandle, type MigrationStatus } from "@sillplate/db";
import { serverText } from "./lang.js";
import { StartError } from "./startError.js";

/**
 * PostgreSQL. 지금은 core(@sillplate/db)의 마이그레이션 기록과 DB 모드만 있고, 노트·이력·설정은 파일에 있다(orgPaths.ts).
 * 이 앱의 테이블을 처음 만들 때 서비스 마이그레이션(ServiceMigrator)을 더한다.
 */
const SOURCES = [coreDbSource];
export const MIGRATE_COMMAND = "keyring migrate";

/** 연결을 하나 열어 일을 하고 닫는다. 닿지 못한 것은 고칠 수 있는 글로 바꾼다 */
async function using<T>(url: string, work: (db: DbHandle) => Promise<T>): Promise<T> {
  // 마이그레이션은 오래 걸릴 수 있어 질의에는 제한을 두지 않는다
  const db = createDb({ DATABASE_URL: url, DATABASE_POOL_MAX: 2 }, { onError: () => undefined, connectionTimeoutMs: 5000 });
  try {
    await db.pool.query("SELECT 1").catch((e: Error & { code?: string }) => {
      throw new StartError(serverText("server.db.unreachable", { message: e.message || (e.code ?? "") }));
    });
    return await work(db);
  } finally {
    await db.close();
  }
}

export const migrate = (url: string, log: (line: string) => void = () => undefined): Promise<void> =>
  using(url, async ({ pool }) => {
    const { applied } = await runMigrations({ pool, sources: SOURCES });
    log(applied.length > 0 ? serverText("cli.migrated", { names: applied.join(", ") }) : serverText("cli.migrate_nothing"));
  });

export const migrationStatus = (url: string): Promise<MigrationStatus & { mode: string | null }> =>
  using(url, async ({ pool }) => ({ ...(await getMigrationStatus({ pool, sources: SOURCES })), mode: await getDbMode(pool) }));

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
  return { checks: dbReadiness(db.pool, SOURCES), close: () => db.close() };
}

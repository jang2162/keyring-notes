import { serve as listen } from "@hono/node-server";
import { DEFAULT_ORG_ID } from "@sillplate/config";
import { checkRoutes, mountCore } from "@sillplate/http/hono";
import type { ReadinessCheck } from "@sillplate/http";
import { Hono } from "hono";
import { ConfigStore } from "./config.js";
import { assertDbReady, migrate, openProbe } from "./db.js";
import { loadEnv, type ServerEnv } from "./env.js";
import { serverText, setServerLanguage } from "./lang.js";
import { errorText } from "./logText.js";
import { openOrg, OrgRegistry, type OrgRuntime } from "./org.js";
import { lockVault } from "./orgLock.js";
import { orgPaths, orgS3 } from "./orgPaths.js";
import { StartError } from "./startError.js";

/** 지금 로그인이 쓰는 예약 경로. core 의 로그인이 나오면 넘긴다 */
const LEGACY_AUTH = ["/api/auth/*"];

type RootEnv = { Variables: { requestId: string } };

/**
 * 바깥 앱. 인스턴스의 것(`/health`, `/ready`, `/api/config`)만 받고 나머지는 조직의 앱으로 넘긴다.
 * 오류 모양을 바꾸는 mountCore 를 안쪽에 걸지 않으므로 지금 API 의 오류는 그대로다
 */
export function createRoot(org: Pick<OrgRuntime, "app" | "readiness">, env: Pick<ServerEnv, "publicValues">, checks: ReadinessCheck[]): Hono<RootEnv> {
  checkRoutes(org.app, { allowReserved: LEGACY_AUTH });
  const root = new Hono<RootEnv>();
  mountCore(root, {
    publicConfig: () => env.publicValues,
    readiness: [...checks, ...org.readiness],
    logger: { error: ({ err, requestId }: { err: unknown; requestId: string }) => console.error(requestId, errorText(err)) },
  });
  // 안쪽의 오류 본문이 응답 헤더와 같은 요청 ID 를 갖게 넘긴다
  root.all("*", (c) => org.app.fetch(c.req.raw, { ...(c.env as object), requestId: c.get("requestId") }));
  return root;
}

/**
 * 서버를 띄운다. 종료 신호를 받으면 진행 중인 쓰기를 마치고 프로세스를 끝낸다.
 *
 * **순서를 바꾸지 않는다: 설정 검증 → DB 확인 → 볼트 잠금 → 볼트 열기.** 볼트를 열면 밖에서 바뀐 파일을 커밋하므로, 뜨지 못할 서버가
 * 볼트에 손대지 않게 한다
 */
export async function serve(env: ServerEnv): Promise<void> {
  if (env.migrateOnStart) await migrate(env.databaseUrl, console.log);
  await assertDbReady(env.databaseUrl);
  const paths = orgPaths(DEFAULT_ORG_ID, env.paths);
  const unlock = await lockVault(paths.vault);
  // 여는 동안의 로그도 설정한 언어로 낸다
  setServerLanguage(new ConfigStore(paths.config).get().language);
  const orgs = new OrgRegistry((id) => openOrg({ id, paths, s3: orgS3(env.s3, id, env.cloud), env }));
  const org = await orgs.get(DEFAULT_ORG_ID);

  if (env.cloud) console.warn(serverText("server.config.warning", { message: serverText("server.cloud") }));
  const probe = openProbe(env.databaseUrl);

  const server = listen({ fetch: createRoot(org, env, probe.checks).fetch, hostname: env.host, port: env.port }, (info) => {
    const { vault, config, backups: dir } = paths;
    console.log(`keyring-notes: http://${info.address}:${info.port}  (vault: ${vault}, config: ${config})`);
    console.log(`MCP: http://${info.address}:${info.port}/mcp  (Authorization: Bearer <${serverText("server.agent_token")}>)`);
    console.log(
      env.allowedHosts.length ? serverText("server.backup_dir_hosts", { dir, hosts: env.allowedHosts.join(", ") }) : serverText("server.backup_dir", { dir }),
    );
    const code = org.setupCode();
    if (code !== null) {
      console.warn(`\n${serverText("server.setup_code", { code })}`);
      console.warn(`${serverText("server.setup_code_cli")}\n`);
    }
  });

  let stopping = false;
  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => {
      if (stopping) return;
      stopping = true;
      console.log(serverText("server.stopping", { signal: sig }));
      server.close();
      void orgs
        .close()
        .finally(unlock)
        .then(() => probe.close())
        .finally(() => process.exit(0));
      setTimeout(() => process.exit(1), 10_000).unref();
    });
  }
}

/** process.env 로 띄운다. 고칠 수 있는 오류는 글만 보이고 1 로 끝낸다 */
export async function main(): Promise<void> {
  try {
    await serve(loadEnv(process.env, (message) => console.warn(serverText("server.config.warning", { message }))));
  } catch (e) {
    console.error(e instanceof StartError ? e.message : errorText(e));
    process.exit(1);
  }
}

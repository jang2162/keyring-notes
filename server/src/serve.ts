import { serve as listen } from "@hono/node-server";
import { DEFAULT_ORG_ID } from "@sillplate/config";
import { ConfigStore } from "./config.js";
import type { ServerEnv } from "./env.js";
import { serverText, setServerLanguage } from "./lang.js";
import { openOrg, OrgRegistry } from "./org.js";
import { lockVault } from "./orgLock.js";
import { orgPaths, orgS3 } from "./orgPaths.js";

/** 서버를 띄운다. 종료 신호를 받으면 진행 중인 쓰기를 마치고 프로세스를 끝낸다 */
export async function serve(env: ServerEnv): Promise<void> {
  const paths = orgPaths(DEFAULT_ORG_ID, env.paths);
  const unlock = lockVault(paths.vault);
  // 여는 동안의 로그도 설정한 언어로 낸다
  setServerLanguage(new ConfigStore(paths.config).get().language);
  const orgs = new OrgRegistry((id) => openOrg({ id, paths, s3: orgS3(env.s3, id), env }));
  const org = await orgs.get(DEFAULT_ORG_ID);

  const server = listen({ fetch: org.app.fetch, hostname: env.host, port: env.port }, (info) => {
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
        .finally(() => process.exit(0));
      setTimeout(() => process.exit(1), 10_000).unref();
    });
  }
}

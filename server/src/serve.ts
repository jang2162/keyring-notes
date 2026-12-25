import { serve as listen } from "@hono/node-server";
import { DEFAULT_ORG_ID } from "@sillplate/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigStore } from "./config.js";
import type { PathEnv, ServerEnv } from "./env.js";
import { serverText, setServerLanguage } from "./lang.js";
import { openOrg, OrgRegistry, type OrgPaths } from "./org.js";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** KEYRING_DATA 하나만 주면(도커의 /data) 볼트·설정·백업이 모두 그 아래에 놓인다 */
function pathsOf(env: PathEnv): OrgPaths {
  const base = env.data ?? repoRoot;
  const vault = env.vault ?? path.join(base, "vault");
  return {
    vault,
    config: env.config ?? path.join(base, "config", "keyring.json"),
    backups: env.backups ?? path.join(base, "backups"),
    index: env.index ?? path.join(vault, ".keyring", "index.db"),
    // 개발 기본값은 저장소 맨 위 market-cache — packages/ 는 모노레포의 폴더다
    packages: env.packages ?? (env.data ? path.join(env.data, "packages") : path.join(repoRoot, "market-cache")),
  };
}

/** 서버를 띄운다. 종료 신호를 받으면 진행 중인 쓰기를 마치고 프로세스를 끝낸다 */
export async function serve(env: ServerEnv): Promise<void> {
  const paths = pathsOf(env.paths);
  // 여는 동안의 로그도 설정한 언어로 낸다
  setServerLanguage(new ConfigStore(paths.config).get().language);
  const orgs = new OrgRegistry((id) => openOrg({ id, paths, s3: env.s3, env }));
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
      void orgs.close().finally(() => process.exit(0));
      setTimeout(() => process.exit(1), 10_000).unref();
    });
  }
}

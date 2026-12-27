import { DEFAULT_ORG_ID } from "@sillplate/config";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PathEnv } from "./env.js";
import { serverText } from "./lang.js";
import type { OrgPaths } from "./org.js";
import type { S3Config } from "./s3.js";
import { StartError } from "./startError.js";

/**
 * 조직의 데이터가 어디 있는지는 여기서만 정한다.
 *
 * 0.15.1 까지는 `<DATA>/{vault,config,backups,packages}` 였다. **이미 있는 데이터는 옮기지 않고 그 자리에서 계속 쓴다.** 새로 설치한
 * 서버만 `<DATA>/orgs/<조직>/` 아래에 만든다. 옮기는 것은 운영자가 `keyring data relocate` 로 한다(relocate.ts).
 */

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** 조직마다 나뉘는 폴더. `<DATA>/plugins` 는 운영자가 넣는 인스턴스의 것이라 여기 없다 */
export const ORG_FOLDERS = ["vault", "config", "backups", "packages", "shares"] as const;
export type OrgFolder = (typeof ORG_FOLDERS)[number];

/** 폴더 이름이 되므로 UUID 만 받는다 */
function checkOrgId(orgId: string): string {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(orgId)) throw new Error(`not an org id: ${JSON.stringify(orgId)}`);
  return orgId;
}

export const orgDir = (data: string, orgId: string): string => path.join(data, "orgs", checkOrgId(orgId));

/** 직접 자리를 정하지 않은 폴더. 직접 정한 것은 어느 자리를 쓸지 고르는 데도 옮기는 데도 넣지 않는다 */
export const managedFolders = (env: PathEnv): OrgFolder[] => ORG_FOLDERS.filter((f) => f === "shares" || env[f] === undefined);

function inFolder(base: string, env: PathEnv): OrgPaths {
  const vault = env.vault ?? path.join(base, "vault");
  return {
    vault,
    config: env.config ?? path.join(base, "config", "keyring.json"),
    backups: env.backups ?? path.join(base, "backups"),
    index: env.index ?? path.join(vault, ".keyring", "index.db"),
    packages: env.packages ?? path.join(base, "packages"),
    shares: path.join(base, "shares"),
  };
}

export function orgPaths(orgId: string, env: PathEnv): OrgPaths {
  checkOrgId(orgId);
  if (env.data === undefined) {
    if (orgId !== DEFAULT_ORG_ID) throw new Error("KEYRING_DATA is required for more than one org");
    // 소스로 띄운 서버. 마켓 캐시를 packages/ 에 두면 모노레포의 폴더와 겹친다
    return inFolder(repoRoot, { ...env, packages: env.packages ?? path.join(repoRoot, "market-cache") });
  }
  const own = orgDir(env.data, orgId);
  // 자리를 직접 정하는 변수는 기본 조직의 것이다. 다른 조직에 쓰면 둘이 한 폴더를 쓴다
  if (orgId !== DEFAULT_ORG_ID) return inFolder(own, {});
  const folders = managedFolders(env);
  // 비어 있어도 있는 것으로 본다. 볼트만 따로 마운트한 서버를 새 설치로 보면 그 볼트를 두고 다른 곳에 만든다
  const legacy = folders.filter((f) => existsSync(path.join(env.data!, f)));
  const moved = folders.filter((f) => existsSync(path.join(own, f)));
  if (legacy.length > 0 && moved.length > 0) {
    throw new StartError(serverText("server.data.both", { old: path.join(env.data, legacy[0]), new: path.join(own, moved[0]) }));
  }
  return inFolder(legacy.length > 0 ? env.data : own, env);
}

/**
 * 조직의 S3 자리. 기본 조직은 지금까지의 접두사를 그대로 쓴다 — 서버를 잃은 뒤 같은 S3 설정으로 새로 띄워 백업을 찾는 자리다.
 * `cloud` 에는 지킬 옛 자리가 없으므로 모든 조직을 똑같이 나눈다
 */
export function orgS3(s3: S3Config | null, orgId: string, cloud = false): S3Config | null {
  checkOrgId(orgId);
  return s3 && (cloud || orgId !== DEFAULT_ORG_ID) ? { ...s3, prefix: `${s3.prefix}orgs/${orgId}/` } : s3;
}

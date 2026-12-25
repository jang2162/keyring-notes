import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { serverText } from "./lang.js";
import { StartError } from "./startError.js";

const SQLITE_BUSY = 5;

/**
 * 볼트 하나를 한 프로세스만 쓰게 한다. 쓰기 순서를 지키는 것이 Vault 안의 큐뿐이라, 서버 둘이 같은 볼트를 열면 이력이 섞인다.
 * SQLite 의 파일 잠금을 빌린다. 운영체제의 잠금이라 프로세스가 죽으면 풀리고, 남은 잠금 파일을 치울 일이 없다.
 * 0.15.1 까지의 서버는 이 잠금을 모른다.
 */
export function lockVault(vaultDir: string, waitMs = 5000): () => void {
  const dir = path.join(vaultDir, ".keyring");
  mkdirSync(dir, { recursive: true });
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(path.join(dir, "server.lock"), { timeout: waitMs });
    db.exec("BEGIN EXCLUSIVE");
  } catch (e) {
    db?.close();
    // 확장 코드의 아래 8비트가 기본 코드다
    if (((e as { errcode?: number }).errcode ?? 0) % 256 === SQLITE_BUSY) throw new StartError(serverText("server.data.locked", { dir: vaultDir }));
    // 잠금을 받지 않는 파일 시스템(일부 네트워크 드라이브)에서도 지금까지 쓰던 서버는 떠야 한다
    console.warn(serverText("server.config.warning", { message: serverText("server.data.no_lock", { dir: vaultDir }) }));
    return () => undefined;
  }
  const held = db;
  return () => held.close();
}

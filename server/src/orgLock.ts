import path from "node:path";
import { DirectoryLockedError, lockDirectory, LockUnsupportedError } from "@sillplate/db/lock";
import { serverText } from "./lang.js";
import { StartError } from "./startError.js";

/**
 * 볼트 하나를 한 프로세스만 쓰게 한다. 쓰기 순서를 지키는 것이 Vault 안의 큐뿐이라, 서버 둘이 같은 볼트를 열면 이력이 섞인다.
 * 프로세스가 죽으면 풀리고, 남은 잠금 파일을 치울 일이 없다. **폴더와 파일 이름을 바꾸지 않는다.** 바꾸면 앞 버전의 서버와 함께 뜬다.
 * 0.15.1 까지의 서버는 이 잠금을 모른다.
 */
export async function lockVault(vaultDir: string, waitMs?: number): Promise<() => void> {
  try {
    return await lockDirectory(path.join(vaultDir, ".keyring"), { file: "server.lock", waitMs });
  } catch (e) {
    if (e instanceof DirectoryLockedError) throw new StartError(serverText("server.data.locked", { dir: vaultDir }));
    // 잠금을 받지 않거나 잠금 파일을 쓸 수 없는 곳(일부 네트워크 드라이브)에서도 지금까지 쓰던 서버는 떠야 한다
    if (!(e instanceof LockUnsupportedError) && (e as { errcode?: number }).errcode === undefined) throw e;
    console.warn(serverText("server.config.warning", { message: serverText("server.data.no_lock", { dir: vaultDir }) }));
    return () => undefined;
  }
}

import { randomBytes } from "node:crypto";
import { access, chmod, chown, constants, lstat, mkdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

/** 볼트 안의 임시 폴더. Git 이력·트리·검색·동기화·ZIP 은 점 폴더를 보지 않는다 */
const tmpDirOf = (root: string): string => path.join(root, ".keyring", "tmp");

/** 볼트 안에 다른 장치를 마운트한 폴더는 임시 폴더에서 갈아 끼울 수 없어 그 폴더 안에 만든다. Git 은 이 이름을 제외한다(git.ts) */
export const SIBLING_TMP = ".keyring-tmp-";

/** 쓰다 죽은 서버가 남긴 임시 파일을 치운다(서버가 켜질 때) */
export const clearTmp = (root: string): Promise<void> => rm(tmpDirOf(root), { recursive: true, force: true });

/** 디스크가 찼거나 고장 났다. 그 자리에 쓰면 있던 글까지 잃는다 */
const DISK_ERRORS = new Set(["ENOSPC", "EDQUOT", "EIO"]);
const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? "";

async function swap(tmp: string, target: string, data: string | Uint8Array): Promise<void> {
  try {
    const old = await stat(target).catch(() => null);
    await mkdir(path.dirname(tmp), { recursive: true });
    await writeFile(tmp, data);
    if (old) {
      const made = await stat(tmp);
      if (made.uid !== old.uid || made.gid !== old.gid) await chown(tmp, old.uid, old.gid);
      if (made.mode !== old.mode) await chmod(tmp, old.mode & 0o7777);
    }
    await rename(tmp, target);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

/**
 * 파일을 새 내용으로 갈아 끼운다. 쓰는 사이에 읽는 쪽은 옛 내용이나 새 내용만 본다 — 그 자리에 바로 쓰면 파일을 비운 순간이 보인다.
 * 심볼릭 링크는 가리키는 파일을 바꾸고, 권한과 소유자는 그대로 둔다. 갈아 끼울 수 없는 자리(파일 하나만 마운트함, 폴더에 쓸 권한이
 * 없음, 소유자를 지킬 수 없음)면 그 자리에 바로 쓴다. 읽기 전용인 파일은 덮지 않고 실패한다 — 갈아 끼우기는 폴더의 권한만 본다.
 */
export async function replaceFile(root: string, abs: string, data: string | Uint8Array): Promise<void> {
  const name = randomBytes(12).toString("hex");
  let target = abs;
  try {
    if ((await lstat(abs).catch(() => null))?.isSymbolicLink()) target = await realpath(abs);
  } catch {
    // 끊긴 링크: 그 자리에 쓰면 가리키는 파일이 생긴다
    return writeFile(abs, data);
  }
  await access(target, constants.W_OK).catch((e: unknown) => {
    if (codeOf(e) !== "ENOENT") throw e;
  });
  try {
    await swap(path.join(tmpDirOf(root), name), target, data).catch((e: unknown) => {
      if (codeOf(e) !== "EXDEV") throw e;
      return swap(path.join(path.dirname(target), SIBLING_TMP + name), target, data);
    });
  } catch (e) {
    if (DISK_ERRORS.has(codeOf(e))) throw e;
    await writeFile(target, data);
  }
}

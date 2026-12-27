import { DEFAULT_ORG_ID } from "@sillplate/config";
import { existsSync } from "node:fs";
import { mkdir, rename, rmdir, stat } from "node:fs/promises";
import path from "node:path";
import type { PathEnv } from "./env.js";
import { serverText } from "./lang.js";
import { lockVault } from "./orgLock.js";
import { managedFolders, orgDir } from "./orgPaths.js";
import { StartError } from "./startError.js";

export interface Move {
  from: string;
  to: string;
}

/**
 * 기본 조직의 폴더를 `<DATA>/orgs/<조직>/` 로 옮긴다(undo 면 되돌린다). 이름만 바꾸고 내용은 고치지 않는다.
 * 하나라도 옮길 수 없으면 아무것도 옮기지 않고, 도중에 실패하면 옮긴 것을 제자리로 돌린다.
 */
export async function relocate(env: PathEnv, opts: { undo?: boolean; dryRun?: boolean; waitMs?: number } = {}): Promise<Move[]> {
  const { data } = env;
  if (data === undefined) throw new StartError(serverText("server.data.no_data_dir"));
  const own = orgDir(data, DEFAULT_ORG_ID);
  const [source, target] = opts.undo ? [own, data] : [data, own];
  const moves = managedFolders(env)
    .map((f) => ({ from: path.join(source, f), to: path.join(target, f) }))
    .filter((m) => existsSync(m.from));
  if (moves.length === 0) return [];

  const taken = moves.find((m) => existsSync(m.to));
  if (taken) throw new StartError(serverText("server.data.taken", { dir: taken.to }));
  const { dev } = await stat(data);
  for (const m of moves) if ((await stat(m.from)).dev !== dev) throw new StartError(serverText("server.data.mounted", { dir: m.from }));

  const vault = env.vault ?? path.join(source, "vault");
  const unlock = existsSync(vault) ? await lockVault(vault, opts.waitMs) : () => undefined;
  const done: Move[] = [];
  try {
    if (opts.dryRun) return moves;
    await mkdir(target, { recursive: true });
    for (const m of moves) {
      await rename(m.from, m.to);
      done.push(m);
    }
  } catch (e) {
    for (const m of done.reverse()) await rename(m.to, m.from);
    throw e;
  } finally {
    unlock();
  }
  // 빈 orgs/ 를 남기지 않는다. 다른 조직이 있으면 rmdir 이 실패하고 그대로 남는다
  if (opts.undo) for (const dir of [own, path.dirname(own)]) await rmdir(dir).catch(() => undefined);
  return moves;
}

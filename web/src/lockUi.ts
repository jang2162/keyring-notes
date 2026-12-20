/**
 * 노트·폴더 잠금의 화면 쪽 판정(core noteLock.ts 의 판정을 트리 응답으로 다시 쓴다). 서버·기기 볼트가 거부하기 전에
 * 고칠 수 없는 것을 흐리게 하고, 잠긴 채 남은 초안을 지키는 데 쓴다
 */
import { holdsLock, lockedBy } from "@keyring-notes/core";

export interface Locks {
  /** 이 경로를 잠근 노트(맨 위 것). 안 잠겼으면 null. 노트 없는 노드는 `<노드>.md` 로 묻는다 */
  by: (path: string) => string | null;
  /** 이 노드를 옮기거나 지울 수 없는가: 잠겼거나 아래에 잠긴 노트가 있다 */
  fixed: (node: string) => boolean;
}

/** 트리 응답에서 읽는 것 */
interface LockTree {
  path: string;
  locked?: true;
  children?: LockTree[];
}

/** 트리 응답의 잠긴 노트로 만든다. 행마다 다시 묻으므로 답을 기억한다 */
export function locksOf(tree: LockTree[]): Locks {
  const notes: string[] = [];
  const walk = (ns: LockTree[]) => {
    for (const n of ns) {
      if (n.locked) notes.push(n.path);
      if (n.children) walk(n.children);
    }
  };
  walk(tree);
  const seen = new Map<string, string | null>();
  const by = (path: string) => {
    if (!notes.length) return null;
    let hit = seen.get(path);
    if (hit === undefined) seen.set(path, (hit = lockedBy(path, notes)));
    return hit;
  };
  return { by, fixed: (node) => notes.length > 0 && (by(`${node}.md`) !== null || holdsLock(node, notes)) };
}

/** 잠긴 노트의 초안을 사본으로 남길 자리: 잠근 노드의 형제. 워크스페이스가 통째로 잠겼으면 둘 곳이 없다(null) */
export function copyBeside(path: string, lockNote: string): string | null {
  const i = lockNote.lastIndexOf("/");
  return i < 0 ? null : `${lockNote.slice(0, i)}/${path.split("/").pop()!}`;
}

/** 잠긴 노트에서 쓸 수 없는 명령(Workspace 의 명령 id) */
export const LOCK_BLOCKED_COMMANDS = new Set(["tpl-insert", "widget-insert", "rename", "icon", "new-child", "move", "delete"]);

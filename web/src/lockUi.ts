/**
 * 노트·폴더 잠금의 화면 쪽 판정(core noteLock.ts 의 판정을 트리 응답으로 다시 쓴다). 서버·기기 볼트가 거부하기 전에
 * 고칠 수 없는 것을 흐리게 하고, 잠긴 채 남은 초안을 지키는 데 쓴다
 */
import { holdsLock, lockedBy, setLocked } from "@keyring-notes/core";
import { serverWrote, type OpenDoc } from "./openDocs";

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

/**
 * 잠그거나 푼 뒤의 열린 문서. before·after: 그 노트의 쓰기 전·후 서버 내용, hash: 쓴 뒤의 해시.
 * 저장 안 한 글이 있으면 초안과 저장본 양쪽에서 잠금만 바꾼다 — 저장본에 locked 가 남으면 푼 뒤에도 잠긴 것으로 보이고,
 * 초안에 남으면 다음 저장이 다시 잠근다. 고치기 시작한 판이 서버와 다르면 옛 해시를 두어 다음 저장이 3방향 병합으로 간다
 */
export function lockToggled(d: OpenDoc, on: boolean, before: string | null, after: string, hash: string): OpenDoc {
  if (d.draft === d.saved) return serverWrote(d, after, hash);
  const draft = setLocked(d.draft, on);
  return {
    ...d,
    saved: setLocked(d.saved, on),
    draft,
    hash: d.saved === before ? hash : d.hash,
    seq: draft === d.draft ? d.seq : d.seq + 1,
  };
}

/** 잠긴 노트의 초안을 사본으로 남길 자리: 잠근 노드의 형제. 워크스페이스가 통째로 잠겼으면 둘 곳이 없다(null) */
export function copyBeside(path: string, lockNote: string): string | null {
  const i = lockNote.lastIndexOf("/");
  return i < 0 ? null : `${lockNote.slice(0, i)}/${path.split("/").pop()!}`;
}

/** 잠긴 노트에서 쓸 수 없는 명령(Workspace 의 명령 id) */
export const LOCK_BLOCKED_COMMANDS = new Set(["tpl-insert", "widget-insert", "rename", "icon", "new-child", "move", "delete"]);

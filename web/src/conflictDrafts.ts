import { sameExceptEdited } from "@keyring-notes/core";
import { SOLO } from "./soloWindow";
import { setConflict, setSave, patchDoc, type DocStore } from "./openDocs";

export interface KeptDraft {
  draft: string;
  /** 내 글이 갈라진 글과 그 해시 */
  saved: string;
  hash: string;
}

const KEY = "keyring:conflict:";
const WAIT = 300;

/**
 * 충돌한 노트의 내 글. 충돌한 동안에는 저장하지 않으므로, 새로고침하면 이 글은 어디에도 없다.
 * 이 탭에만 남긴다(sessionStorage): 다른 창의 같은 노트는 충돌한 것이 아니다.
 */
export class ConflictDrafts {
  /** 이 화면에 이미 올라온 노트. 아직 열지 않은 노트의 글은 지우지 않는다 */
  private seen = new Set<string>();
  /** 다시 읽으니 지워져 있던 노트 */
  private missing = new Set<string>();
  private docs: DocStore = {};
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** 열린 노트가 바뀔 때마다 부른다 */
  follow(docs: DocStore): void {
    const any = this.seen.size > 0 || Object.values(docs).some((e) => e.conflict);
    this.docs = docs;
    if (any) this.timer ??= setTimeout(() => this.flush(), WAIT);
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const path of this.seen) {
      if (this.docs[path]?.conflict) continue;
      this.seen.delete(path);
      sessionStorage.removeItem(KEY + path);
    }
    for (const [path, e] of Object.entries(this.docs)) {
      if (!e.conflict) continue;
      this.seen.add(path);
      const { draft, saved, hash } = e.doc;
      try {
        sessionStorage.setItem(KEY + path, JSON.stringify({ draft, saved, hash } satisfies KeptDraft));
      } catch {
        // 자리가 모자라면 남기지 못한다. 떠나기 전에 묻는 것은 그대로다
      }
    }
  }

  paths(): string[] {
    return Object.keys(sessionStorage)
      .filter((k) => k.startsWith(KEY))
      .map((k) => k.slice(KEY.length))
      .sort();
  }

  /** 저장소에 새로 들어온 노트에 남겨 둔 글을 되살린다 */
  restore(before: DocStore, next: DocStore): DocStore {
    let s = next;
    for (const path of Object.keys(next)) {
      if (before[path] || this.seen.has(path)) continue;
      const kept = this.take(path);
      if (!kept) continue;
      this.seen.add(path);
      s = restoreConflict(s, path, kept, this.missing.delete(path));
    }
    return s;
  }

  /** 읽으려는 노트가 지워져 있었다. 남겨 둔 글이 있으면 준다. 이어서 저장소에 넣으면 지워진 충돌로 되살아난다 */
  takeMissing(path: string): KeptDraft | null {
    const kept = this.seen.has(path) ? null : this.take(path);
    if (kept) this.missing.add(path);
    return kept;
  }

  /** 아직 되살리지 않은 글이 있는가 */
  waiting(path: string): boolean {
    return !this.seen.has(path) && sessionStorage.getItem(KEY + path) !== null;
  }

  move(from: string, to: string): void {
    const kept = this.waiting(from) ? sessionStorage.getItem(KEY + from) : null;
    if (kept === null) return;
    sessionStorage.setItem(KEY + to, kept);
    this.drop(from);
  }

  take(path: string): KeptDraft | null {
    try {
      return JSON.parse(sessionStorage.getItem(KEY + path) ?? "null") as KeptDraft | null;
    } catch {
      return null;
    }
  }

  drop(path: string): void {
    sessionStorage.removeItem(KEY + path);
  }

  /** 다른 볼트를 열거나 로그아웃할 때 */
  clear(): void {
    for (const p of this.paths()) this.drop(p);
  }
}

/** 방금 읽은 노트에 남겨 둔 글을 되살린다. missing: 그 노트가 지워졌다 */
export function restoreConflict(s: DocStore, path: string, kept: KeptDraft, missing = false): DocStore {
  const e = s[path];
  if (e && missing)
    return setSave(
      setConflict(
        patchDoc(s, path, (d) => ({ ...d, ...kept })),
        path,
        { currentHash: null },
      ),
      path,
      { kind: "conflict" },
    );
  if (!e || e.doc.generated || sameExceptEdited(e.doc.draft, kept.draft)) return s;
  // 대기열에 든 글이 있으면 그 위에 친 글이다. 다음 저장이 충돌을 다시 본다
  if (e.doc.unsent || e.doc.hash === kept.hash) return patchDoc(s, path, (d) => ({ ...d, draft: kept.draft }));
  const { hash: currentHash } = e.doc;
  const back = patchDoc(s, path, (d) => ({ ...d, ...kept }));
  return setSave(setConflict(back, path, { currentHash }), path, { kind: "conflict" });
}

/**
 * 이 창이 쓸 것. 브라우저는 팝업을 열 때 sessionStorage 를 복사하므로, 방금 연 새 창(`?solo`)에서는 원래 창의 글을 지우고 시작한다.
 * 그러지 않으면 원래 창에서 이미 정리한 충돌이 새 창에서 되살아난다
 */
export function openConflictDrafts(): ConflictDrafts {
  const d = new ConflictDrafts();
  const nav = performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (SOLO && nav?.type === "navigate") d.clear();
  return d;
}

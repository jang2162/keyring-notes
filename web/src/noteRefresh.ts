/**
 * 열린 노트가 다른 곳(다른 창·기기·에이전트·동기화)에서 바뀌었을 때 화면을 맞추는 한 곳.
 * 사람이 쓰던 글을 지키는 판단이 여기 모인다 — 열린 노트의 상태를 다시 읽는 일은 새로 만들지 말고 refresh 를 부른다.
 */
import { coveringLocks, sameExceptEdited } from "@keyring-notes/core";
import type { Doc, FileState } from "./api";
import type { QueuedFate } from "./offline";
import { isDirty, isUnsaved, renameClash, type DocStore } from "./openDocs";

export interface RefreshDeps {
  docs(): DocStore;
  /** 열린 노트(아직 읽지 않은 뒤쪽 탭까지) */
  open(): string[];
  /** 지금 건드리면 안 된다: 저장하는 중, 과거 버전을 보는 중, 한글 조합 중, 위젯이나 속성을 고치는 중 */
  busy(path: string): boolean;
  /** 확정하지 않은 제목이 있다. 경로를 바꾸면 사라진다 */
  renaming(path: string): boolean;
  /** 이 창이 오프라인 대기열에 넣은 글이 지금 어떻게 됐나(offline.ts) */
  fate(path: string, id: string): Promise<QueuedFate>;
  states(paths: string[]): Promise<FileState[]>;
  /** 서버가 답한 잠금(FileState.locked)이 화면이 아는 것과 다르면 화면을 맞춘다 */
  locks(states: FileState[]): void;
  read(path: string): Promise<Doc>;
  /** 새 내용으로 바꾼다. 저장 안 한 글이 없을 때만 부른다 */
  apply(path: string, doc: Doc): void;
  /** 내용은 그대로인데 이 기기의 사본이라고 표시돼 있었거나, 지워졌다가 돌아왔다 */
  alive(path: string): void;
  gone(path: string): void;
  moved(from: string, to: string): Promise<void>;
  /** 옮겨 갔지만 양쪽에 저장 안 한 글이 있어 따라가지 못했다 */
  blocked(from: string, to: string): void;
  /** 대기열에 든 글을 서버가 받았다 */
  sent(path: string): void;
  /** 대기열에서 사라졌는데 서버에 없다. 저장 안 한 글로 되돌린다 */
  unqueue(path: string): void;
}

/** 미뤄 둔 노트를 다시 볼 간격. 저장 안 한 글이나 조합이 끝났는지는 화면 안에서만 본다(서버에 묻지 않는다) */
const RETRY_MS = 700;
/** 서버에 묻지 못했을 때 */
const FAILED_RETRY_MS = 5000;
const FAILED_RETRY_MAX_MS = 60_000;

export class NoteRefresh {
  private wanted = new Set<string>();
  /** 미뤄 둔 노트와, 이제 다시 봐도 되는지 */
  private later = new Map<string, () => boolean>();
  private fails = 0;
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  /** latest: 부를 때마다 지금 화면의 것을 준다 */
  constructor(private latest: () => RefreshDeps) {}

  private get deps(): RefreshDeps {
    return this.latest();
  }

  start(): void {
    this.stopped = false;
  }

  /** 열린 노트 중 paths(null 이면 전부)를 서버와 견줘 맞춘다. 지금 건드릴 수 없는 것은 미뤄 둔다 */
  refresh(paths: string[] | null): Promise<void> {
    // 상위 노드의 노트가 바뀌었으면 하위도 묻는다: 상위를 잠그거나 풀면 하위는 내용이 그대로인 채 잠기고 풀린다
    for (const p of this.deps.open()) if (!paths || paths.includes(p) || coveringLocks(p, paths).above.length) this.wanted.add(p);
    if (!this.wanted.size) return this.running ?? Promise.resolve();
    this.running ??= this.run().finally(() => {
      this.running = null;
      this.schedule(RETRY_MS);
    });
    return this.running;
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private schedule(ms: number): void {
    if (this.stopped || this.timer || !this.later.size) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const open = new Set(this.deps.open());
      for (const p of this.later.keys()) if (!open.has(p)) this.later.delete(p);
      const ready = [...this.later].filter(([, ready]) => ready()).map(([p]) => p);
      if (ready.length) void this.refresh(ready);
      else this.schedule(RETRY_MS);
    }, ms);
  }

  /** 지금 내용을 바꾸면 안 된다: 손대는 중이거나, 서버가 받지 않은 글이 있거나(대기열 포함), 충돌을 정리하지 않았다 */
  private held(path: string): boolean {
    const e = this.deps.docs()[path];
    return this.deps.busy(path) || (!!e && (isUnsaved(e) || (!!e.conflict && e.conflict.currentHash !== null)));
  }

  /** 손을 뗐다(옮김·지움은 저장 안 한 글을 지킨 채 반영한다) */
  private free(path: string): boolean {
    return !this.deps.busy(path) && !this.deps.renaming(path);
  }

  private async run(): Promise<void> {
    while (this.wanted.size && !this.stopped) {
      const paths = [...this.wanted];
      this.wanted.clear();
      const failed: string[] = [];
      try {
        const states = await this.deps.states(paths);
        if (this.stopped) return;
        this.deps.locks(states);
        for (const s of states) {
          if (this.stopped) return;
          this.later.delete(s.path);
          try {
            const ready = await this.settle(s);
            if (ready) this.later.set(s.path, ready);
          } catch {
            // 하나를 읽지 못해도 나머지는 맞춘다
            failed.push(s.path);
          }
        }
      } catch {
        failed.push(...paths);
      }
      if (!failed.length) {
        // 서버가 다시 답한다. 실패한 뒤 길게 미뤄 둔 것도 곧 다시 본다
        if (this.fails && this.timer) {
          clearTimeout(this.timer);
          this.timer = null;
        }
        this.fails = 0;
        continue;
      }
      for (const p of failed) this.later.set(p, () => this.free(p));
      this.schedule(Math.min(FAILED_RETRY_MS * 2 ** this.fails++, FAILED_RETRY_MAX_MS));
      return;
    }
  }

  /** 미뤄야 하면 언제 다시 볼지, 끝났으면 null */
  private async settle({ path, hash, movedTo }: FileState): Promise<(() => boolean) | null> {
    const { deps } = this;
    let e = deps.docs()[path];
    if (movedTo) {
      const free = () => this.free(path) && this.free(movedTo);
      if (!free()) return free;
      const blocked = () => renameClash(deps.docs(), path, movedTo) === "blocked";
      if (blocked()) {
        if (e.conflict?.movedTo !== movedTo) deps.blocked(path, movedTo);
        return () => free() && !blocked();
      }
      await deps.moved(path, movedTo);
      this.wanted.add(movedTo);
      return null;
    }
    if (!e) return null;
    const missing = e.conflict?.currentHash === null;
    if (hash === null) {
      if (e.doc.virtual || (missing && !e.conflict?.movedTo)) return null;
      if (deps.busy(path)) return () => this.free(path);
      deps.gone(path);
      return null;
    }
    if (missing || (hash === e.doc.hash && e.doc.cachedOffline)) deps.alive(path);
    const clean = () => !this.held(path);
    const { unsent } = e.doc;
    if (unsent) {
      const fate = await deps.fate(path, unsent.id);
      // 보낼 때 합치고 다시 읽는다
      if (fate === "queued") return null;
      const theirs = fate === "gone" ? await this.fetch(path) : null;
      const now = deps.docs()[path];
      if (this.stopped || now?.doc.unsent?.id !== unsent.id) return clean;
      if (deps.busy(path)) return () => this.free(path);
      // 글이 사본에 있으면 서버의 글로 맞춘다. 그 위에 더 친 글이 있으면 모두 저장 안 한 글로 둔다
      const unsavedOnCopy = fate === "copied" && (isDirty(now) || !!now.conflict);
      if (unsavedOnCopy || (theirs && !sameExceptEdited(theirs.content, now.doc.saved))) {
        deps.unqueue(path);
        return clean;
      }
      deps.sent(path);
      e = deps.docs()[path];
    } else if (hash === e.doc.hash) return null;
    if (this.held(path)) return clean;
    const doc = await this.fetch(path);
    // 읽는 사이 글을 치기 시작했거나 저장했거나 대기열에 넣었으면 그대로 둔다. 다음 저장이 충돌로 가서 3방향 병합이 맡는다
    const now = deps.docs()[path]?.doc;
    if (this.stopped || now?.hash !== e.doc.hash || now.saved !== e.doc.saved || this.held(path)) return clean;
    deps.apply(path, doc);
    return null;
  }

  /** 서버의 지금 글. 연결이 없으면 api.read 는 이 기기의 사본을 준다 — 새 내용이 아니므로 실패로 친다 */
  private async fetch(path: string): Promise<Doc> {
    const doc = await this.deps.read(path);
    if (doc.cachedOffline) throw new TypeError("offline copy");
    return doc;
  }
}

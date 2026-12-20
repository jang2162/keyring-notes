/**
 * 열린 노트가 다른 곳(다른 창·기기·에이전트·동기화)에서 바뀌었을 때 화면을 맞추는 한 곳.
 * 사람이 쓰던 글을 지키는 판단이 여기 모인다 — 열린 노트의 상태를 다시 읽는 일은 새로 만들지 말고 refresh 를 부른다.
 */
import type { Doc, FileState } from "./api";
import { isDirty, type DocStore } from "./openDocs";

export interface RefreshDeps {
  docs(): DocStore;
  /** 열린 노트(아직 읽지 않은 뒤쪽 탭까지) */
  open(): string[];
  /** 지금 건드리면 안 된다: 저장하는 중, 과거 버전을 보는 중, 한글 조합 중, 위젯이나 속성을 고치는 중 */
  busy(path: string): boolean;
  /** 확정하지 않은 제목이 있다. 경로를 바꾸면 사라진다 */
  renaming(path: string): boolean;
  /** 오프라인 대기열에 보내지 않은 쓰기가 있는 노트 */
  queued(): Promise<string[]>;
  states(paths: string[]): Promise<FileState[]>;
  read(path: string): Promise<Doc>;
  /** 새 내용으로 바꾼다. 저장 안 한 글이 없을 때만 부른다 */
  apply(path: string, doc: Doc): void;
  /** 내용은 그대로인데 이 기기의 사본이라고 표시돼 있었거나, 지워졌다가 돌아왔다 */
  alive(path: string): void;
  gone(path: string): void;
  moved(from: string, to: string): Promise<void>;
}

/** 미뤄 둔 노트를 다시 볼 간격. 저장 안 한 글이나 조합이 끝났는지는 화면 안에서만 본다(서버에 묻지 않는다) */
const RETRY_MS = 700;
/** 서버에 묻지 못했을 때 */
const FAILED_RETRY_MS = 5000;
const FAILED_RETRY_MAX_MS = 60_000;

export class NoteRefresh {
  private wanted = new Set<string>();
  /** 미뤄 둔 노트와 기다리는 것. clean: 저장 안 한 글이 없어질 때까지(내용을 바꾼다), free: 손을 뗄 때까지(옮김·지움은 글을 지킨 채 반영한다) */
  private later = new Map<string, "clean" | "free">();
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
    const open = new Set(this.deps.open());
    for (const p of paths ?? open) if (open.has(p)) this.wanted.add(p);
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
      const ready = [...this.later].filter(([p, until]) => !(until === "clean" ? this.held(p) : this.deps.busy(p) || this.deps.renaming(p))).map(([p]) => p);
      if (ready.length) void this.refresh(ready);
      else this.schedule(RETRY_MS);
    }, ms);
  }

  private held(path: string): boolean {
    const e = this.deps.docs()[path];
    return this.deps.busy(path) || (!!e && (isDirty(e) || (!!e.conflict && e.conflict.currentHash !== null)));
  }

  private async run(): Promise<void> {
    while (this.wanted.size && !this.stopped) {
      const paths = [...this.wanted];
      this.wanted.clear();
      try {
        // 보내지 않은 쓰기가 있으면 보낼 때 합치고 다시 읽는다(Workspace 의 flushOutbox)
        const queued = new Set(await this.deps.queued());
        const asked = paths.filter((p) => !queued.has(p));
        if (!asked.length) continue;
        for (const s of await this.deps.states(asked)) {
          if (this.stopped) return;
          this.later.delete(s.path);
          const until = await this.settle(s);
          if (until) this.later.set(s.path, until);
        }
        this.fails = 0;
      } catch {
        for (const p of [...paths, ...this.wanted]) this.later.set(p, "free");
        this.wanted.clear();
        this.schedule(Math.min(FAILED_RETRY_MS * 2 ** this.fails++, FAILED_RETRY_MAX_MS));
        return;
      }
    }
  }

  /** 미뤄야 하면 무엇을 기다리는지, 끝났으면 null */
  private async settle({ path, hash, movedTo }: FileState): Promise<"clean" | "free" | null> {
    const { deps } = this;
    const e = deps.docs()[path];
    if (movedTo) {
      if (deps.busy(path) || deps.renaming(path)) return "free";
      await deps.moved(path, movedTo);
      this.wanted.add(movedTo);
      return null;
    }
    if (!e) return null;
    if (hash === null) {
      if (e.doc.virtual || e.conflict?.currentHash === null) return null;
      if (deps.busy(path)) return "free";
      deps.gone(path);
      return null;
    }
    if (e.conflict?.currentHash === null || (hash === e.doc.hash && e.doc.cachedOffline)) deps.alive(path);
    if (hash === e.doc.hash) return null;
    if (this.held(path)) return "clean";
    const doc = await deps.read(path);
    // 읽는 사이 글을 치기 시작했거나 저장했으면 그대로 둔다. 다음 저장이 충돌로 가서 3방향 병합이 맡는다
    if (this.stopped || deps.docs()[path]?.doc.hash !== e.doc.hash || this.held(path)) return "clean";
    deps.apply(path, doc);
    return null;
  }
}

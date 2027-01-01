/**
 * 열린 노트와 서버 사이의 일: 저장, 오프라인 대기열, 3방향 병합, 사본으로 저장, 다른 곳의 변경 반영.
 * 지키는 것은 하나다 — 사람이 쓴 글은 서버가 받았거나, 대기열에 있거나, 화면에 저장 안 한 글로 있거나, 사본에 있다.
 * 화면(Workspace)은 여기에 저장소와 에디터를 건네고, 알림과 목록 새로 읽기만 맡는다
 */
import { sameExceptEdited, setLocked } from "@keyring-notes/core";
import type { Doc, FileState } from "./api";
import type { EditorHandle } from "./Editor";
import type { RefreshDeps } from "./noteRefresh";
import { outboxFailure, saveFailedOffline, type offline } from "./offline";
import { mergeNotes } from "./mergeNotes";
import { isDirty, isUnsaved, patchDoc, serverWrote, setConflict, setSave, syncDoc, unqueued, type DocStore, type OpenDoc } from "./openDocs";
import { carries, rootId, type NamedItem } from "./outbox";
import { sameNote } from "./sameNote";

/** 열린 노트에 넣을 글. draft: 이 창에서 친 글과 합쳤으면 그 글 */
export type Incoming = Parameters<typeof syncDoc>[2];

export interface NoteSyncEnv {
  /** 기기 볼트(대기열이 없다) */
  local: boolean;
  docs(): DocStore;
  update(change: (s: DocStore) => DocStore): void;
  /** 그 노트를 지금 판으로 열어 둔 에디터들 */
  editors(path: string): Pick<EditorHandle, "syncContent" | "setContent" | "busy">[];
  /** 읽던 자리를 같은 글로 옮긴다 */
  remapPosition(path: string, before: string, after: string): void;
  /** 그 노트를 과거 버전으로 보는 칸이 있다 */
  viewingRevision(path: string): boolean;
  /** 그 밖에 건드리면 안 되는 때: 읽는 중, 속성을 고치는 중 */
  busy(path: string): boolean;
  renaming(path: string): boolean;
  /** 열린 노트(아직 읽지 않은 뒤쪽 탭까지) */
  open(): string[];
  api: {
    read(path: string, opts: { fresh: true; limit?: number }): Promise<Doc>;
    write(path: string, content: string, baseHash: string | null, opts?: { coalesce?: boolean; limit?: number }): Promise<{ hash: string }>;
    fileStates(paths: string[]): Promise<FileState[]>;
  };
  outbox: Pick<typeof offline, "queue" | "done" | "fate" | "alone" | "rename" | "pendingFor" | "saveDoc">;
  /** 이 노트를 잠근 노트(맨 위 것). 안 잠겼으면 null */
  lockOf(path: string): string | null;
  /** 화면이 아는 잠금이 서버와 다르다 */
  locksChanged(): void;
  /** 사본의 경로. offline: 대기열의 글이 겹쳤을 때. at: 이름에 적을 시각(없으면 지금) */
  copyPath(path: string, offline: boolean, at?: string): string;
  errorText(e: unknown): string;
  /** 저장 안 한 글이 있는 노트가 이 자리에서 없어졌다(movedTo: 옮겨 갔지만 따라가지 못한다) */
  missing(path: string, movedTo?: string): void;
  /** 그 자리에 온 다른 노트로 바꾼다. 에디터를 새로 만든다(replaceDoc) */
  replace(path: string, next: Omit<Incoming, "draft">): void;
  /** 탭·기록·고정까지 새 경로로 옮긴다(글은 renameDoc 과 moved) */
  afterMove(from: string, to: string, content: string | null, hash: string | null): Promise<void>;
  saved(before: OpenDoc, content: string, auto: boolean): void;
  merged(): void;
  conflicted(): void;
  /** again: 같은 노트의 저장이 잇달아 실패했다. locked: 쓰는 사이 다른 곳에서 잠갔다 */
  failed(path: string, message: string, o: { auto: boolean; again: boolean; locked: boolean }): void;
  queueChanged(): void;
}

interface Version {
  text: string;
  hash: string;
}
/** 충돌을 비교할 두 글 */
export interface Compared {
  server: string;
  /** 서버의 글의 해시 */
  hash: string;
  mine: string;
  base: string | null;
}
type Merged = Version | { conflict: string | null };
type Sent = { kind: "sent" | "merged" } | { kind: "copied"; copy: string };

/** 합치는 사이 또 바뀌었을 때 다시 해 볼 횟수 */
const MERGE_TRIES = 5;
/**
 * 대기분을 보내는 요청이 기다리는 시간. 한 창이 끝나지 않는 요청을 쥐고 있으면 다른 창도 그 글을 보내지 못한다(outbox.alone).
 * 올리는 시간도 들어가므로 글이 크면 늘린다: 10KB 마다 1초
 */
const sendLimit = (text: string) => ({ limit: 20_000 + Math.ceil(new TextEncoder().encode(text).length / 10_240) * 1000 });

const conflictHash = (e: unknown): string | null | undefined => {
  const { status, currentHash } = (e ?? {}) as { status?: number; currentHash?: string };
  return status === 409 ? (currentHash ?? null) : status === 404 ? null : undefined;
};
const refusedByLock = (e: unknown): boolean => (e as { key?: string } | null)?.key === "locked";
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class NoteSync {
  /** 저장하거나 대기열을 보내는 중인 노트 */
  readonly saving = new Set<string>();
  private again = new Map<string, { auto?: boolean }>();
  /**
   * 사람이 고른 대로 충돌을 정리하는 중(사본으로 저장, 서버의 글로 바꾸기). 한 노트에서 하나씩만 한다 —
   * 사본을 만드는 사이 화면이 서버의 글로 바뀌면, 그것을 사람이 더 친 글로 알고 사본을 서버의 글로 덮는다
   */
  private settling = new Map<string, Promise<unknown>>();

  /** latest: 부를 때마다 지금 화면의 것을 준다 */
  constructor(private latest: () => NoteSyncEnv) {}

  private get env(): NoteSyncEnv {
    return this.latest();
  }
  private doc(path: string): OpenDoc | undefined {
    return this.env.docs()[path]?.doc;
  }
  private patch(path: string, change: (d: OpenDoc) => OpenDoc): void {
    this.env.update((s) => patchDoc(s, path, change));
  }
  private busy(path: string): boolean {
    const { env } = this;
    return this.settling.has(path) || env.busy(path) || env.viewingRevision(path) || env.editors(path).some((h) => h.busy());
  }

  /**
   * 다른 곳에서 바뀐(합친) 내용을 넣는다. 에디터를 다시 만들지 않고 바뀐 줄만 갈아 끼워 커서·되돌리기 기록·읽던 자리를 지킨다.
   * 그 자리에 다른 노트가 온 것으로 보일 때만(sameNote) 에디터를 새로 만든다. 친 글과 합쳤으면(draft) 같은 노트다(mergeNotes.ts)
   */
  put(path: string, next: Incoming): void {
    const d = this.doc(path);
    if (!d) return;
    const draft = next.draft ?? next.saved;
    if (next.draft === undefined && !sameNote(d.draft, draft)) return this.env.replace(path, next);
    this.env.remapPosition(path, d.draft, draft);
    // 저장소만 바꾸면 에디터의 옛 글이 새 해시로 저장되어 남의 글을 지운다
    for (const h of this.env.editors(path)) h.syncContent(draft);
    this.env.update((s) => syncDoc(s, path, next));
  }

  /**
   * 노트를 옮긴 뒤, 옮기며 서버가 적은 글(상대 링크, 수정 시각)을 넣는다. 응답을 기다리는 동안 친 글은 남긴다(serverWrote).
   * 지금 넣을 수 없으면 false — 나중에 다시 읽어 맞춘다
   */
  moved(path: string, content: string, hash: string): boolean {
    const d = this.doc(path);
    if (!d) return true;
    if (d.unsent || d.draft !== d.saved || d.saved === content) this.patch(path, (x) => serverWrote(x, content, hash));
    else if (this.busy(path)) return false;
    else this.put(path, { saved: content, hash });
    return true;
  }

  /** 저장했으면(대기열에 넣은 것 포함) true */
  async save(path: string, opts: { auto?: boolean } = {}): Promise<boolean> {
    const e = this.env.docs()[path];
    if (!e || e.doc.generated || e.doc.draft === e.doc.saved) return true;
    if (e.conflict || this.env.viewingRevision(path)) return false;
    if (this.saving.has(path) || this.settling.has(path)) {
      this.again.set(path, opts);
      return false;
    }
    const again = e.save.kind === "error";
    this.saving.add(path);
    this.env.update((s) => setSave(s, path, { kind: "saving" }));
    try {
      return await this.write(e.doc, opts.auto === true);
    } catch (err) {
      const message = this.env.errorText(err);
      this.env.update((s) => setSave(s, path, { kind: "error", message }));
      this.env.failed(path, message, { auto: opts.auto === true, again, locked: refusedByLock(err) });
      return false;
    } finally {
      this.saving.delete(path);
      this.resume(path);
    }
  }

  /** 기다리게 한 저장을 이어서 한다 */
  private resume(path: string): void {
    if (this.saving.has(path) || this.settling.has(path)) return;
    const opts = this.again.get(path);
    this.again.delete(path);
    if (opts) void this.save(path, opts);
  }

  private async write(d: OpenDoc, auto: boolean): Promise<boolean> {
    const { env } = this;
    const content = d.draft;
    let hash: string;
    try {
      hash = (await env.api.write(d.path, content, d.hash || null, { coalesce: auto })).hash;
    } catch (e) {
      const current = conflictHash(e);
      if (current === undefined) return this.orQueue(d, content, e);
      return this.merge(d, content, current);
    }
    await this.received(d, { text: content, hash });
    // 저장하는 동안 더 입력한 내용(draft)은 그대로 둔다
    this.patch(d.path, (now) => ({ ...now, saved: content, hash, unsent: undefined, virtual: false, cachedOffline: false }));
    env.update((s) => setSave(s, d.path, { kind: "saved", at: Date.now() }));
    env.saved(d, content, auto);
    return true;
  }

  /** 서버가 d 의 글을 받아 v 가 됐다: 이 글이 이어받은 대기분을 걷고, 오프라인에서 볼 사본을 새로 한다 */
  private async received(d: OpenDoc, v: Version): Promise<void> {
    const { env } = this;
    if (env.local) return;
    void env.outbox.saveDoc({ path: d.path, content: v.text, hash: v.hash }).catch(() => undefined);
    if (!d.unsent) return;
    await env.outbox.done({ path: d.path, id: d.unsent.id, content: d.saved }, { hash: v.hash, content: v.text }).catch(() => undefined);
    env.queueChanged();
  }

  /** 연결이 없어 실패했으면(서버 모드만) 이 기기에 저장해 두고, 연결되면 보낸다. 다른 실패는 던진다 */
  private async orQueue(d: OpenDoc, content: string, e: unknown): Promise<boolean> {
    const { env } = this;
    if (!saveFailedOffline(env.local, e)) throw e;
    const base = d.unsent ? d.unsent.base : d.hash ? d.saved : null;
    const id = await env.outbox.queue(
      { path: d.path, content, baseHash: d.hash || null, baseContent: base, ...(d.unsent ? { from: { id: d.unsent.id, content: d.saved } } : {}) },
      (p) => env.copyPath(p, true),
    );
    this.patch(d.path, (now) => ({ ...now, saved: content, unsent: { id, base } }));
    env.update((s) => setSave(s, d.path, { kind: "queued" }));
    env.queueChanged();
    return true;
  }

  /** 다른 곳(다른 탭·에이전트·동기화)에서 먼저 고쳤다: 서로 다른 부분이면 합치고, 아니면 충돌로 둔다 */
  private async merge(d: OpenDoc, content: string, current: string | null): Promise<boolean> {
    const { env } = this;
    let m: Merged = { conflict: current };
    if (current !== null) {
      // 서버가 받은 적 없는 글을 기준으로 쓰면 그 글을 남이 지운 것으로 읽는다
      const sent = d.unsent && (await env.outbox.fate(d.path, d.unsent.id).catch(() => "gone")) === "sent";
      try {
        m = await this.mergeOnServer(d.path, d.unsent && !sent ? d.unsent.base : d.hash ? d.saved : null, content, d.saved);
      } catch (e) {
        return this.orQueue(d, content, e);
      }
    }
    if (!("conflict" in m)) {
      await this.received(d, m);
      const now = this.doc(d.path);
      if (!now) return true;
      // 저장하는 동안 더 입력했다면 그 입력도 합친다
      const draft = now.draft === content ? m.text : mergeNotes(content, now.draft, m.text);
      if (draft !== null) {
        this.put(d.path, { saved: m.text, hash: m.hash, draft });
        env.update((s) => setSave(setConflict(s, d.path, null), d.path, { kind: "saved", at: Date.now() }));
        env.merged();
        return true;
      }
      this.patch(d.path, (x) => ({ ...x, saved: content, unsent: undefined }));
      m = { conflict: m.hash };
    }
    const { conflict } = m;
    env.update((s) => setSave(setConflict(s, d.path, { currentHash: conflict }), d.path, { kind: "conflict" }));
    env.conflicted();
    return false;
  }

  /**
   * base 에서 mine 으로 고친 것을 서버의 지금 글과 합쳐 저장한다. base: 서버가 준 적 있는 글(모르면 null).
   * given: 서버에 보냈지만 받았는지 모르는 글 — 서버의 글이 그것과 같으면 그것이 기준이다
   */
  private async mergeOnServer(path: string, base: string | null, mine: string, given?: string, opts: { limit?: number } = {}): Promise<Merged> {
    const { api } = this.env;
    let hash: string | null = null;
    for (let i = 0; i < MERGE_TRIES; i++) {
      try {
        const theirs = await api.read(path, { fresh: true, ...opts });
        if (theirs.cachedOffline) throw new TypeError("offline copy");
        hash = theirs.hash;
        // 서버는 저장하며 수정 시각(edited)을 적는다
        if (sameExceptEdited(theirs.content, mine)) return { text: theirs.content, hash };
        const from = given !== undefined && sameExceptEdited(theirs.content, given) ? given : base;
        const text = theirs.generated || from === null ? null : mergeNotes(from, mine, theirs.content);
        if (text === null) return { conflict: hash };
        if (text === theirs.content) return { text, hash };
        return { text, hash: (await api.write(path, text, hash, opts)).hash };
      } catch (e) {
        const current = conflictHash(e);
        if (current === undefined) throw e;
        if (current === null) return { conflict: null };
        hash = current;
      }
    }
    return { conflict: hash };
  }

  /**
   * 대기분 하나를 서버로 보낸다. 그사이 서버에서 바뀌었으면 합치고, 같은 곳이면 사본으로 남긴다. 그 밖의 실패는 던진다(대기열에 남는다).
   * 저장하는 중이거나 다른 창이 보내는 중이거나 이미 없으면 아무것도 하지 않고 null
   */
  async send(listed: NamedItem): Promise<Sent | null> {
    const { env } = this;
    const { path } = listed;
    if (this.saving.has(path)) return null;
    this.saving.add(path);
    try {
      return await env.outbox.alone(listed, () => this.sendQueued(listed));
    } finally {
      this.saving.delete(path);
      this.resume(path);
    }
  }

  private async sendQueued(listed: NamedItem): Promise<Sent | null> {
    const { env } = this;
    const { path } = listed;
    // 목록을 읽은 뒤 다른 창이 보냈거나 바꿨을 수 있다. 다른 대기분이 되어 있으면 이 창이 잡은 것이 아니다(alone)
    const item = await env.outbox.pendingFor(path);
    if (!item || rootId(item) !== rootId(listed)) return null;
    let v: Merged;
    let kind: "sent" | "merged" = "sent";
    const limit = sendLimit(item.content);
    try {
      v = { text: item.content, hash: (await env.api.write(path, item.content, item.baseHash, limit)).hash };
    } catch (e) {
      if (outboxFailure(e) !== "conflict") throw e;
      kind = "merged";
      v = conflictHash(e) === null ? { conflict: null } : await this.mergeOnServer(path, item.baseContent ?? null, item.content, undefined, limit);
    }
    if (!("conflict" in v)) {
      await env.outbox.done(item, { hash: v.hash, content: v.text });
      void env.outbox.saveDoc({ path, content: v.text, hash: v.hash }).catch(() => undefined);
      this.taken(item, v);
      return item.copy ? { kind: "copied", copy: path } : { kind };
    }
    const copy = await this.writeCopy(path, setLocked(item.content, false), item.queuedAt);
    await env.outbox.done(item, "copied");
    await this.copied(item).catch(() => undefined);
    return { kind: "copied", copy: copy.path };
  }

  /** 이 창이 쥔 글이 든 대기분을 서버가 받았다 */
  private taken(item: NamedItem, v: Version): void {
    const e = this.env.docs()[item.path];
    if (!e?.doc.unsent || !carries(item, e.doc.unsent.id)) return;
    const { saved, draft: mine } = e.doc;
    const draft = mergeNotes(saved, mine, v.text);
    if (draft !== null && !e.conflict && (v.text === saved || !this.busy(item.path))) {
      this.put(item.path, { saved: v.text, hash: v.hash, draft });
      this.env.update((s) => setSave(s, item.path, { kind: "saved", at: Date.now() }));
    } else this.sent(item.path);
  }

  /** 대기열의 글이 사본으로 갔다. 더 쓴 글이 없으면 서버의 글로, 있으면 저장 안 한 글로 돌린다 */
  private async copied(item: NamedItem): Promise<void> {
    const { path } = item;
    const unsent = this.doc(path)?.unsent;
    if (!unsent || !carries(item, unsent.id)) return;
    const doc = await this.env.api.read(path, { fresh: true }).catch(() => null);
    const e = this.env.docs()[path];
    if (e?.doc.unsent?.id !== unsent.id) return;
    if (!doc || doc.cachedOffline || isDirty(e) || e.conflict || this.busy(path)) return this.unqueue(path);
    this.put(path, { saved: doc.content, hash: doc.hash, generated: doc.generated === true });
    this.env.update((s) => setSave(s, path, { kind: "idle" }));
  }

  /** 대기열에 든 글을 서버가 받았다: 이제 그 글이 병합의 기준이다. 해시는 그대로 두어 다음 저장이나 다시 읽기가 맞춘다 */
  private sent(path: string): void {
    this.patch(path, (d) => ({ ...d, unsent: undefined }));
    this.env.update((s) => (s[path]?.save.kind === "queued" ? setSave(s, path, { kind: "idle" }) : s));
  }

  private unqueue(path: string): void {
    const d = this.doc(path);
    if (!d) return;
    const back = unqueued(d);
    this.env.update((s) =>
      back
        ? setSave(
            patchDoc(s, path, () => back),
            path,
            { kind: "idle" },
          )
        : setSave(setConflict(s, path, { currentHash: d.hash }), path, { kind: "conflict" }),
    );
  }

  /**
   * 겹치지 않는 이름으로 사본을 만든다. 답을 받지 못한 앞의 시도가 만든 사본이 있으면 그것을 쓴다.
   * queuedAt: 대기열의 글이면 넣은 때. 다시 보낼 때도 같은 이름이 되게 한다
   */
  private async writeCopy(path: string, content: string, queuedAt?: string): Promise<{ path: string; hash: string }> {
    const { api } = this.env;
    const opts = queuedAt === undefined ? {} : sendLimit(content);
    const first = this.env.copyPath(path, queuedAt !== undefined, queuedAt);
    for (let i = 1; ; i++) {
      const copy = i === 1 ? first : first.replace(/(\.md)?$/i, ` ${i}$1`);
      try {
        return { path: copy, hash: (await api.write(copy, content, null, opts)).hash };
      } catch (e) {
        if (conflictHash(e) === undefined || i >= 50) throw e;
        const there = await api.read(copy, { fresh: true, ...opts });
        if (!there.cachedOffline && sameExceptEdited(there.content, content)) return { path: copy, hash: there.hash };
      }
    }
  }

  /** 이 노트의 초안을 버리기로 했다: 대기열에서도 뺀다 */
  private async dropUnsent(d: OpenDoc): Promise<void> {
    if (!d.unsent) return;
    await this.env.outbox.done({ path: d.path, id: d.unsent.id, content: d.saved });
    this.env.queueChanged();
  }

  private async settle<T>(path: string, run: () => Promise<T>): Promise<T> {
    const work = Promise.resolve().then(async () => {
      while (this.saving.has(path)) await pause(50);
      return run();
    });
    this.settling.set(path, work);
    try {
      return await work;
    } finally {
      this.settling.delete(path);
      this.resume(path);
    }
  }

  /**
   * 사람이 저장 안 한 글을 버리기로 확인한 뒤 서버의 글로 바꾼다. 서버에서 읽지 못하면 던지고 아무것도 바꾸지 않는다.
   * 확인한 뒤에 친 글은 버리기로 한 적이 없으니 서버의 글에 합치고, 겹쳐서 합칠 수 없으면 그대로 두고 false.
   * 사본으로 저장하는 중이면 그것이 끝나며 서버의 글이 된다
   */
  async takeServer(path: string): Promise<boolean> {
    const before = this.settling.get(path);
    if (before) {
      await before.catch(() => undefined);
      return !this.env.docs()[path]?.conflict;
    }
    const agreed = this.doc(path);
    return !!agreed && this.settle(path, () => this.replaceWithServer(path, agreed));
  }

  private async replaceWithServer(path: string, agreed: OpenDoc): Promise<boolean> {
    const doc = await this.env.api.read(path, { fresh: true }).catch((e) => {
      if (conflictHash(e) === null) this.env.update((s) => setSave(setConflict(s, path, { currentHash: null }), path, { kind: "conflict" }));
      throw e;
    });
    if (doc.cachedOffline) throw new TypeError("offline copy");
    const now = this.doc(path);
    if (!now) return false;
    const draft = mergeNotes(agreed.draft, now.draft, doc.content);
    if (draft === null) return false;
    const typed = now.draft === agreed.draft ? {} : { draft };
    this.put(path, { saved: doc.content, hash: doc.hash, ...typed, generated: doc.generated === true });
    this.env.update((s) => setSave(setConflict(s, path, null), path, { kind: "idle" }));
    await this.dropUnsent(agreed).catch(() => undefined);
    return true;
  }

  /**
   * 충돌을 비교할 두 글을 서버에서 새로 읽어 준다. base: 둘이 갈라진 글(모르면 null).
   * 그사이 지워졌으면 null 이고, 지워진 충돌로 바꾼다. 읽지 못하면 던진다
   */
  async compare(path: string): Promise<Compared | null> {
    const doc = await this.env.api.read(path, { fresh: true }).catch((e) => {
      if (conflictHash(e) !== null) throw e;
      this.env.update((s) => setSave(setConflict(s, path, { currentHash: null }), path, { kind: "conflict" }));
      return null;
    });
    const d = this.doc(path);
    if (!doc || !d) return null;
    if (doc.cachedOffline) throw new TypeError("offline copy");
    return { server: doc.content, hash: doc.hash, mine: d.draft, base: d.unsent ? d.unsent.base : d.hash ? d.saved : null };
  }

  /**
   * 사람이 비교해 고른 글로 충돌을 정리한다. seen: 고를 때 보인 두 글(compare). 그사이 서버의 글이나 내 글이 달라졌으면 저장하지
   * 않고 changed 다. 저장하지 못하면 던지고 아무것도 바꾸지 않는다.
   * 자동 저장으로 묶지 않는다(coalesce). 묶으면 서버의 글이 든 버전을 고쳐 써, 고르지 않은 글이 버전 기록에서 사라진다
   */
  async resolve(path: string, text: string, seen: Pick<Compared, "hash" | "mine">): Promise<"saved" | "changed"> {
    if (this.settling.has(path)) return "changed";
    return this.settle(path, async () => {
      const { env } = this;
      const start = this.doc(path);
      if (!start || start.draft !== seen.mine) return "changed";
      const conflict = (currentHash: string | null) => env.update((s) => setSave(setConflict(s, path, { currentHash }), path, { kind: "conflict" }));
      let hash: string;
      try {
        hash = (await env.api.write(path, text, seen.hash)).hash;
      } catch (e) {
        const current = conflictHash(e);
        if (current === undefined) throw e;
        conflict(current);
        return "changed";
      }
      await this.received(start, { text, hash });
      const now = this.doc(path);
      if (!now) return "saved";
      const draft = now.draft === seen.mine ? text : mergeNotes(seen.mine, now.draft, text);
      if (draft === null) {
        // 저장하는 사이 친 글이 고른 글과 겹친다. 두 글은 고를 때의 내 글에서 갈라졌다
        this.patch(path, (d) => ({ ...d, saved: seen.mine, unsent: undefined }));
        conflict(hash);
        return "changed";
      }
      // 사람이 고른 글이라 ⌘Z 로 내 글로 돌아갈 수 있게 넣는다(put 은 남이 바꾼 글이라 되돌리기 기록에 남기지 않는다)
      env.editors(path)[0]?.setContent(draft, { locked: true, ownStep: true });
      for (const h of env.editors(path)) h.syncContent(draft);
      env.update((s) => setSave(setConflict(syncDoc(s, path, { saved: text, hash, draft }), path, null), path, { kind: "saved", at: Date.now() }));
      return "saved";
    });
  }

  /**
   * 충돌한 내 글을 사본으로 저장하고, 이 노트는 서버의 글로 돌린다(지워졌으면 탭을 사본으로 바꾼다). 사본의 경로를 준다.
   * 요청이 가 있는 동안 친 글도 사본에 담는다
   */
  async saveCopy(path: string): Promise<string | null> {
    return this.settling.has(path) || !this.doc(path) ? null : this.settle(path, () => this.copyThenServer(path));
  }

  private async copyThenServer(path: string): Promise<string | null> {
    const { env } = this;
    const start = this.doc(path);
    if (!start) return null;
    let content = start.draft;
    // 쓰던 글에는 잠금이 들어 있을 수 있다(그사이 다른 곳에서 풀었어도). 사본은 잠그지 않는다
    const copied = () => setLocked(content, false);
    const copy = await this.writeCopy(path, copied());
    const missing = env.docs()[path]?.conflict?.currentHash === null;
    // 충돌한 뒤에 지워지거나 옮겨졌는데 아직 듣지 못했을 수 있다
    const theirs = missing ? null : await env.api.read(path, { fresh: true }).catch((e) => (conflictHash(e) === null ? null : Promise.reject(e)));
    if (theirs?.cachedOffline) throw new TypeError("offline copy");
    if (!theirs) {
      // 사본이 이 탭을 이어받는다. 그사이 친 글은 사본의 저장 안 한 글이 된다
      await this.dropUnsent(start).catch(() => undefined);
      while (env.editors(path).some((h) => h.busy())) await pause(100);
      const draft = setLocked(this.doc(path)?.draft ?? content, false);
      this.put(path, { saved: copied(), hash: copy.hash, draft });
      env.update((s) => setSave(setConflict(s, path, null), path, { kind: "idle" }));
      await env.afterMove(path, copy.path, copied(), copy.hash);
      return copy.path;
    }
    for (;;) {
      const now = this.doc(path);
      if (!now) return copy.path;
      if (now.draft !== content) {
        content = now.draft;
        copy.hash = (await env.api.write(copy.path, copied(), copy.hash)).hash;
      } else if (env.editors(path).some((h) => h.busy())) await pause(100);
      else break;
    }
    this.put(path, { saved: theirs.content, hash: theirs.hash, generated: theirs.generated === true });
    env.update((s) => setSave(setConflict(s, path, null), path, { kind: "idle" }));
    await this.dropUnsent(start).catch(() => undefined);
    return copy.path;
  }

  /**
   * 노트의 속성을 바로 바꿔 쓴다(잠그기·풀기, 아이콘, 폴더로 쓰기. 노트가 없으면 만든다). change: 글을 받아 그 속성만 바꾼 글을 준다.
   * 열린 노트에 저장 안 한 글이 있으면 저장본과 초안 양쪽에서 그 속성만 바꾼다 — 초안에 옛것이 남으면 다음 저장이 되돌린다.
   * base: 사람이 본 판(heldNode.ts 의 hash). 서버의 노트가 그 판이 아니면 아무것도 쓰지 않고 false.
   * withDraft: 저장 안 한 글에도 적을 수 있을 때만 쓴다. 화면이 서버의 판이 아니면 false, change 가 던지면 던진다.
   * 풀기에는 쓰지 않는다 — 잠긴 노트에 남은 글이 풀기를 막는다
   */
  async rewrite(
    note: string,
    change: (text: string) => string,
    base: () => string | null | undefined,
    { withDraft = false }: { withDraft?: boolean } = {},
  ): Promise<boolean> {
    await this.settling.get(note)?.catch(() => undefined);
    return this.settle(note, async () => {
      const { api } = this.env;
      const seen = base();
      const cur = await api.read(note, { fresh: true }).catch((e) => (conflictHash(e) === null ? null : Promise.reject(e)));
      if ((cur?.hash ?? null) !== seen) return false;
      const open = this.env.docs()[note];
      if (withDraft && open && isUnsaved(open)) {
        if (open.doc.hash !== (cur?.hash ?? "")) return false;
        change(open.doc.saved);
        change(open.doc.draft);
      }
      const next = change(cur?.content ?? "");
      // 없는 노트에서 속성을 지우는 것이다
      if (!cur && !next) return true;
      // 읽은 뒤에 바뀌었으면 서버가 거절한다
      const done =
        cur && next === cur.content ? cur : await api.write(note, next, seen).catch((e) => (conflictHash(e) === undefined ? Promise.reject(e) : null));
      if (!done) return false;
      const { hash } = done;
      const d = this.doc(note);
      // 대기분이 있으면 그것을 보낼 때 합치고 화면도 맞춘다
      if (!d || d.unsent) return true;
      let shown: { saved: string; draft: string };
      try {
        shown = { saved: change(d.saved), draft: change(d.draft) };
      } catch {
        // 치던 앞머리가 깨져 있다. 화면을 그대로 두면 다음 저장이 서버의 글과 합친다
        return true;
      }
      // 화면의 판이 서버보다 낡았으면 옛 해시를 두어 다음 저장이나 다시 읽기가 합친다
      this.put(note, { ...shown, hash: d.hash === (cur?.hash ?? "") ? hash : d.hash });
      return true;
    });
  }

  /** 다른 곳에서 바뀐 노트를 맞추는 판단(noteRefresh.ts)이 화면에 닿는 손 */
  refreshDeps(): RefreshDeps {
    const { env } = this;
    return {
      docs: env.docs,
      open: env.open,
      busy: (p) => this.saving.has(p) || this.busy(p),
      renaming: env.renaming,
      fate: (p, id) => env.outbox.fate(p, id),
      states: (paths) => env.api.fileStates(paths),
      locks: (states) => {
        if (states.some((s) => !s.movedTo && (s.locked ?? null) !== env.lockOf(s.path))) env.locksChanged();
      },
      read: (p) => env.api.read(p, { fresh: true }),
      apply: (p, d) => {
        this.put(p, { saved: d.content, hash: d.hash, generated: d.generated === true });
        env.update((s) => setConflict(s, p, null));
      },
      alive: (p) => {
        this.patch(p, (d) => ({ ...d, cachedOffline: false }));
        env.update((s) => setSave(setConflict(s, p, null), p, { kind: s[p]?.doc.unsent ? "queued" : "idle" }));
      },
      gone: (p) => {
        env.update((s) => setSave(setConflict(s, p, { currentHash: null }), p, { kind: "conflict" }));
        if (isUnsaved(env.docs()[p])) env.missing(p);
      },
      moved: async (from, to) => {
        // 옮긴 것을 모르고 저장하려다 「지워졌다」가 됐으면 걷는다. 새 경로로 다시 저장한다. 새 자리도 이제 노트가 있다
        for (const p of [from, to]) if (env.docs()[p]?.conflict?.currentHash === null) env.update((s) => setSave(setConflict(s, p, null), p, { kind: "idle" }));
        await env.afterMove(from, to, null, null);
      },
      blocked: (from, to) => {
        env.update((s) => setSave(setConflict(s, from, { currentHash: null, movedTo: to }), from, { kind: "conflict" }));
        env.missing(from, to);
      },
      sent: (p) => this.sent(p),
      unqueue: (p) => this.unqueue(p),
    };
  }

  /** 대기열에 넣은 글이 아직 남은 열린 노트들 */
  unsentPaths(): string[] {
    return Object.values(this.env.docs())
      .filter((e) => isUnsaved(e) && e.doc.unsent)
      .map((e) => e.doc.path);
  }
}

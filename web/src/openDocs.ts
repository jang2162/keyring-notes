/**
 * 열린 문서 저장소: 경로 → 문서 항목. 어느 칸에서 열었든 같은 문서는 원본이 여기 하나다 —
 * 초안·저장 상태·충돌이 문서 단위로 한 번만 있어야 두 칸이 서로 덮어쓰거나 자동 저장이 둘 돌지 않는다.
 * 모든 연산은 입력을 바꾸지 않는 순수 함수다.
 */

export interface OpenDoc {
  /** 연 노트마다 다른 번호. 옮겨도 그대로라 그 노트의 에디터를 이어 쓴다. 같은 자리에 다른 노트가 오면 새 번호다 */
  id: number;
  path: string;
  /** 서버에 저장된 내용과 그 해시. 저장할 때 baseHash로 보낸다(노트 없는 노드는 ""). */
  saved: string;
  hash: string;
  draft: string;
  /** 에디터를 새 내용으로 다시 만들 때 올린다. */
  seq: number;
  /** 서버가 만드는 문서(위키 index·log): 읽기 전용 */
  generated: boolean;
  /** 연결이 없어 이 기기의 사본을 보여 주는 중 */
  cachedOffline?: boolean;
  /**
   * saved 가 오프라인 대기열에 든 글이다: 서버는 아직 받지 않았다. id: 그 글의 이름(outbox.ts), base: hash 버전의 서버 글(모르면 null).
   * 3방향 병합의 기준은 saved 가 아니라 base 다 — 받은 적 없는 글을 기준으로 쓰면 그 글을 남이 지운 것으로 읽는다
   */
  unsent?: { id: string; base: string | null };
  /** 노트 없는 노드(A/만 있음): 내용을 쓰면 그때 A.md를 만든다 */
  virtual?: boolean;
}

export interface Conflict {
  /** null 이면 노트가 이 자리에 없다 */
  currentHash: string | null;
  /** 옮겨 갔지만 그 자리의 노트와 이 노트에 모두 저장 안 한 글이 있어 따라가지 못했다 */
  movedTo?: string;
}

export type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: number }
  | { kind: "queued" }
  | { kind: "error"; message: string }
  | { kind: "conflict" };

export interface DocEntry {
  doc: OpenDoc;
  save: SaveState;
  conflict: Conflict | null;
}

export type DocStore = Record<string, DocEntry>;

/** 아직 저장소에 없는 문서 */
export type NewDoc = Omit<OpenDoc, "id" | "seq">;

let lastId = 0;

/** 새로 읽은 문서: conflict null, seq 는 있던 것 + 1 */
export function upsertDoc(s: DocStore, doc: NewDoc): DocStore {
  const { id = ++lastId, seq = 0 } = s[doc.path]?.doc ?? {};
  return { ...s, [doc.path]: { doc: { ...doc, id, seq: seq + 1 }, save: { kind: doc.unsent ? "queued" : "idle" }, conflict: null } };
}

/** 그 자리에 다른 노트가 왔다. 에디터를 이어 쓰면 앞 노트의 실행 취소 기록이 이 노트에 섞인다 */
export function replaceDoc(s: DocStore, doc: NewDoc): DocStore {
  const rest = { ...s };
  delete rest[doc.path];
  return upsertDoc(rest, doc);
}

/**
 * 다시 읽은 문서를 넣는다. 부르는 쪽은 「저장 안 한 변경이 없다」를 읽기 전에만 볼 수 있다 — 읽는 사이 친 글이 있으면 초안을 남긴다.
 * 서버 본문이 저장본과 같으면 해시만 맞추고, 다르면 손대지 않는다: 저장본을 서버 본문으로 바꾸면 다음 저장이 서버의 변경을 말없이 덮는다.
 * 옛 해시를 두면 다음 저장이 충돌(409)로 가서 기존 3방향 병합이 맡는다.
 * 이 기기에 남은 사본은 이미 열린 글보다 새것이 아니라 넣지 않는다. 읽는 사이 대기열에 들어간 글도 저장 안 한 글이다
 */
export function reloadDoc(s: DocStore, doc: NewDoc): DocStore {
  const e = s[doc.path];
  if (!e) return upsertDoc(s, doc);
  if (doc.cachedOffline || (e.doc.unsent && e.doc.unsent.id !== doc.unsent?.id)) return s;
  if (!isDirty(e)) return upsertDoc(s, doc);
  return !doc.unsent && doc.saved === e.doc.saved ? patchDoc(s, doc.path, (d) => (d.hash === doc.hash ? d : { ...d, hash: doc.hash })) : s;
}

/**
 * 서버가 이 문서를 content 로 썼다(이름 바꾸기가 상대 링크를 고침, 순서 바꾸기가 rank 를 적음) — 요청은 저장 안 한 변경이 없을 때 보냈다.
 * 초안이 그 내용과 같으면 저장본·해시만 맞춘다(에디터를 다시 만들지 않는다). 응답을 기다리는 동안 친 글이 있으면 초안을 남긴다:
 * 쓴 내용이 저장본 그대로면 해시만 맞추고, 다르면 손대지 않아 다음 저장이 충돌(409) → 3방향 병합으로 간다(reloadDoc 과 같은 이유)
 */
export function serverWrote(d: OpenDoc, content: string, hash: string): OpenDoc {
  if (d.unsent) return d.unsent.base === content && d.hash !== hash ? { ...d, hash } : d;
  if (d.draft === content) return d.saved === content && d.hash === hash ? d : { ...d, saved: content, hash };
  if (d.draft === d.saved) return { ...d, saved: content, draft: content, hash, seq: d.seq + 1 };
  return content === d.saved ? (d.hash === hash ? d : { ...d, hash }) : d;
}

/**
 * 다른 곳에서 바뀐 내용을 열린 에디터에 바로 넣었다(contentSync.ts). 에디터를 다시 만들지 않게 seq 는 그대로 둔다.
 * draft: 이 창에서 친 글과 합쳤으면 그 글
 */
export function syncDoc(s: DocStore, path: string, doc: Pick<OpenDoc, "saved" | "hash"> & { draft?: string; generated?: boolean }): DocStore {
  return patchDoc(s, path, (d) => ({
    ...d,
    saved: doc.saved,
    draft: doc.draft ?? doc.saved,
    hash: doc.hash,
    generated: doc.generated ?? d.generated,
    cachedOffline: false,
    unsent: undefined,
    virtual: false,
  }));
}

/** 대기열에 들었던 글을 다시 저장 안 한 글로 돌린다. 기준 글을 모르면 null */
export function unqueued(d: OpenDoc): OpenDoc | null {
  if (!d.unsent) return d;
  const base = d.unsent.base ?? (d.hash === "" ? "" : null);
  return base === null ? null : { ...d, saved: base, unsent: undefined };
}

const patchEntry = (s: DocStore, path: string, patch: (e: DocEntry) => DocEntry): DocStore => {
  const e = s[path];
  return e ? { ...s, [path]: patch(e) } : s;
};

/** 없거나 문서가 그대로면 s 그대로 */
export function patchDoc(s: DocStore, path: string, patch: (d: OpenDoc) => OpenDoc): DocStore {
  const e = s[path];
  if (!e) return s;
  const doc = patch(e.doc);
  return doc === e.doc ? s : { ...s, [path]: { ...e, doc } };
}

/** 에디터를 만든 문서 판: id#seq. 뷰·핸들이 어느 판의 것인지는 이 키로 가린다. 경로는 들어 있지 않다(옮겨도 같은 에디터다) */
export const docKeyOf = (d: Pick<OpenDoc, "id" | "seq">): string => `${d.id}#${d.seq}`;

/**
 * fromKey 판의 뷰가 보낸 초안. 저장소의 판이 이미 다르면 버린다 — 다시 읽기·합치기로 seq 가 오른 직후, 그 뷰를 다시 만들기
 * 전에 들어온 입력은 옛 판의 것이라 받으면 방금 받은 새 판(서버 내용)을 덮고 그대로 자동 저장된다
 */
export function setDraft(s: DocStore, path: string, draft: string, fromKey: string): DocStore {
  return patchDoc(s, path, (d) => (docKeyOf(d) !== fromKey || d.draft === draft ? d : { ...d, draft }));
}

export const setSave = (s: DocStore, path: string, save: SaveState): DocStore => patchEntry(s, path, (e) => ({ ...e, save }));

export const setConflict = (s: DocStore, path: string, conflict: Conflict | null): DocStore => patchEntry(s, path, (e) => ({ ...e, conflict }));

/**
 * from 을 to 로 옮길 때 to 에 이미 열린 글을 덮어도 되는가. none: 된다(열려 있지 않거나 지킬 글이 없다),
 * keep: to 에 지킬 글이 있다 — from 은 저장된 그대로라 치우고 to 의 글을 남긴다, blocked: 양쪽에 다 있어 따라갈 수 없다
 */
export function renameClash(s: DocStore, from: string, to: string): "none" | "keep" | "blocked" {
  const guarded = (e: DocEntry | undefined) => !!e && (isUnsaved(e) || (!!e.conflict && e.conflict.currentHash !== null));
  if (from === to || !guarded(s[to])) return "none";
  return guarded(s[from]) ? "blocked" : "keep";
}

/** 경로를 바꾼다. 에디터는 이어 쓴다. to 에 지킬 글이 있으면 덮지 않는다(renameClash) */
export function renameDoc(s: DocStore, from: string, to: string): DocStore {
  const clash = renameClash(s, from, to);
  if (from === to || clash === "blocked") return s;
  const e = s[from];
  if (clash === "keep") {
    if (!e) return s;
    const rest = { ...s };
    delete rest[from];
    return rest;
  }
  // 열지 않은 노트가 열린 자리로 왔다
  if (!e) return s[to] ? replaceDoc(s, s[to].doc) : s;
  const rest = { ...s };
  delete rest[from];
  return { ...rest, [to]: { ...e, doc: { ...e.doc, path: to } } };
}

export const isDirty = (e: DocEntry): boolean => e.doc.draft !== e.doc.saved && !e.doc.generated;

/** 서버가 아직 받지 않은 글이 있다: 저장 안 했거나 오프라인 대기열에 들어 있다. 다른 곳의 내용으로 덮으면 안 된다 */
export const isUnsaved = (e: DocEntry): boolean => isDirty(e) || !!e.doc.unsent;

/** 어느 칸에도 없는 문서를 치운다. 단 초안이 다른(저장 안 한) 문서는 남긴다 */
export function dropUnused(s: DocStore, inUse: (path: string) => boolean): DocStore {
  const gone = Object.keys(s).filter((p) => !inUse(p) && !isDirty(s[p]));
  if (!gone.length) return s;
  const out = { ...s };
  for (const p of gone) delete out[p];
  return out;
}

export function dirtyPaths(s: DocStore): string[] {
  return Object.keys(s)
    .filter((p) => isDirty(s[p]))
    .sort();
}

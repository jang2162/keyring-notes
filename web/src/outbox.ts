/**
 * 오프라인 대기열 한 칸(경로마다 하나)의 규칙. 대기열은 이 브라우저의 모든 창이 함께 쓴다 —
 * 한 창이 쓰거나 지울 때 다른 창이 넣어 둔 글을 잃지 않게, 글마다 이름(id)을 붙이고 무엇을 이어받았는지(after) 적는다.
 * 저장소(IndexedDB)는 offline.ts 가 맡는다
 */
import { setLocked } from "@keyring-notes/core";
import { mergeNotes } from "./mergeNotes";

export interface OutboxItem {
  path: string;
  content: string;
  /** 오프라인 편집을 시작한 서버 버전. 새 문서면 null */
  baseHash: string | null;
  /** 그 버전의 내용(서버 변경과 3방향 병합하는 기준). 예전 대기분에는 없다 */
  baseContent?: string | null;
  queuedAt: string;
  /** 이 글의 이름. 예전 대기분에는 없다(named 가 붙인다) */
  id?: string;
  /** 이 글이 이어받은 앞선 글들의 이름 */
  after?: string[];
  /** id 를 붙인 글의 지문. 옛 판의 창은 글만 바꾸고 나머지를 그대로 남긴다 — 그 글을 id 의 글로 읽지 않게 견준다 */
  mark?: string;
  /** 겹쳐서 따로 남긴 사본 */
  copy?: boolean;
}

export type NamedItem = OutboxItem & { id: string; after: string[] };

/** 대기열에 든 글 하나 */
export interface QueuedText {
  path: string;
  id: string;
  content: string;
}

export interface QueueInput {
  path: string;
  content: string;
  baseHash: string | null;
  baseContent: string | null;
  /** 이 창이 앞서 대기열에 넣었거나 대기열에서 읽은 글을 이어 쓴 것이면 그 글 */
  from?: { id: string; content: string };
}

/** 기억하는 앞선 글의 수. 넘쳐 잊으면 그 글을 쥔 창은 서버 버전을 기준으로 합친다 */
const MAX_AFTER = 300;

export const newId = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

/** 글의 지문(cyrb53). IndexedDB 트랜잭션 안에서 쓰므로 기다려야 하는 crypto.subtle 은 쓸 수 없다 */
function markOf(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length}:${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

/** 대기열에 적을 것: 이름을 글에 묶는다 */
const marked = (i: NamedItem): NamedItem => ({ ...i, mark: markOf(i.content) });

/** 이름이 없거나 다른 글의 이름이면(옛 판의 창이 덮었다) 글에서 이름을 지어 붙인다 */
export function named(i: OutboxItem): NamedItem {
  if (i.id !== undefined && (i.mark === undefined || i.mark === markOf(i.content))) return { ...i, id: i.id, after: i.after ?? [] };
  return { ...i, id: `old:${i.queuedAt}:${markOf(i.content)}`, after: [] };
}

/** 이 대기분이 id 글이거나 그것을 이어받았는가 */
export const carries = (i: NamedItem, id: string): boolean => i.id === id || i.after.includes(id);

/** 글이 얹히거나 노트가 옮겨져도 바뀌지 않는 이름(맨 처음 넣은 글의 것) */
export const rootId = (i: NamedItem): string => i.after[0] ?? i.id;

/** 보낼 순서: 답이 없어 건너뛴 것(late, 오래된 것부터 rootId)은 뒤로. 늘 같은 것에서 시간을 다 쓰면 뒤의 것이 가지 못한다 */
export function lateLast(items: NamedItem[], late: Set<string>): NamedItem[] {
  const order = [...late];
  return [...items].sort((a, b) => order.indexOf(rootId(a)) - order.indexOf(rootId(b)));
}

const follow = (i: NamedItem, ...ids: string[]): string[] => [...i.after, i.id, ...ids].slice(-MAX_AFTER);

/** 서버가 준 적 있는 기준 글. 새 문서는 빈 글, 모르면(예전 대기분) null */
const baseOf = (i: OutboxItem): string | null => i.baseContent ?? (i.baseHash === null ? "" : null);

/**
 * 대기열에 next 를 넣는다(id: next 의 이름). 있던 대기분이 이 창이 쓰던 글 그대로면 바꾸고, 다른 창이 넣은 글이면 합친다.
 * 합칠 수 없으면 있던 글을 새 문서(aside)로 따로 남긴다. 처음 편집을 시작한 버전(baseHash)은 유지한다
 */
export function stack(...args: Parameters<typeof place>): ReturnType<typeof place> {
  const { item, aside } = place(...args);
  return { item: marked(item), ...(aside ? { aside: marked(aside) } : {}) };
}

function place(
  before: OutboxItem | undefined,
  next: QueueInput,
  id: string,
  queuedAt: string,
  copyPath: (path: string) => string,
): { item: NamedItem; aside?: NamedItem } {
  const { from, ...mine } = next;
  if (!before) return { item: { ...mine, queuedAt, id, after: from ? [from.id] : [] } };
  const prev = named(before);
  const inherits = !!from && carries(prev, from.id);
  if (inherits && prev.content === from.content) return { item: { ...prev, content: mine.content, queuedAt, id, after: follow(prev) } };
  const base = inherits ? from.content : baseOf(prev);
  const text = prev.content === mine.content ? mine.content : base === null ? null : mergeNotes(base, mine.content, prev.content);
  if (text === null)
    return {
      item: { ...mine, queuedAt, id, after: from ? [from.id] : [] },
      aside: {
        ...prev,
        content: setLocked(prev.content, false),
        path: copyPath(next.path),
        baseHash: null,
        baseContent: null,
        id: `${prev.id}c`,
        after: [],
        copy: true,
      },
    };
  // 이어받은 글이면 있던 기준이, 따로 쓴 글이면 이 창의 기준이 합친 글의 기준이다
  const start = inherits ? { baseHash: prev.baseHash, baseContent: prev.baseContent } : { baseHash: mine.baseHash, baseContent: mine.baseContent };
  const own = text === mine.content;
  return { item: { path: next.path, content: text, ...start, queuedAt, id: own ? id : `${id}+`, after: own ? follow(prev) : follow(prev, id) } };
}

/**
 * gone 글을 처리한 뒤 대기열에 남을 것(null 이면 지운다). accepted: 서버가 그 글을 받아 된 내용. 사본으로 남겼거나 버렸으면 없다.
 * 그사이 다른 글이 얹혔으면 지우지 않는다. 서버가 받은 글을 이어받은 것이면 기준을 받은 내용으로 옮긴다
 */
export function settleItem(before: OutboxItem, gone: QueuedText, accepted?: { hash: string; content: string }): NamedItem | null {
  const cur = named(before);
  if (cur.id === gone.id && cur.content === gone.content) return null;
  if (!accepted || !carries(cur, gone.id)) return marked(cur);
  const text = mergeNotes(gone.content, cur.content, accepted.content);
  if (text === null) return marked(cur);
  const start = { baseHash: accepted.hash, baseContent: accepted.content };
  return marked(text === cur.content ? { ...cur, ...start } : { ...cur, ...start, content: text, id: `${cur.id}+`, after: follow(cur) });
}

/** 서버가 gone 을 받았을 때 함께 받은 글들의 이름(gone 과 그것이 이어받은 것) */
export function acceptedIds(before: OutboxItem | undefined, gone: QueuedText & { after?: string[] }): string[] {
  if (gone.after) return [...gone.after, gone.id];
  const cur = before && named(before);
  if (cur?.id === gone.id) return follow(cur);
  const at = cur ? cur.after.indexOf(gone.id) : -1;
  return at >= 0 ? cur!.after.slice(0, at + 1) : [gone.id];
}

/**
 * 오프라인 편집(F13). IndexedDB에
 *   docs    한 번 연 문서(오프라인에서 다시 열기)
 *   outbox  오프라인에서 저장한 내용(다시 연결되면 서버로)
 *   meta    문서 트리 등
 * 를 둔다. 서버에 보낼 때는 처음 오프라인 편집을 시작한 버전(baseHash)을 그대로 쓰므로,
 * 그 사이 서버에서 바뀌었으면 덮어쓰지 않고 충돌 사본으로 남긴다.
 */
import type { Doc, TreeNode } from "./api";
import { acceptedIds, carries, named, newId, rootId, settleItem, stack, type NamedItem, type OutboxItem, type QueuedText, type QueueInput } from "./outbox";
import { requestPersist } from "./persist";

const DB_NAME = "keyring-offline";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("docs", { keyPath: "path" });
      db.createObjectStore("outbox", { keyPath: "path" });
      db.createObjectStore("meta");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbPromise ??= open();
  return dbPromise;
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const ask = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** 읽고 고쳐 쓰는 일을 한 트랜잭션으로 한다 — 다른 창이 그 사이에 쓰지 못한다. work 안에서는 이 트랜잭션의 요청만 기다린다 */
async function change<T>(stores: string[], work: (t: IDBTransaction) => Promise<T>): Promise<T> {
  const t = (await db()).transaction(stores, "readwrite");
  const ended = new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onabort = t.onerror = () => reject(t.error);
  });
  ended.catch(() => undefined);
  try {
    const out = await work(t);
    await ended;
    return out;
  } catch (e) {
    try {
      t.abort();
    } catch {
      /* 이미 끝났다 */
    }
    throw e;
  }
}

/** meta 의 열쇠: 서버가 받은 대기분의 이름들과 사본으로 남긴 대기분의 이름들. 다른 창이 보낸 글인지를 그 글을 쥔 창이 안다(fate) */
const SENT = "sent";
const COPIED = "copied";
const MAX_SENT = 1000;

/** 그 글이 든 대기분. 보내는 사이 다른 창이 노트를 따라 옮겼을 수 있어, 제자리에 없으면 모두 본다 */
async function holding(box: IDBObjectStore, path: string, id: string): Promise<OutboxItem | undefined> {
  const has = (i: OutboxItem | undefined) => !!i && carries(named(i), id);
  const here = (await ask(box.get(path))) as OutboxItem | undefined;
  return has(here) ? here : ((await ask(box.getAll())) as OutboxItem[]).find(has);
}

/** 대기열에서 글이 빠졌다고 이 브라우저의 다른 창에 알린다 */
let others: BroadcastChannel | null = null;
const channel = (): BroadcastChannel | null => (others ??= typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("keyring-outbox"));

/** fetch 자체가 실패(연결 없음)했는지. 서버가 준 오류 응답은 아니다. */
export function isNetworkError(e: unknown): boolean {
  // 서버(또는 로컬 볼트)가 준 오류 응답은 연결 문제가 아니다
  if (e && typeof e === "object" && "status" in e) return false;
  return e instanceof TypeError || (typeof navigator !== "undefined" && navigator.onLine === false);
}

/** 검색이 연결이 없어 실패했는지: 서버 모드의 네트워크 오류만. 서버가 준 오류(4xx·5xx)·로컬 볼트는 아니다 */
export function searchFailedOffline(local: boolean, e: unknown): boolean {
  return !local && isNetworkError(e);
}

/**
 * 저장 실패를 오프라인 저장(대기열)으로 돌릴지: 서버 모드의 네트워크 오류만. 기기 볼트는 대기열을 보낼 곳이 없다 —
 * 네트워크가 끊긴 채 디스크 쓰기가 실패하면(오류에 status 가 없다) 대기열에만 들어가 「저장됨」으로 보이고 파일에는 끝내 안 써진다
 */
export function saveFailedOffline(local: boolean, e: unknown): boolean {
  return !local && isNetworkError(e);
}

/** 정한 시간 안에 답이 없어 끊었다. 연결이 없는 것일 수도, 글이 커서 덜 올라간 것일 수도 있다 */
export class NoAnswer extends TypeError {
  constructor() {
    super("no answer");
  }
}

/**
 * 대기열 항목을 서버로 보내다 실패했을 때 할 일.
 *   conflict  그사이 서버에서 바뀌었다(409): 합치거나 사본으로 남긴다
 *   stop      연결이 없거나 로그인이 필요하다(401), 서버·프록시가 통째로 내려가 있다(502·503·504 — 배포·재시작 중):
 *             뒤 항목도 같은 이유로 못 가니 멈추고 다음에 다시 보낸다. 그 항목이 거절된 것이 아니므로 알리지 않는다
 *   late      시간 안에 답이 없다: 이 항목만 느린 것일 수 있으니 뒤 항목을 보내 본다
 *   skip      그 밖의 서버 거절(400·403·413…, 그 내용 때문에 나는 500): 그 항목만 대기열에 남기고 뒤 항목을 계속 보낸다 — 하나가 뒤를 영영 막지 않게
 */
export function outboxFailure(e: unknown): "conflict" | "stop" | "late" | "skip" {
  const status = e && typeof e === "object" && "status" in e ? (e as { status: unknown }).status : undefined;
  if (status === 409) return "conflict";
  if (e instanceof NoAnswer) return "late";
  return status === 401 || status === 502 || status === 503 || status === 504 || isNetworkError(e) ? "stop" : "skip";
}

/**
 * 거절을 알린 기록(경로) 가운데 걷을 것: 이번에 보낸(done) 경로와 대기열(pending — 보낸 뒤에 읽은 목록)에서 빠진 경로.
 * 걷으면서 그 알림도 닫는다 — 보낸 뒤에도 남으면 「서버가 받지 않았습니다」가 보낸 노트를 두고 계속 말한다
 */
export function rejectionsToClear(told: string[], pending: string[], done: string[]): string[] {
  return told.filter((p) => !pending.includes(p) || done.includes(p));
}

export type QueuedFate = "queued" | "sent" | "copied" | "gone";

export const offline = {
  async saveDoc(doc: Doc): Promise<void> {
    if (doc.generated) return;
    await tx("docs", "readwrite", (s) => s.put({ path: doc.path, content: doc.content, hash: doc.hash }));
  },
  async getDoc(path: string): Promise<Doc | undefined> {
    return (await tx("docs", "readonly", (s) => s.get(path))) as Doc | undefined;
  },
  async saveTree(tree: TreeNode[]): Promise<void> {
    await tx("meta", "readwrite", (s) => s.put(tree, "tree"));
  },
  async getTree(): Promise<TreeNode[] | undefined> {
    return (await tx("meta", "readonly", (s) => s.get("tree"))) as TreeNode[] | undefined;
  },
  /**
   * 오프라인 저장. 그 글의 이름(id)을 돌려준다. 다른 창이 넣어 둔 글이 있으면 합치고, 합칠 수 없으면 그 글을 copyPath 에 따로 남긴다(outbox.ts)
   */
  async queue(next: QueueInput, copyPath: (path: string) => string): Promise<string> {
    // 대기분은 서버에 아직 없다: 브라우저가 공간을 비우며 지우지 않게 보존을 청한다(페이지마다 한 번)
    void requestPersist();
    const id = newId();
    await change(["outbox", "docs"], async (t) => {
      const box = t.objectStore("outbox");
      const taken = new Set((await ask(box.getAllKeys())).map(String));
      const free = (p: string) => {
        for (let i = 1; ; i++) {
          const c = i === 1 ? copyPath(p) : copyPath(p).replace(/(\.md)?$/i, ` ${i}$1`);
          if (!taken.has(c)) return c;
        }
      };
      const { item, aside } = stack((await ask(box.get(next.path))) as OutboxItem | undefined, next, id, new Date().toISOString(), free);
      if (aside) box.put(aside);
      box.put(item);
      t.objectStore("docs").put({ path: next.path, content: item.content, hash: item.baseHash ?? "" });
    });
    return id;
  },
  async pending(): Promise<NamedItem[]> {
    return ((await tx("outbox", "readonly", (s) => s.getAll())) as OutboxItem[]).map(named);
  },
  async pendingFor(path: string): Promise<NamedItem | undefined> {
    const item = (await tx("outbox", "readonly", (s) => s.get(path))) as OutboxItem | undefined;
    return item && named(item);
  },
  /** 다른 창이 대기열에서 글을 뺐을 때 부른다. 돌려주는 함수를 부르면 그만 듣는다 */
  onSettled(heard: () => void): () => void {
    const c = channel();
    c?.addEventListener("message", heard);
    return () => c?.removeEventListener("message", heard);
  },
  /** 그 글을 대기열에서 뺀다. 그사이 다른 글이 얹혔으면 남긴다(outbox.ts 의 settleItem). accepted: 서버가 받아 된 내용, copied: 사본으로 남겼다, 버렸으면 없다 */
  async done(gone: QueuedText & { after?: string[] }, accepted?: { hash: string; content: string } | "copied"): Promise<void> {
    await change(["outbox", "meta"], async (t) => {
      const box = t.objectStore("outbox");
      const cur = await holding(box, gone.path, gone.id);
      if (cur) {
        const left = settleItem(cur, gone, accepted === "copied" ? undefined : accepted);
        if (left) box.put(left);
        else box.delete(cur.path);
      }
      if (!accepted) return;
      const meta = t.objectStore("meta");
      const key = accepted === "copied" ? COPIED : SENT;
      const ids = ((await ask(meta.get(key))) as string[] | undefined) ?? [];
      meta.put([...ids, ...acceptedIds(cur, gone)].slice(-MAX_SENT), key);
    });
    channel()?.postMessage(gone.path);
  },
  /** 이 창이 대기열에 넣은 글이 어떻게 됐나. queued: 아직 있다, sent: 서버가 받았다, copied: 사본으로 남겼다, gone: 모른다(버렸거나 브라우저가 지웠다) */
  async fate(path: string, id: string): Promise<QueuedFate> {
    if (await change(["outbox"], (t) => holding(t.objectStore("outbox"), path, id))) return "queued";
    for (const key of [SENT, COPIED] as const) {
      const ids = (await tx("meta", "readonly", (s) => s.get(key))) as string[] | undefined;
      if (ids?.includes(id)) return key;
    }
    return "gone";
  },
  /**
   * 대기분 하나를 한 창만 보내게 한다. 보내는 사이 노트가 옮겨져도 같은 대기분이다. 다른 창이 보내는 중이면 하지 않고 null — 창마다 보내면 같은 사본이 여럿 생긴다.
   * 보안 연결이 아니면(사설 주소의 http) 브라우저에 잠금이 없어 그냥 보낸다
   */
  alone<T>(item: NamedItem, run: () => Promise<T>): Promise<T | null> {
    const locks = typeof navigator === "undefined" ? undefined : (navigator.locks as LockManager | undefined);
    return locks ? locks.request(`keyring-outbox:${rootId(item)}`, { ifAvailable: true }, (lock) => (lock ? run() : null)) : run();
  },
  /** 옮긴 노트의 대기분도 따라간다. 새 자리에 이미 있으면 두고(false), 보낼 때 사본이 된다 */
  async rename(from: string, to: string): Promise<boolean> {
    return change(["outbox"], async (t) => {
      const box = t.objectStore("outbox");
      const item = (await ask(box.get(from))) as OutboxItem | undefined;
      if (!item || item.baseHash === null || (await ask(box.get(to)))) return false;
      box.put({ ...item, path: to });
      box.delete(from);
      return true;
    });
  },
  /** 로그아웃: 이 기기에 남긴 문서·대기 내용을 지운다. */
  async clear(): Promise<void> {
    for (const s of ["docs", "outbox", "meta"]) await tx(s, "readwrite", (st) => st.clear());
  },
};

/** 앱이 오프라인에서도 로그인된 것으로 볼지(마지막으로 로그인에 성공했는지). */
export const authMemo = {
  get: () => {
    try {
      return localStorage.getItem("keyring:authed") === "1";
    } catch {
      return false;
    }
  },
  set: (v: boolean) => {
    try {
      if (v) localStorage.setItem("keyring:authed", "1");
      else localStorage.removeItem("keyring:authed");
    } catch {
      /* 저장소를 못 쓰는 환경 */
    }
  },
};

// @vitest-environment jsdom
import { clearToasts, Toasts } from "./toast";
import { askOk, blockFocusOutside, conflictBanner, toastButton, toastTexts } from "./ui.testkit";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./persist", () => ({ requestPersist: vi.fn(async () => null) }));

/** 기기 볼트의 맥락. 여기서는 변경 알림만 쓴다 */
const device = vi.hoisted(() => ({ ctx: null as object | null }));
vi.mock("./local/boot", () => ({
  get localContext() {
    return device.ctx;
  },
}));

import { DEFAULT_PREFS, setPrefs } from "./prefs";
import { Workspace } from "./Workspace";

/**
 * 저장·대기열·삭제·탭 열기가 Workspace 에서 이어지는 자리. 화면 전체를 그리고 서버(fetch)와 대기열(IndexedDB)만 흉내 낸다.
 * 시간은 가짜 시계로 흘린다
 */
const NOTE = "W/a.md";
const h = (s: string) => `h:${s}`;

/** offline.ts 가 쓰는 만큼만 흉내 낸 IndexedDB */
function memoryDb() {
  const stores: Record<string, Map<string, unknown>> = { docs: new Map(), outbox: new Map(), meta: new Map() };
  const later = <T,>(result: T) => {
    const req = { result, onsuccess: null as null | (() => void) };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  const store = (s: Map<string, unknown>) => ({
    get: (k: string) => later(structuredClone(s.get(k))),
    getAll: () => later(structuredClone([...s.values()])),
    getAllKeys: () => later([...s.keys()]),
    put: (v: unknown, k?: string) => later(void s.set(k ?? (v as { path: string }).path, structuredClone(v))),
    delete: (k: string) => later(void s.delete(k)),
  });
  const db = {
    transaction: () => {
      const t = { oncomplete: null as null | (() => void), objectStore: (name: string) => store(stores[name]) };
      setTimeout(() => t.oncomplete?.());
      return t;
    },
  };
  return { stores, open: () => later(db) };
}

function fakeServer(notes: Map<string, string>) {
  const s = {
    notes,
    hash: (_path: string, text: string) => h(text),
    moves: new Map<string, string>(),
    /** 사람을 기다리는 제안 */
    proposals: [] as object[],
    /** 받은 요청의 경로 */
    asked: [] as string[],
    /** 볼트를 바꾸는 요청(거절한 것도) */
    changes: [] as string[],
    /** 노트(NOTE)에 온 쓰기(거절한 것도) */
    writes: [] as string[],
    /** 이 노트의 쓰기를 거절할 상태 코드 */
    refuse: (_path: string): number | null => null,
    /** 답하기 전에 기다리거나(붙잡기) 실패시킨다 */
    before: null as null | ((method: string, path: string, body: { path?: string; paths?: string[] }) => void | Promise<void>),
    async handle(url: string, init?: RequestInit): Promise<Response> {
      const { pathname, searchParams } = new URL(url, "http://x");
      s.asked.push(pathname);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
      if (init?.method && init.method !== "GET" && pathname !== "/api/v1/orgs/default/files/states")
        s.changes.push(`${init.method} ${pathname} ${body?.path ?? body?.from}`);
      await s.before?.(init?.method ?? "GET", pathname, { path: searchParams.get("path") ?? undefined, ...body });
      if (pathname === "/api/v1/orgs/default/nodes/delete") {
        const now = [...notes].filter(([p]) => p === `${body.path}.md` || p.startsWith(`${body.path}/`));
        const given = new Map(body.files.map((f: { path: string; baseHash: string }) => [f.path, f.baseHash]));
        if (given.size !== now.length || now.some(([p, c]) => given.get(p) !== s.hash(p, c))) return json({ error: "conflict" }, 409);
        for (const [p] of now) notes.delete(p);
        return json({ deleted: now.map(([p]) => p) });
      }
      if (pathname === "/api/v1/orgs/default/files/batch") {
        for (const o of body.operations) notes.set(o.path, o.content);
        return json({ files: [] });
      }
      if (pathname === "/api/v1/orgs/default/shares") return json({ data: [], nextCursor: null });
      if (pathname === "/api/v1/orgs/default/proposals") return json({ data: s.proposals, nextCursor: null });
      if (pathname.startsWith("/api/v1/orgs/default/proposals/p"))
        return json({ ...s.proposals.find((p) => pathname.endsWith((p as { id: string }).id)), preview: [], seen: [] });
      if (pathname === "/api/v1/orgs/default/nodes/tree") {
        const dir = (path: string): object => {
          const names = new Set([...notes.keys()].filter((p) => p.startsWith(`${path}/`)).map((p) => p.slice(path.length + 1).split("/")[0]));
          const children = [...names].map((name) => {
            const p = `${path}/${name}`;
            return notes.has(p) ? { name, path: p, type: "file" } : dir(p);
          });
          return { name: path.split("/").pop(), path, type: "dir", children };
        };
        return json({ data: [...new Set([...notes.keys()].filter((p) => p.includes("/")).map((p) => p.split("/")[0]))].map(dir) });
      }
      if (pathname === "/api/v1/orgs/default/documents/properties") return json({ data: [], nextCursor: null });
      if (pathname === "/api/v1/orgs/default/revisions")
        return json({ data: [{ rev: "old", author: "나", email: "", date: "2026-01-01T00:00:00Z", message: "옛 버전" }] });
      if (pathname === "/api/v1/orgs/default/revisions/content") return json({ content: "옛 글\n" });
      if (pathname === "/api/v1/orgs/default/files/raw")
        return notes.has(searchParams.get("path")!) ? new Response(notes.get(searchParams.get("path")!)) : json({}, 404);
      if (pathname === "/api/restore-files") return json({});
      if (pathname === "/api/v1/orgs/default/files/content" && (init?.method ?? "GET") === "GET") {
        const path = searchParams.get("path")!;
        const content = notes.get(path);
        return content === undefined ? json({ error: "not_found", code: "doc_missing" }, 404) : json({ path, content, hash: h(content) });
      }
      if (pathname === "/api/v1/orgs/default/files/content" && init?.method === "PUT") {
        const { path, content, baseHash } = body;
        const status = s.refuse(path);
        if (status) return json({ error: "refused", message: "refused" }, status);
        if (path === NOTE) s.writes.push(content);
        const cur = notes.get(path) ?? null;
        if ((cur === null ? null : h(cur)) !== baseHash) return json({ error: "conflict", currentHash: cur === null ? undefined : h(cur) }, 409);
        notes.set(path, content);
        return json({ path, hash: h(content) });
      }
      if (pathname === "/api/v1/orgs/default/files/states")
        return json({
          data: body.paths.map((path: string) => ({
            path,
            hash: notes.has(path) ? s.hash(path, notes.get(path)!) : null,
            ...(!notes.has(path) && s.moves.has(path) ? { movedTo: s.moves.get(path) } : {}),
          })),
        });
      return json({});
    },
  };
  return s;
}

let server: ReturnType<typeof fakeServer>;
/** offline.ts 는 한 번 연 DB 를 쥐고 있다 */
const db = memoryDb();
/** 서버의 변경 알림(/api/events) */
let announce: (type: string, data: unknown) => void;
let root: Root;
let box: HTMLElement;
const proto = Range.prototype as { getClientRects?: () => unknown };
const original = proto.getClientRects;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const view = () => EditorView.findFromDOM(box.querySelector<HTMLElement>(".cm-editor")!)!;
const type = (text: string) => act(async () => view().dispatch({ changes: { from: view().state.doc.length, insert: text } }));

let restoreFocus: () => void;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  proto.getClientRects = () => [];
  // 공통 설정 파일이 없으면 앱이 처음 열릴 때 만든다(ensureVaultSettings). 그 쓰기가 노트의 쓰기에 섞이지 않게 처음부터 둔다
  server = fakeServer(
    new Map([
      [NOTE, "본문\n"],
      ["keyring-settings.md", "---\nvault:\n  language: en\n---\n"],
    ]),
  );
  for (const store of Object.values(db.stores)) store.clear();
  // 앞 시험의 탭이 되살아나지 않게
  localStorage.clear();
  sessionStorage.clear();
  // jsdom 에 없다
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.stubGlobal(
    "EventSource",
    class {
      addEventListener(type: string, fn: (e: { data: string }) => void) {
        const before = announce;
        announce = (t, d) => (t === type ? fn({ data: JSON.stringify(d) }) : before(t, d));
      }
      close() {}
    },
  );
  announce = () => undefined;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("indexedDB", { open: db.open });
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    Promise.race([
      server.handle(url, init),
      new Promise<never>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    ]),
  );
  location.hash = `#/${encodeURIComponent(NOTE)}`;
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  restoreFocus = blockFocusOutside();
});
afterEach(async () => {
  restoreFocus();
  await act(async () => clearToasts());
  await act(async () => root.unmount());
  box.remove();
  proto.getClientRects = original;
  // 공통 설정은 0.7초 뒤에 파일에 쓴다. 진짜 시계로 예약하면 다음 시험의 서버에 쓰므로, 가짜 시계에서 되돌리고 예약을 버린다
  setPrefs(DEFAULT_PREFS);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "locks");
  device.ctx = null;
});

let revs = 0;
/** 다른 곳에서 바꾸고, 이 창이 그 알림을 듣는다 */
const elsewhere = async (path: string, content: string) => {
  server.notes.set(path, content);
  await act(async () => announce("change", { revs: [`r${++revs}`], paths: [path] }));
  await pass(1000);
};
const start = async () => {
  await act(async () =>
    root.render(
      <>
        <Workspace onLogout={() => undefined} />
        <Toasts />
      </>,
    ),
  );
  await pass(300);
};
const row = (name: string) => box.querySelector<HTMLElement>(`.tree [data-key="W/${name}"]`)!;
/** 주소로 NOTE 를 열지 않고 시작한다 */
const startClosed = async () => {
  location.hash = "";
  await start();
  expect(box.querySelector(".cm-editor")).toBeNull();
};
const openNote = async (name = "a") => {
  await act(async () => row(name).click());
  await pass(500);
};
const tabs = () => [...box.querySelectorAll<HTMLElement>('.tab[role="tab"]')].map((e) => e.dataset.tip + (e.classList.contains("on") ? "*" : ""));
const told = toastTexts;
const files = () => [...server.notes.keys()].filter((p) => p.startsWith("W/")).sort();
const CHANGED = "The note or its children changed in the meantime. Try again.";

describe("노드 삭제(Workspace.tsx)", () => {
  const meeting = (day: string, what: string) => `# 회의\n\n## 안건\n\n- ${what}\n\n## 결정\n\n- ${day}까지 정리해서 공유한다\n`;
  const [MINE, OTHER] = [meeting("1일", "배포 일정"), meeting("8일", "예산")];
  const ok = askOk;
  /** open: 메뉴가 떠 있는 동안 할 일 */
  const ask = async (open?: () => void) => {
    await act(async () => void row("a").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await pass(50);
    open?.();
    const item = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent!.startsWith("Delete"))!;
    await act(async () => item.click());
    await pass(300);
  };
  const confirm = async () => {
    await act(async () => ok()!.click());
    await pass(1000);
  };
  beforeEach(() => {
    server.notes.set(NOTE, MINE);
    server.notes.set("W/a/b.md", "하위\n");
    server.notes.set("W/c.md", "옆 노트\n");
  });

  it.each([true, false])("묻는 동안 다른 노트가 그 자리에 오면 지우지 않고 알린다(열린 노트: %s). 알림을 들었어도 같다", async (opened) => {
    for (const heard of [false, true]) {
      server.notes.set(NOTE, MINE);
      if (!heard) await start();
      else await elsewhere(NOTE, MINE);
      if (opened) await openNote();
      await ask();
      if (heard) await elsewhere(NOTE, OTHER);
      else server.notes.set(NOTE, OTHER);
      await confirm();
      expect(server.notes.get(NOTE)).toBe(OTHER);
      expect(server.notes.has("W/a/b.md")).toBe(true);
      expect(told()).toContain(CHANGED);
    }
  });

  /** 상태 물음이 서버에 늦게 닿는다 */
  const slowly = (ms: number) => {
    server.before = async (_, path) => {
      if (path === "/api/v1/orgs/default/files/states") await new Promise((r) => setTimeout(r, ms));
    };
  };
  const heard = (paths: string[]) => act(async () => announce("change", { revs: [`r${++revs}`], paths }));
  const deleteKey = async () => {
    // 첫 줄(W/a)로 가서 지운다
    for (const key of ["Home", "Delete"])
      await act(
        async () =>
          void row("a")
            .closest(".tree")!
            .dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
      );
    await pass(300);
  };

  it.each([
    ["Delete 키, 그 노트", deleteKey, NOTE],
    ["Delete 키, 하위", deleteKey, "W/a/b.md"],
    ["메뉴, 하위", () => ask(), "W/a/b.md"],
  ])("누른 뒤 물음이 서버에 닿기 전에 닫힌 노트가 바뀌면 지우지 않고 알린다. 다시 하면 된다(%s)", async (_, press, path) => {
    await startClosed();
    slowly(1000);
    await press();
    server.notes.set(path, OTHER);
    await heard([path]);
    await pass(5000);
    await confirm();
    expect(server.notes.get(path)).toBe(OTHER);
    expect(told()).toContain(CHANGED);
    await press();
    await pass(5000);
    await confirm();
    expect(files()).toEqual(["W/c.md"]);
  });

  it("메뉴를 열 때 안 노트가 아니면, 물음이 늦어도 지우지 않는다(알림이 끊긴 창)", async () => {
    await startClosed();
    await ask(() => {
      slowly(4000);
      server.notes.set(NOTE, OTHER);
    });
    await pass(9000);
    await confirm();
    expect(server.notes.get(NOTE)).toBe(OTHER);
    expect(told()).toContain(CHANGED);
  });

  it("기기 볼트: 동기화나 다른 편집기가 바꿨다는 알림도 본다", async () => {
    let changed: (paths: string[], source: string) => void = () => undefined;
    device.ctx = {
      vault: { onChange: (f: typeof changed) => ((changed = f), () => undefined) },
      sync: { get: () => null, subscribe: () => () => undefined },
    };
    await startClosed();
    slowly(1000);
    await ask();
    server.notes.set("W/a/b.md", OTHER);
    await act(async () => changed(["W/a/b.md"], "sync"));
    await pass(5000);
    await confirm();
    expect(server.notes.get("W/a/b.md")).toBe(OTHER);
    expect(told()).toContain(CHANGED);
  });

  it("알림을 다시 이었을 뿐 바뀐 것이 없으면 지운다", async () => {
    await startClosed();
    await ask();
    await act(async () => announce("hello", { rev: "r0" }));
    await confirm();
    expect(files()).toEqual(["W/c.md"]);
  });

  it("지울 글을 읽는 사이에 늦은 알림이 와도 지우지 않는다", async () => {
    await startClosed();
    slowly(1000);
    await ask();
    server.notes.set("W/a/b.md", OTHER);
    await pass(5000);
    server.before = async (method, path, body) => {
      if (method === "GET" && path === "/api/v1/orgs/default/files/content" && body.path === "W/a/b.md")
        announce("change", { revs: ["late"], paths: ["W/a/b.md"] });
    };
    await confirm();
    expect(server.notes.get("W/a/b.md")).toBe(OTHER);
    expect(told()).toContain(CHANGED);
  });

  it("메뉴의 물음이 목록보다 늦게 답해도 기다렸다가 지운다", async () => {
    await startClosed();
    // 메뉴는 노트 하나만 묻는다
    server.before = async (_, path, body) => {
      if (path === "/api/v1/orgs/default/files/states" && body.paths!.length === 1) await new Promise((r) => setTimeout(r, 8000));
    };
    await ask();
    await pass(4000);
    await confirm();
    expect(files()).toHaveLength(3);
    await pass(8000);
    expect(files()).toEqual(["W/c.md"]);
    expect(told()).not.toContain(CHANGED);
  });

  it("노트 메뉴를 띄운 사이 바뀐 노트도 지우지 않는다. 화면은 이미 새 글이어도 같다", async () => {
    await start();
    await openNote();
    await act(async () => box.querySelector<HTMLElement>('[aria-label="Note menu"]')!.click());
    await pass(300);
    await elsewhere(NOTE, OTHER);
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent!.startsWith("Delete"))!.click());
    await pass(300);
    await confirm();
    expect(server.notes.get(NOTE)).toBe(OTHER);
    expect(told()).toContain(CHANGED);
  });

  it("이 창의 저장이 낸 알림이나 밖의 노트의 알림이 남의 변경과 섞여 와도 지운다", async () => {
    await start();
    await openNote();
    await type("친 글");
    await ask();
    await heard([NOTE, "W/c.md"]);
    await pass(300);
    await confirm();
    expect(files()).toEqual(["W/c.md"]);
  });

  it("확인한 뒤에 바뀐 첨부는 지우지 않는다. 다시 하면 된다", async () => {
    server.notes.set("W/a/그림.png", "그림");
    vi.stubGlobal("crypto", { ...crypto, randomUUID: () => "u", subtle: { digest: async (_: string, d: Uint8Array) => new Uint8Array(d).buffer } });
    const hex = (s: string) => [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, "0")).join("");
    server.hash = (path, text) => (path.endsWith(".png") ? hex(text) : h(text));
    await startClosed();
    await ask();
    server.notes.set("W/a/그림.png", "남의 그림");
    await confirm();
    expect(server.notes.get("W/a/그림.png")).toBe("남의 그림");
    expect(server.changes.filter((c) => c.includes("/api/v1/orgs/default/nodes/delete"))).toEqual([]);
    expect(told()).toContain(CHANGED);
    // 앞선 변경의 알림이 늦게 와도 알린 다음이면 된다
    await ask();
    await heard(["W/a/그림.png"]);
    await confirm();
    expect(files()).toEqual(["W/c.md"]);
  });

  describe("과거 버전을 보는 동안 다른 곳에서 바뀐 노트", () => {
    beforeEach(async () => {
      setPrefs({ ...DEFAULT_PREFS, rightOpen: true, rightTab: "history" });
      await start();
      await openNote();
      await act(async () => box.querySelector<HTMLElement>(".history-list button")!.click());
      await pass(500);
      await elsewhere(NOTE, OTHER);
      expect(box.textContent).toContain("옛 글");
    });

    it.each([false, true])("삭제는 한 번 알린 다음에는 된다(확인한 뒤에 또 바뀜: %s)", async (again) => {
      if (again) {
        await ask();
        await confirm();
        await ask();
        server.notes.set(NOTE, meeting("9일", "또 바뀜"));
      } else await ask();
      await confirm();
      expect(server.notes.has(NOTE)).toBe(true);
      expect(told()).toContain(CHANGED);
      await ask();
      await confirm();
      expect(files()).toEqual(["W/c.md"]);
    });

    it("잠그기도 한 번 알린 다음에는 된다", async () => {
      const lock = async () => {
        await act(async () => void row("a").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
        await pass(50);
        await act(async () => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent!.startsWith("Lock"))!.click());
        await pass(500);
      };
      await lock();
      expect(server.notes.get(NOTE)).toBe(OTHER);
      await lock();
      expect(server.notes.get(NOTE)).toContain("locked: true");
    });
  });

  it.each([
    ["저장 안 한 글", false],
    ["충돌", true],
  ])("되돌린 노트는 %s 이 있는 탭을 갈아 끼우지 않고 새 탭으로 연다", async (_, clash) => {
    setPrefs({ ...DEFAULT_PREFS, autosave: clash });
    await start();
    await openNote("c");
    await ask();
    await confirm();
    if (clash) server.notes.set("W/c.md", "에이전트가 통째로 바꿈\n");
    await act(async () => view().dispatch({ changes: { from: 0, to: 2, insert: "쓰던 글 " } }));
    await pass(4000);
    if (clash) {
      // 쓰던 글을 도로 지워도 충돌은 남는다
      await act(async () => view().dispatch({ changes: { from: 0, to: 5, insert: "옆 " } }));
      await pass(100);
      expect(view().state.doc.toString()).toBe("옆 노트\n");
      expect(conflictBanner(box)).not.toBeNull();
    }
    await act(async () => toastButton("Undo")!.click());
    await pass(1000);
    expect(tabs()).toEqual(["W/c.md", "W/a.md*"]);
  });

  it("묻는 동안 하위가 늘거나 바뀌어도 지우지 않는다", async () => {
    await start();
    await ask();
    server.notes.set("W/a/새.md", "새 하위\n");
    await confirm();
    await ask();
    server.notes.set("W/a/b.md", "고친 하위\n");
    await confirm();
    expect(files()).toEqual(["W/a.md", "W/a/b.md", "W/a/새.md", "W/c.md"]);
  });

  it("지울 것을 확인하지 못했으면 지우지 않는다", async () => {
    await start();
    server.before = (_, path) => {
      if (path === "/api/v1/orgs/default/files/states") throw new TypeError("Failed to fetch");
    };
    await ask();
    server.before = null;
    await confirm();
    expect(files()).toHaveLength(3);
    expect(told()).toEqual(["Could not check which notes would be deleted, so nothing was deleted. Try again."]);
  });

  it("답이 늦으면 창은 바로 뜨고, 온 뒤에야 누를 수 있다", async () => {
    await start();
    // 메뉴가 묻는 것(노트 하나)은 바로 답한다
    server.before = (_, path, body) =>
      path === "/api/v1/orgs/default/files/states" && body.paths!.length > 1 ? new Promise((r) => setTimeout(r, 4000)) : undefined;
    await ask();
    await confirm();
    expect([files().length, !!ok()]).toEqual([3, true]);
    await pass(4000);
    await confirm();
    expect(files()).toEqual(["W/c.md"]);
  });

  it("답이 모두 늦어도 삭제를 누른 때의 것을 쥔다. 창이 뜨기를 기다리는 사이 온 노트를 지우지 않는다", async () => {
    await start();
    server.before = async (_, path) => {
      if (path === "/api/v1/orgs/default/files/states") await new Promise((r) => setTimeout(r, 4000));
    };
    await ask();
    await pass(4200);
    server.notes.set("W/a/b.md", OTHER);
    await pass(8000);
    server.before = null;
    await confirm();
    expect(server.notes.get("W/a/b.md")).toBe(OTHER);
    expect(told()).toContain(CHANGED);
  });

  it("저장을 기다리는 사이 온 노트도 지우지 않는다", async () => {
    await start();
    await openNote("c");
    await openNote();
    server.before = async (method) => {
      if (method === "PUT") await new Promise((r) => setTimeout(r, 3000));
    };
    await act(async () => view().dispatch({ changes: { from: 0, insert: "친 글 " } }));
    await ask();
    server.notes.set("W/a/b.md", "그 자리에 온 글\n");
    await pass(4000);
    await confirm();
    expect(server.notes.get("W/a/b.md")).toBe("그 자리에 온 글\n");
    expect(told()).toContain(CHANGED);
  });

  it("워크스페이스도 지우기를 누른 때의 것만 지운다", async () => {
    server.notes.set("X/a.md", "첫 글\n");
    await start();
    server.before = async (_, path) => {
      if (path === "/api/v1/orgs/default/files/states") await new Promise((r) => setTimeout(r, 2000));
    };
    const remove = async () => {
      await act(async () => {
        location.hash = "#/:settings/workspaces";
        window.dispatchEvent(new Event("hashchange"));
      });
      await pass(500);
      await act(async () => document.querySelector<HTMLElement>('[aria-label="Delete workspace X"]')!.click());
      await pass(2500);
    };
    await remove();
    server.notes.set("X/a.md", "그 자리에 온 글\n");
    await confirm();
    expect(server.notes.get("X/a.md")).toBe("그 자리에 온 글\n");
    expect(told()).toContain(CHANGED);
    await remove();
    await confirm();
    expect(files()).toHaveLength(3);
    expect(server.notes.has("X/a.md")).toBe(false);
  });

  it("메뉴를 띄운 사이나 묻는 사이 옮겨졌으면 지우지 않고 알린다", async () => {
    const go = (from: string, to: string) => {
      for (const [p, c] of server.notes)
        if (p === `${from}.md` || p.startsWith(`${from}/`)) {
          server.notes.delete(p);
          server.notes.set(to + p.slice(from.length), c);
          server.moves.set(p, to + p.slice(from.length));
        }
    };
    await start();
    await ask(() => go("W/a", "W/z"));
    expect(ok()).toBeNull();
    expect(told()).toEqual([CHANGED]);
    go("W/z", "W/a");
    await act(async () => announce("change", { revs: ["back"], paths: ["W/z.md", "W/a.md"] }));
    await pass(9000);
    // 실패는 읽기 전에 사라지지 않는다
    expect(told()).toEqual([CHANGED]);
    await act(async () => clearToasts());
    await ask();
    go("W/a", "W/y");
    await confirm();
    expect(files()).toEqual(["W/c.md", "W/y.md", "W/y/b.md"]);
    expect(told()).toEqual([CHANGED]);
  });

  it("치던 글을 저장한 뒤에 묻고, 아무 일이 없으면 지운다. 되돌리기는 모두 되살린다", async () => {
    await start();
    await openNote();
    await type("친 글");
    await ask();
    expect(server.notes.get(NOTE)).toBe(`${MINE}친 글`);
    await confirm();
    expect(files()).toEqual(["W/c.md"]);
    await act(async () => toastButton("Undo")!.click());
    await pass(1000);
    expect(server.notes.get(NOTE)).toBe(`${MINE}친 글`);
    expect(server.notes.get("W/a/b.md")).toBe("하위\n");
  });

  it("묻는 동안 이 창이 저장한 것은 따라간다", async () => {
    await start();
    await openNote();
    await ask();
    await type("묻는 동안 들어온 글");
    await pass(5000);
    expect(server.notes.get(NOTE)).toContain("묻는 동안 들어온 글");
    await confirm();
    expect(files()).toEqual(["W/c.md"]);
  });
});

describe("아이콘과 폴더로 쓰기(Workspace.tsx)", () => {
  const press = (el: HTMLElement) => act(async () => el.click());
  const openMenu = async (name = "a") => {
    await act(async () => void row(name).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await pass(300);
  };
  const choose = (label: string) => press([...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent!.startsWith(label))!);
  /** between: 메뉴나 고르는 창이 떠 있는 동안 할 일 */
  const asFolder = async (name = "a", between?: () => unknown) => {
    await openMenu(name);
    await between?.();
    await choose("Use as folder");
    await pass(500);
  };
  const asIcon = async (name = "a", between?: () => unknown) => {
    await openMenu(name);
    await choose("Change icon");
    // 고르는 창은 처음 열 때 받는다
    await act(() => vi.dynamicImportSettled());
    await pass(0);
    await between?.();
    await press(
      [...document.querySelectorAll<HTMLElement>(".icon-picker button[aria-label]:not([data-tip])")].find((b) =>
        /\p{Extended_Pictographic}/u.test(b.textContent!),
      )!,
    );
    await pass(500);
  };
  const BOTH = [
    ["아이콘", asIcon, /^icon: ./m],
    ["폴더로 쓰기", asFolder, /^folder: true$/m],
  ] as const;
  const draft = () => view().state.doc.toString();
  const trees = () => server.asked.filter((p) => p === "/api/v1/orgs/default/nodes/tree").length;
  const noAutosave = () => setPrefs({ ...DEFAULT_PREFS, autosave: false });

  it.each(BOTH)("보고 있는 노트의 %s 는 실행 취소에 하나로 남는다. 앞서 친 글은 그대로다", async (_, pick, field) => {
    await start();
    await openNote();
    await type("앞서 친 글");
    await pass(5000);
    const before = trees();
    await pick();
    await pass(5000);
    expect(server.notes.get(NOTE)).toMatch(field);
    expect(trees()).toBeGreaterThan(before);
    await act(async () => void undo(view()));
    await pass(5000);
    expect(draft()).toBe("본문\n앞서 친 글");
    expect(server.notes.get(NOTE)).toBe("본문\n앞서 친 글");
    expect(told()).toEqual([]);
  });

  it.each(BOTH)("저장 안 한 글이 있는 노트의 자리에 다른 노트가 와도 %s 는 그 노트에 적지 않고 보고 있는 초안에 적는다", async (_, pick, field) => {
    noAutosave();
    await start();
    await openNote();
    await type("쓰던 글");
    await elsewhere(NOTE, "다른 노트\n");
    await pick();
    expect(server.notes.get(NOTE)).toBe("다른 노트\n");
    expect(draft()).toMatch(field);
    expect(draft()).toContain("본문\n쓰던 글");
  });

  it.each(BOTH)("앞머리가 깨져 있으면 %s 를 어디에도 적지 않고 알린다", async (_, pick) => {
    noAutosave();
    server.notes.set(NOTE, "---\ntags: [a]\n---\n본문\n");
    await start();
    await openNote();
    const broken = "---\ntags: [깨짐\n---\n본문\n";
    await act(async () => view().dispatch({ changes: { from: 0, to: draft().length, insert: broken } }));
    await pick();
    expect([draft(), server.writes]).toEqual([broken, []]);
    expect(told()).toHaveLength(1);
  });

  it.each(BOTH)("저장 안 한 글이 없으면, 메뉴를 연 사이 그 자리에 온 노트에는 %s 를 적지 않고 알린다. 다시 하면 된다", async (_, pick, field) => {
    const other = (who: string) => `# 회의\n\n- 안건\n- 결정\n- 할 일\n\n${who}\n`;
    server.notes.set(NOTE, other("민수"));
    await start();
    await openNote();
    await pick("a", () => elsewhere(NOTE, other("영희")));
    await pass(5000);
    expect([draft(), server.notes.get(NOTE)]).toEqual([other("영희"), other("영희")]);
    expect(told()).toEqual(["The note changed in the meantime. Try again."]);
    await pick();
    await pass(5000);
    expect(server.notes.get(NOTE)).toMatch(field);
  });

  it.each(BOTH)("고르는 사이 친 글을 이 창이 저장했어도 %s 를 적는다", async (_, pick, field) => {
    await start();
    await openNote();
    await type("친 글");
    await pick("a", () => pass(5000));
    await pass(5000);
    expect(server.notes.get(NOTE)).toMatch(field);
    expect(server.notes.get(NOTE)).toContain("본문\n친 글");
    expect(told()).toEqual([]);
  });

  it("서버가 답하지 않아도 트리 메뉴의 아이콘 고르는 창은 바로 뜬다", async () => {
    await start();
    await openNote();
    server.before = (_, path) => (path === "/api/v1/orgs/default/files/states" ? new Promise(() => undefined) : undefined);
    await openMenu();
    await choose("Change icon");
    await act(() => vi.dynamicImportSettled());
    await pass(0);
    expect(document.querySelector(".icon-picker")).not.toBeNull();
  });

  it("서버가 답하지 않아도 3초 뒤에는 초안에 적는다. 기다리는 사이 친 글을 덮지 않는다", async () => {
    noAutosave();
    await start();
    await openNote();
    await asIcon("a", () => (server.before = () => new Promise(() => undefined)));
    await type("그사이 친 글");
    await pass(2000);
    expect(draft()).toBe("본문\n그사이 친 글");
    await pass(600);
    expect(draft()).toMatch(/^---\nicon: .+\n---\n본문\n그사이 친 글$/);
    expect(told()).toEqual([]);
  });

  it.each(BOTH)("답을 기다리는 사이 화면이 그 자리에 온 노트로 바뀌었으면, 거기에 글을 쳤어도 %s 를 적지 않고 알린다", async (_, pick) => {
    noAutosave();
    await start();
    await openNote();
    // 묻기는 늦고 읽기는 된다. 화면은 온 노트로 바뀌는데 고른 일은 제한(ASK_MS)까지 기다린다
    await pick("a", () => {
      server.before = (_, path) => (path === "/api/v1/orgs/default/files/states" ? new Promise((r) => setTimeout(r, 2000)) : undefined);
      return elsewhere(NOTE, "전혀 다른 노트\n");
    });
    await pass(1800);
    expect(draft()).toBe("전혀 다른 노트\n");
    await type("여기 친 글");
    await pass(1500);
    expect(draft()).toBe("전혀 다른 노트\n여기 친 글");
    expect(server.notes.get(NOTE)).toBe("전혀 다른 노트\n");
    expect(told()).toEqual(["The note changed in the meantime. Try again."]);
  });

  it.each(BOTH)("고르는 사이 남의 변경과 합쳐졌어도, 저장 안 한 글이 있으면 %s 를 초안에 적는다", async (_, pick, field) => {
    const text = (third: string, end = "") =>
      ["산에 오르며 본 나무", "장부에 적은 지출", third, "강가에서 주운 돌", "부엌에서 끓인 국물", "창가에 둔 화분"].join("\n\n") + end;
    server.notes.set(NOTE, text("어제 읽은 책"));
    await start();
    await openNote();
    await pick("a", async () => {
      server.notes.set(NOTE, text("오늘 읽은 책"));
      await type(" 친 글");
      await pass(5000);
      expect(server.notes.get(NOTE)).toBe(text("오늘 읽은 책", " 친 글"));
      await type(" 더");
    });
    await pass(5000);
    expect(server.notes.get(NOTE)).toMatch(field);
    expect(server.notes.get(NOTE)).toContain(text("오늘 읽은 책", " 친 글 더"));
  });

  it.each(BOTH)("메뉴를 연 뒤에 열린 노트에도 %s 를 적는다", async (_, pick, field) => {
    await startClosed();
    await pick("a", async () => {
      location.hash = `#/${encodeURIComponent(NOTE)}`;
      await act(async () => void window.dispatchEvent(new Event("hashchange")));
      await pass(500);
      expect(draft()).toBe("본문\n");
    });
    await pass(5000);
    expect(server.notes.get(NOTE)).toMatch(field);
    expect(draft()).toMatch(field);
    expect(told()).toEqual([]);
  });

  it.each(BOTH)("노트 없는 노드를 보고 있으면 %s 로 노트가 생긴다", async (_, pick, field) => {
    server.notes.set("W/f/하위.md", "하위\n");
    await start();
    await openNote("f");
    expect(tabs()).toContain("W/f.md*");
    await pick("f");
    await pass(5000);
    expect(server.notes.get("W/f.md")).toMatch(field);
    expect(told()).toEqual([]);
  });

  describe("답을 기다리는 사이", () => {
    const slow = (ms: number) => () => {
      server.before = (_, path) => (path === "/api/v1/orgs/default/files/states" ? new Promise((r) => setTimeout(r, ms)) : undefined);
    };
    beforeEach(async () => {
      server.notes.set("W/b.md", "나\n");
      await start();
      await openNote();
    });

    it.each(BOTH)("다른 노트로 갔으면 %s 를 그 노트가 아니라 본 노트에 적는다", async (_, pick, field) => {
      await pick("a", slow(1500));
      await openNote("b");
      await pass(9000);
      expect([draft(), server.notes.get("W/b.md")]).toEqual(["나\n", "나\n"]);
      expect(server.notes.get(NOTE)).toMatch(field);
    });

    it("다른 메뉴를 열어도 이 창의 저장을 놓치지 않는다", async () => {
      await asFolder("a", async () => {
        slow(2800)();
        await type("친 글");
      });
      await openMenu("b");
      await pass(5000);
      expect(server.notes.get(NOTE)).toBe("---\nfolder: true\n---\n본문\n친 글");
      expect(told()).toEqual([]);
    });
  });

  it("폴더로 쓰기는 자동 저장을 꺼도 바로 저장되고, 되돌리면 트리도 되돌아간다", async () => {
    noAutosave();
    await start();
    await openNote();
    const before = trees();
    await asFolder();
    expect(server.notes.get(NOTE)).toBe("---\nfolder: true\n---\n본문\n");
    expect(trees()).toBeGreaterThan(before);
    const then = trees();
    await act(async () => void undo(view()));
    await act(async () => void window.dispatchEvent(new Event("keyring:save")));
    await pass(1000);
    expect(server.notes.get(NOTE)).toBe("본문\n");
    expect(trees()).toBeGreaterThan(then);
  });

  it("폴더로 쓰기를 저장하지 못하면 알린다", async () => {
    await start();
    await openNote();
    server.refuse = () => 500;
    await asFolder();
    expect(told().join()).toContain("Could not save");
    expect(draft()).toContain("folder: true");
  });

  describe("다른 탭에 저장 안 한 글이 있는 노트", () => {
    beforeEach(async () => {
      noAutosave();
      server.notes.set("W/b.md", "나\n");
      await start();
      await openNote();
      await type("쓰던 글");
    });
    /** NOTE 의 탭을 두고 b 를 새 탭으로 본다 */
    const leave = async () => {
      await act(async () => void row("b").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true, metaKey: true })));
      await pass(500);
      expect(tabs()).toEqual([NOTE, "W/b.md*"]);
    };

    it.each(BOTH)("%s 는 서버에 적고 쓰던 글에도 적는다", async (_, pick, field) => {
      await leave();
      await pick();
      expect(server.notes.get(NOTE)).toMatch(field);
      expect(server.notes.get(NOTE)).not.toContain("쓰던 글");
      expect(view().state.doc.toString()).toBe("나\n");
      await openNote();
      expect(draft()).toMatch(field);
      expect(draft()).toContain("본문\n쓰던 글");
    });

    it.each(BOTH)("그 자리에 온 다른 노트에는 %s 를 적지 않고 저장하라고 알린다", async (_, pick) => {
      await leave();
      await elsewhere(NOTE, "다른 노트\n");
      await pick();
      expect(server.notes.get(NOTE)).toBe("다른 노트\n");
      expect(told()).toEqual(['The "a" tab has unsaved changes. Save that tab first.']);
      await openNote();
      expect(draft()).toBe("본문\n쓰던 글");
    });

    it.each(BOTH)("충돌했으면 %s 를 적지 않고 저장하라고 알린다", async (_, pick) => {
      await act(async () => view().dispatch({ changes: { from: 0, to: 2, insert: "바꾼" } }));
      server.notes.set(NOTE, "통째로 바꿈\n");
      await act(async () => void window.dispatchEvent(new Event("keyring:save")));
      await pass(1000);
      expect(conflictBanner(box)).not.toBeNull();
      await leave();
      await pick();
      expect(server.notes.get(NOTE)).toBe("통째로 바꿈\n");
      expect(told()).toContain('"a" has unsaved changes. Save it first.');
    });

    it.each(BOTH)("앞머리가 깨져 있으면 %s 를 서버에도 적지 않고 알린다", async (_, pick) => {
      await act(async () => view().dispatch({ changes: { from: 0, insert: "---\ntags: [깨짐\n---\n" } }));
      await leave();
      await pick();
      expect(server.writes).toEqual([]);
      expect(told()).toHaveLength(1);
    });
  });

  it("과거 버전을 보는 중이면 폴더로 쓰기를 서버에 적는다", async () => {
    setPrefs({ ...DEFAULT_PREFS, rightOpen: true, rightTab: "history" });
    await start();
    await openNote();
    await press(box.querySelector<HTMLElement>(".history-list button")!);
    await pass(500);
    expect(box.textContent).toContain("옛 글");
    await asFolder();
    expect(server.notes.get(NOTE)).toContain("folder: true");
    expect(told()).toEqual([]);
    // 화면은 과거 버전을 보는 동안 서버를 따라가지 않는다. 그래도 한 번 알린 다음에는 된다
    await elsewhere(NOTE, "바뀐 글\n");
    await asFolder();
    expect(server.notes.get(NOTE)).toBe("바뀐 글\n");
    await asFolder();
    expect(server.notes.get(NOTE)).toContain("folder: true");
  });

  it("충돌한 노트에는 적지 않고 먼저 정하라고 알린다", async () => {
    await start();
    await openNote();
    server.notes.set(NOTE, "에이전트가 통째로 바꿈\n");
    await act(async () => view().dispatch({ changes: { from: 0, to: 2, insert: "쓰던 글" } }));
    await pass(4000);
    expect(conflictBanner(box)).not.toBeNull();
    await asFolder();
    expect(server.notes.get(NOTE)).toBe("에이전트가 통째로 바꿈\n");
    expect(draft()).toBe("쓰던 글\n");
    expect(told().join()).toContain("Save");
  });

  it("연결이 없으면 보고 있는 노트의 초안에 적고, 이어지면 간다", async () => {
    await start();
    await openNote();
    server.before = () => Promise.reject(new TypeError("Failed to fetch"));
    await asFolder();
    expect(told()).toEqual([]);
    await pass(5000);
    server.before = null;
    await act(async () => void window.dispatchEvent(new Event("online")));
    await pass(5000);
    expect(server.notes.get(NOTE)).toContain("folder: true");
    expect(server.notes.get(NOTE)).toContain("본문\n");
  });
});

describe("충돌(Workspace.tsx)", () => {
  const press = (b: HTMLElement | null | undefined) => act(async () => b!.click());
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const button = (label: string, at: ParentNode = document) => [...at.querySelectorAll("button")].find((b) => b.textContent === label);
  const radio = (label: string) => [...dialog()!.querySelectorAll<HTMLElement>('[role="radio"]')].find((b) => b.textContent === label);
  const draft = () => view().state.doc.toString();
  const clash = async () => {
    await start();
    await act(async () => view().dispatch({ changes: { from: 0, to: 2, insert: "내 글" } }));
    await elsewhere(NOTE, "서버 글\n");
    await pass(4000);
    expect(conflictBanner(box)).not.toBeNull();
  };
  /** 새로 고친 것처럼 화면을 처음부터 다시 띄운다 */
  const reload = async (meanwhile?: () => void) => {
    await act(async () => void window.dispatchEvent(new Event("pagehide")));
    await act(async () => root.unmount());
    meanwhile?.();
    root = createRoot(box);
    await start();
    await pass(1000);
  };

  it("비교해 고른 대로 저장하고 충돌이 풀린다. 되돌리기로 내 글로 갈 수 있다", async () => {
    await clash();
    await press(button("Compare and choose", box));
    await pass(300);
    await press(radio("Both"));
    await press(button("Save what I chose"));
    await pass(300);
    expect(server.notes.get(NOTE)).toBe("서버 글\n내 글\n");
    expect([dialog(), conflictBanner(box), draft()]).toEqual([null, null, "서버 글\n내 글\n"]);
    expect(sessionStorage.length).toBe(0);
    await act(async () => void undo(view()));
    expect(draft()).toBe("내 글\n");
  });

  it("고르는 사이 서버의 글이 또 바뀌면 덮지 않고 새로 보인다", async () => {
    await clash();
    await press(button("Compare and choose", box));
    await pass(300);
    await press(radio("My changes"));
    server.notes.set(NOTE, "또 바뀐 글\n");
    await press(button("Save what I chose"));
    await pass(300);
    expect(server.notes.get(NOTE)).toBe("또 바뀐 글\n");
    expect(dialog()!.textContent).toContain("또 바뀐 글");
    expect(dialog()!.textContent).toContain("nothing was saved");
  });

  it("고르다 닫아도 내 글과 충돌이 그대로다", async () => {
    await clash();
    await press(button("Compare and choose", box));
    await pass(300);
    await press(radio("Server version"));
    await act(async () => void dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await pass(300);
    expect([dialog(), draft(), server.notes.get(NOTE)]).toEqual([null, "내 글\n", "서버 글\n"]);
    expect(conflictBanner(box)).not.toBeNull();
  });

  it("새로 고쳐도 내 글이 충돌한 채로 돌아온다", async () => {
    await clash();
    await reload();
    expect([draft(), server.notes.get(NOTE)]).toEqual(["내 글\n", "서버 글\n"]);
    expect(conflictBanner(box)).not.toBeNull();
  });

  it("새로 고치는 사이 노트가 지워졌어도 내 글이 남는다", async () => {
    await clash();
    await reload(() => server.notes.delete(NOTE));
    expect(draft()).toBe("내 글\n");
    expect(conflictBanner(box)!.textContent).toContain("deleted elsewhere");
    expect(button("Compare and choose", box)).toBeUndefined();
  });

  it("새로 고치는 사이 옮겨졌으면 옮겨진 자리에서 돌아온다", async () => {
    await clash();
    await reload(() => {
      server.notes.delete(NOTE);
      server.notes.set("W/c.md", "서버 글\n");
      server.moves.set(NOTE, "W/c.md");
    });
    expect(tabs()).toEqual(["W/c.md*"]);
    expect(draft()).toBe("내 글\n");
    expect(conflictBanner(box)).not.toBeNull();
  });
});

describe("노트 위의 제안 알림(DocPane.tsx)", () => {
  const proposal = (id: string, path: string) => ({
    id,
    agent: "봇",
    status: "pending",
    message: "",
    createdAt: "2026-01-01T00:00:00Z",
    stale: false,
    files: [{ path, change: "modify", binary: false }],
  });
  const banner = () => [...box.querySelectorAll<HTMLElement>(".doc-head ~ *")].find((e) => /proposed|proposals/.test(e.textContent!));

  it("이 노트를 바꾸려는 제안이 있으면 알리고, 누르면 그 제안부터 연다", async () => {
    server.notes.set("W/b.md", "둘\n");
    server.proposals = [proposal("p2", "W/b.md"), proposal("p1", NOTE)];
    await start();
    expect(banner()!.textContent).toContain("봇 proposed a change to this note");
    await act(async () => banner()!.querySelector("button")!.click());
    await pass(100);
    expect(document.querySelector(".review-list [aria-current]")!.textContent).toContain("a");
  });

  it("여럿이면 수를 적고, 없으면 띠가 없다", async () => {
    server.proposals = [proposal("p2", NOTE), proposal("p1", NOTE)];
    await start();
    expect(banner()!.textContent).toContain("2 proposals change this note");
    server.proposals = [];
    await elsewhere("W/c.md", "새 노트\n");
    await pass(5000);
    expect(banner()).toBeUndefined();
  });
});

describe("홈(Workspace.tsx)", () => {
  const rail = (name: string) => box.querySelector<HTMLElement>(`.rail button[aria-label^="${name}"]`)!;
  const press = (b: HTMLElement | null | undefined) => act(async () => b!.click());

  it("왼쪽 메뉴의 홈을 누르면 저장하고 홈으로 간다. 탭은 그대로다", async () => {
    await start();
    await type("더 씀");
    await press(rail("Home"));
    await pass(500);
    expect(server.notes.get(NOTE)).toBe("본문\n더 씀");
    expect(tabs()).toEqual([NOTE]);
    expect(box.querySelector(".home h1")!.textContent).toContain("W");
    await press([...box.querySelectorAll<HTMLElement>(".home li button")].find((b) => b.textContent!.includes("a")));
    await pass(500);
    expect(tabs()).toEqual([`${NOTE}*`]);
  });

  it("처음 쓰는 사람은 이름을 정하면 첫 노트가 열린다(제목 칸의 포커스는 test-screen/home.test.ts)", async () => {
    server.notes.delete(NOTE);
    await startClosed();
    await press([...box.querySelectorAll("button")].find((b) => b.textContent === "Create and write a note"));
    await pass(1000);
    expect(files()).toEqual([]);
    expect([...server.notes.keys()].sort()).toEqual(["My notes.md", "My notes/Untitled.md", "keyring-settings.md"]);
    expect(tabs()).toEqual(["My notes/Untitled.md*"]);
  });
});

describe("탭 열기(Workspace.tsx)", () => {
  it("노트 목록을 받기 전에 바뀐 주소의 노트도 목록을 받은 뒤 연다", async () => {
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    server.before = (_, path) => (path === "/api/v1/orgs/default/nodes/tree" ? held : undefined);
    location.hash = "";
    await start();
    location.hash = `#/${encodeURIComponent(NOTE)}`;
    await act(async () => void window.dispatchEvent(new HashChangeEvent("hashchange")));
    await pass(300);
    expect(row("a")).toBeNull();
    await act(async () => release());
    await pass(500);
    expect(tabs()).toEqual([`${NOTE}*`]);
    expect(decodeURIComponent(location.hash)).toBe(`#/${NOTE}`);
  });

  it("먼저 누른 노트의 응답이 늦게 와도 나중에 누른 노트를 밀어내지 않는다", async () => {
    for (const n of ["b", "c"]) server.notes.set(`W/${n}.md`, `${n} 의 글\n`);
    await start();
    await openNote();
    server.before = (_, path, body) =>
      path === "/api/v1/orgs/default/files/content" && body.path === "W/b.md" ? new Promise((r) => setTimeout(r, 3000)) : undefined;
    // 주소로 열면 지금 탭을 갈아 끼운다
    const go = async (name: string) => {
      location.hash = `#/${encodeURIComponent(`W/${name}.md`)}`;
      await act(async () => void window.dispatchEvent(new Event("hashchange")));
      await pass(500);
    };
    await go("b");
    await go("c");
    expect(view().state.doc.toString()).toBe("c 의 글\n");
    await pass(5000);
    expect(view().state.doc.toString()).toBe("c 의 글\n");
  });

  describe("탭 둘을 잇달아 누르면", () => {
    /** 노트마다 읽기가 늦어지는 시간. 없으면 바로 */
    let wait: Record<string, number>;
    const text = () => box.querySelector(".cm-editor") && view().state.doc.toString();
    const go = async (name: string, ms = 0) => {
      location.hash = `#/${encodeURIComponent(`W/${name}.md`)}`;
      await act(async () => void window.dispatchEvent(new Event("hashchange")));
      if (ms) await pass(ms);
    };
    beforeEach(async () => {
      wait = {};
      for (const n of ["b", "c"]) server.notes.set(`W/${n}.md`, `${n} 의 글\n`);
      await start();
      await openNote();
      server.before = async (_, path, body) => {
        const ms = path === "/api/v1/orgs/default/files/content" && wait[body.path!];
        if (ms) await new Promise((r) => setTimeout(r, ms));
      };
    });

    it("먼저 누른 것은 잠깐도 뜨지 않는다", async () => {
      wait = { "W/b.md": 1000, "W/c.md": 3000 };
      await go("b");
      await go("c");
      for (let i = 0; i < 25; i++) {
        await pass(100);
        expect(text()).toBe("본문\n");
      }
      await pass(2000);
      expect([text(), tabs()]).toEqual(["c 의 글\n", ["W/c.md*"]]);
    });

    it("나중 것을 읽지 못하면 보던 것이 남고, 그다음에 누르면 열린다", async () => {
      server.before = async (_, path, body) => {
        if (path !== "/api/v1/orgs/default/files/content") return;
        if (body.path === "W/b.md") await new Promise((r) => setTimeout(r, 1000));
        if (body.path === "W/c.md") throw new TypeError("Failed to fetch");
      };
      await go("b");
      await go("c", 2000);
      expect([text(), tabs()]).toEqual(["본문\n", ["W/a.md*"]]);
      await go("b", 2000);
      expect(text()).toBe("b 의 글\n");
    });

    it("새 탭으로 연 것은 늦게 와도 탭은 생기고, 보던 탭을 밀어내지 않는다", async () => {
      wait = { "W/b.md": 3000 };
      await act(async () => void row("b").dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true })));
      await openNote("c");
      await pass(5000);
      expect(text()).toBe("c 의 글\n");
      expect(tabs()).toEqual(["W/a.md", "W/c.md*", "W/b.md"]);
    });

    it("보던 탭을 다시 눌러도 나중에 누른 것이다", async () => {
      wait = { "W/b.md": 1000 };
      // jsdom 이 스스로 보내는 hashchange 까지 지난 뒤에 누른다
      await go("b", 100);
      await act(async () => row("a").click());
      await pass(3000);
      expect([text(), tabs()]).toEqual(["본문\n", ["W/a.md*"]]);
    });

    it("다른 워크스페이스의 노트를 읽는 사이 여기서 누른 것이 있으면 옮겨 가지 않는다", async () => {
      server.notes.set("X/x.md", "x 의 글\n");
      server.before = async (_, path, body) => {
        if (path === "/api/v1/orgs/default/files/content" && body.path === "X/x.md") await new Promise((r) => setTimeout(r, 1000));
      };
      location.hash = "#/X%2Fx.md";
      await act(async () => void window.dispatchEvent(new Event("hashchange")));
      await go("c", 3000);
      expect([text(), tabs()]).toEqual(["c 의 글\n", ["W/c.md*"]]);
    });
  });

  it("열린 탭이 없을 때 새 탭으로 연 것도 나중에 누른 것의 뒤에 붙는다", async () => {
    for (const n of ["b", "c"]) server.notes.set(`W/${n}.md`, `${n} 의 글\n`);
    await startClosed();
    server.before = (_, path, body) =>
      path === "/api/v1/orgs/default/files/content" && body.path === "W/b.md" ? new Promise((r) => setTimeout(r, 3000)) : undefined;
    await act(async () => void row("b").dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true })));
    await openNote("c");
    await pass(5000);
    expect(tabs()).toEqual(["W/c.md*", "W/b.md"]);
  });

  it("읽는 사이 다른 칸으로 갔으면 포커스도 주소도 거기 둔다. 노트는 누른 칸에 열린다", async () => {
    for (const n of ["b", "c"]) server.notes.set(`W/${n}.md`, `${n} 의 글\n`);
    const pane = (id: string, tab: string) => ({ id, tabs: [tab], active: tab, mode: "split" });
    const root = { dir: "row", sizes: [0.5, 0.5], children: [pane("p1", NOTE), pane("p2", "W/c.md")] };
    localStorage.setItem("keyring:pane-tree", JSON.stringify({ W: { root, focused: "p1" } }));
    await start();
    expect(tabs()).toEqual(["W/a.md*", "W/c.md*"]);
    server.before = (_, path, body) =>
      path === "/api/v1/orgs/default/files/content" && body.path === "W/b.md" ? new Promise((r) => setTimeout(r, 2000)) : undefined;
    await openNote("b");
    const other = [...box.querySelectorAll<HTMLElement>('.tab[role="tab"]')].find((e) => e.dataset.tip === "W/c.md")!;
    await act(async () => other.querySelector<HTMLElement>(".tab-name")!.click());
    await pass(500);
    const here = location.hash;
    await pass(4000);
    expect(tabs()).toEqual(["W/a.md", "W/b.md*", "W/c.md*"]);
    expect([location.hash, JSON.parse(localStorage.getItem("keyring:pane-tree")!).W.focused]).toEqual([here, "p2"]);
    // 「뒤로」 는 보던 c 의 앞으로 간다
    await act(
      async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", code: "ArrowLeft", ctrlKey: true, altKey: true, bubbles: true })),
    );
    await pass(1000);
    expect(location.hash).toBe("#/W%2Fa.md");
  });

  describe("여는 순간 그 자리에 노트가 오면", () => {
    const go = async (name: string) => {
      location.hash = `#/${encodeURIComponent(`W/${name}.md`)}`;
      await act(async () => void window.dispatchEvent(new Event("hashchange")));
      await pass(1000);
    };
    beforeEach(async () => {
      server.notes.set("W/b.md", "b 의 글\n").set("W/b/하위.md", "하위\n");
      await start();
      await openNote();
    });

    it("읽을 때 없었어도 다시 읽어 그 노트로 연다", async () => {
      server.before = (_, path) => {
        if (path === "/api/v1/orgs/default/files/states") server.notes.set("W/b.md", "새로 온 글\n");
      };
      server.notes.delete("W/b.md");
      await go("b");
      expect(view().state.doc.toString()).toBe("새로 온 글\n");
    });

    it("자리가 계속 바뀌면 빈 노트로 열지 않고 알린다. 묻기는 몇 번에서 끝난다", async () => {
      let reads = 0;
      server.before = (method, path, body) => {
        if (path === "/api/v1/orgs/default/files/states") server.notes.set("W/b.md", "왔다 갔다\n");
        if (path === "/api/v1/orgs/default/files/content" && method === "GET" && body.path === "W/b.md") {
          reads++;
          server.notes.delete("W/b.md");
        }
      };
      await openNote("b");
      expect(view().state.doc.toString()).toBe("본문\n");
      expect(told()).toHaveLength(1);
      expect(reads).toBe(5);
    });

    it("정말 없거나 물을 수 없으면 빈 노드로 연다", async () => {
      server.notes.delete("W/b.md");
      await go("b");
      expect([view().state.doc.toString(), tabs()]).toEqual(["", ["W/b.md*"]]);
      await openNote("a");
      server.notes.set("W/c/하위.md", "하위\n");
      await elsewhere("W/c/하위.md", "하위\n");
      server.before = (_, path) => {
        if (path === "/api/v1/orgs/default/files/states") throw new TypeError("Failed to fetch");
      };
      await go("c");
      expect(tabs().at(-1)).toBe("W/c.md*");
    });
  });
});

describe("대기열 보내기(Workspace.tsx)", () => {
  const queued = (id: string, content: string, after: string[] = []) =>
    db.stores.outbox.set(NOTE, { id, after, path: NOTE, content, baseHash: h("본문\n"), baseContent: "본문\n", queuedAt: "2026-01-01T00:00:00Z" });

  it("보내는 동안 다른 창이 얹은 글을 다음 차례(30초)를 기다리지 않고 이어서 보낸다", async () => {
    queued("q1", "본문\n하나\n");
    server.before = (method, path, body) => {
      if (method !== "PUT" || path !== "/api/v1/orgs/default/files/content" || body.path !== NOTE) return;
      server.before = null;
      queued("q2", "본문\n하나\n둘\n", ["q1"]);
    };
    await start();
    await pass(1000);
    expect(server.writes).toEqual(["본문\n하나\n", "본문\n하나\n둘\n"]);
    expect(db.stores.outbox.size).toBe(0);
  });

  it("끝나지 않는 요청은 끊고 대기분을 남긴다. 다음 차례에 보낸다", async () => {
    queued("q1", "본문\n하나\n");
    server.before = (method, path) => (method === "PUT" && path === "/api/v1/orgs/default/files/content" ? new Promise(() => undefined) : undefined);
    await start();
    await pass(25_000);
    expect(db.stores.outbox.size).toBe(1);
    // 서버가 거절한 것이 아니다
    expect(told()).toEqual([]);
    server.before = null;
    await pass(10_000);
    expect(server.notes.get(NOTE)).toBe("본문\n하나\n");
    expect(db.stores.outbox.size).toBe(0);
  });

  const other = (name: string, content = "새 글\n") =>
    db.stores.outbox.set(`W/${name}.md`, {
      id: name,
      after: [],
      path: `W/${name}.md`,
      content,
      baseHash: null,
      baseContent: null,
      queuedAt: "2026-01-01T00:00:00Z",
    });
  /** 답하지 않을 노트 */
  const silent = (names: string[], seen: string[] = []) => {
    server.before = (method, path, body) => {
      if (method !== "PUT" || path !== "/api/v1/orgs/default/files/content") return;
      seen.push(body.path!);
      if (names.includes(body.path!)) return new Promise(() => undefined);
    };
    return seen;
  };

  it("시간이 다 된 대기분은 건너뛰고 뒤의 것을 보낸다. 기다리는 시간은 글의 크기만큼 는다", async () => {
    queued("q1", `본문\n${"가".repeat(100_000)}\n`);
    other("b");
    silent([NOTE]);
    await start();
    // 300KB: 20초 + 30초
    await pass(48_000);
    expect(server.notes.has("W/b.md")).toBe(false);
    await pass(4000);
    expect(server.notes.get("W/b.md")).toBe("새 글\n");
    expect([...db.stores.outbox.keys()]).toEqual([NOTE]);
  });

  it("잇달아 둘이 답이 없으면 멈추고, 다음 차례에는 보내 보지 않은 것부터 보낸다", async () => {
    queued("q1", "본문\n하나\n");
    for (const n of ["b", "c", "d"]) other(n);
    const seen = silent([NOTE, "W/b.md"]);
    await start();
    await pass(29_000);
    expect(seen).toEqual([NOTE, "W/b.md"]);
    await pass(15_000);
    expect(seen).toEqual([NOTE, "W/b.md"]);
    await pass(20_000);
    expect(seen.slice(2, 5)).toEqual(["W/c.md", "W/d.md", NOTE]);
    expect([...db.stores.outbox.keys()]).toEqual([NOTE, "W/b.md"]);
  });

  it.each([
    ["보낸 것", null],
    ["거절된 것", 400],
  ])("답이 없는 것이 둘이어도 사이에 %s이 있으면 서버는 답하는 것이니 멈추지 않는다", async (_, status) => {
    queued("q1", "본문\n하나\n");
    for (const n of ["b", "c", "d"]) other(n);
    silent([NOTE, "W/c.md"]);
    server.refuse = (path) => (path === "W/b.md" ? status : null);
    await start();
    await pass(42_000);
    expect(server.notes.get("W/d.md")).toBe("새 글\n");
  });

  it("답이 없는 것이 셋이면 오래 못 보낸 것부터 차례가 돌아간다", async () => {
    queued("q1", "본문\n하나\n");
    for (const n of ["b", "c"]) other(n);
    const seen = silent([NOTE, "W/b.md", "W/c.md"]);
    await start();
    await pass(170_000);
    expect(seen.slice(0, 6)).toEqual([NOTE, "W/b.md", "W/c.md", NOTE, "W/b.md", "W/c.md"]);
  });

  describe("거절 알림", () => {
    /** b 를 거절하고, a 에는 status 로 답한다 */
    const refuse = (a: number | null) => {
      server.refuse = (path) => (path === "W/b.md" ? 400 : path === NOTE ? a : null);
    };
    const rejected = () => told().filter((m) => m!.startsWith("b:") || m!.includes("b"));
    beforeEach(async () => {
      other("b");
      refuse(null);
      await start();
      await pass(1000);
      expect(rejected()).toHaveLength(1);
    });

    it("앞의 대기분이 멈춰 보내 보지 못한 것의 알림은 남는다", async () => {
      db.stores.outbox.clear();
      queued("q1", "본문\n하나\n");
      other("b");
      refuse(504);
      await pass(31_000);
      expect([...db.stores.outbox.keys()]).toEqual([NOTE, "W/b.md"]);
      expect(rejected()).toHaveLength(1);
    });

    it("보냈으면 알림을 닫는다. 보내는 사이 글이 얹혀 대기열에 남아 있어도 같다", async () => {
      server.refuse = () => null;
      server.before = (method, path, body) => {
        if (method !== "PUT" || path !== "/api/v1/orgs/default/files/content" || body.path !== "W/b.md") return;
        server.before = null;
        db.stores.outbox.set("W/b.md", { ...(db.stores.outbox.get("W/b.md") as object), id: "b2", after: ["b"], content: "새 글\n둘\n" });
        server.refuse = (p) => (p === "W/b.md" && server.notes.has(p) ? 504 : null);
      };
      await pass(31_000);
      expect(server.notes.get("W/b.md")).toBe("새 글\n");
      expect(db.stores.outbox.size).toBe(1);
      expect(rejected()).toEqual([]);
    });
  });

  it("다른 창이 보내는 중이라 건너뛴 대기분은 곧 다시 본다", async () => {
    let busy = true;
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request: (_: string, __: object, run: (lock: object | null) => unknown) => run(busy ? null : {}) },
    });
    queued("q1", "본문\n하나\n");
    await start();
    expect(server.writes).toEqual([]);
    busy = false;
    await pass(6000);
    expect(db.stores.outbox.size).toBe(0);
  });
});

describe("속성 칸과 그 자리에 온 다른 노트(Workspace.tsx)", () => {
  const CAME = "---\nowner: old\n---\nzxcv qwer asdf tyui ghjk\n";
  beforeEach(async () => {
    server.notes.set(NOTE, "---\nowner: old\n---\n앞 노트의 본문은 이렇게 생겼다\n둘째 줄도 있다\n");
    setPrefs({ ...DEFAULT_PREFS, rightOpen: true, rightTab: "props" });
    await start();
    await openNote();
  });

  it("치던 값은 온 노트에 들어가지 않고, 앞 노트의 글과 함께 충돌로 남는다", async () => {
    const field = () => box.querySelector<HTMLInputElement>('.properties input[aria-label="owner"]')!;
    await act(async () => {
      field().focus();
      field().value = "new";
    });
    await elsewhere(NOTE, CAME);
    await pass(3000);
    await act(async () => field().blur());
    await pass(25_000);
    expect(server.notes.get(NOTE)).toBe(CAME);
    expect(view().state.doc.toString()).toBe("---\nowner: new\n---\n앞 노트의 본문은 이렇게 생겼다\n둘째 줄도 있다\n");
    expect(conflictBanner(box)).not.toBeNull();
  });

  it("치다 만 이름은 온 노트로 이어지지 않는다", async () => {
    const name = box.querySelector<HTMLInputElement>(".properties .prop-add input")!;
    await act(async () => {
      name.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "치다 만");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => name.blur());
    await elsewhere(NOTE, CAME);
    expect(view().state.doc.toString()).toContain("zxcv");
    expect(name.isConnected).toBe(false);
  });
});

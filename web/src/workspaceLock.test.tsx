// @vitest-environment jsdom
import { assertUnlocked, lockedBy, setLocked } from "@keyring-notes/core";
import { EditorView } from "@codemirror/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./persist", () => ({ requestPersist: vi.fn(async () => null) }));

import { DEFAULT_PREFS, setPrefs } from "./prefs";
import { Workspace } from "./Workspace";

/**
 * 잠금이 Workspace 의 저장·대기열·트리와 이어지는 자리. 화면 전체를 그리고 서버(fetch)와 대기열(IndexedDB)만 흉내 낸다.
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
    /** 노트(NOTE)에 온 쓰기(거절한 것도) */
    writes: [] as string[],
    /** 트리 요청을 붙잡을 때: 답하는 함수를 여기에 쌓는다 */
    heldTrees: null as null | (() => void)[],
    async handle(url: string, init?: RequestInit): Promise<Response> {
      const { pathname, searchParams } = new URL(url, "http://x");
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
      const locked = [...notes].filter(([p, c]) => setLocked(c, true) === c && p).map(([p]) => p);
      if (pathname === "/api/tree") {
        const tree = [
          {
            name: "W",
            path: "W",
            type: "dir",
            children: [...notes.keys()].map((p) => ({ name: p.slice(2), path: p, type: "file", ...(locked.includes(p) ? { locked: true } : {}) })),
          },
        ];
        if (s.heldTrees) await new Promise<void>((r) => s.heldTrees!.push(r));
        return json({ tree });
      }
      if (pathname === "/api/properties") return json({ properties: [] });
      if (pathname === "/api/file" && (init?.method ?? "GET") === "GET") {
        const path = searchParams.get("path")!;
        const content = notes.get(path);
        return content === undefined ? json({ error: "not_found", code: "doc_missing" }, 404) : json({ path, content, hash: h(content) });
      }
      if (pathname === "/api/file" && init?.method === "PUT") {
        const { path, content, baseHash } = body;
        if (path === NOTE) s.writes.push(content);
        const cur = notes.get(path) ?? null;
        if ((cur === null ? null : h(cur)) !== baseHash) return json({ error: "conflict", currentHash: cur === null ? undefined : h(cur) }, 409);
        try {
          assertUnlocked({ path, text: { original: cur, before: cur, after: content } }, locked, "person");
        } catch {
          return json({ error: "forbidden", code: "locked", params: { path } }, 403);
        }
        notes.set(path, content);
        return json({ path, hash: h(content) });
      }
      if (pathname === "/api/file/state")
        return json({
          files: body.paths.map((path: string) => ({
            path,
            hash: notes.has(path) ? h(notes.get(path)!) : null,
            ...(lockedBy(path, locked) ? { locked: lockedBy(path, locked) } : {}),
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

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  proto.getClientRects = () => [];
  server = fakeServer(new Map([[NOTE, "본문\n"]]));
  for (const store of Object.values(db.stores)) store.clear();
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
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => server.handle(url, init));
  location.hash = `#/${encodeURIComponent(NOTE)}`;
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  proto.getClientRects = original;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setPrefs(DEFAULT_PREFS);
});

let revs = 0;
/** 다른 곳에서 잠그거나 풀었다 */
const lockElsewhere = async (on: boolean) => {
  server.notes.set(NOTE, setLocked(server.notes.get(NOTE)!, on));
  await act(async () => announce("change", { revs: [`r${++revs}`], paths: [NOTE] }));
  await pass(1000);
};
const banner = () => [...box.querySelectorAll("button")].some((b) => b.textContent === "Unlock");
const start = async () => {
  await act(async () => root.render(<Workspace onLogout={() => undefined} />));
  await pass(300);
};
const openNote = async () => {
  await act(async () => [...box.querySelectorAll<HTMLElement>("[data-path], a, [role=treeitem]")].find((e) => e.textContent === "a")!.click());
  await pass(500);
};

describe("잠금과 저장(Workspace.tsx)", () => {
  it("잠긴 노트에 남은 글은 자동 저장이 보내지 않고, 풀리면 이어서 저장한다", async () => {
    await start();
    await openNote();
    await type("쓰던 글");
    await lockElsewhere(true);
    expect(banner()).toBe(true);
    await pass(20_000);
    expect(server.writes).toEqual([]);
    expect(view().state.doc.toString()).toContain("쓰던 글");
    await lockElsewhere(false);
    await pass(3000);
    expect(server.notes.get(NOTE)).toBe("본문\n쓰던 글");
  });

  it("잠겨서 거절된 대기분은 풀리면 다음 차례(30초)를 기다리지 않고 보낸다", async () => {
    server.notes.set(NOTE, setLocked("본문\n", true));
    const base = server.notes.get(NOTE)!;
    db.stores.outbox.set(NOTE, { id: "q1", path: NOTE, content: `${base}대기`, baseHash: h(base), baseContent: base, queuedAt: "2026-01-01T00:00:00Z" });
    await start();
    expect(server.writes).toHaveLength(1);
    expect(db.stores.outbox.size).toBe(1);
    await lockElsewhere(false);
    await pass(2000);
    expect(server.writes.length).toBeGreaterThan(1);
    expect(db.stores.outbox.size).toBe(0);
    expect(server.notes.get(NOTE)).toContain("대기");
  });

  it("늦게 온 옛 트리는 풀린 노트를 다시 잠긴 것으로 보이지 않는다", async () => {
    await start();
    await openNote();
    server.heldTrees = [];
    await lockElsewhere(true);
    await lockElsewhere(false);
    // 목록은 모아서 다시 받는다. 풀린 뒤의 요청까지 나가게 한다
    await pass(10_000);
    const held = server.heldTrees;
    expect(held.length).toBeGreaterThan(1);
    for (const answer of held.reverse()) {
      await act(async () => answer());
      await pass(50);
      expect(banner()).toBe(false);
    }
  });

  it("오른쪽 패널의 속성 칸에 치던 값은 잠긴 뒤에도 초안에 들어가고, 풀리면 저장된다", async () => {
    server.notes.set(NOTE, "---\nowner: old\n---\n본문\n");
    setPrefs({ ...DEFAULT_PREFS, rightOpen: true, rightTab: "props" });
    await start();
    await openNote();
    const field = () => box.querySelector<HTMLInputElement>('.properties input[aria-label="owner"]')!;
    await act(async () => {
      field().focus();
      field().value = "new";
    });
    await lockElsewhere(true);
    // 띠는 먼저 보이고, 칸은 값을 넘긴 뒤에 막힌다
    expect([banner(), field().disabled]).toEqual([true, false]);
    await act(async () => field().blur());
    expect(field().disabled).toBe(true);
    expect(view().state.doc.toString()).toContain("owner: new");
    await pass(20_000);
    expect(server.writes).toEqual([]);
    await lockElsewhere(false);
    await pass(3000);
    expect(server.notes.get(NOTE)).toBe("---\nowner: new\n---\n본문\n");
  });

  it("개요의 링크는 글자를 더하지 않고 요소로 방향을 격리한다", async () => {
    server.notes.set(NOTE, "# 앞 [[W/שלום]] 100 200\n");
    setPrefs({ ...DEFAULT_PREFS, rightOpen: true, rightTab: "outline" });
    await start();
    await openNote();
    const row = box.querySelector(".outline-list li")!;
    expect(row.textContent).toContain("앞 [[W/שלום]] 100 200");
    expect(row.querySelector('bdi[dir="ltr"]')?.textContent).toBe("[[W/שלום]]");
  });
});

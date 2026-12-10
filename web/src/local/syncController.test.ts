import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalVault } from "@keyring-notes/core";
import { SyncController } from "./syncController";

/** 가짜 엔진. 실행마다 끝낼 손잡이를 남기고, 동시에 몇 개가 돌았는지 센다 */
const engine = vi.hoisted(() => {
  const e = {
    pending: [] as (() => void)[],
    calls: 0,
    active: 0,
    maxActive: 0,
    reset() {
      e.pending = [];
      e.calls = 0;
      e.active = 0;
      e.maxActive = 0;
    },
    /** 가장 먼저 시작한 실행을 끝낸다 */
    async finish() {
      e.pending.shift()?.();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
  return e;
});

vi.mock("@keyring-notes/core", async (orig) => ({
  ...(await orig<typeof import("@keyring-notes/core")>()),
  SyncEngine: class {
    state = async () => ({ lastSync: null });
    run = () => {
      engine.calls++;
      engine.active++;
      engine.maxActive = Math.max(engine.maxActive, engine.active);
      return new Promise((resolve) =>
        engine.pending.push(() => {
          engine.active--;
          resolve({ finishedAt: new Date().toISOString() });
        }),
      );
    };
  },
}));

/** addEventListener 를 흉내 내고 dispatch 로 이벤트를 쏠 수 있는 대상 */
function target() {
  const map = new Map<string, Set<() => void>>();
  return {
    addEventListener: vi.fn((type: string, fn: () => void) => void (map.get(type) ?? map.set(type, new Set()).get(type)!).add(fn)),
    removeEventListener: vi.fn((type: string, fn: () => void) => void map.get(type)?.delete(fn)),
    dispatch: (type: string) => map.get(type)?.forEach((fn) => fn()),
  };
}

/** 연결된 기기(자동 동기화 켬)의 localStorage 와, 저장 알림 구독과 동기화 상태만 갖춘 볼트 */
function setup(auto = true) {
  const mem = new Map([["keyring:sync", JSON.stringify({ server: "https://notes.example", token: "t", device: "Mac", auto })]]);
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => mem.set(k, v),
    removeItem: (k: string) => mem.delete(k),
  });
  const win = target();
  const doc = { ...target(), visibilityState: "visible" };
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  const listeners: ((paths: string[], source: string) => void)[] = [];
  const vault = {
    onChange: (fn: (paths: string[], source: string) => void) => (listeners.push(fn), () => undefined),
    snapshot: vi.fn(async () => new Map()),
    store: { readMeta: async () => null },
  } as unknown as LocalVault;
  const fetchFn = vi.fn(async () => new Response("{}", { status: 500 }));
  const save = () => listeners.forEach((l) => l(["a.md"], "local"));
  const hide = () => {
    doc.visibilityState = "hidden";
    doc.dispatch("visibilitychange");
  };
  const show = () => {
    doc.visibilityState = "visible";
    doc.dispatch("visibilitychange");
  };
  return { vault, listeners, fetchFn, win, doc, save, hide, show };
}

function controller(s: ReturnType<typeof setup>, opts?: { passive?: boolean }) {
  const c = new SyncController(s.vault, s.fetchFn as unknown as typeof fetch, opts);
  c.startAuto();
  return c;
}

describe("SyncController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    engine.reset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("보통 창은 저장 알림을 받고 자동 동기화를 건다", () => {
    const s = setup();
    controller(s);
    expect(s.listeners).toHaveLength(1);
    expect(s.win.addEventListener).toHaveBeenCalled();
    expect(s.doc.addEventListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
  });

  it("노트 하나만 띄운 새 창(passive)은 동기화를 돌리지 않는다 — 원래 창 하나가 맡는다", async () => {
    const s = setup();
    const c = controller(s, { passive: true });
    expect(s.listeners).toHaveLength(0);
    expect(s.win.addEventListener).not.toHaveBeenCalled();
    expect(s.doc.addEventListener).not.toHaveBeenCalled();
    expect(await c.run()).toBeNull();
    s.hide();
    s.show();
    s.win.dispatch("focus");
    expect(engine.calls).toBe(0);
    expect(c.get().running).toBe(false);
  });

  it("자동 동기화를 끄면 저장·숨김·돌아옴 어느 것으로도 돌지 않는다", async () => {
    const s = setup(false);
    controller(s);
    expect(s.doc.addEventListener).not.toHaveBeenCalled();
    s.save();
    s.hide();
    s.save();
    s.show();
    s.win.dispatch("focus");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(engine.calls).toBe(0);
  });

  it("보이는 창의 저장은 10초 뒤에 보낸다", async () => {
    const s = setup();
    controller(s);
    s.save();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(engine.calls).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(engine.calls).toBe(1);
  });

  it("숨겨진 뒤에 끝난 저장(숨김 때 비우는 저장)은 10초를 기다리지 않고 바로 보낸다", () => {
    const s = setup();
    controller(s);
    s.hide();
    expect(engine.calls).toBe(0); // 보낼 것이 없으면 숨김만으로는 돌지 않는다
    s.save();
    expect(engine.calls).toBe(1);
  });

  it("숨김 전에 기다리던 10초 동기화는 숨겨질 때 바로 보내고, 10초 뒤 다시 돌지 않는다", async () => {
    const s = setup();
    controller(s);
    s.save();
    await vi.advanceTimersByTimeAsync(3_000);
    s.hide();
    expect(engine.calls).toBe(1);
    await engine.finish();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(engine.calls).toBe(1);
  });

  it("pagehide 때도 기다리던 동기화를 바로 보낸다", () => {
    const s = setup();
    controller(s);
    s.save();
    s.win.dispatch("pagehide");
    expect(engine.calls).toBe(1);
  });

  it("실행은 겹치지 않는다 — 도는 중에 여러 번 부르면 끝난 뒤 한 번만 더 돈다", async () => {
    const s = setup();
    const c = controller(s);
    const first = c.run();
    const a = c.run();
    const b = c.run();
    expect(a).toBe(b);
    expect(engine.calls).toBe(1);
    await engine.finish();
    expect(await first).not.toBeNull();
    expect(engine.calls).toBe(2);
    await engine.finish();
    expect(await a).not.toBeNull();
    expect(engine.calls).toBe(2);
    expect(engine.maxActive).toBe(1);
  });

  it("숨김 때 기다리던 동기화와 비우는 저장이 겹쳐도 한 번에 하나씩, 저장이 빠지지 않게 한 번 더 돈다", async () => {
    const s = setup();
    controller(s);
    s.save();
    s.hide(); // 기다리던 것을 바로 보낸다
    s.save(); // 숨김 때 비운 저장이 뒤이어 끝난다
    s.save();
    expect(engine.calls).toBe(1);
    await engine.finish();
    expect(engine.calls).toBe(2);
    await engine.finish();
    expect(engine.calls).toBe(2);
    expect(engine.maxActive).toBe(1);
  });

  it("다시 보일 때·focus 때는 직전 실행이 끝난 지 15초 안이면 건너뛰고, 넘으면 받는다", async () => {
    const s = setup();
    const c = controller(s);
    void c.run();
    await vi.advanceTimersByTimeAsync(5_000);
    s.show(); // 도는 중
    s.win.dispatch("focus");
    expect(engine.calls).toBe(1);
    await engine.finish();
    await vi.advanceTimersByTimeAsync(14_999);
    s.show();
    s.win.dispatch("focus");
    expect(engine.calls).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    s.show();
    expect(engine.calls).toBe(2);
    await engine.finish();
    await vi.advanceTimersByTimeAsync(15_000);
    s.win.dispatch("focus");
    expect(engine.calls).toBe(3);
  });

  it("처음 돌아올 때는(아직 돈 적이 없으면) 바로 받는다", () => {
    const s = setup();
    controller(s);
    s.show();
    expect(engine.calls).toBe(1);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalVault } from "@keyring-notes/core";
import { REQUEST_TIMEOUT_MS } from "@keyring-notes/core";
import { t } from "../i18n";
import { SyncController } from "./syncController";

/** 가짜 엔진. 실행마다 끝낼 손잡이를 남기고, 동시에 몇 개가 돌았는지 센다 */
const engine = vi.hoisted(() => {
  const e = {
    pending: [] as (() => void)[],
    calls: 0,
    active: 0,
    /** true 면 가짜 대신 진짜 HttpRemote 의 manifest 를 부른다(시간 제한까지 보려고) */
    viaRemote: false,
    maxActive: 0,
    reset() {
      e.pending = [];
      e.calls = 0;
      e.active = 0;
      e.viaRemote = false;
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
    constructor(
      _vault: unknown,
      private remote: { manifest(): Promise<unknown> },
    ) {}
    state = async () => ({ lastSync: null });
    run = () => {
      engine.calls++;
      if (engine.viaRemote) return this.remote.manifest().then(() => ({ finishedAt: new Date().toISOString() }));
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
  it("자동 동기화를 끄면 숨김·다시 보임·focus 리스너를 떼어 돌지 않는다", async () => {
    const s = setup();
    const c = controller(s);
    c.setAuto(false);
    s.hide();
    s.show();
    s.win.dispatch("focus");
    s.win.dispatch("online");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(engine.calls).toBe(0);
  });

  it("저장 뒤 10초 안에 자동을 끄면 기다리던 동기화도 돌지 않는다", async () => {
    const s = setup();
    const c = controller(s);
    s.save();
    await vi.advanceTimersByTimeAsync(5_000);
    c.setAuto(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(engine.calls).toBe(0);
  });

  it("10초 뒤 동기화가 이미 돈 뒤에 숨기면 다시 돌지 않는다", async () => {
    const s = setup();
    controller(s);
    s.save();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(engine.calls).toBe(1);
    await engine.finish();
    s.hide();
    expect(engine.calls).toBe(1);
  });

  it("줄 서 있던 실행이 도는 중에 또 부르면 다시 줄 선다 — 그 사이의 저장이 빠지지 않는다", async () => {
    const s = setup();
    const c = controller(s);
    void c.run();
    void c.run(); // 줄 선다
    await engine.finish(); // 줄 선 것이 돌기 시작한다
    expect(engine.calls).toBe(2);
    const later = c.run(); // 그 실행 중에 또
    await engine.finish();
    expect(engine.calls).toBe(3);
    await engine.finish();
    expect(await later).not.toBeNull();
    expect(engine.maxActive).toBe(1);
  });

  it("앞 실행이 실패(reject)로 끝나도 줄 선 실행은 돌고, 그 뒤 줄도 다시 선다", async () => {
    const s = setup();
    const c = controller(s);
    let boom = true;
    c.subscribe((st) => {
      if (st.running && boom) {
        boom = false;
        throw new Error("구독자 오류");
      }
    });
    const first = c.run();
    const second = c.run();
    await expect(first).rejects.toThrow("구독자 오류");
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.calls).toBe(1);
    await engine.finish();
    expect(await second).not.toBeNull();
    // 낡은 실패가 남아 있지 않다 — 도는 중에 부르면 새로 줄 선다
    void c.run();
    const third = c.run();
    await engine.finish();
    await engine.finish();
    expect(await third).not.toBeNull();
    expect(engine.calls).toBe(3);
  });

  it("끝나지 않는 요청은 시간 제한으로 오류가 되어 풀리고, 돌아오면 다시 돈다", async () => {
    const s = setup();
    engine.viaRemote = true;
    // tauri-plugin-http 처럼 signal 로 끊으면 글자로 거절하는 요청
    const fetchFn = vi.fn(
      (_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject("Request cancelled"))),
    );
    const c = new SyncController(s.vault, fetchFn as unknown as typeof fetch);
    c.startAuto();
    s.save();
    s.hide(); // 숨길 때 바로 보낸다 — 그 요청이 끝나지 않는다
    expect(engine.calls).toBe(1);
    expect(c.get().running).toBe(true);
    s.show();
    expect(engine.calls).toBe(1); // 도는 중이라 건너뛴다
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    expect(c.get().running).toBe(false);
    expect(t("error.sync_timeout")).not.toBe("error.sync_timeout");
    expect(c.get().lastError).toBe(t("error.sync_timeout"));
    await vi.advanceTimersByTimeAsync(15_000);
    s.show();
    expect(engine.calls).toBe(2);
  });
});

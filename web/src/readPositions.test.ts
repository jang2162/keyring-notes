// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReadPositions, vaultKey } from "./readPositions";

const KEY = "k";

function memory() {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

let storage: ReturnType<typeof memory>;
const reopen = (solo = false) => new ReadPositions(storage, KEY, solo);
const stored = () => JSON.parse(storage.data.get(KEY)!) as { notes: Record<string, unknown>; panes: Record<string, unknown> };

beforeEach(() => {
  vi.useFakeTimers();
  storage = memory();
});
afterEach(() => void vi.useRealTimers());

describe("읽던 자리", () => {
  it("다시 띄워도 남고, 저장은 스크롤이 이어지는 동안 모아서 한다", () => {
    const a = reopen();
    a.set("p1", "W/a.md", { line: 10, ratio: 0.25 });
    expect(storage.data.size).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(reopen().get("p1", "W/a.md")).toEqual({ line: 10, ratio: 0.25 });
    expect(reopen().get("p1", "W/b.md")).toBeNull();
  });

  it("같은 노트라도 칸마다 자리가 따로고, 새 칸은 마지막 자리에서 시작한다", () => {
    const a = reopen();
    a.set("p1", "W/a.md", { line: 10, ratio: 0 });
    a.set("p2", "W/a.md", { line: 90, ratio: 0 });
    a.flush();
    const b = reopen();
    expect(b.get("p1", "W/a.md")?.line).toBe(10);
    expect(b.get("p2", "W/a.md")?.line).toBe(90);
    expect(b.get("p3", "W/a.md")?.line).toBe(90);
  });

  it("칸에서 탭을 닫으면 그 칸의 자리만 치운다", () => {
    const a = reopen();
    a.set("p1", "W/a.md", { line: 10, ratio: 0 });
    a.set("p2", "W/a.md", { line: 90, ratio: 0 });
    a.retainPanes((pane) => pane === "p2");
    expect(a.get("p1", "W/a.md")?.line).toBe(90);
    a.flush();
    expect(Object.keys(stored().panes)).toEqual(["p2"]);
  });

  it("최근에 읽은 300개만 남긴다", () => {
    const a = reopen();
    for (let i = 0; i < 300; i++) a.set("p1", `W/${i}.md`, { line: 5, ratio: 0 });
    a.flush();
    a.set("p1", "W/0.md", { line: 6, ratio: 0 });
    a.set("p1", "W/새것.md", { line: 7, ratio: 0 });
    a.flush();
    const { notes } = stored();
    expect(Object.keys(notes)).toHaveLength(300);
    expect(notes["W/0.md"]).toEqual([6, 0]);
    expect(notes["W/1.md"]).toBeUndefined();
  });

  it("이름을 바꾸면 따라가고, 지우면 지운다", () => {
    const a = reopen();
    a.set("p1", "W/a.md", { line: 10, ratio: 0 });
    a.flush();
    a.move("W/a.md", "V/b.md");
    a.flush();
    expect(reopen().get("p1", "V/b.md")?.line).toBe(10);
    // 칸의 자리뿐 아니라 노트의 마지막 자리도
    expect(reopen().get("p9", "V/b.md")?.line).toBe(10);
    expect(reopen().get("p1", "W/a.md")).toBeNull();
    a.forget((p) => p === "V/b.md");
    a.flush();
    expect(stored()).toEqual({ notes: {}, panes: { p1: {} } });
  });

  it("다른 창이 그사이 저장한 노트를 덮지 않는다", () => {
    const [a, b] = [reopen(), reopen()];
    a.set("p1", "W/a.md", { line: 1, ratio: 0 });
    b.set("p1", "W/b.md", { line: 2, ratio: 0 });
    a.flush();
    b.flush();
    expect(stored().notes).toEqual({ "W/a.md": [1, 0], "W/b.md": [2, 0] });
  });

  it("새 창(노트 하나만)은 원래 창의 칸 자리를 덮지 않는다", () => {
    const a = reopen();
    a.set("p1", "W/a.md", { line: 10, ratio: 0 });
    a.flush();
    const solo = reopen(true);
    expect(solo.get("p1", "W/a.md")?.line).toBe(10);
    solo.set("p1", "W/a.md", { line: 70, ratio: 0 });
    solo.flush();
    expect(stored()).toEqual({ notes: { "W/a.md": [70, 0] }, panes: { p1: { "W/a.md": [10, 0] } } });
  });

  it("저장소가 막힌 환경에서도 이 창 안에서는 기억한다", () => {
    const throwing = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    for (const s of [null, throwing]) {
      const a = new ReadPositions(s, KEY);
      a.set("p1", "W/a.md", { line: 10, ratio: 0 });
      vi.advanceTimersByTime(1000);
      a.retainPanes(() => false);
      expect(a.get("p1", "W/a.md")?.line).toBe(10);
      a.move("W/a.md", "W/b.md");
      a.flush();
      expect([a.get("p1", "W/a.md"), a.get("p1", "W/b.md")?.line]).toEqual([null, 10]);
    }
  });

  it("모양이 다른 저장값은 버리고 시작한다", () => {
    storage.setItem(KEY, '{"notes":{"W/a.md":["x",0]},"panes":{}}');
    expect(reopen().get("p1", "W/a.md")).toBeNull();
  });
});

it("볼트마다 따로 둔다: 서버 주소, 기기 폴더, 브라우저 볼트", () => {
  const keys = [
    vaultKey(null, "https://a.example"),
    vaultKey(null, "https://b.example"),
    vaultKey({ kind: "app", vaultDir: "/v1" }, "tauri://localhost"),
    vaultKey({ kind: "app", vaultDir: "/v2" }, "tauri://localhost"),
    vaultKey({ kind: "browser", vaultDir: null }, "https://a.example"),
  ];
  expect(new Set(keys).size).toBe(keys.length);
});

it("ReadPositions.remap 은 모든 칸의 자리와 마지막 자리를 옮긴다", () => {
  const p = new ReadPositions(null, "k");
  p.set("p1", "a.md", { line: 10, ratio: 0.5 });
  p.set("p2", "a.md", { line: 20, ratio: 0 });
  p.set("p1", "b.md", { line: 5, ratio: 0 });
  p.remap("a.md", (a) => ({ ...a, line: a.line + 2 }));
  expect(p.get("p1", "a.md")).toEqual({ line: 12, ratio: 0.5 });
  expect(p.get("p2", "a.md")).toEqual({ line: 22, ratio: 0 });
  expect(p.get("새 칸", "a.md")).toEqual({ line: 22, ratio: 0 });
  expect(p.get("p1", "b.md")).toEqual({ line: 5, ratio: 0 });
});

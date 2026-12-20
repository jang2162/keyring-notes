import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChangeFeed, type FeedChange } from "./changeFeed";

class Source {
  closed = false;
  private on = new Map<string, ((e: { data?: string }) => void)[]>();
  addEventListener(type: string, fn: (e: { data?: string }) => void) {
    this.on.set(type, [...(this.on.get(type) ?? []), fn]);
  }
  close() {
    this.closed = true;
  }
  send(type: string, data?: unknown) {
    for (const fn of this.on.get(type) ?? []) fn({ data: data === undefined ? undefined : JSON.stringify(data) });
  }
}

let sources: Source[];
let got: FeedChange[];
let visible: boolean;
let feed: ChangeFeed;
const own = new Set<string>();
const last = () => sources[sources.length - 1];
const opened = () => sources.filter((s) => !s.closed).length;

beforeEach(() => {
  vi.useFakeTimers();
  sources = [];
  got = [];
  visible = true;
  own.clear();
  feed = new ChangeFeed((c) => got.push(c), {
    connect: () => {
      sources.push(new Source());
      return last();
    },
    visible: () => visible,
    random: () => 0.5,
    own: (rev) => own.has(rev),
  });
});
afterEach(() => {
  feed.stop();
  vi.useRealTimers();
});

const ALL = { paths: null, notesOnly: false };
const NOTES = { paths: null, notesOnly: true };

describe("변경 알림 듣기", () => {
  it("보이는 동안에만 잇고, 다시 보이면 이어서 열린 노트를 견준다", () => {
    feed.sync();
    last().send("hello", { rev: "r1" });
    expect(got).toEqual([NOTES]);
    visible = false;
    feed.sync();
    expect(opened()).toBe(0);
    visible = true;
    feed.sync();
    feed.sync();
    expect(sources).toHaveLength(2);
    last().send("hello", { rev: "r1" });
    expect(got).toEqual([NOTES, NOTES]);
  });

  it("숨은 사이 커밋이 늘었으면 목록도 새로 받는다", () => {
    feed.sync();
    last().send("hello", { rev: "r1" });
    visible = false;
    feed.sync();
    visible = true;
    feed.sync();
    last().send("hello", { rev: "r2" });
    expect(got[1]).toEqual(ALL);
  });

  it("처음부터 이어지지 않았으면 이어진 때 목록도 새로 받는다", async () => {
    feed.sync();
    last().send("error");
    await vi.advanceTimersByTimeAsync(1000);
    last().send("hello", { rev: "r1" });
    expect(got).toEqual([ALL]);
  });

  it("이 창이 저장한 커밋뿐이면 알리지 않고, 남의 것이 섞이면 알린다", () => {
    feed.sync();
    last().send("hello", { rev: "r1" });
    own.add("mine");
    last().send("change", { revs: ["mine"], paths: ["a.md"] });
    expect(got).toHaveLength(1);
    last().send("change", { revs: ["mine", "theirs"], paths: ["a.md", "b.md"] });
    expect(got[1]).toEqual({ paths: ["a.md", "b.md"], notesOnly: false });
    last().send("change", { revs: ["r9"], paths: [], all: true });
    expect(got[2]).toEqual(ALL);
    last().send("change", { revs: [], paths: ["c.md"] });
    expect(got[3]).toEqual({ paths: ["c.md"], notesOnly: false });
  });

  it("끊기면 간격을 늘려 다시 붙고, 붙으면 간격이 처음으로 돌아간다", async () => {
    feed.sync();
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      const n = sources.length;
      last().send("error");
      let ms = 0;
      while (sources.length === n) {
        await vi.advanceTimersByTimeAsync(500);
        ms += 500;
      }
      waits.push(ms / 1000);
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
    last().send("hello", { rev: "r1" });
    last().send("error");
    await vi.advanceTimersByTimeAsync(1000);
    expect(opened()).toBe(1);
  });

  it("신호가 오래 없으면 죽은 연결로 보고 다시 붙는다", async () => {
    feed.sync();
    last().send("hello", { rev: "r1" });
    await vi.advanceTimersByTimeAsync(50_000);
    last().send("ping", {});
    await vi.advanceTimersByTimeAsync(50_000);
    expect(sources).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(sources).toHaveLength(2);
    expect(sources[0].closed).toBe(true);
  });

  it("끊은 연결에서 늦게 온 것과 깨진 글은 무시한다", () => {
    feed.sync();
    const old = last();
    feed.stop();
    old.send("change", { revs: ["r2"], paths: ["a.md"] });
    old.send("error");
    feed.sync();
    for (const fn of ["hello", "change"]) last().send(fn, null);
    expect(got).toEqual([]);
    expect(sources).toHaveLength(2);
  });
});

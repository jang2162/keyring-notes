// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { between, holdAnchor, lastWhere, type AnchorHold, type AnchorSide } from "./scrollAnchor";

describe("줄 ↔ 세로 위치", () => {
  const knots = [
    { at: 1, y: 100 },
    { at: 3, y: 300 },
    { at: 3, y: 340 },
    { at: 4, y: 440 },
  ];
  it("블록 안은 비율로 잇고, 되돌리면 같은 값이다", () => {
    expect(between(knots, "at", 2)).toBe(200);
    expect(between(knots, "y", 200)).toBe(2);
    expect(between(knots, "at", between(knots, "y", 390))).toBe(390);
  });
  it("블록 사이의 여백은 다음 블록의 첫 줄로 친다", () => expect(between(knots, "y", 320)).toBe(3));
  it("양 끝 밖은 끝 값이다", () => {
    expect(between(knots, "at", 99)).toBe(440);
    expect(between(knots, "y", 0)).toBe(1);
  });
});

it("조건이 참인 마지막 것을 찾고, 안 보이는 것(null)은 건너뛴다", () => {
  const find = (list: (boolean | null)[]) => lastWhere(list.length, (i) => list[i]);
  expect(find([true, true, false])).toBe(1);
  expect(find([true, null, null, true, null, false])).toBe(3);
  expect(find([true, null, null, null, false])).toBe(0);
  expect(find([null, false])).toBe(-1);
  expect(find([])).toBe(-1);
});

describe("자리 붙들기", () => {
  let scroller: HTMLElement;
  let y: number;
  let resized: () => void;
  let measured: (() => void) | null;
  let hold: AnchorHold | null;

  const height = (px: number) => Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: px });
  const frames = () => vi.advanceTimersByTime(500);
  const side = (): AnchorSide => ({
    scroller,
    content: scroller,
    measure: () => null,
    offset: () => y,
    onMeasured: (fn) => {
      measured = fn;
      return () => (measured = null);
    },
  });
  const start = (on?: Parameters<typeof holdAnchor>[2]) => (hold = holdAnchor(side(), { line: 5, ratio: 0 }, on));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout"] });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(fn: () => void) {
          resized = fn;
        }
        observe() {}
        disconnect() {
          resized = () => undefined;
        }
      },
    );
    scroller = document.createElement("div");
    Object.defineProperty(scroller, "clientHeight", { value: 500 });
    height(5000);
    y = 1000;
  });
  afterEach(() => {
    hold?.release();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("그 자리로 가고, 늦게 그려진 것 때문에 밀리면 다시 맞춘다", () => {
    start();
    expect(scroller.scrollTop).toBe(1000);
    frames();
    y = 1600;
    height(5600);
    resized();
    frames();
    expect(scroller.scrollTop).toBe(1600);
  });

  it("전체 높이가 그대로여도 편집기가 줄을 다시 쟀다고 알리면 맞춘다", () => {
    start();
    frames();
    y = 1420;
    measured!();
    frames();
    expect(scroller.scrollTop).toBe(1420);
  });

  it("줄이 없거나 문서가 짧으면 끝까지만 간다", () => {
    y = 99999;
    start();
    expect(scroller.scrollTop).toBe(4500);
  });

  for (const [name, target, type] of [
    ["휠", "scroller", "wheel"],
    ["누르기·터치", "scroller", "pointerdown"],
    ["키 입력", "window", "keydown"],
  ] as const)
    it(`${name} 뒤에는 맞추지 않는다`, () => {
      const h = start();
      frames();
      (target === "window" ? window : scroller).dispatchEvent(new Event(type));
      expect(h.live).toBe(false);
      y = 1600;
      resized();
      frames();
      expect(scroller.scrollTop).toBe(1000);
      expect(measured).toBeNull();
    });

  it("입력 이벤트 없는 스크롤(스크롤바 끌기)도 알아채 그만두고 알린다", () => {
    const scrolled = vi.fn();
    const h = start({ scrolled });
    frames();
    scroller.dispatchEvent(new Event("scroll"));
    expect(h.live).toBe(true);
    scroller.scrollTop = 700;
    scroller.dispatchEvent(new Event("scroll"));
    expect(h.live).toBe(false);
    expect(scrolled).toHaveBeenCalledOnce();
  });

  it("자리를 처음 잡았을 때 한 번만 알린다", () => {
    const settled = vi.fn();
    start({ settled });
    expect(settled).not.toHaveBeenCalled();
    frames();
    resized();
    frames();
    expect(settled).toHaveBeenCalledOnce();
  });
});

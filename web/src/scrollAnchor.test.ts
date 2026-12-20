// @vitest-environment jsdom
import { codeFolding, foldEffect } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { BlockType, type EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { between, editorSide, holdAnchor, lastWhere, restPosition, type AnchorHold, type AnchorSide } from "./scrollAnchor";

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
  const moved = vi.fn();

  const height = (px: number) => Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: px });
  const frames = () => vi.advanceTimersByTime(500);
  const side = (): AnchorSide => ({
    scroller,
    content: scroller,
    measure: () => null,
    offset: () => y,
    moved,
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
    moved.mockReset();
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

  it("스크롤을 옮길 때마다 알리고, 이미 그 자리면 알리지 않는다", () => {
    start();
    expect(moved).toHaveBeenCalledOnce();
    frames();
    expect(moved).toHaveBeenCalledOnce();
    y = 1600;
    resized();
    expect(moved).toHaveBeenCalledTimes(2);
  });

  it("자리를 잡을 때마다 알린다", () => {
    const settled = vi.fn();
    start({ settled });
    expect(settled).not.toHaveBeenCalled();
    frames();
    expect(settled).toHaveBeenCalledOnce();
    resized();
    frames();
    expect(settled).toHaveBeenCalledTimes(2);
  });
});

describe("편집기의 줄 자리", () => {
  it("밀린 재기를 먼저 시키고 답한다(막 만든 편집기의 어림 높이로 답하면 첫 화면이 다른 줄에 선다)", () => {
    let lineHeight = 14;
    const { doc } = EditorState.create({ doc: "글\n".repeat(99) });
    const block = (n: number) => ({ from: doc.line(n).from, to: doc.line(n).to, top: (n - 1) * lineHeight, bottom: n * lineHeight, type: BlockType.Text });
    const scroller = document.createElement("div");
    Object.defineProperty(scroller, "clientHeight", { value: 200 });
    const view = {
      state: EditorState.create({ doc }),
      documentTop: 0,
      lineBlockAt: (pos: number) => block(doc.lineAt(pos).number),
      lineBlockAtHeight: (y: number) => ((lineHeight = 28), block(Math.floor(y / lineHeight) + 1)),
    } as unknown as EditorView;
    expect(editorSide(view, scroller).offset({ line: 51, ratio: 0 })).toBe(50 * 28);
  });
});

describe("커서를 쉬게 할 자리", () => {
  /** 한 줄 20px 로 그린 편집기 흉내. heights: 다르게 그린 줄의 높이 */
  const place = (lines: string[], scrollTop: number, opts: { heights?: Record<number, number>; fold?: [number, number] } = {}) => {
    let state = EditorState.create({ doc: lines.join("\n"), extensions: codeFolding() });
    const { doc } = state;
    if (opts.fold) state = state.update({ effects: foldEffect.of({ from: doc.line(opts.fold[0]).to, to: doc.line(opts.fold[1]).to }) }).state;
    const blocks: { from: number; to: number; top: number; bottom: number; type: BlockType }[] = [];
    for (let n = 1, top = 0; n <= doc.lines; n++) {
      const end = opts.fold?.[0] === n ? opts.fold[1] : n;
      const bottom = top + (opts.heights?.[n] ?? 20);
      blocks.push({ from: doc.line(n).from, to: doc.line(end).to, top, bottom, type: BlockType.Text });
      top = bottom;
      n = end;
    }
    const scroller = document.createElement("div");
    Object.defineProperty(scroller, "clientHeight", { value: 200 });
    Object.defineProperty(scroller, "scrollTop", { value: scrollTop });
    const view = {
      state,
      documentTop: -scrollTop,
      contentDOM: scroller,
      lineBlockAt: (pos: number) => blocks.find((b) => b.from <= pos && b.to >= pos),
      lineBlockAtHeight: (y: number) => blocks.find((b) => b.bottom > y) ?? blocks.at(-1),
      posAtCoords: ({ y }: { y: number }) => (blocks.find((b) => b.bottom > y + scrollTop)?.from ?? 0) + 2,
    } as unknown as EditorView;
    const at = restPosition(view, scroller, scrollTop);
    return at === null ? null : doc.lineAt(at).number;
  };
  const text = (n: number) => Array.from({ length: n }, (_, i) => `글 ${i + 1}`);
  const set = (lines: string[], from: number, to: number, value: string) => lines.map((l, i) => (i + 1 >= from && i + 1 <= to ? value : l));

  it("화면 가운데에 가장 가까운 글 줄이다", () => expect(place(text(100), 1000)).toBe(55));

  it("빈 줄보다 글 줄, 그릴 것의 줄은 파싱 전이라도 건너뛴다", () => {
    for (const drawn of ["", "| a | b |", "```js", "> [!note]", "$$", "![[a.png]]", "<div>", "[TOC]"])
      expect(place(set(text(100), 53, 58, drawn), 1000)).toBe(52);
  });

  it("접은 구역에는 두지 않는다", () => expect(place(text(100), 1000, { fold: [55, 70] })).toBe(71));

  it("화면에 글이 없으면 빈 줄, 긴 문단이 채웠으면 그 안, 큰 그림이면 가장 가까운 글 줄이다", () => {
    expect(place(set(text(100), 45, 70, ""), 1000)).toBe(55);
    expect(place(text(100), 1000, { heights: { 40: 2000 } })).toBe(40);
    expect(place(set(text(100), 40, 40, "![[a.png]]"), 1000, { heights: { 40: 2000 } })).toBe(41);
    expect(place(["글", "![[a.png]]"], 1000, { heights: { 2: 2000 } })).toBe(1);
    expect(place(["![[a.png]]"], 0)).toBeNull();
  });
});

// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { syntaxTree } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor, type EditorHandle } from "./Editor";
import { readPositions } from "./readPositions";
import { useReadPosition } from "./useReadPosition";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom 에는 글자 자리를 재는 함수가 없다
const proto = Range.prototype as { getClientRects?: () => unknown };
const original = proto.getClientRects;

let root: Root;
let box: HTMLElement;
beforeEach(() => {
  proto.getClientRects = () => [];
  document.body.innerHTML = '<div id="box"></div>';
  box = document.getElementById("box")!;
  Object.defineProperty(box, "clientHeight", { value: 280 });
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  proto.getClientRects = original;
});

const DOC = Array.from({ length: 2000 }, (_, i) => `문단 ${i + 1} 은 조금 긴 글이다`).join("\n");

describe("다시 연 노트의 커서", () => {
  const cursor = vi.fn();
  beforeEach(() => cursor.mockReset());
  const open = (doc = DOC, at = 1500, live = false) => {
    const ref = createRef<EditorHandle>();
    act(() =>
      root.render(
        <Editor
          handle={ref}
          docKey="W/a.md#1"
          initial={doc}
          live={live}
          renderContext={() => ({ resolver: () => null, docPath: "W/a.md" }) as never}
          onCursor={cursor}
          onChange={() => undefined}
          onSave={() => undefined}
          linkCandidates={() => []}
        />,
      ),
    );
    const view = EditorView.findFromDOM(box.querySelector<HTMLElement>(".cm-editor")!)!;
    const top = view.lineBlockAt(view.state.doc.line(at).from).top;
    const line = () => view.state.doc.lineAt(view.state.selection.main.head).number;
    return { view, handle: ref.current!, line, top };
  };

  it("스크롤이 아직 그 자리에 못 갔어도 곧바로 보일 줄에 둔다", () => {
    const { handle, line, top } = open();
    expect(line()).toBe(1);
    handle.restCursor(box, top);
    expect(line()).toBeGreaterThanOrEqual(1500);
    expect(line()).toBeLessThan(1530);
  });

  it("사람이 커서를 옮겼거나 글을 쳤으면 두지 않는다", () => {
    const { view, handle, line, top } = open();
    view.dispatch({ selection: { anchor: 3 } });
    handle.restCursor(box, top);
    expect(line()).toBe(1);
  });

  it("먼저 둔 커서는 사람이 옮긴 것이 아니다 — 높이를 다시 잰 뒤 또 둘 수 있다", () => {
    const { view, handle, line, top } = open();
    handle.restCursor(box, top);
    handle.restCursor(box, view.lineBlockAt(view.state.doc.line(800).from).top);
    expect(line()).toBeGreaterThanOrEqual(800);
    expect(line()).toBeLessThan(830);
  });

  describe("실제 선택", () => {
    /** Chromium 처럼: 빈 줄의 DOM 을 커서 줄로 다시 쓰는 사이 실제 선택이 글 맨 앞으로 밀린다. jsdom 에서는 저절로 나지 않는다 */
    const losing = (view: EditorView) => {
      const dispatch = view.dispatch.bind(view) as (...specs: unknown[]) => void;
      view.dispatch = (...specs: unknown[]) => {
        dispatch(...specs);
        document.getSelection()!.collapse(view.contentDOM, 0);
      };
    };
    const changed = () => document.dispatchEvent(new Event("selectionchange"));

    it("커서를 두는 사이 밀려도 커서 줄에 다시 놓는다(안 놓으면 문서 맨 앞으로 돌아간다)", () => {
      const { view, handle, line, top } = open();
      view.focus();
      changed();
      losing(view);
      handle.restCursor(box, top);
      changed();
      expect(line()).toBeGreaterThanOrEqual(1500);
      expect(line()).toBeLessThan(1530);
      const { focusNode, focusOffset } = document.getSelection()!;
      expect(view.posAtDOM(focusNode!, focusOffset)).toBe(view.state.selection.main.head);
    });

    it("포커스가 다른 곳(다른 칸, 표 칸 편집기)에 있으면 그쪽의 선택을 건드리지 않는다", () => {
      const { handle, line, top } = open();
      const other = document.body.appendChild(document.createElement("div"));
      other.tabIndex = 0;
      other.textContent = "다른 칸의 글";
      other.focus();
      document.getSelection()!.collapse(other.firstChild, 2);
      handle.restCursor(box, top);
      expect(line()).toBeGreaterThanOrEqual(1500);
      expect(document.getSelection()!.focusNode).toBe(other.firstChild);
      expect(document.getSelection()!.focusOffset).toBe(2);
    });
  });

  /** 막 연 편집기는 앞 3천 자쯤만 파싱한다. 가운데가 그보다 뒤에 온다 */
  const around = (middle: string[]) => [...Array.from({ length: 300 }, (_, i) => `문단 ${i + 1} 은 조금 긴 글이다`), "", ...middle, "", "끝"].join("\n");
  const table = ["| 가 | 나 |", "| --- | --- |", ...Array.from({ length: 400 }, (_, i) => `| 칸 ${i} | 값 |`)];

  it("drawParsed: 파싱해 둔 것을 곧바로 화면에 싣는다", () => {
    const doc = around(table);
    const { view, handle } = open(doc, 420, true);
    expect(syntaxTree(view.state).length).toBeLessThan(doc.length);
    handle.drawParsed();
    expect(syntaxTree(view.state).length).toBe(doc.length);
  });

  it("파싱 전의 표에는 보이는 줄에 임시로 두고, 파싱이 닿으면 표 밖의 가까운 줄로 옮긴다(안 옮기면 표 안에 남는다)", async () => {
    const { view, handle, line, top } = open(around(table), 420, true);
    handle.restCursor(box, top);
    expect(line()).toBeGreaterThanOrEqual(420);
    expect(line()).toBeLessThan(445);
    handle.drawParsed();
    await Promise.resolve();
    expect([301, 704]).toContain(line());
    // 사람이 옮긴 것이 아니라고 알린다 — 알리지 않으면 자리 맞추기가 풀린다
    expect(cursor.mock.lastCall).toEqual([line(), 1, true]);
    view.dispatch({ selection: { anchor: 3 } });
    expect(cursor.mock.lastCall).toEqual([1, 4, false]);
  });

  it("콜아웃은 커서가 들면 원문으로 펴진다. 펴진 줄도 그려질 블록으로 보고 밖으로 옮긴다", async () => {
    const callout = ["> [!note] 긴 콜아웃", ...Array.from({ length: 400 }, (_, i) => `> 줄 ${i}`)];
    const { handle, line, top } = open(around(callout), 420, true);
    const inside = () => line() >= 302 && line() <= 702;
    handle.restCursor(box, top);
    expect(inside()).toBe(true);
    handle.drawParsed();
    await Promise.resolve();
    expect(inside()).toBe(false);
  });

  it("임시로 둔 사이 사람이 쳤으면 파싱이 닿아도 옮기지 않는다", async () => {
    const { view, handle, line, top } = open(around(table), 420, true);
    handle.restCursor(box, top);
    const { head } = view.state.selection.main;
    view.dispatch({ changes: { from: head, insert: "가" }, selection: { anchor: head + 1 }, userEvent: "input.type" });
    const at = line();
    handle.drawParsed();
    await Promise.resolve();
    expect(line()).toBe(at);
  });

  it("인용이 화면을 채우면 파싱 전에도 뒤에도 보이는 인용 줄이다", async () => {
    const { handle, line, top } = open(around(Array.from({ length: 400 }, (_, i) => `> 인용 ${i}`)), 420, true);
    handle.restCursor(box, top);
    const at = line();
    expect(at).toBeGreaterThanOrEqual(420);
    expect(at).toBeLessThan(445);
    handle.drawParsed();
    await Promise.resolve();
    expect(line()).toBe(at);
    handle.restCursor(box, top);
    expect(line()).toBe(at);
  });
});

describe("노트를 열 때 커서를 두는 때", () => {
  const restCursor = vi.fn();
  const drawParsed = vi.fn();
  const offset = vi.fn(() => 500);
  /** 폭이 바뀐 것을 알린다 */
  let resize: (el: Element) => void;
  beforeEach(() => {
    const seen = new Map<Element, ResizeObserverCallback[]>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(readonly fn: ResizeObserverCallback) {}
        observe(el: Element) {
          seen.set(el, [...(seen.get(el) ?? []), this.fn]);
        }
        disconnect() {
          for (const [el, fns] of seen)
            seen.set(
              el,
              fns.filter((f) => f !== this.fn),
            );
        }
      },
    );
    resize = (el) => seen.get(el)?.forEach((fn) => fn([{ target: el } as unknown as ResizeObserverEntry], null as never));
  });
  afterEach(() => vi.unstubAllGlobals());
  function Pane({ path }: { path: string }) {
    const of = <T,>(current: T) => ({ current });
    const side = { scroller: box, content: box, measure: () => null, offset };
    const editor = of({ anchorSide: () => side, restCursor, drawParsed } as unknown as EditorHandle);
    useReadPosition({
      pane: "p1",
      path,
      docKey: path,
      mode: "edit",
      paused: false,
      editor,
      editScroller: of(box),
      previewScroller: of(null),
      previewBody: of(null),
      drawn: of(""),
    });
    return null;
  }
  beforeEach(() => [restCursor, drawParsed, offset].forEach((f) => f.mockClear()));

  it("기억한 자리가 있으면 그린 그 자리에서 바로 둔다(다음 프레임을 기다리면 그 틈에 친 글이 안 보이는 곳에 들어간다)", () => {
    readPositions().set("p1", "W/기억.md", { line: 40, ratio: 0 });
    act(() => root.render(<Pane path="W/기억.md" />));
    expect(restCursor).toHaveBeenCalledWith(box, 500);
  });

  it("자리를 셈하기 전에 파싱한 것부터 싣는다(늦게 실리면 표·그림이 그때 그려져 자리가 밀린다)", () => {
    readPositions().set("p1", "W/기억.md", { line: 40, ratio: 0 });
    act(() => root.render(<Pane path="W/기억.md" />));
    expect(drawParsed).toHaveBeenCalledOnce();
    expect(drawParsed.mock.invocationCallOrder[0]).toBeLessThan(offset.mock.invocationCallOrder[0]!);
  });

  it("칸의 폭이 바뀌면 보던 줄로 다시 맞춘다. 높이만 바뀌면 그대로 둔다", () => {
    let width = 800;
    Object.defineProperty(box, "clientWidth", { configurable: true, get: () => width });
    Object.defineProperty(box, "scrollHeight", { configurable: true, value: 5000 });
    readPositions().set("p1", "W/기억.md", { line: 40, ratio: 0 });
    act(() => root.render(<Pane path="W/기억.md" />));
    resize(box);
    // 사람이 스크롤해 처음의 맞추기는 끝났다
    box.dispatchEvent(new Event("wheel"));
    const sizes = [box.scrollTop];
    box.scrollTop = 900;
    resize(box);
    sizes.push(box.scrollTop);
    width = 600;
    resize(box);
    sizes.push(box.scrollTop);
    expect(sizes).toEqual([500, 900, 500]);
  });

  it("처음 여는 노트의 커서는 문서 맨 앞에 그대로 둔다", () => {
    act(() => root.render(<Pane path="W/처음.md" />));
    expect(restCursor).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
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

/** 막 연 편집기는 앞 3천 자쯤만 파싱한다. 그보다 긴 노트여야 파싱이 안 닿은 자리를 본다 */
const DOC = Array.from({ length: 2000 }, (_, i) => `문단 ${i + 1} 은 조금 긴 글이다`).join("\n");

describe("다시 연 노트의 커서", () => {
  const open = () => {
    const ref = createRef<EditorHandle>();
    act(() =>
      root.render(<Editor handle={ref} docKey="W/a.md#1" initial={DOC} onChange={() => undefined} onSave={() => undefined} linkCandidates={() => []} />),
    );
    const view = EditorView.findFromDOM(box.querySelector<HTMLElement>(".cm-editor")!)!;
    const top = view.lineBlockAt(view.state.doc.line(1500).from).top;
    const line = () => view.state.doc.lineAt(view.state.selection.main.head).number;
    return { view, handle: ref.current!, line, top };
  };

  it("파싱이 아직 닿지 않았고 스크롤도 아직 그 자리에 못 갔어도 곧바로 보일 줄에 둔다", () => {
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
});

describe("노트를 열 때 커서를 두는 때", () => {
  const restCursor = vi.fn();
  function Pane({ path }: { path: string }) {
    const of = <T,>(current: T) => ({ current });
    const side = { scroller: box, content: box, measure: () => null, offset: () => 500 };
    const editor = of({ anchorSide: () => side, restCursor, drawParsed: () => undefined } as unknown as EditorHandle);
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
  beforeEach(() => restCursor.mockReset());

  it("기억한 자리가 있으면 그린 그 자리에서 바로 둔다(다음 프레임을 기다리면 그 틈에 친 글이 안 보이는 곳에 들어간다)", () => {
    readPositions().set("p1", "W/기억.md", { line: 40, ratio: 0 });
    act(() => root.render(<Pane path="W/기억.md" />));
    expect(restCursor).toHaveBeenCalledWith(box, 500);
  });

  it("처음 여는 노트의 커서는 문서 맨 앞에 그대로 둔다", () => {
    act(() => root.render(<Pane path="W/처음.md" />));
    expect(restCursor).not.toHaveBeenCalled();
  });
});

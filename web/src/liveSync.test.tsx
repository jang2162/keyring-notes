// @vitest-environment jsdom
import { act, createRef, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Moved } from "./contentSync";
import { Editor, type EditorHandle } from "./Editor";
import { readPositions } from "./readPositions";
import type { ScrollAnchor } from "./scrollAnchor";
import { useReadPosition, type ReadPosition } from "./useReadPosition";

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
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  proto.getClientRects = original;
  vi.unstubAllGlobals();
});

describe("Editor.syncContent: 다른 곳에서 바뀐 글 넣기", () => {
  const open = (doc: string, live = false) => {
    const handle = createRef<EditorHandle>();
    const onChange = vi.fn();
    const onChanges = vi.fn();
    const keepPlace = vi.fn((sync: () => Moved) => void sync());
    act(() =>
      root.render(
        <Editor
          handle={handle}
          docKey="a.md#1"
          initial={doc}
          live={live}
          onChange={onChange}
          onChanges={onChanges}
          keepPlace={keepPlace}
          onSave={() => undefined}
          linkCandidates={() => []}
        />,
      ),
    );
    const view = EditorView.findFromDOM(box.querySelector<HTMLElement>(".cm-editor")!)!;
    return { view, handle: handle.current!, onChange, onChanges, keepPlace };
  };

  it("글과 커서를 맞추고, 초안으로 되돌려 보내지 않는다(저장 안 한 글로 보이지 않게)", () => {
    const { view, handle, onChange, onChanges, keepPlace } = open("하나\n둘\n셋");
    view.dispatch({ selection: { anchor: 4 } });
    handle.syncContent("앞줄\n하나\n둘\n셋");
    expect(view.state.doc.toString()).toBe("앞줄\n하나\n둘\n셋");
    expect(view.state.sliceDoc(0, view.state.selection.main.head)).toBe("앞줄\n하나\n둘");
    expect(onChange).not.toHaveBeenCalled();
    expect(onChanges).not.toHaveBeenCalled();
    expect(keepPlace).toHaveBeenCalledOnce();
    handle.syncContent("앞줄\n하나\n둘\n셋");
    expect(keepPlace).toHaveBeenCalledOnce();
  });

  it("조합 중이면 busy 다(첫 글자가 들어오기 전부터)", () => {
    const { view, handle } = open("글");
    expect(handle.busy()).toBe(false);
    view.contentDOM.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    expect(handle.busy()).toBe(true);
  });

  it("표 칸에서 조합 중이어도 busy 다", async () => {
    const { view, handle } = open("글\n\n| 가 | 나 |\n| --- | --- |\n| 다 | 라 |\n", true);
    await act(async () => {
      view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf("다") } });
      await Promise.resolve();
    });
    const cell = box.querySelector<HTMLElement>(".cm-lp-cell-editing .cm-content")!;
    expect(cell).toBeTruthy();
    expect(handle.busy()).toBe(false);
    cell.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    expect(handle.busy()).toBe(true);
  });

  it("위젯을 고치는 중이면 busy 다(초안이 아직 글에 없다)", () => {
    const { handle } = open('```keyring-widget\nwidget: t\nstate: {"n":1}\n```\n');
    handle.startWidgetEdit(1, { n: 2 }, 0, "k");
    const editing = !!handle.widgetEdit();
    expect(handle.busy()).toBe(editing);
    expect(editing).toBe(true);
    handle.endWidgetEdit();
    expect(handle.busy()).toBe(false);
  });
});

describe("내용이 바뀌어도 보던 줄을 지킨다", () => {
  const LINE = 20;
  const text = (n: number, head: string[] = []) => [...head, ...Array.from({ length: n }, (_, i) => `줄 ${i + 1}`)].join("\n");
  /** 줄 하나가 20px 인 화면 */
  const sideOf = (el: HTMLElement) => ({
    scroller: el,
    content: el,
    measure: (): ScrollAnchor => ({ line: Math.floor(el.scrollTop / LINE) + 1, ratio: (el.scrollTop % LINE) / LINE }),
    offset: (a: ScrollAnchor) => Math.max(0, (a.line - 1 + a.ratio) * LINE),
  });
  let reading: ReadPosition;
  const watching = new Set<(entries: { target: Element }[]) => void>();
  const resize = (entries: { target: Element }[]) => watching.forEach((fn) => fn(entries));
  const scroller = () => {
    const el = document.createElement("div");
    Object.defineProperties(el, {
      clientHeight: { value: 200 },
      scrollHeight: { value: 100_000, writable: true },
      clientWidth: { value: 600, configurable: true },
    });
    return el;
  };
  let edit: HTMLElement;
  function Pane({ drawn, path = "a.md" }: { drawn: string; path?: string }) {
    const ref = useRef(drawn);
    ref.current = drawn;
    const editor = useRef({ anchorSide: sideOf, restCursor: () => undefined, drawParsed: () => undefined } as unknown as EditorHandle);
    reading = useReadPosition({
      pane: "p1",
      path,
      docKey: `${path}#1`,
      mode: "edit",
      paused: false,
      editor,
      editScroller: useRef(edit),
      previewScroller: useRef(null),
      previewBody: useRef(null),
      drawn: ref,
    });
    return null;
  }
  const userScroll = (top: number) => {
    edit.dispatchEvent(new Event("wheel"));
    edit.scrollTop = top;
    edit.dispatchEvent(new Event("scroll"));
  };
  beforeEach(() => {
    edit = scroller();
    watching.clear();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private fn: (entries: { target: Element }[]) => void) {
          watching.add(fn);
        }
        observe() {}
        disconnect() {
          watching.delete(this.fn);
        }
      },
    );
  });

  it("위에 줄이 늘면 그만큼 내려가고, 기억한 자리는 바뀐 앞머리를 뺀 본문의 줄이다", () => {
    act(() => root.render(<Pane drawn={text(100)} path="w1.md" />));
    userScroll(50 * LINE);
    const head = ["---", "edited: x", "---", "새 줄"];
    reading.keepWhile(() => ({ to: (a) => ({ ...a, line: a.line + 4 }), text: { length: 99, sliceString: () => text(100, head) } as never }));
    expect(edit.scrollTop).toBe(54 * LINE);
    expect(readPositions().get("p1", "w1.md")).toEqual({ line: 52, ratio: 0 });
  });

  it("아래만 바뀌었으면 스크롤을 건드리지 않는다", () => {
    act(() => root.render(<Pane drawn={text(100)} path="w2.md" />));
    userScroll(50 * LINE);
    reading.keepWhile(() => {
      edit.scrollTop += 3;
      return { to: () => null, text: {} as never };
    });
    expect(edit.scrollTop).toBe(50 * LINE + 3);
  });

  it("다른 줄로 보낸 직후, 스크롤이 일어나기 전에 폭이 바뀌어도 옛 자리로 돌아가지 않는다", () => {
    act(() => root.render(<Pane drawn={text(100)} path="w3.md" />));
    userScroll(50 * LINE);
    resize([{ target: edit }]);
    reading.leaveFor(80);
    Object.defineProperty(edit, "clientWidth", { value: 400, configurable: true });
    resize([{ target: edit }]);
    expect(edit.scrollTop).toBe(79 * LINE);
  });
});

// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "./Editor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom 에는 글자 자리를 재는 함수가 없다
const proto = Range.prototype as { getClientRects?: () => unknown };
const original = proto.getClientRects;

let root: Root;
let box: HTMLElement;
beforeEach(() => {
  proto.getClientRects = () => [];
  document.body.innerHTML = '<div id="box" style="overflow-y: auto"></div>';
  box = document.getElementById("box")!;
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  proto.getClientRects = original;
});

const DOC = "첫 문단\n\n둘째 문단";
const render = (modes: { typewriter?: boolean; paragraphFocus?: boolean }) => {
  act(() => root.render(<Editor docKey="W/a.md#1" initial={DOC} onChange={() => undefined} onSave={() => undefined} linkCandidates={() => []} {...modes} />));
  return EditorView.findFromDOM(box.querySelector<HTMLElement>(".cm-editor")!)!;
};
/** 칸은 높이 400(가운데 200), 커서 줄은 내용의 caret 자리에 있다고 친다. 스크롤하면 커서도 함께 움직인다 */
const layOut = (view: EditorView, caret: number) => {
  let top = 1000;
  Object.defineProperty(box, "scrollTop", { configurable: true, get: () => top, set: (v: number) => void (top = v) });
  box.getBoundingClientRect = () => new DOMRect(0, 0, 600, 400);
  view.coordsAtPos = () => ({ left: 0, right: 0, top: caret - top - 10, bottom: caret - top + 10 });
};
const type = (view: EditorView) =>
  view.dispatch({ changes: { from: 0, insert: "가" }, selection: { anchor: 1 }, scrollIntoView: true, userEvent: "input.type" });
const frames = () => new Promise((r) => setTimeout(r, 80));

describe("편집기의 타자기 모드와 문단 집중 설정", () => {
  it("문단 집중: 열 때 켜져 있으면 붙고, 설정을 바꾸면 편집기를 다시 만들지 않고 붙고 떨어진다", () => {
    const view = render({ paragraphFocus: true });
    expect(view.dom.classList.contains("cm-para-focus")).toBe(true);
    expect(render({})).toBe(view);
    expect(view.dom.classList.contains("cm-para-focus")).toBe(false);
    render({ paragraphFocus: true });
    expect(view.dom.classList.contains("cm-para-focus")).toBe(true);
  });

  it("타자기 모드: 글을 치면 커서 줄이 칸 가운데에 오게 스크롤한다(아래로도 위로도)", async () => {
    const view = render({ typewriter: true });
    for (const caret of [1500, 900]) {
      layOut(view, caret);
      type(view);
      await vi.waitFor(() => expect(box.scrollTop).toBe(caret - 200));
    }
  });

  it("타자기 모드가 꺼져 있으면 가운데로 옮기지 않는다", async () => {
    const view = render({});
    layOut(view, 1500);
    type(view);
    await frames();
    expect(box.scrollTop).not.toBe(1300);
  });

  it("타자기 모드: 표의 칸을 고치는 동안에만 기본 스크롤을 막는다", () => {
    const view = render({ typewriter: true });
    const blocked = () =>
      view.state.facet(EditorView.scrollHandler).some((h) => h(view, view.state.selection.main, { x: "nearest", y: "nearest", xMargin: 5, yMargin: 5 }));
    expect(blocked()).toBe(false);
    const td = document.createElement("div");
    td.className = "cm-lp-cell-editing";
    view.contentDOM.append(td);
    const cell = new EditorView({ parent: td, doc: "칸" });
    cell.focus();
    expect(cell.hasFocus).toBe(true);
    expect(blocked()).toBe(true);
    cell.destroy();
  });
});

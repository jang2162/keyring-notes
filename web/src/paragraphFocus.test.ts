// @vitest-environment jsdom
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { focusedLines, paragraphFocus } from "./paragraphFocus";

const DOC = [
  "# 제목", // 1
  "", // 2
  "첫 문단 첫 줄", // 3
  "첫 문단 둘째 줄", // 4
  "", // 5
  "- 항목 하나", // 6
  "- 항목 둘", // 7
  "  이어지는 줄", // 8
  "  - 하위 항목", // 9
  "", // 10
  "```js", // 11
  "a()", // 12
  "", // 13
  "b()", // 14
  "```", // 15
  "", // 16
  "> 인용 하나", // 17
  ">", // 18
  "> 인용 둘", // 19
].join("\n");

const create = (from: number, to = from, atEnd = false) => {
  const base = EditorState.create({ doc: DOC });
  const head = atEnd ? base.doc.line(to).to : base.doc.line(to).from;
  return EditorState.create({
    doc: DOC,
    selection: { anchor: base.doc.line(from).from, head },
    extensions: [markdown({ base: markdownLanguage }), EditorState.allowMultipleSelections.of(true)],
  });
};
const lines = (s: EditorState) => focusedLines(s).map((r) => [r.first, r.last]);

describe("또렷하게 둘 문단", () => {
  it("커서가 있는 문단 전체", () => {
    expect(lines(create(3))).toEqual([[3, 4]]);
    expect(lines(create(4))).toEqual([[3, 4]]);
    expect(lines(create(1))).toEqual([[1, 1]]);
  });

  it("빈 줄이면 그 줄만", () => expect(lines(create(5))).toEqual([[5, 5]]));

  it("목록은 항목마다(하위 항목은 따로)", () => {
    expect(lines(create(6))).toEqual([[6, 6]]);
    expect(lines(create(8))).toEqual([[7, 8]]);
    expect(lines(create(9))).toEqual([[9, 9]]);
  });

  it("코드 블록은 안의 빈 줄에서도 통째로, 인용은 그 안의 문단마다", () => {
    expect(lines(create(13))).toEqual([[11, 15]]);
    expect(lines(create(17))).toEqual([[17, 17]]);
  });

  it("선택이 걸치면 그 문단 모두", () => expect(lines(create(4, 7, true))).toEqual([[3, 8]]));

  it("다음 줄 처음에서 끝난 선택은 그 줄을 넣지 않는다", () => expect(lines(create(3, 6))).toEqual([[3, 5]]));

  it("커서가 여럿이면 저마다", () => {
    const s = create(1);
    const at = (n: number) => EditorSelection.cursor(s.doc.line(n).from);
    expect(lines(s.update({ selection: EditorSelection.create([at(1), at(4)]) }).state)).toEqual([
      [1, 1],
      [3, 4],
    ]);
  });
});

describe("그린 줄의 표시", () => {
  let view: EditorView;
  afterEach(() => view.destroy());
  const on = () => [...view.contentDOM.children].flatMap((el, i) => (el.classList.contains("cm-para-on") ? [i + 1] : []));

  it("커서를 옮기면 따라가고, 같은 문단에 글을 쳐도 줄의 DOM 은 그대로다(한글 조합이 끊기지 않게)", () => {
    const s = create(3);
    view = new EditorView({
      state: EditorState.create({ doc: DOC, selection: s.selection, extensions: [markdown({ base: markdownLanguage }), paragraphFocus()] }),
    });
    document.body.append(view.dom);
    expect(view.dom.classList.contains("cm-para-focus")).toBe(true);
    expect(on()).toEqual([3, 4]);
    const line = view.contentDOM.children[2];
    const pos = view.state.selection.main.head;
    view.dispatch({ changes: { from: pos, insert: "하" }, selection: { anchor: pos + 1 }, userEvent: "input.type.compose" });
    expect(view.contentDOM.children[2]).toBe(line);
    expect(on()).toEqual([3, 4]);
    view.dispatch({ selection: { anchor: view.state.doc.line(6).from } });
    expect(on()).toEqual([6]);
  });
});

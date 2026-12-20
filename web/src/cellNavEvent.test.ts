// @vitest-environment jsdom
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState, type Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, expect, it } from "vitest";
import { parsed } from "./parsedState.testkit";
import { tableEditor } from "./tableWidget";
import { followsCaret } from "./typewriter";

// jsdom 에는 글자 자리를 재는 함수가 없다
const proto = Range.prototype as { getClientRects?: () => unknown };
const original = proto.getClientRects;
beforeEach(() => void (proto.getClientRects = () => []));

let view: EditorView;
afterEach(() => {
  view.destroy();
  proto.getClientRects = original;
});

const DOC = "앞\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n뒤";

it("표의 칸에서 키보드로 칸을 옮기거나 나가는 것은 커서 옮기기라 타자기 모드가 따라간다", () => {
  const seen: Transaction[] = [];
  view = new EditorView({
    parent: document.body,
    state: parsed(
      EditorState.create({
        doc: DOC,
        selection: { anchor: DOC.indexOf("a |") },
        extensions: [
          markdown({ base: markdownLanguage }),
          tableEditor(() => null, { linkCandidates: () => [] }),
          EditorView.updateListener.of((u) => void seen.push(...u.transactions.filter((tr) => tr.selection))),
        ],
      }),
    ),
  });
  view.focus();
  const press = async (key: string, keyCode: number) => {
    await Promise.resolve();
    seen.length = 0;
    const cell = view.contentDOM.querySelector(".cm-lp-cell-editing .cm-content");
    expect(cell, key).not.toBeNull();
    cell!.dispatchEvent(new KeyboardEvent("keydown", { key, keyCode, bubbles: true, cancelable: true }));
    return seen.map((tr) => followsCaret(tr, false));
  };
  return (async () => {
    expect(await press("Tab", 9)).toEqual([true]);
    expect(view.state.sliceDoc(view.state.selection.main.head - 1, view.state.selection.main.head)).toBe("b");
    expect(await press("Escape", 27)).toEqual([true]);
  })();
});

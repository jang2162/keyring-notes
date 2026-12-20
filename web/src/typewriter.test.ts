import { describe, expect, it } from "vitest";
import { cursorDocEnd, history, insertNewline, selectAll, undo } from "@codemirror/commands";
import { EditorState, type StateCommand, type Transaction, type TransactionSpec } from "@codemirror/state";
import { followsCaret } from "./typewriter";

const start = () => EditorState.create({ doc: "하나\n둘\n셋", extensions: [history()] });
/** 명령을 차례로 돌려 마지막 거래를 준다 */
function last(...commands: StateCommand[]): Transaction {
  let state = start();
  let seen: Transaction | undefined;
  for (const c of commands) c({ state, dispatch: (t) => ((seen = t), (state = t.state)) });
  return seen!;
}
const tr = (spec: TransactionSpec) => start().update(spec);

describe("타자기 모드가 움직일 때", () => {
  it("글을 치거나(한글 조합 포함) 지우거나 되돌리면 따라간다", () => {
    const typed = { changes: { from: 0, insert: "ㄱ" }, scrollIntoView: true };
    for (const userEvent of ["input.type", "input.type.compose", "input.paste", "delete.backward"])
      expect(followsCaret(tr({ ...typed, userEvent }), false), userEvent).toBe(true);
    expect(followsCaret(last(insertNewline), false)).toBe(true);
    expect(followsCaret(last(insertNewline, undo), false)).toBe(true);
  });

  it("키보드로 커서를 옮기면 따라간다", () => expect(followsCaret(last(cursorDocEnd), false)).toBe(true));

  it("마우스로 누르거나 끌어 고르거나 끌어 놓으면 움직이지 않는다", () => {
    for (const userEvent of ["select.pointer", "input.drop", "move.drop"])
      expect(followsCaret(tr({ selection: { anchor: 3 }, userEvent, scrollIntoView: true }), false), userEvent).toBe(false);
    expect(followsCaret(tr({ selection: { anchor: 3 }, userEvent: "select.pointer" }), true)).toBe(false);
  });

  it("모두 선택, 할 일 체크, 다른 칸·동기화에서 온 변경에는 움직이지 않는다", () => {
    expect(followsCaret(last(selectAll), false)).toBe(false);
    expect(followsCaret(tr({ changes: { from: 0, insert: "x" }, userEvent: "input" }), false)).toBe(false);
    expect(followsCaret(tr({ changes: { from: 0, insert: "x" } }), false)).toBe(false);
  });

  it("표의 칸에서 옮겨 온 거래에는 보이게 하라는 표시가 없어도 따라간다", () => {
    const spec = { changes: { from: 0, insert: "x" }, userEvent: "input.type" };
    expect(followsCaret(tr(spec), true)).toBe(true);
    expect(followsCaret(tr(spec), false)).toBe(false);
  });
});

// @vitest-environment jsdom
import { history, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { livePreview } from "../livePreview";
import { LinkResolver } from "../markdown";
import { widgetEditField } from "./blockEdit";
import { QueryHosts, queryBlocks, queryHosts, rewriteQuery } from "./liveQuery";

const BOARD = "```widget\ntype: kanban\nfrom: 업무\n```";
let view: EditorView | null = null;
afterEach(() => view?.destroy());

function open(doc: string, { at = 0, readOnly = false, host = new QueryHosts() as QueryHosts | null } = {}) {
  const proto = Range.prototype as { getClientRects?: () => unknown };
  proto.getClientRects ??= () => [];
  const state = EditorState.create({
    doc,
    selection: { anchor: at },
    extensions: [
      history(),
      markdown({ base: markdownLanguage }),
      widgetEditField,
      EditorState.readOnly.of(readOnly),
      host ? queryHosts.of(host) : [],
      livePreview(() => ({ resolver: new LinkResolver([]), docPath: "가.md" })),
    ],
  });
  ensureSyntaxTree(state, doc.length, 5000);
  view = new EditorView({ state, parent: document.body });
  return { view, host };
}
const sources = (host: QueryHosts | null) => host!.get().map((h) => h.source);

describe("편집기 안의 보드", () => {
  it("커서가 밖에 있으면 그리고, 들어가면 글로 보인다", () => {
    const { view, host } = open(`글\n\n${BOARD}\n\n뒤`);
    expect(sources(host)).toEqual(["type: kanban\nfrom: 업무"]);
    view.dispatch({ selection: { anchor: 6 } });
    expect(sources(host)).toEqual([]);
    expect(view.contentDOM.textContent).toContain("type: kanban");
    view.dispatch({ selection: { anchor: 0 } });
    expect(sources(host)).toHaveLength(1);
  });

  it("닫히지 않았거나 인용·목록 안이거나 프런트매터 안이면 그리지 않는다. 뒤의 글을 삼키지 않게", () => {
    for (const doc of [
      "글\n\n```widget\ntype: table\n\n뒤의 글",
      `글\n\n> ${BOARD.split("\n").join("\n> ")}`,
      `글\n\n- 가\n\n  ${BOARD.split("\n").join("\n  ")}`,
    ]) {
      const { host, view } = open(doc);
      expect(sources(host), doc).toEqual([]);
      view.destroy();
    }
  });

  it("그릴 곳이 없는 편집기에서는 글 그대로다", () => {
    const { view } = open(`글\n\n${BOARD}`, { host: null });
    expect(view.contentDOM.textContent).toContain("type: kanban");
  });

  it("다른 줄을 쳐도 같은 자리를 이어 쓰고, 글이 바뀌면 그 자리에서 바뀐다", () => {
    const { view, host } = open(`글\n\n${BOARD}\n\n뒤`);
    const before = host!.get()[0]!;
    let told = 0;
    host!.subscribe(() => void told++);
    view.dispatch({ changes: { from: 1, insert: "자를 친다" } });
    expect([host!.get()[0] === before, told]).toEqual([true, 0]);
    const at = view.state.doc.toString().indexOf("업무");
    view.dispatch({ changes: { from: at, to: at + 2, insert: "개인" } });
    expect(host!.get()[0]!.el).toBe(before.el);
    expect(sources(host)).toEqual(["type: kanban\nfrom: 개인"]);
  });

  it("같은 글의 보드가 여럿이어도 자리마다 하나씩이고, 편집기를 치우면 모두 치운다", () => {
    const { view: v, host } = open(`글\n\n${BOARD}\n\n${BOARD}\n`);
    expect(new Set(host!.get().map((h) => h.el)).size).toBe(2);
    v.destroy();
    expect(host!.get()).toEqual([]);
  });

  it("「원문」 은 그 블록 안에 커서를 둔다", () => {
    const { view, host } = open(`글\n\n${BOARD}\n\n${BOARD}\n`);
    host!.get()[1]!.raw();
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    expect([line.number, line.text]).toEqual([9, "type: kanban"]);
  });
});

describe("블록의 글 바꾸기", () => {
  const body = "type: kanban\nfrom: 업무";
  it("본문만 바꾸고 펜스는 그대로 두며, 한 번에 되돌린다", () => {
    const { view } = open(`글\n\n~~~~widget\n${body}\n~~~~\n\n뒤`);
    view.dispatch({ changes: { from: 1, insert: "!" } });
    view.dispatch(rewriteQuery(view.state, 3, body, "type: table")!);
    expect(view.state.doc.toString()).toBe("글!\n\n~~~~widget\ntype: table\n~~~~\n\n뒤");
    undo(view);
    expect(view.state.doc.toString()).toBe(`글!\n\n~~~~widget\n${body}\n~~~~\n\n뒤`);
  });

  it("같은 글이 여럿이면 줄로 가리고, 하나면 밀려 있어도 찾고, 없어졌으면 바꾸지 않는다", () => {
    const two = open(`글\n\n${BOARD}\n\n${BOARD}\n`).view;
    expect(rewriteQuery(two.state, 99, body, "x: 1")).toBeNull();
    two.dispatch(rewriteQuery(two.state, 8, body, "type: table")!);
    expect(queryBlocks(two.state).map((b) => b.body)).toEqual([body, "type: table"]);
    expect(rewriteQuery(two.state, 1, body, "type: cards")).not.toBeNull();
    expect(rewriteQuery(two.state, 3, "없는 글", "type: cards")).toBeNull();
    two.destroy();
    expect(rewriteQuery(open(`글\n\n${BOARD}`, { readOnly: true }).view.state, 3, body, "type: table")).toBeNull();
  });

  it("빈 블록에도 쓴다", () => {
    const { view } = open("글\n\n```widget\n```\n");
    view.dispatch(rewriteQuery(view.state, 3, "", "type: table")!);
    expect(view.state.doc.toString()).toBe("글\n\n```widget\ntype: table\n```\n");
  });
});

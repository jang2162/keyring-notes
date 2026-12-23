import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension, Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

/**
 * 문단 집중: 커서가 있는 문단(선택이 걸치면 그 문단 모두)만 또렷하고 나머지는 흐리다. 편집기에 포커스가 있는 동안만 —
 * 읽으려고 연 노트가 첫 문단만 남고 흐려지지 않게.
 *
 * - 또렷한 줄에 클래스만 붙이고 흐리기는 CSS 가 한다. 글자 노드를 바꾸지 않아 한글 조합이 끊기지 않는다.
 * - 흐린 글자는 투명도가 아니라 --muted 로 둔다. 투명도는 테마·구문 색에 따라 읽을 수 없는 대비가 된다.
 */

/** 한 문단으로 치는 덩어리. 목록은 항목마다, 인용·콜아웃은 그 안의 문단마다다 */
const BLOCK =
  /^(Paragraph|Task|ATXHeading\d|SetextHeading\d|FencedCode|CodeBlock|Table|HTMLBlock|CommentBlock|ProcessingInstructionBlock|LinkReference|HorizontalRule)$/;

/** pos 의 줄이 든 덩어리의 첫 줄·마지막 줄(1부터). 빈 줄이면 그 줄만 */
function blockLines(state: EditorState, pos: number): { first: number; last: number } {
  const line = state.doc.lineAt(pos);
  let first = line.number;
  let last = line.number;
  syntaxTree(state).iterate({
    from: line.from,
    to: line.to,
    enter(n) {
      if (!BLOCK.test(n.name)) return;
      first = Math.min(first, state.doc.lineAt(n.from).number);
      last = Math.max(last, state.doc.lineAt(n.to).number);
      return false;
    },
  });
  return { first, last };
}

/** 또렷하게 둘 줄의 범위들(1부터, 양 끝 포함) */
export function focusedLines(state: EditorState): { first: number; last: number }[] {
  return state.selection.ranges.map((r) => {
    // 줄 처음까지 고른 선택은 그 줄을 고른 것이 아니다(줄 단위로 끌어 고를 때)
    const to = !r.empty && state.doc.lineAt(r.to).from === r.to ? r.to - 1 : r.to;
    return { first: blockLines(state, r.from).first, last: blockLines(state, to).last };
  });
}

const onLine = Decoration.line({ class: "cm-para-on" });

/** 보이는 부분만 만든다 — 모두 선택한 긴 노트에서 줄마다 장식을 두지 않게 */
function build(view: EditorView): DecorationSet {
  const { doc } = view.state;
  const top = doc.lineAt(view.viewport.from).number;
  const bottom = doc.lineAt(view.viewport.to).number;
  const on = new Set<number>();
  for (const { first, last } of focusedLines(view.state)) for (let n = Math.max(first, top); n <= Math.min(last, bottom); n++) on.add(n);
  const marks: Range<Decoration>[] = [...on].map((n) => onLine.range(doc.line(n).from));
  return Decoration.set(marks, true);
}

const lines = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged || syntaxTree(u.state) !== syntaxTree(u.startState)) this.decorations = build(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

/**
 * 그린 블록(표·그림·임베드)은 줄이 아니라 클래스를 붙일 수 없다. 안을 고치는 중(:focus-within — 표의 칸 편집기)이거나
 * 선택이 앞뒤 줄에 걸쳐 있으면 또렷하게 둔다. :has() 를 모르는 엔진은 규칙을 통째로 버리므로 그때는 뒤의 것만 뺀다
 */
const between = typeof CSS !== "undefined" && CSS.supports?.("selector(:has(*))") ? ":not(.cm-para-on + :has(+ .cm-para-on))" : "";
// 칸 편집기도 .cm-content 를 가지므로 자식만 짚는다
const DIM = `&.cm-para-focus:focus-within > .cm-scroller > .cm-content > :not(.cm-para-on):not(:focus-within)${between}`;

const theme = EditorView.baseTheme({
  [`${DIM}, ${DIM} *`]: { color: "var(--ui-muted) !important" },
  [`${DIM} mark, ${DIM} .cm-lp-mark`]: { backgroundColor: "transparent !important" },
  [`${DIM} :is(img, video, canvas, iframe, svg, input)`]: { opacity: "0.5" },
});

export const paragraphFocus = (): Extension => [lines, theme, EditorView.editorAttributes.of({ class: "cm-para-focus" })];

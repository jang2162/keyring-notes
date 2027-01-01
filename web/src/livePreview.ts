import { syntaxTree } from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  Transaction,
  type Extension,
  type Range,
  type StateCommand,
  type Text,
  type TransactionSpec,
} from "@codemirror/state";
import { Decoration, Direction, EditorView, keymap, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { numberIsolates } from "./bidiLinks";
import { liveBlocks, type LiveRenderContext } from "./liveBlocks";
import { hiddenFromFind } from "./findQuery";
import { frontmatterEnd, syntaxMarks, toggleTaskAt } from "./liveSyntax";
import { t } from "./i18n";
import { isAppField } from "./childSortUi";
import { tableEditor, type TableOptions } from "./tableWidget";

/**
 * 편집 중 렌더링(Live Preview): 커서가 없는 줄에서는 마크업 기호를 숨기고 모양만 보인다.
 * 원문은 그대로이고(커서를 그 줄로 옮기면 기호가 다시 보인다), 숨기는 것은 표시뿐이다.
 *
 *   # 제목 → 제목(크게)        **굵게**·*기울임*·~~취소~~·==강조== → 기호 숨김
 *   `코드` → 백틱 숨김         [글자](주소) → 글자만     [[대상|별칭]] → 별칭(없으면 대상)
 *   --- → 가로줄   > 인용 → 왼쪽 막대   - 글머리 → •   - [ ] → 체크박스(판정은 liveSyntax.ts)
 *   코드 블록 → 커서가 블록 밖이면 펜스 줄을 숨기고 머리(언어·복사)를 둔 상자. 안쪽 코드 줄은 원문 그대로라 그 자리에서 고친다
 *
 * 이미지·콜아웃·수식·주석·블록 ID·Mermaid·문서 임베드·각주·HTML 블록은 liveBlocks.ts가 미리보기 렌더러로 그린다.
 * 문서 최상위 표는 tableWidget.ts 의 표 편집기가 그린다(table 옵션을 줄 때).
 */

const hide = Decoration.replace({});
const headingLine = (level: number) => Decoration.line({ class: `cm-lp-h cm-lp-h${level}` });
const markText = Decoration.mark({ class: "cm-lp-mark" });
// 노트 이름이 오른쪽에서 왼쪽으로 쓰는 글자여도 링크 밖의 숫자·기호 순서를 바꾸지 않게 격리한다(미리보기는 styles.css 의 .wikilink)
const linkText = Decoration.mark({ class: "cm-lp-link", bidiIsolate: Direction.LTR });

/** 선택(커서)이 걸친 줄 번호 */
function activeLines(state: EditorState): Set<number> {
  const out = new Set<number>();
  for (const r of state.selection.ranges) {
    const a = state.doc.lineAt(r.from).number;
    const b = state.doc.lineAt(r.to).number;
    for (let n = a; n <= b; n++) out.add(n);
  }
  return out;
}

class HrWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-lp-hr";
    return el;
  }
  // 누르면 편집기가 그 줄에 커서를 두어 원문(---)을 보인다
  ignoreEvent() {
    return false;
  }
}

/** 뎁스마다 되풀이하는 글머리 점. 미리보기(styles.css 「목록」)의 list-style-type 과 같은 글자다 */
export const BULLETS = ["•", "◦", "▪"];
/** 미리보기 CSS 는 6단계까지만 적어 7단계부터 ▪ 로 남는다 — 같게 6단계에서 멈춘다 */
const bulletIndex = (depth: number) => (Math.min(depth, 6) - 1) % BULLETS.length;

class BulletWidget extends WidgetType {
  constructor(readonly depth: number) {
    super();
  }
  eq(o: BulletWidget) {
    return o.depth === this.depth;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-lp-bullet";
    el.textContent = BULLETS[bulletIndex(this.depth)];
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

/** 할 일 체크박스. 누르면 커서를 옮기지 않고 그 줄의 [ ]↔[x] 만 바꾼다 */
class TaskWidget extends WidgetType {
  constructor(
    readonly done: boolean,
    readonly readOnly: boolean,
  ) {
    super();
  }
  eq(o: TaskWidget) {
    return o.done === this.done && o.readOnly === this.readOnly;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-lp-task";
    // 줄의 글을 이름으로 주지 않는다. 치는 동안 이름이 바뀌면 상자를 새로 그려 한글 조합이 끊길 수 있다
    box.setAttribute("aria-label", t("editor.task"));
    box.checked = this.done;
    box.disabled = this.readOnly;
    box.addEventListener("mousedown", (e) => {
      // 기본 동작(포커스·커서 이동)을 막고 문서만 바꾼다. 체크 표시는 바뀐 문서로 다시 그린다
      e.preventDefault();
      if (view.state.readOnly) return;
      const spec = toggleTaskAt(view.state, view.state.doc.lineAt(view.posAtDOM(box)).number);
      if (spec) view.dispatch(spec);
    });
    box.addEventListener("click", (e) => e.preventDefault());
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

/** 코드 블록 머리: 언어 이름과 「복사」(안쪽 코드만). 머리의 나머지를 누르면 편집기가 그 줄에 커서를 두어 펜스 원문을 보인다 */
class CodeHeadWidget extends WidgetType {
  constructor(
    readonly lang: string,
    readonly code: string,
  ) {
    super();
  }
  eq(o: CodeHeadWidget) {
    return o.lang === this.lang && o.code === this.code;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-lp-codehead-bar";
    const lang = document.createElement("span");
    lang.className = "cm-lp-codelang";
    lang.textContent = this.lang;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "cm-lp-codecopy";
    copy.textContent = t("code.copy");
    copy.addEventListener("mousedown", (e) => e.preventDefault());
    copy.addEventListener("click", (e) => {
      e.preventDefault();
      void navigator.clipboard?.writeText(this.code).then(() => {
        copy.textContent = t("code.copied");
        setTimeout(() => (copy.textContent = t("code.copy")), 1500);
      });
    });
    el.append(lang, copy);
    return el;
  }
  ignoreEvent(e: Event) {
    return (e.target as HTMLElement).closest?.(".cm-lp-codecopy") != null;
  }
}

/** 닫는 펜스 자리. 줄은 상자 아래 여백으로 남는다 */
class CodeTailWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    return document.createElement("span");
  }
  ignoreEvent() {
    return false;
  }
}

const hrWidget = Decoration.replace({ widget: new HrWidget() });
const codeTail = Decoration.replace({ widget: new CodeTailWidget() });
const codeBlockLine = Decoration.line({ class: "cm-lp-codeblock" });
const codeHeadLine = Decoration.line({ class: "cm-lp-codeblock cm-lp-codehead" });
const codeTailLine = Decoration.line({ class: "cm-lp-codeblock cm-lp-codetail" });
const bulletWidgets = BULLETS.map((_, i) => Decoration.replace({ widget: new BulletWidget(i + 1) }));
/** 목록 줄: 뎁스만큼 들여 쓰고 줄바꿈된 줄은 글 시작에 맞춘다(hanging indent). 너비는 theme 의 --li-indent 칸 */
const listLine = (depth: number) => Decoration.line({ class: "cm-lp-li", attributes: { style: `--li-depth: ${depth}` } });
/** 항목 문단의 이어지는 줄: 표시가 없으니 첫 줄을 당기지 않고 줄 전체를 글 시작에 둔다 */
const listContLine = (depth: number) => Decoration.line({ class: "cm-lp-li cm-lp-li-cont", attributes: { style: `--li-depth: ${depth}` } });
const listIndent = (cols: number) => Decoration.mark({ class: "cm-lp-li-indent", attributes: { style: `--li-cols: ${cols}` } });
// inclusive: 칸 끝에 걸친 글머리 위젯, 칸 전체를 바꾸는 체크박스 위젯도 칸 안에 그린다(없으면 위젯이 칸 밖으로 빠진다)
const listMark = Decoration.mark({ class: "cm-lp-li-mark", inclusive: true });
const quoteLine = (depth: number) => Decoration.line({ class: "cm-lp-quote", attributes: { style: `--quote-depth: ${depth}` } });

interface Item {
  from: number;
  to: number;
  deco: Decoration;
  /** 글을 바꾸는(숨기는) 장식. 겹치면 바깥 것만 남긴다 */
  replace?: boolean;
}

function build(view: EditorView): { decorations: DecorationSet; isolates: DecorationSet } {
  const { state } = view;
  const active = activeLines(state);
  const items: Item[] = [];
  const lineOf = (pos: number) => state.doc.lineAt(pos).number;
  const visible = (pos: number) => !active.has(lineOf(pos));
  // 위키링크·하이라이트를 찾을 때 피할 범위(코드)
  const code: [number, number][] = [];

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name;
        if (name === "FencedCode" || name === "CodeBlock" || name === "HTMLBlock" || name === "Table") {
          code.push([node.from, node.to]);
          return false;
        }
        if (name === "InlineCode") code.push([node.from, node.to]);
        const m = /^ATXHeading(\d)$/.exec(name);
        if (m) {
          const line = state.doc.lineAt(node.from);
          items.push({ from: line.from, to: line.from, deco: headingLine(Number(m[1])) });
          return;
        }
        // 이미지는 liveBlocks 가 그린다(혼자 있는 줄은 블록, 글 사이는 buildInline). 링크 기호 숨기기를 하지 않는다
        if (name === "Image") return false;
        if (!visible(node.from)) return;
        if (name === "HeaderMark") {
          // "# " 기호와 뒤 공백
          const after = state.sliceDoc(node.to, node.to + 1) === " " ? node.to + 1 : node.to;
          if (node.node.parent?.name.startsWith("ATXHeading") && after > node.from) items.push({ from: node.from, to: after, deco: hide });
        } else if (name === "EmphasisMark" || name === "StrikethroughMark") {
          items.push({ from: node.from, to: node.to, deco: hide });
        } else if (name === "CodeMark" && node.node.parent?.name === "InlineCode") {
          items.push({ from: node.from, to: node.to, deco: hide });
        } else if (name === "Link") {
          // [글자](주소 "제목") → 글자만
          const marks: { from: number; to: number; name: string }[] = [];
          const c = node.node.cursor();
          if (c.firstChild()) {
            do marks.push({ from: c.from, to: c.to, name: c.name });
            while (c.nextSibling());
          }
          const open = marks.find((k) => k.name === "LinkMark" && state.sliceDoc(k.from, k.to) === "[");
          const close = marks.find((k) => k.name === "LinkMark" && state.sliceDoc(k.from, k.to) === "]");
          // 주소가 있는 링크만([글자](주소)). [^1]·[!note]·[참조] 같은 것은 그대로
          const hasUrl = marks.some((k) => k.name === "URL") && marks.some((k) => k.name === "LinkMark" && state.sliceDoc(k.from, k.to) === "(");
          if (hasUrl && open && close && lineOf(open.from) === lineOf(node.to)) {
            items.push({ from: open.from, to: open.to, deco: hide });
            if (close.to > open.to) items.push({ from: open.to, to: close.from, deco: linkText });
            items.push({ from: close.from, to: node.to, deco: hide });
          }
          return false;
        }
      },
    });

    // 위키링크 [[대상|별칭]]과 하이라이트 ==글자==(lezer 마크다운 문법에 없어 글자로 찾는다)
    for (const m of syntaxMarks(state, from, to, active)) {
      if (m.kind === "hide") items.push({ from: m.from, to: m.to, deco: hide });
      else if (m.kind === "hr") items.push({ from: m.from, to: m.to, deco: hrWidget, replace: true });
      else if (m.kind === "bullet") items.push({ from: m.from, to: m.to, deco: bulletWidgets[bulletIndex(m.depth)], replace: true });
      else if (m.kind === "listLine" || m.kind === "listCont") {
        const at = state.doc.line(m.line).from;
        items.push({ from: at, to: at, deco: m.kind === "listLine" ? listLine(m.depth) : listContLine(m.depth) });
        // 공백은 숨기지 않고 정해진 너비의 칸에 담는다 — 커서가 있는 줄에서도 원문을 그 자리에서 고칠 수 있게
        if (m.indentTo > m.indentFrom) items.push({ from: m.indentFrom, to: m.indentTo, deco: listIndent(m.kind === "listLine" ? m.depth - 1 : 0) });
        if (m.kind === "listLine" && m.markTo > m.indentTo) items.push({ from: m.indentTo, to: m.markTo, deco: listMark });
      } else if (m.kind === "task")
        items.push({ from: m.from, to: m.to, deco: Decoration.replace({ widget: new TaskWidget(m.done, state.readOnly) }), replace: true });
      else if (m.kind === "quoteLine") {
        const at = state.doc.line(m.line).from;
        items.push({ from: at, to: at, deco: quoteLine(m.depth) });
      } else if (m.kind === "codeLine") {
        const at = state.doc.line(m.line).from;
        items.push({ from: at, to: at, deco: codeBlockLine });
      } else if (m.kind === "fenceHead") {
        const at = state.doc.lineAt(m.from).from;
        items.push({ from: at, to: at, deco: codeHeadLine });
        items.push({ from: m.from, to: m.to, deco: Decoration.replace({ widget: new CodeHeadWidget(m.lang, m.code) }), replace: true });
      } else if (m.kind === "fenceTail") {
        const at = state.doc.lineAt(m.from).from;
        items.push({ from: at, to: at, deco: codeTailLine });
        items.push({ from: m.from, to: m.to, deco: codeTail, replace: true });
      }
    }

    const text = state.sliceDoc(from, to);
    const inCode = (pos: number) => code.some(([a, b]) => pos >= a && pos < b);
    for (const m of text.matchAll(/(!?)\[\[([^\]\n]+)\]\]/g)) {
      const start = from + m.index!;
      if (m[1] || inCode(start) || !visible(start)) continue; // 임베드 ![[…]]는 그대로
      const inner = m[2];
      const bar = inner.indexOf("|");
      const shownFrom = start + 2 + (bar >= 0 ? bar + 1 : 0);
      const end = start + m[0].length;
      items.push({ from: start, to: shownFrom, deco: hide });
      items.push({ from: shownFrom, to: end - 2, deco: linkText });
      items.push({ from: end - 2, to: end, deco: hide });
    }
    for (const m of text.matchAll(/==(?=\S)([^=\n]+?)==/g)) {
      const start = from + m.index!;
      if (inCode(start) || !visible(start)) continue;
      const end = start + m[0].length;
      items.push({ from: start, to: start + 2, deco: hide });
      items.push({ from: start + 2, to: end - 2, deco: markText });
      items.push({ from: end - 2, to: end, deco: hide });
    }
  }

  // 겹치는 숨김은 바깥 것만(시작 순서대로 보며 앞 숨김 안에 든 것은 뺀다). 정렬은 Decoration.set이 한다.
  items.sort((a, b) => a.from - b.from || b.to - a.to);
  let hiddenUntil = -1;
  const ranges = [];
  for (const it of items) {
    if (it.deco === hide || it.replace) {
      if (it.from < hiddenUntil) continue;
      hiddenUntil = it.to;
    }
    ranges.push(it.deco.range(it.from, it.to));
  }
  const links = ranges.filter((r) => r.value === linkText);
  const byLine = new Map<number, [number, number][]>();
  for (const r of links) {
    const { from } = state.doc.lineAt(r.from);
    const spans = byLine.get(from) ?? [];
    spans.push([r.from - from, r.to - from]);
    byLine.set(from, spans);
  }
  const numbers = [...byLine].flatMap(([from, spans]) => numberIsolates(state.doc.lineAt(from).text, spans, from));
  return {
    decorations: Decoration.set(ranges, true),
    isolates: Decoration.set([...links, ...numbers], true),
  };
}

const plugin = ViewPlugin.fromClass(
  class {
    decorations!: DecorationSet;
    isolates!: DecorationSet;
    constructor(view: EditorView) {
      Object.assign(this, build(view));
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.viewportChanged ||
        u.selectionSet ||
        u.startState.readOnly !== u.state.readOnly ||
        syntaxTree(u.state) !== syntaxTree(u.startState)
      ) {
        Object.assign(this, build(u.view));
      }
    }
  },
  {
    decorations: (v) => v.decorations,
    provide: (p) => EditorView.bidiIsolatedRanges.of((view) => view.plugin(p)?.isolates ?? Decoration.none),
  },
);

const theme = EditorView.baseTheme({
  ".cm-lp-h": { fontWeight: "700" },
  // 미리보기 제목(브라우저 기본 h1~h6 크기)과 같은 크기. 원문 모드의 크기(editorCommands.ts headingSizes)는 Live 에서 걸지 않는다
  ".cm-lp-h1": { fontSize: "2em" },
  ".cm-lp-h2": { fontSize: "1.5em" },
  ".cm-lp-h3": { fontSize: "1.17em" },
  ".cm-lp-h5": { fontSize: "0.83em" },
  ".cm-lp-h6": { fontSize: "0.67em" },
  ".cm-lp-mark": { backgroundColor: "var(--mark-bg)", color: "var(--mark-fg)", borderRadius: "3px" },
  ".cm-lp-link": {
    color: "var(--ui-accent-text)",
    textDecoration: "underline",
    textDecorationStyle: "dashed",
    textUnderlineOffset: "3px",
    unicodeBidi: "isolate",
  },
  ".cm-lp-hr": { display: "inline-block", width: "100%", verticalAlign: "middle", borderTop: "1px solid var(--ui-border)", cursor: "text" },
  ".cm-lp-bullet": { color: "var(--ui-muted)" },
  // 목록: 줄을 뎁스 × --li-indent 만큼 들이고 첫 줄만 그만큼 당긴다. 첫 줄은 [들여쓰기 칸][표시 칸] 다음에 글이 오므로
  // 줄바꿈된 줄이 글 시작에 선다. 칸 너비는 미리보기 ul·ol 의 padding 과 같은 --li-indent(styles.css 「목록」)
  ".cm-lp-li": {
    paddingLeft: "calc(var(--li-depth) * var(--li-indent, 1.75em)) !important",
    textIndent: "calc(var(--li-depth) * var(--li-indent, 1.75em) * -1)",
  },
  // overflow 를 숨기면 inline-block 의 기준선이 아래 끝으로 내려가 줄 높이가 달라진다 — 넘친 공백은 그냥 둔다
  ".cm-lp-li-cont": { textIndent: "0" },
  ".cm-lp-li-indent, .cm-lp-li-mark": { display: "inline-block", textIndent: "0", whiteSpace: "pre" },
  ".cm-lp-li-indent": { width: "calc(var(--li-cols) * var(--li-indent, 1.75em))" },
  // 표시는 칸 오른쪽에 붙인다(미리보기의 바깥 표시처럼). 커서가 있는 할 일 줄의 원문 "- [ ] " 처럼 칸보다 길면 칸이 늘어 그 줄 글만 밀린다.
  // flex 로 오른쪽에 붙이면 넘친 것은 왼쪽으로 빠지지만, 공백만 든 글 조각("1." 뒤 " ")을 버려 번호와 글이 붙는다
  ".cm-lp-li-mark": { minWidth: "var(--li-indent, 1.75em)", textAlign: "right" },
  ".cm-lp-task": { margin: "0 6px 0 0", verticalAlign: "-1px", cursor: "pointer" },
  ".cm-lp-task:disabled": { cursor: "default" },
  // 코드 상자: 고정폭·바탕은 codeFont 가 단다(.cm-code-line). 여기서는 머리·꼬리 줄 모양만
  ".cm-lp-codeblock": { paddingLeft: "12px !important", paddingRight: "12px !important" },
  ".cm-lp-codehead": { borderTopLeftRadius: "6px", borderTopRightRadius: "6px", paddingTop: "2px !important" },
  ".cm-lp-codetail": { borderBottomLeftRadius: "6px", borderBottomRightRadius: "6px", lineHeight: "0.6" },
  ".cm-lp-codehead-bar": { display: "inline-flex", width: "100%", alignItems: "center", justifyContent: "space-between", gap: "8px" },
  ".cm-lp-codelang": { fontSize: "11px", color: "var(--ui-muted)", fontFamily: "var(--font-sans)" },
  ".cm-lp-codecopy": {
    font: "11px var(--font-sans)",
    color: "var(--ui-muted)",
    background: "none",
    border: "1px solid var(--ui-border)",
    borderRadius: "4px",
    padding: "0 6px",
    cursor: "pointer",
  },
  // 막대 하나, 겹친 단계마다 왼쪽 여백(미리보기 blockquote 와 같은 색)
  ".cm-lp-quote": {
    borderLeft: "3px solid var(--ui-border)",
    paddingLeft: "calc(var(--quote-depth, 1) * 12px) !important",
    color: "var(--ui-muted)",
  },
});

/** ctx: 블록을 그릴 때 쓸 링크 해석·문서 경로(없으면 기호 숨기기만). table: 표 편집기를 켤 때 그 옵션 */
export function livePreview(ctx: () => LiveRenderContext | null = () => null, table?: TableOptions): Extension {
  return [plugin, theme, liveBlocks(ctx), table ? tableEditor(ctx, table) : []];
}

/**
 * 코드만 고정폭: 본문 글꼴이 비례폭이어도 코드 블록 줄과 `인라인 코드`는 고정폭으로 보인다(Live Preview와 따로 늘 켠다).
 */
const codeLine = Decoration.line({ class: "cm-code-line" });
const inlineCode = Decoration.mark({ class: "cm-inline-code" });

function buildCode(view: EditorView): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: (n) => {
        if (n.name === "FencedCode" || n.name === "CodeBlock") {
          const a = view.state.doc.lineAt(n.from).number;
          const b = view.state.doc.lineAt(n.to).number;
          for (let i = a; i <= b; i++) ranges.push(codeLine.range(view.state.doc.line(i).from));
          return false;
        }
        if (n.name === "InlineCode") {
          ranges.push(inlineCode.range(n.from, n.to));
          return false;
        }
        return undefined;
      },
    });
  }
  return Decoration.set(ranges, true);
}

const codePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildCode(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.state) !== syntaxTree(u.startState)) this.decorations = buildCode(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

const codeTheme = EditorView.baseTheme({
  ".cm-code-line": { fontFamily: "var(--font-mono)", fontSize: "0.9em", backgroundColor: "var(--ui-sunken)" },
  ".cm-inline-code": { fontFamily: "var(--font-mono)", fontSize: "0.9em", backgroundColor: "var(--ui-sunken)", borderRadius: "3px", padding: "0 2px" },
});

export function codeFont(): Extension {
  return [codePlugin, codeTheme];
}

/**
 * 맨 앞 프런트매터(--- … ---)를 한 줄 표시로 접는다: "속성 N개 — 오른쪽 패널에서 보기 · 원문 보기".
 * 앞부분을 누르면 오른쪽 패널의 속성 탭을 열고, "원문 보기"를 눌렀을 때만 원문을 펼친다(showRaw). 선택이 본문으로 다 나가면 다시 접힌다.
 * 접혀 있는 동안은 어떤 선택도 프런트매터 안에 들지 않는다(keepSelectionOut) — 위로 끌기·Shift+↑·Mod+Home 도, 줄 이동·되돌리기도.
 */
class FrontmatterWidget extends WidgetType {
  constructor(readonly count: number) {
    super();
  }
  eq(other: FrontmatterWidget) {
    return other.count === this.count;
  }
  toDOM() {
    const el = document.createElement("div");
    el.className = "cm-fm-fold";
    const props = document.createElement("span");
    props.className = "cm-fm-props";
    props.textContent = this.count ? t("live.propsCount", { count: this.count }) : t("live.props");
    const raw = document.createElement("span");
    raw.className = "cm-fm-raw";
    raw.textContent = t("live.showRaw");
    el.append(props, " · ", raw);
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

/** 프런트매터 맨 위 키 수(들여쓰지 않은 "키:" 줄). 앱이 적는 정렬·순서·수정 시각(sort·rank·edited)은 세지 않는다 */
function topKeys(state: EditorState, end: number): number {
  let n = 0;
  for (let i = 2; i < end; i++) {
    const key = /^([^\s#-][^:]*):/
      .exec(state.doc.line(i).text)?.[1]
      .trim()
      .replace(/^(["'])(.*)\1$/, "$2");
    if (key !== undefined && !isAppField(key)) n++;
  }
  return n;
}

/**
 * 맨 앞 프런트매터 바로 뒤(본문이 시작하는 자리). 프런트매터가 없으면 null.
 * 닫는 줄이 문서 끝이면 그 줄 끝에 줄바꿈을 붙여 넣어야 하므로 prefix 로 알린다
 */
export function bodyStart(state: EditorState): { at: number; prefix: string } | null {
  const end = frontmatterEnd(state);
  if (end === null) return null;
  return end < state.doc.lines ? { at: state.doc.line(end + 1).from, prefix: "" } : { at: state.doc.length, prefix: "\n" };
}

/**
 * 커서가 맨 앞(0)일 때 넣는 글을 프런트매터 뒤로 옮긴다. 막 연 문서의 커서는 0 이고 그동안 프런트매터는 한 줄 표시로 접혀 있어,
 * 키보드로 편집기에 들어가 바로 치거나 붙여 넣으면 보이지 않는 `---` 앞에 들어가 프런트매터가 깨진다.
 * 앱으로 만든 노트는 처음부터 프런트매터(edited)가 있으므로 새 노트에서 늘 일어난다
 */
const keepFrontmatter = EditorState.transactionFilter.of((tr): Transaction | TransactionSpec => {
  // 원문 보기로 펼친 채 맨 앞에 둔 커서는 원문을 고치는 중이다
  if (!tr.docChanged || !tr.isUserEvent("input") || isOpen(tr.startState)) return tr;
  const sel = tr.startState.selection.main;
  if (!sel.empty || sel.head !== 0) return tr;
  const body = bodyStart(tr.startState);
  if (!body) return tr;
  let insert: string | null = null;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
    insert = insert === null && fromA === 0 && toA === 0 ? text.toString() : "\u0000";
  });
  if (insert === null || insert === "\u0000") return tr;
  const text = body.prefix + (insert as string);
  return {
    changes: { from: body.at, insert: text },
    selection: { anchor: body.at + text.length },
    scrollIntoView: true,
    annotations: Transaction.userEvent.of(tr.annotation(Transaction.userEvent) ?? "input"),
  };
});

/**
 * 전체 선택(Mod-a)을 본문만으로 줄인다. 기본 전체 선택은 0 부터 잡아 복사에 속성이 섞인다.
 * 원문 보기로 펼쳐 있으면 문서 전체를 고르는 기본 동작에 맡긴다(속성 원문을 고치는 중이다)
 */
export const selectBody: StateCommand = ({ state, dispatch }) => {
  const body = bodyStart(state);
  if (!body || isOpen(state)) return false;
  // 본문이 없으면 고를 것이 없다 — 프런트매터 안의 선택은 어차피 맨 앞 커서로 밀린다(keepSelectionOut)
  if (body.prefix) return true;
  dispatch(state.update({ selection: { anchor: body.at, head: state.doc.length }, userEvent: "select" }));
  return true;
};

/** 「원문 보기」: 접힌 프런트매터를 펼친다. 펼치는 길은 이것뿐이다 */
export const showRaw = StateEffect.define<null>();

interface Fold {
  /** 원문 보기로 펼쳤는가 */
  open: boolean;
  deco: DecorationSet;
}

/** 프런트매터 닫는 줄의 끝(그 위치까지가 프런트매터). 없으면 null */
function frontmatterTo(state: EditorState): number | null {
  const end = frontmatterEnd(state);
  return end === null ? null : state.doc.line(end).to;
}

/** 막 연 문서의 커서(맨 앞, 선택 없음 하나) */
const isFresh = (sel: EditorSelection) => sel.ranges.length === 1 && sel.main.empty && sel.main.head === 0;

const inside = (sel: EditorSelection, to: number) => sel.ranges.some((r) => r.from <= to);

function buildFold(state: EditorState, open: boolean): DecorationSet {
  const end = frontmatterEnd(state);
  if (end === null || open) return Decoration.none;
  const to = state.doc.line(end).to;
  return Decoration.set([Decoration.replace({ widget: new FrontmatterWidget(topKeys(state, end)), block: true }).range(0, to)]);
}

/**
 * 이동이 아니라 글을 고쳐서 선택이 프런트매터 안에 든 경우. 이때는 밀지 않고 원문을 보인다(nextOpen) —
 * 사람이 친 `---` 로 프런트매터가 막 생겼거나(접힌 적이 없다), 본문 첫 줄의 Backspace·Alt+↑ 처럼 사용자의 편집이 경계를 고쳤다.
 * 밀면 방금 고친 것이 커서와 함께 접힌 줄 뒤로 사라진다. 되돌리기·바꾸기·앱이 넣은 변경(프런트매터를 새로 만든 것은 빼고)은 여기에 들지 않는다
 */
function editsInto(tr: Transaction): boolean {
  // 되돌리기는 접힌 원문을 고쳐도 접힌 채로 둔다(선택은 keepSelectionOut 이 민다)
  if (!tr.docChanged || tr.isUserEvent("undo") || tr.isUserEvent("redo")) return false;
  if (frontmatterTo(tr.startState) === null) return true;
  return (tr.isUserEvent("input") && !tr.isUserEvent("input.replace")) || tr.isUserEvent("delete") || tr.isUserEvent("move");
}

/** 펼친 뒤에는 선택(어느 범위든)이 프런트매터에 걸쳐 있는 동안 열어 둔다. 맨 앞 커서도 원문 위의 커서다 */
function nextOpen(tr: Transaction, was: boolean): boolean {
  const to = frontmatterTo(tr.state);
  if (to === null) return false;
  if (tr.effects.some((e) => e.is(showRaw))) return true;
  const sel = tr.state.selection;
  if (was) return inside(sel, to);
  return editsInto(tr) && inside(sel, to) && !isFresh(sel);
}

const foldField = StateField.define<Fold>({
  create(state) {
    // 이미 안에 커서가 있는 상태에 붙으면(설정으로 접기를 켤 때) 펼친 채로 시작한다 — 보이지 않는 곳의 커서를 만들지 않는다
    const to = frontmatterTo(state);
    const open = to !== null && !isFresh(state.selection) && inside(state.selection, to);
    return { open, deco: buildFold(state, open) };
  },
  update(fold, tr) {
    const open = nextOpen(tr, fold.open);
    return open === fold.open && !tr.docChanged ? fold : { open, deco: buildFold(tr.state, open) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

const isOpen = (state: EditorState) => state.field(foldField, false)?.open ?? false;

/** 원문 보기로 펼쳐 있는가 */
export const frontmatterOpen = isOpen;

/**
 * 접혀 있는 동안 선택이 프런트매터 안에 들지 않게 한다. 위로 끌기·Shift+↑·본문 첫 줄의 ↑·Mod+Home·Shift+Mod+Home 같은 사용자 선택도,
 * 줄 번호로 가기·되돌리기가 되살리는 선택·찾기 명령(Mod+D 등) 같은 앱의 이동도 같다. 펼치는 길은 「원문 보기」뿐이라
 * (보이지 않는 곳에 커서를 두면 친 글이 접힌 원문에 들어간다) 프런트매터 안에 걸친 끝은 본문 시작으로 밀고, 다 들어간 범위는 뺀다.
 * 본문이 없으면 맨 앞 커서로 둔다(친 글은 keepFrontmatter 가 본문 자리로 옮긴다).
 * 앱이 놓은 맨 앞 커서(막 연 문서·1행으로 가기)는 그대로 둔다 — 사용자 선택(userSelect)의 Mod+Home 만 본문 시작으로 민다.
 * 밀 것이 없으면 null
 */
export function selectionOutside(state: EditorState, sel = state.selection, userSelect = false): EditorSelection | null {
  if (isOpen(state)) return null;
  const to = frontmatterTo(state);
  if (to === null || !inside(sel, to) || (isFresh(sel) && !userSelect)) return null;
  const at = to < state.doc.length ? to + 1 : 0;
  const kept = at > 0 ? sel.ranges.filter((r) => r.to > to) : [];
  const main = kept.indexOf(sel.main);
  const next = kept.length
    ? EditorSelection.create(
        kept.map((r) => EditorSelection.range(Math.max(r.anchor, at), Math.max(r.head, at))),
        main < 0 ? kept.length - 1 : main,
      )
    : EditorSelection.single(at);
  return next.eq(sel) ? null : next;
}

const keepSelectionOut = EditorState.transactionFilter.of((tr): Transaction | readonly (Transaction | TransactionSpec)[] => {
  if ((!tr.selection && !tr.docChanged) || isOpen(tr.startState) || tr.effects.some((e) => e.is(showRaw)) || editsInto(tr)) return tr;
  // 위에서 거른 둘(showRaw·editsInto)이 아니면 이 거래로 펼쳐지지 않으므로 tr.state 는 접힌 채다
  const next = selectionOutside(tr.state, tr.newSelection, tr.isUserEvent("select"));
  return next ? [tr, { selection: next, sequential: true }] : tr;
});

/**
 * 되돌리기·다시 하기는 거래 필터를 건너뛴다(@codemirror/commands 의 history 가 filter: false 로 보낸다). 그 선택은 바로 뒤 거래로 민다.
 * 업데이트 중에는 보낼 수 없어 마이크로태스크로 미룬다 — 그리기 전에 돈다
 */
const keepSelectionOutAfter = ViewPlugin.define((view) => {
  let destroyed = false;
  return {
    update(u: ViewUpdate) {
      if (!(u.selectionSet || u.docChanged) || !selectionOutside(u.state)) return;
      queueMicrotask(() => {
        const next = destroyed ? null : selectionOutside(view.state);
        if (next) view.dispatch({ selection: next });
      });
    },
    destroy() {
      destroyed = true;
    },
  };
});

/**
 * 접혀 있는 동안의 바꾸기(하나·모두)는 프런트매터를 고치지 않는다. 시작이 닫는 줄 끝(to) 이하인 변경은 통째로 버린다 —
 * 그 안의 변경뿐 아니라 맨 앞(0)·닫는 줄 끝의 삽입(정규식 ^·$), 닫는 줄에서 본문으로 넘어가는 일치(`---\n`)도 여는·닫는 줄을 깬다.
 * 찾기 막대가 세는 일치(hiddenFromFind: 시작이 to 보다 뒤)와 같은 기준이라, 「3개」를 보고 모두 바꾸기를 누르면 그 3개만 바뀐다.
 * 본문 첫 줄 맨 앞(to + 1)의 삽입은 본문 쪽이라 둔다. changeFilter 는 범위 안만 막고 경계의 삽입·걸친 변경의 바깥 쪽을 통과시켜 쓰지 않는다
 */
const keepReplaceOut = EditorState.transactionFilter.of((tr): Transaction | TransactionSpec => {
  if (!tr.docChanged || !tr.isUserEvent("input.replace") || isOpen(tr.startState)) return tr;
  const to = frontmatterTo(tr.startState);
  if (to === null) return tr;
  const kept: { from: number; to: number; insert: Text }[] = [];
  let dropped = false;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, insert) => {
    if (fromA > to) kept.push({ from: fromA, to: toA, insert });
    else dropped = true;
  });
  if (!dropped) return tr;
  const changes = tr.startState.changes(kept);
  // 원래 결과 문서의 위치(선택·스크롤 효과)를 남긴 변경만 적용한 문서로 옮긴다
  const back = tr.changes.invert(tr.startState.doc).compose(changes);
  return {
    changes,
    selection: tr.selection?.map(back),
    effects: tr.effects.flatMap((e) => e.map(back) ?? []),
    scrollIntoView: tr.scrollIntoView,
    userEvent: tr.annotation(Transaction.userEvent),
  };
});

/** 찾기 막대가 접힌 프런트매터 안의 일치를 건너뛴다 */
const hideFromFind = hiddenFromFind.of((state) => (isOpen(state) ? -1 : (frontmatterTo(state) ?? -1)));

const foldTheme = EditorView.baseTheme({
  ".cm-fm-fold": { fontSize: "12px", color: "var(--ui-muted)", padding: "2px 0 6px", fontFamily: "var(--font-sans)" },
  ".cm-fm-props, .cm-fm-raw": { cursor: "pointer", borderRadius: "3px", padding: "0 2px" },
  ".cm-fm-props:hover, .cm-fm-raw:hover": { color: "var(--ui-accent-text)", textDecoration: "underline" },
});

export function frontmatterFold(onProps: () => void): Extension {
  const click = EditorView.domEventHandlers({
    mousedown(e, view) {
      const t = e.target as HTMLElement;
      if (!t.closest(".cm-fm-fold")) return false;
      e.preventDefault();
      if (t.closest(".cm-fm-raw")) {
        view.dispatch({ selection: { anchor: 3 }, effects: showRaw.of(null) });
        view.focus();
      } else onProps();
      return true;
    },
  });
  // 세 거래 필터는 서로의 순서에 기대지 않는다(뒤에 둔 것부터 돈다). keepFrontmatter 가 옮기는 입력 거래는 keepSelectionOut 이
  // editsInto 로 건너뛰고, keepReplaceOut 은 선택을 새로 정하지 않고 남긴 변경에 맞춰 옮기기만 하므로 어느 쪽이 먼저 돌아도 밀기 결과가 같다
  return [
    foldField,
    foldTheme,
    click,
    keepSelectionOut,
    keepFrontmatter,
    keepReplaceOut,
    keepSelectionOutAfter,
    hideFromFind,
    Prec.high(keymap.of([{ key: "Mod-a", run: selectBody }])),
  ];
}

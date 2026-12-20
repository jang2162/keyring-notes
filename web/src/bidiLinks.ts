import { hasRtl, previewWikilinkSpans } from "@keyring-notes/core";
import { Prec, type Extension, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet, Direction, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

const link = Decoration.mark({ class: "link-name", bidiIsolate: Direction.LTR });

const number = Decoration.mark({ bidiIsolate: Direction.LTR });

/**
 * 격리한 범위(한 줄, 앞에서부터) 뒤의 숫자 가운데 편집기에 따로 격리했다고 알릴 자리.
 * CodeMirror 는 격리한 범위를 지나면 그 앞의 글자를 잊고 바로 뒤의 숫자를 오른쪽에서 왼쪽으로 센다(브라우저는 앞의 글자를 본다). 그대로 두면
 * `100 200` 위에서 커서가 거꾸로 뛴다. 화면의 순서는 이미 맞으므로 커서의 계산에만 쓴다
 */
export function numbersAfter(text: string, isolated: readonly (readonly [number, number])[]): [number, number][] {
  const out: [number, number][] = [];
  if (!hasRtl(text)) return out;
  let rtl = false;
  let at = 0;
  for (const [i, [from, to]] of isolated.entries()) {
    const before = text.slice(at, from).match(/\p{L}/gu)?.at(-1);
    if (before) rtl = hasRtl(before);
    at = to;
    if (rtl) continue;
    const m = /^([^\p{L}\u0660-\u0669]*?)([0-9](?:[^\p{L}\u0660-\u0669]*[0-9])?)/u.exec(text.slice(to, isolated[i + 1]?.[0]));
    if (m) out.push([to + m[1].length, to + m[0].length]);
  }
  return out;
}

/** numbersAfter 를 문서의 자리로. line 은 그 줄이 시작하는 자리 */
export const numberIsolates = (text: string, isolated: readonly (readonly [number, number])[], line: number): Range<Decoration>[] =>
  numbersAfter(text, isolated).map(([a, b]) => number.range(line + a, line + b));

/**
 * 편집기의 원문에서 위키링크마다 글의 방향을 격리한다(미리보기의 .wikilink, 원문 조각의 LinkText.tsx 와 같은 규칙). 원문 모드와
 * Live Preview 의 커서가 있는 줄에는 링크가 글자 그대로 보인다. 오른쪽에서 왼쪽으로 쓰는 글자가 있는 줄만 본다
 */
function build(view: EditorView): { links: DecorationSet; isolates: DecorationSet } {
  const out: Range<Decoration>[] = [];
  const numbers: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    for (let at = from; at <= to;) {
      const line = view.state.doc.lineAt(at);
      at = line.to + 1;
      if (!line.text.includes("[[") || !hasRtl(line.text)) continue;
      const spans: [number, number][] = [];
      for (const [a, b] of previewWikilinkSpans(line.text)) if (a >= (spans.at(-1)?.[1] ?? 0)) spans.push([a, b]);
      out.push(...spans.map(([a, b]) => link.range(line.from + a, line.from + b)));
      numbers.push(...numberIsolates(line.text, spans, line.from));
    }
  }
  return { links: Decoration.set(out), isolates: Decoration.set([...out, ...numbers], true) };
}

export const bidiLinks: Extension = ViewPlugin.fromClass(
  class {
    links!: DecorationSet;
    isolates!: DecorationSet;
    constructor(view: EditorView) {
      Object.assign(this, build(view));
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) Object.assign(this, build(u.view));
    }
  },
  {
    // 커서가 보이는 순서대로 움직이게 편집기에도 알린다
    provide: (p) =>
      Prec.lowest([
        EditorView.decorations.of((view) => view.plugin(p)?.links ?? Decoration.none),
        EditorView.bidiIsolatedRanges.of((view) => view.plugin(p)?.isolates ?? Decoration.none),
      ]),
  },
);

import { commentSpans, type CommentState } from "@keyring-notes/core";
import type { ChangeDesc, Text } from "@codemirror/state";
import type { LiveHeading } from "./liveToc";
import { tocName } from "@keyring-notes/markdown";

/**
 * Live Preview 의 목차가 미리보기와 같은 제목을 보이는 데 필요한 것: 주석(%%…%%)과 각주 정의의 자리.
 * 미리보기는 주석을 뺀 글 전체를 읽지만 편집기는 키마다 그럴 수 없다. 주석의 여닫음과 각주 정의를 정할 수 있는 줄만 모아 두고,
 * 편집하면 바뀐 줄만 다시 읽은 뒤 모아 둔 줄들로 처음부터 다시 판정한다
 */
export interface TocMark {
  from: number;
  text: string;
}

interface Span {
  from: number;
  to: number;
}

/** 트리에서 찾은 제목. at·len 은 기호를 뺀 글의 자리(from 기준) — 주석이 걸친 제목의 이름을 다시 만들 때 쓴다 */
export interface TreeHeading extends LiveHeading {
  at: number;
  len: number;
  setext: boolean;
}

/** core 의 commentSpans 가 상태를 바꾸는 줄: 펜스와 %% 가 든 줄 */
const FENCE = /^ {0,3}(?:`{3,}|~{3,})/;
/** 인용·목록 안에서도 각주 정의다. 라벨에는 공백이 없다(markdown-it-footnote) */
const NOTE_DEF = /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*[ \t]*\[(\^[^\] ]+)\]:/;

const isMark = (text: string) => text.includes("%%") || FENCE.test(text) || (text.includes("[^") && text.includes("]:"));

/** first 줄부터 last 줄까지 */
function readLines(doc: Text, first: number, last: number): TocMark[] {
  const out: TocMark[] = [];
  let from = doc.line(first).from;
  for (const text of doc.iterLines(first, last + 1)) {
    if (isMark(text)) out.push({ from, text });
    from += text.length + 1;
  }
  return out;
}

export const scanMarks = (doc: Text): TocMark[] => readLines(doc, 1, doc.lines);

/** 바뀐 줄만 다시 읽는다. 결과는 scanMarks(doc) 와 늘 같다 */
export function updateMarks(prev: readonly TocMark[], oldDoc: Text, doc: Text, changes: ChangeDesc): TocMark[] {
  let [oldFrom, oldTo, from, to] = [Infinity, -1, Infinity, -1];
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    oldFrom = Math.min(oldFrom, fromA);
    oldTo = Math.max(oldTo, toA);
    from = Math.min(from, fromB);
    to = Math.max(to, toB);
  });
  if (to < 0) return [...prev];
  const start = oldDoc.lineAt(oldFrom).from;
  const end = oldDoc.lineAt(oldTo).to;
  const delta = doc.length - oldDoc.length;
  return [
    ...prev.filter((m) => m.from < start),
    ...readLines(doc, doc.lineAt(from).number, doc.lineAt(to).number),
    ...prev.filter((m) => m.from > end).map((m) => (delta ? { from: m.from + delta, text: m.text } : m)),
  ];
}

/**
 * start(프런트매터 다음)부터의 주석 범위와 각주 정의. 닫히지 않은 주석은 문서 끝까지다(stripComments 와 같다).
 * 정의가 코드·수식 안인지는 부르는 쪽이 거른다
 */
export function readMarks(marks: readonly TocMark[], start: number, end: number): { comments: Span[]; notes: { from: number; label: string }[] } {
  const comments: Span[] = [];
  const notes: { from: number; label: string }[] = [];
  const state: CommentState = { fence: null, inComment: false };
  /** 앞줄에서 열려 아직 닫히지 않은 주석의 시작 */
  let open = -1;
  for (const { from, text } of marks) {
    if (from < start) continue;
    const spans = commentSpans(text, state);
    let shown = "";
    let pos = 0;
    spans.forEach(([a, b], i) => {
      shown += text.slice(pos, a);
      pos = b;
      const at = open >= 0 ? open : from + a;
      open = -1;
      if (state.inComment && i === spans.length - 1) open = at;
      else comments.push({ from: at, to: from + b });
    });
    const label = NOTE_DEF.exec(shown + text.slice(pos))?.[1];
    if (label) notes.push({ from, label });
  }
  if (open >= 0) comments.push({ from: open, to: end });
  return { comments, notes };
}

/**
 * 주석을 뺀 뒤에도 제목인 것과 그 이름. 이름이 남지 않는 제목은 뺀다.
 * 주석을 빼야 비로소 제목이 되는 줄(`%%x%% # 제목`)은 편집기의 트리에 제목이 아니라 여기 없다
 */
export function shownHeadings(headings: readonly TreeHeading[], comments: readonly Span[], doc: Text): LiveHeading[] {
  const out: LiveHeading[] = [];
  let i = 0;
  for (const h of headings) {
    while (i < comments.length && comments[i]!.to <= h.from) i++;
    const first = comments[i];
    if (!first || first.from >= h.to) {
      if (h.name) out.push(h);
      continue;
    }
    // `#` 이 주석 안이면 제목이 아니다. 밑줄 제목은 주석 뒤에 남은 글이 제목일 수 있다
    if (!h.setext && first.from < h.from) continue;
    const start = h.from + h.at;
    const end = start + h.len;
    let text = "";
    let pos = start;
    for (let k = i; k < comments.length && comments[k]!.from < end; k++) {
      const a = Math.max(pos, comments[k]!.from);
      const b = Math.min(end, comments[k]!.to);
      // 줄바꿈은 남는다(stripComments)
      text += doc.sliceString(pos, a) + doc.sliceString(a, b).replace(/[^\n]/g, "");
      pos = b;
      if (comments[k]!.to > end) pos = Infinity;
    }
    if (!h.setext) {
      if (pos < end) text += doc.sliceString(pos, end);
      // 뒤의 주석이 빠져 닫는 `#` 이 된 것
      const name = tocName(text.replace(/(?:^|[ \t])#+[ \t]*$/, ""));
      if (name) out.push({ from: h.from, to: h.to, level: h.level, name });
      continue;
    }
    // 밑줄까지 주석이면 제목이 아니다
    if (pos === Infinity) continue;
    const lines = (text + doc.sliceString(pos, end)).replace(/\n[ \t]*$/, "").split("\n");
    // 주석만 있던 줄은 빈 줄이 되어 문단을 가른다. 제목은 마지막 빈 줄 다음부터다
    const blank = lines.reduce((last, l, n) => (l.trim() ? last : n), -1);
    const name = tocName(lines.slice(blank + 1).join("\n"));
    if (name) out.push({ from: blank < 0 ? h.from : doc.line(doc.lineAt(start).number + blank + 1).from, to: h.to, level: h.level, name });
  }
  return out;
}

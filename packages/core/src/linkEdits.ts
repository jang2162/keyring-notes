import { mdlinkMatches, wikilinkMatches } from "./linkScan.js";
import { commentSpans, type CommentState } from "./markdown.js";

/**
 * 링크 자동 갱신(links.ts)이 링크의 대상만 바꾸는지 가린다. 새 이름은 다른 사람이나 에이전트가 정하므로, 이름의 글자가 앞에서 열린
 * 문법(코드·수식·HTML·주석·링크의 주소와 제목)을 닫거나 새로 열면 링크 밖의 글이 생기거나 숨는다. 잠긴 노트에 글을 넣는 길이 된다.
 *
 * 두 겹으로 본다. contextual 은 여러 줄에 걸치는 문법과 짝이 될 글자를 거르고, 남은 것은 줄마다 고친 뒤를 다시 읽어 링크·코드·주석의
 * 경계가 그대로인지 견준다(sameShape). 줄마다 끝난 뒤의 주석 상태도 같아야 하므로 줄마다 따로 봐도 노트 전체를 본 것과 같다.
 * 모두 글의 길이에 비례한다.
 */
export interface LinkEdit {
  /** 글 전체에서 바꿀 자리 [start, end). 한 줄 안이다 */
  start: number;
  end: number;
  text: string;
  /** 그 링크가 시작하는 자리(yaml·widget 은 start 와 같다) */
  from: number;
  /** 0부터 */
  line: number;
  kind: "wiki" | "md" | "yaml" | "widget";
}

/** 어디에 있어도 문법이 되지 않는 글자 */
const PLAIN = /^[\p{L}\p{N}\p{M}/._-]*$/u;
const PLAIN_OR_SPACE = /^[\p{L}\p{N}\p{M} /._-]*$/u;
/** 짝이 없어도 링크 밖에 영향을 주거나(주석은 문서 끝까지 숨긴다), 이름 둘에 나눠 담아 사이의 글을 감쌀 수 있는 글자 */
const NEVER = /[[\]|#]|%%|~~|==|<[A-Za-z/!?]|--!?>/;
/**
 * 링크로 그려지지 않는 자리(`\\[[…]]`, `[[대상|별칭]]` 이 두 칸으로 갈리는 표)에서 꾸밈이 되는 글자. `_` 는 낱말 가운데(`a_b`)면
 * 꾸밈이 아니다
 */
const RAW_MARK = /[`*$<>]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/u;
/** TeX 에서 뜻이 있는 글자. `%` 는 줄 끝까지 숨기고 나머지는 수식 전체를 깨뜨린다 */
const TEX = /[%{}&^_~$]/;

/** 경로에서 실제로 달라진 칸들만. 폴더만 바뀌면 파일 이름의 특수 글자는 원래 있던 그대로라 문제가 없다 */
function changedParts(before: string, after: string): [string, string] {
  const a = before.trim().split("/");
  const b = after.trim().split("/");
  let tail = 0;
  while (tail < a.length && tail < b.length && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  let head = 0;
  while (head < a.length - tail && head < b.length - tail && a[head] === b[head]) head++;
  return [a.slice(head, a.length - tail).join("/"), b.slice(head, b.length - tail).join("/")];
}

const occurrences = (s: string, mark: string) => s.split(mark).length - 1;

/** 짝을 이루는 글자: 같은 범위의 링크 밖에 하나라도 있거나 고치는 링크 둘 이상에 들면 짝이 생기거나 깨질 수 있다 */
const PAIRED = [
  { mark: "`", chars: /`/, wide: false },
  { mark: "*", chars: /\*/, wide: false },
  // 수식·HTML 블록은 빈 줄을 건넌다
  { mark: "$", chars: /\$/, wide: true },
  { mark: "<", chars: /[<>&]/, wide: true },
] as const;

interface Place {
  /** 링크가 HTML 태그나 마크다운 링크의 주소 안에 있다: 빈칸도 뜻이 있다 */
  strict: boolean;
  /** 앞에서 열린 태그나 링크 제목을 닫을 수 있는 글자 */
  closers: RegExp | null;
}

/** 주석을 걷어 낸 글(미리보기가 읽는 꼴)과, 원래 자리 → 그 글의 자리 */
function withoutComments(content: string, bodyLine: number): { text: string; at: (pos: number) => number } {
  if (!content.includes("%%")) return { text: content, at: (pos) => pos };
  const cuts: { start: number; end: number; text: string }[] = [];
  const state: CommentState = { fence: null, inComment: false };
  let offset = 0;
  for (const [i, line] of content.split("\n").entries()) {
    if (i >= bodyLine) for (const [from, to] of commentSpans(line, state)) cuts.push({ start: offset + from, end: offset + to, text: "" });
    offset += line.length + 1;
  }
  /** removed[i]: cuts[i] 앞까지 걷어 낸 길이 */
  const removed = [0];
  for (const c of cuts) removed.push(removed[removed.length - 1] + c.end - c.start);
  return {
    text: applyEdits(content, cuts),
    at: (pos) => {
      let lo = 0;
      let hi = cuts.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cuts[mid].start <= pos) lo = mid + 1;
        else hi = mid;
      }
      // 주석 안의 자리는 그 주석이 있던 자리로
      const cut = cuts[lo - 1];
      return cut && pos < cut.end ? cut.start - removed[lo - 1] : pos - removed[lo];
    },
  };
}

/** 주소의 어디인가: 앞의 빈칸, 주소 안, 주소 뒤(제목이 올 수 있는 자리) */
type UrlState = "before" | "in" | "after" | null;

/**
 * 자리들이 어떤 문법 안인지. 문단마다(빈 줄에서) 새로 본다. at 은 오름차순. 링크 안의 링크처럼 읽는 법이 여럿이면 하나라도 걸리는 쪽으로 본다
 */
function placesIn(text: string, at: number[]): Place[] {
  const out: Place[] = [];
  let tag = false;
  let closers: RegExp | null = null;
  /** `](주소` */
  let url: UrlState = null;
  let depth = 0;
  /** `[이름]: 주소` */
  let def: UrlState = null;
  let next = 0;
  const blank = /\n[ \t]*\r?\n/y;
  /** 줄에서 처음 나온 `]` 인가 — 참조 정의의 이름에는 대괄호가 없어 줄마다 한 번만 보면 된다 */
  let first = true;
  for (let i = 0; i <= text.length && next < at.length; i++) {
    if (text[i] === "\n") {
      first = true;
      blank.lastIndex = i;
      if (blank.test(text)) {
        tag = false;
        closers = url = def = null;
      }
    }
    while (next < at.length && at[next] <= i) {
      out.push({ strict: tag || [url, def].some((s) => s === "before" || s === "in"), closers });
      next++;
    }
    const c = text[i];
    if (c === undefined) break;
    // `](<주소>)` 의 꺾쇠는 태그가 아니다
    if (c === "<" && url !== "before" && /[A-Za-z/!?]/.test(text[i + 1] ?? "")) {
      tag = true;
      closers ??= /["']/;
    } else if (c === ">") tag = false;
    const space = /\s/.test(c);
    if ((url === "after" || def === "after") && !space) {
      if (c === '"' || c === "'" || c === "(") closers = /["'()]/;
      if (url === "after") url = null;
      if (def === "after") def = null;
    }
    if (space) {
      if (url === "in") url = "after";
      if (def === "in") def = "after";
      continue;
    }
    if (def === "before") def = "in";
    if (url === "before") url = "in";
    const label = c === "]" && first;
    if (c === "]") first = false;
    if (label && text[i + 1] === ":" && definesUrl(text, i)) {
      def = "before";
      i++;
    } else if (c === "]" && text[i + 1] === "(" && url === null) {
      url = "before";
      depth = 0;
      i++;
    } else if (url === "in") {
      if (c === "(") depth++;
      else if (c === ")" && depth-- === 0) url = null;
    }
  }
  return out;
}

/**
 * 수식 자리 [start, end) — web/src/markdown.ts 의 mathBlock(여러 문단에 걸친다)·mathInline 과 같은 규칙. 자리 순서이고,
 * 블록 안의 인라인은 따로 세지 않는다
 */
function mathRanges(content: string): [number, number][] {
  const out: [number, number][] = [];
  if (!content.includes("$")) return out;
  const inline = (text: string, at: number) => {
    for (const part of codeParts(text)) {
      if (part.code) continue;
      const s = part.text;
      for (let i = s.indexOf("$"); i >= 0; i = s.indexOf("$", i)) {
        const open = s[i + 1] === "$" ? 2 : 1;
        let end = s[i - 1] === "\\" || (open === 1 && /\s/.test(s[i + 1] ?? " ")) ? -1 : s.indexOf("$".repeat(open), i + open);
        while (end > 0 && s[end - 1] === "\\") end = s.indexOf("$".repeat(open), end + 1);
        const closed = end > 0 && s.slice(i + open, end).trim() !== "" && (open === 2 || !(/\s/.test(s[end - 1]) || /\d/.test(s[end + 1] ?? "")));
        if (closed) out.push([at + part.at + i, at + part.at + end + open]);
        i = closed ? end + open : i + 1;
      }
    }
  };
  const lines = content.split("\n");
  let text = "";
  let textAt = 0;
  let at = 0;
  for (let i = 0; i < lines.length; i++) {
    const first = lines[i].replace(/^(?:[ \t>]|[-*+] |\d+[.)] )*/, "");
    let to = -1;
    if (first.startsWith("$$")) {
      const rest = first.slice(2).trimEnd();
      if (rest.endsWith("$$") && rest.trim().length > 2) to = i;
      else for (let k = i + 1; k < lines.length && to < 0; k++) if (lines[k].includes("$$")) to = k;
    }
    if (to >= 0 || lines[i].trim() === "") {
      inline(text, textAt);
      text = "";
      const start = at;
      for (const end = Math.max(to, i); i < end; i++) at += lines[i].length + 1;
      if (to >= 0) out.push([start, at + lines[i].length]);
    } else {
      if (!text) textAt = at;
      text += `${lines[i]}\n`;
    }
    at += lines[i].length + 1;
  }
  inline(text, textAt);
  return out;
}

/** 줄 첫머리의 `[이름]:` (참조 정의). 각주 정의 `[^1]:` 뒤는 보통 글이다 */
function definesUrl(text: string, close: number): boolean {
  const line = text.lastIndexOf("\n", close) + 1;
  return /^(?:[ \t>]|[-*+][ \t]|\d+[.)][ \t])*\[(?!\^)[^\][]*$/.test(text.slice(line, close));
}

/** 앞에서 열린 문법과 짝이 될 수 있는 편집을 뺀다. edits 는 자리 순서 */
export function contextual(content: string, bodyLine: number, edits: LinkEdit[]): LinkEdit[] {
  const parts = edits.map((e) => changedParts(content.slice(e.start, e.end), e.text));
  // YAML 값과 위젯(코드 블록)에는 본문 문법이 없다. 값의 뜻은 links.ts 가 YAML·JSON 으로 다시 읽어 본다
  const ok = edits.map((e, i) =>
    e.kind === "yaml" || e.kind === "widget" ? !parts[i].some((p) => p.includes("%%")) : !NEVER.test(parts[i][1]) && !/%%|~~|==/.test(parts[i][0]),
  );
  const special = (i: number) => edits[i].kind !== "yaml" && !parts[i].every((p) => PLAIN.test(p) && !RAW_MARK.test(p));
  if (!edits.some((_, i) => ok[i] && special(i))) return edits.filter((_, i) => ok[i]);

  const links = edits.flatMap((e, i) => (ok[i] && (e.kind === "wiki" || e.kind === "md") && special(i) ? [i] : []));
  if (links.length) {
    const shown = withoutComments(content, bodyLine);
    const byFrom = [...links].sort((a, b) => edits[a].from - edits[b].from);
    const places = placesIn(
      shown.text,
      byFrom.map((i) => shown.at(edits[i].from)),
    );
    for (const [n, i] of byFrom.entries()) if (places[n].strict || places[n].closers?.test(parts[i].join("\n"))) ok[i] = false;
    const math = links.some((i) => ok[i] && TEX.test(parts[i][1])) ? mathRanges(shown.text) : [];
    let m = 0;
    for (const i of links) {
      const start = shown.at(edits[i].start);
      while (m < math.length && math[m][1] <= start) m++;
      if (m < math.length && math[m][0] <= start && TEX.test(parts[i][1])) ok[i] = false;
    }
  }
  let at = 0;
  let piped = false;
  /** 표의 구분 줄(`| --- |`)을 지났고 아직 빈 줄이 없다. 표의 줄은 `|` 로 시작하지 않아도 된다 */
  let table = false;
  for (const [i, e] of edits.entries()) {
    for (; at < e.start; at++) {
      if (content[at] === "|") piped = true;
      if (content[at] !== "\n") continue;
      const line = content.slice(content.lastIndexOf("\n", at - 1) + 1, at);
      piped = false;
      table = line.trim() !== "" && (table || (/^[|:\-\s>]+$/.test(line) && line.includes("|") && line.includes("-")));
    }
    const escaped = content[e.from - 1] === "\\";
    if ((piped || table || escaped) && (e.kind === "wiki" || e.kind === "md") && RAW_MARK.test(parts[i][1])) ok[i] = false;
  }

  /** 같은 범위의 편집끼리 모아 짝 글자를 센다 */
  const pairs = (from: number, to: number, members: number[], wide: boolean) => {
    for (const { mark, chars, wide: w } of PAIRED) {
      if (w !== wide) continue;
      const own = members.filter((i) => ok[i] && edits[i].kind !== "yaml" && chars.test(parts[i].join("\n")) && (edits[i].kind !== "widget" || mark === "<"));
      if (!own.length) continue;
      const outside = occurrences(content.slice(from, to), mark) - occurrences(content.slice(edits[own[0]].start, edits[own[0]].end), mark);
      if (own.length > 1 || outside > 0) for (const i of own) ok[i] = false;
    }
  };
  pairs(
    0,
    content.length,
    edits.map((_, i) => i),
    true,
  );
  const blank = /\n[ \t]*\r?\n/g;
  let from = 0;
  for (let i = 0; i < edits.length;) {
    let to = content.length;
    for (let m = blank.exec(content); ; m = blank.exec(content)) {
      if (!m) break;
      if (m.index >= edits[i].end) {
        to = m.index;
        // 이 빈 줄부터 다음 문단이다
        blank.lastIndex = m.index;
        break;
      }
      from = m.index + 1;
      blank.lastIndex = m.index + 1;
    }
    const members: number[] = [];
    for (; i < edits.length && edits[i].end <= to; i++) members.push(i);
    pairs(from, to, members, false);
  }
  return edits.filter((_, i) => ok[i]);
}

/** 뜻이 있는 글자가 들지 않은 편집. 다시 읽어 어긋난 줄에서는 이것만 남겨 본다 */
export function harmless(content: string, e: LinkEdit): boolean {
  return changedParts(content.slice(e.start, e.end), e.text).every((p) => PLAIN_OR_SPACE.test(p));
}

/** 인라인 코드로 나눈 조각 [글, 시작 자리, 코드인가] */
export function codeParts(line: string): { text: string; at: number; code: boolean }[] {
  let at = 0;
  return line.split(/(`+[^`]*`+)/).map((text, i) => {
    const part = { text, at, code: i % 2 === 1 };
    at += text.length;
    return part;
  });
}

/** 줄 안에서 코드·위키링크·마크다운 링크의 경계 자리들 */
function boundaries(line: string): number[] {
  const out: number[] = [];
  for (const p of codeParts(line)) {
    out.push(p.at);
    if (p.code) continue;
    for (const m of wikilinkMatches(p.text)) {
      const target = m.start + m.bang.length + 2 + m.target.length;
      out.push(-1, p.at + m.start, p.at + target, p.at + target + m.heading.length, p.at + m.end);
    }
    for (const m of mdlinkMatches(p.text)) {
      const url = m.end - 1 - m.title.length;
      out.push(-2, p.at + m.start, p.at + m.start + m.bang.length + 1 + m.label.length, p.at + url, p.at + m.end);
    }
  }
  return out;
}

/** 원래 줄의 자리 → 고친 줄의 자리. 바뀐 글자 안이면 NaN. 편집은 줄 안의 자리, 순서대로 */
function shifter(edits: { start: number; end: number; text: string }[]): (at: number) => number {
  const starts: number[] = [];
  const deltas = [0];
  for (const e of edits) {
    starts.push(e.start);
    deltas.push(deltas[deltas.length - 1] + e.text.length - (e.end - e.start));
  }
  return (at) => {
    let lo = 0;
    let hi = starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] < at) lo = mid + 1;
      else hi = mid;
    }
    return lo > 0 && at < edits[lo - 1].end ? NaN : at + deltas[lo];
  };
}

const moved = (before: number[], after: number[], shift: (at: number) => number) =>
  before.length === after.length && before.every((at, i) => (at < 0 ? at : shift(at)) === after[i]);

export function applyEdits(text: string, edits: { start: number; end: number; text: string }[]): string {
  let out = "";
  let last = 0;
  for (const e of edits) {
    out += text.slice(last, e.start) + e.text;
    last = e.end;
  }
  return out + text.slice(last);
}

/**
 * 고친 뒤를 다시 읽어 링크·코드·주석의 경계가 길이만큼만 옮겨진 줄의 편집을 남긴다. 어긋난 줄은 뜻이 있는 글자가 든 편집을 빼고
 * 다시 보고, 그래도 어긋나면 그 줄은 고치지 않는다. bodyLine: 본문이 시작하는 줄
 */
export function verified(content: string, lines: string[], bodyLine: number, edits: LinkEdit[]): LinkEdit[] {
  // 미리보기는 본문부터, 색인은 프런트매터까지 넣어 주석을 읽는다
  const states: { from: number; now: CommentState }[] =
    content.includes("%%") || edits.some((e) => e.text.includes("%%"))
      ? [...new Set([0, bodyLine])].map((from) => ({ from, now: { fence: null, inComment: false } }))
      : [];
  const out: LinkEdit[] = [];
  let offset = 0;
  let next = 0;
  for (let i = 0; i < lines.length && (next < edits.length || states.length); i++) {
    const line = lines[i];
    const mine: LinkEdit[] = [];
    while (next < edits.length && edits[next].line === i) mine.push(edits[next++]);
    const before = states.filter((s) => i >= s.from).map((s) => ({ was: { ...s.now }, spans: commentSpans(line, s.now).flat(), end: s.now }));
    if (mine.length) {
      const base = offset;
      const marks = i >= bodyLine && mine[0].kind !== "widget" ? boundaries(line) : null;
      const same = (list: LinkEdit[]) => {
        const local = list.map((e) => ({ start: e.start - base, end: e.end - base, text: e.text }));
        const text = applyEdits(line, local);
        const shift = shifter(local);
        if (marks && !moved(marks, boundaries(text), shift)) return false;
        return before.every(({ was, spans, end }) => {
          const state = { ...was };
          const now = commentSpans(text, state).flat();
          return moved(spans, now, shift) && state.fence === end.fence && state.inComment === end.inComment;
        });
      };
      const kept = [mine, mine.filter((e) => harmless(content, e))].find((list) => list.length > 0 && same(list));
      if (kept) out.push(...kept);
    }
    offset += line.length + 1;
    if (next >= edits.length) break;
  }
  return out;
}

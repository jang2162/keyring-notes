import { hasRtl, RTL_RANGE as RTL } from "./bidi.js";
import { mdlinkMatches, previewWikilinkSpans } from "./linkScan.js";
import { closesMath, placesIn } from "./linkPlaces.js";
import { commentSpans, type CommentState } from "./markdown.js";

/**
 * 링크 자동 갱신(links.ts)이 링크의 대상만 바꾸는지 가린다. 새 이름의 글자가 앞에서 열린 문법(코드·수식·HTML·주석·링크의 주소와 제목)을
 * 닫거나 새로 열면 링크 밖의 글이 생기거나 숨는다.
 *
 * 모든 노트를 두 겹으로 본다. contextual 은 이름의 글자가 그 자리에서 뜻을 얻는지 보고, verified 는 줄마다 고친 뒤를 다시 읽어
 * 링크·코드·주석의 경계가 그대로인지 견준다. 잠긴 노트는 그 앞에 lockSafe 를 더한다 — 이름은 에이전트가 정하므로, 막을 글자를 세지 않고
 * 허용한 글자만 받는다. 모두 글의 길이에 비례한다.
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

/** 어디에 있어도 문법이 되지 않고 둘레의 글에 영향도 없는 글자 */
const PLAIN = new RegExp(`^(?:(?![${RTL}])[\\p{L}\\p{N}\\p{M}/.-])*$`, "u");
const PLAIN_OR_SPACE = /^[\p{L}\p{N}\p{M} /._-]*$/u;
/** 보이지 않으면서 둘레의 글을 뒤집거나 줄을 나누는 글자: 방향 문자와 줄 구분 문자 */
const HIDDEN = /[\u0085\u061C\u200E\u200F\u2028-\u202E\u2066-\u2069]/;
/**
 * 본문의 어느 자리에 있어도 링크 밖에 영향을 줄 수 있는 것: 주석, 수식 블록, 태그, HTML 엔티티(HTML 블록 안에서는 글자로 풀린다),
 * `]>`(제목의 위치 속성에 들면 정화기가 속성을 지워 그 제목으로 가는 링크가 안 듣는다)
 */
const NEVER = /%%|\$\$|<[A-Za-z/!?]|(?:--!?|\])>|\?>|&(?:#|[A-Za-z][A-Za-z0-9]*;|[lg]t|[LG]T)/;
/**
 * 링크로 그려지지 않고 글자 그대로 보이는 자리(`\\[[…]]`, `[[대상|별칭]]` 이 두 칸으로 갈리는 표, HTML 블록)에서 꾸밈이 되는 글자. `_` 는
 * 낱말 가운데(`a_b`)면 꾸밈이 아니고, `@` 는 메일 주소로 읽혀 링크가 된다. 오른쪽에서 왼쪽으로 쓰는 글자는 링크의 격리(unicode-bidi)가 없어 옆 글의 순서를 바꾼다
 */
const RAW_MARK = new RegExp(`[\`*$<>@[\\]]|~~|==|(?<![\\p{L}\\p{N}])_|_(?![\\p{L}\\p{N}])|[${RTL}]`, "u");
/** TeX 에서 뜻이 있는 글자. `%` 는 줄 끝까지 숨기고 나머지는 수식 전체를 깨뜨린다 */
const TEX = /[%{}&^_~$]/;

/** 편집에서 실제로 달라진 이름 [원래, 새것]. 폴더만 바뀌면 파일 이름의 특수 글자는 원래 있던 그대로라 문제가 없다 */
function changed(content: string, e: LinkEdit): [string, string] {
  const was = content.slice(e.start, e.end);
  const now = e.text;
  const edge = (c: string) => "/[]|#\"'".includes(c);
  const least = Math.min(was.length, now.length);
  let a = 0;
  while (a < least && was[a] === now[a]) a++;
  let z = 0;
  while (z < least - a && was[was.length - 1 - z] === now[now.length - 1 - z]) z++;
  // 이름의 가운데에서 갈라졌으면 그 이름 전체를 본다
  while (a > 0 && !edge(was[a - 1])) a--;
  while (z > 0 && !edge(was[was.length - z])) z--;
  return [was.slice(a, was.length - z), now.slice(a, now.length - z)];
}

const PICTURE = "\\p{Extended_Pictographic}[\\p{M}\\p{Emoji_Modifier}]{0,8}";
/** 결합 문자는 글자에 붙은 몇 개까지다. 글자 없이 시작하면 앞의 글에 붙고, 수십 개를 쌓으면 윗줄과 아랫줄을 덮는다 */
const ALLOWED = new RegExp(`^(?:[\\p{L}\\p{N}]\\p{M}{0,8}|(?![\\p{L}\\p{N}])${PICTURE}(?:\\u200D${PICTURE})*|\\p{Regional_Indicator}|[ /._,()-])*$`, "u");

/** 잠긴 노트에 적어도 되는 편집인가. 이름이 아니라 적는 글(퍼센트 인코딩과 YAML 따옴표까지 끝난 것)을 본다 */
export function lockSafe(content: string, e: LinkEdit): boolean {
  const now = changed(content, e)[1];
  // YAML 값은 원문으로 보이고 링크의 격리가 없다. 같은 줄에 뒤따르는 글이 있으면 그 순서가 바뀌어 보인다
  if (e.kind === "yaml" && hasRtl(now) && /^[^\n]*[^\s"'\]]/.test(content.slice(e.end, e.end + 1000))) return false;
  let depth = 0;
  for (const c of now) {
    if (c === "(") depth++;
    else if (c === ")" && --depth < 0) return false;
  }
  return depth === 0 && ALLOWED.test(e.kind === "md" ? now.replace(/%[0-9a-f]{2}/gi, "") : now);
}

/** 주석을 걷어 낸 글(미리보기가 읽는 꼴)과, 원래 자리 → 그 글의 자리 */
function withoutComments(content: string): { text: string; at: (pos: number) => number } {
  if (!content.includes("%%")) return { text: content, at: (pos) => pos };
  const cuts: { start: number; end: number; text: string }[] = [];
  const state: CommentState = { fence: null, inComment: false };
  let offset = 0;
  for (const line of content.split("\n")) {
    for (const [from, to] of commentSpans(line, state)) cuts.push({ start: offset + from, end: offset + to, text: "" });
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

/** 새 이름의 글자가 그 자리에서 뜻을 얻는 편집을 뺀다. edits 는 자리 순서, bodyLine 은 본문이 시작하는 줄 */
export function contextual(content: string, bodyLine: number, edits: LinkEdit[]): LinkEdit[] {
  const parts = edits.map((e) => changed(content, e));
  const some = (i: number, re: RegExp) => parts[i].some((p) => re.test(p));
  const ok = edits.map((e, i) => {
    if (HIDDEN.test(parts[i][1])) return false;
    // YAML 값과 위젯(코드 블록)에는 본문 문법이 없다. 값의 뜻은 links.ts 가 YAML·JSON 으로 다시 읽어 본다
    return e.kind === "yaml" || e.kind === "widget" ? !some(i, /%%/) : !NEVER.test(parts[i][1]) && !some(i, /%%|\$\$/);
  });
  const links = edits.flatMap((e, i) => (ok[i] && (e.kind === "wiki" || e.kind === "md") && !parts[i].every((p) => PLAIN.test(p)) ? [i] : []));
  if (!links.length) return edits.filter((_, i) => ok[i]);
  links.sort((a, b) => edits[a].from - edits[b].from);
  // 프런트매터의 목록이나 기호가 본문까지 이어지는 것으로 읽히지 않게 본문만 훑는다
  let body = 0;
  for (let i = 0; i < bodyLine; i++) body = content.indexOf("\n", body) + 1;
  const shown = withoutComments(content.slice(body));
  const places = placesIn(
    shown.text,
    links.map((i) => shown.at(edits[i].from - body)),
  );
  for (const [n, i] of links.entries()) {
    const e = edits[i];
    const place = places[n];
    const [was, now] = parts[i];
    const raw = place.literal || (e.kind === "wiki" && !place.link);
    // 주소의 `|` 가 표의 칸을 가른다. 미리보기에서는 링크가 아니고, 고치면 칸의 수가 달라진다
    const split = e.kind === "md" && shown.at(e.end - body) > place.end;
    // 앞에서 열린 `$` 는 처음 만나는 `$` 로만 닫힌다
    const at = e.text.indexOf("$");
    const math = at < 0 ? was.includes("$") : closesMath(e.text[at - 1] ?? content[e.start - 1], e.text[at + 1] ?? content[e.end]);
    ok[i] = !(
      place.strict ||
      split ||
      (raw && some(i, RAW_MARK)) ||
      (place.tex && some(i, TEX)) ||
      (place.dollar && math) ||
      [...place.closers].some((c) => was.includes(c) || now.includes(c))
    );
  }
  return edits.filter((_, i) => ok[i]);
}

/** 뜻이 있는 글자가 들지 않은 편집. 다시 읽어 어긋난 줄에서는 이것만 남겨 본다 */
export function harmless(content: string, e: LinkEdit): boolean {
  return changed(content, e).every((p) => PLAIN_OR_SPACE.test(p));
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

/** 줄 안에서 코드·위키링크·마크다운 링크의 경계 자리들. 위키링크는 미리보기처럼 읽는다(이름에 `]` 하나가 들어도 링크다) */
function boundaries(line: string): number[] {
  const out: number[] = [];
  for (const p of codeParts(line)) {
    out.push(p.at);
    if (p.code) continue;
    let last = 0;
    for (const [from, to] of previewWikilinkSpans(p.text)) {
      if (from < last) continue;
      last = to;
      const inner = p.text.slice(from + 2, to - 2);
      const target = inner.split(/[|#]/, 1)[0].length;
      const heading = inner.split("|", 1)[0].length;
      out.push(-1, p.at + from, p.at + from + 2 + target, p.at + from + 2 + Math.max(target, heading), p.at + to);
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
      for (const e of kept ?? []) out.push(e);
    }
    offset += line.length + 1;
    if (next >= edits.length) break;
  }
  return out;
}

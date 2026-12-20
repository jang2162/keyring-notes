import { parse as parseYaml } from "yaml";
import { PathError } from "./errors.js";
import { dailyLinkDate, dailyNotesOn, type DailyLookup } from "./daily.js";
import { widgetFileRefs } from "./keyringWidget.js";
import { hasRtl, linkParts } from "./bidi.js";
import { wikilinkLabels, wikilinkMatches } from "./linkScan.js";

export interface Heading {
  level: number;
  text: string;
  /** 1부터 시작하는 줄 번호. */
  line: number;
  /** 하위 제목까지 포함한 섹션의 마지막 줄. */
  endLine: number;
}

export interface Frontmatter {
  data: Record<string, unknown> | null;
  /** 프런트매터가 차지하는 줄 수(구분선 포함). 없으면 0. */
  lines: number;
  error?: string;
}

export interface FrontmatterBlock {
  /** 여는 줄과 닫는 줄 사이의 YAML(닫는 줄 바로 앞 줄바꿈은 뺀다) */
  yaml: string;
  /** 닫는 줄의 번호(0부터, 여는 줄이 0) */
  closeLine: number;
  /** 닫는 줄 바로 뒤, 본문이 시작하는 자리 */
  end: number;
}

const FM_CLOSE_LINE = /^(?:---|\.\.\.)[ \t]*(?:\r?\n)?$/;

/**
 * 맨 앞 프런트매터 블록의 자리(BOM 을 뗀 글을 받는다). 없으면 null.
 * 닫는 구분선은 줄 전체가 `---` 나 `...`(뒤 공백 허용)일 때만 인정한다. 줄 안의 것까지 닫는 줄로 보면 값이
 * `...`·`---` 로 끝나는 문서를 고칠 때 그 뒤 속성이 본문으로 밀려난다.
 * 읽기와 고치기(속성·공통 설정·수정 시각)가 전부 이 판정을 쓴다 — 판정이 갈리면 읽을 때는 멀쩡한 문서가 고칠 때 깨진다.
 */
export function frontmatterBlock(text: string): FrontmatterBlock | null {
  const open = /^---\r?\n/.exec(text);
  if (!open) return null;
  let start = open[0].length;
  for (let closeLine = 1; start < text.length; closeLine++) {
    const nl = text.indexOf("\n", start);
    const end = nl < 0 ? text.length : nl + 1;
    if (FM_CLOSE_LINE.test(text.slice(start, end))) return { yaml: text.slice(open[0].length, start).replace(/\r?\n$/, ""), closeLine, end };
    start = end;
  }
  return null;
}

/** 맨 앞 BOM(Windows 편집기에서 온 파일)은 건너뛴다 — 줄 수는 그대로다 */
const leadingBlock = (content: string) => frontmatterBlock(content.startsWith("\uFEFF") ? content.slice(1) : content);

/** 프런트매터가 차지하는 줄 수(구분선 포함). 없으면 0. 줄 수만 필요하면 YAML 을 해석하는 parseFrontmatter 대신 쓴다 */
export function frontmatterLineCount(content: string): number {
  const block = leadingBlock(content);
  return block ? block.closeLine + 1 : 0;
}

export function parseFrontmatter(content: string): Frontmatter {
  const block = leadingBlock(content);
  if (!block) return { data: null, lines: 0 };
  const lines = block.closeLine + 1;
  try {
    const data = parseYaml(block.yaml);
    if (data === null || data === undefined) return { data: {}, lines };
    if (typeof data !== "object" || Array.isArray(data)) return { data: null, lines, error: "프런트매터가 객체가 아닙니다" };
    return { data: JSON.parse(JSON.stringify(data)) as Record<string, unknown>, lines };
  } catch (e) {
    return { data: null, lines, error: e instanceof Error ? e.message.split("\n")[0] : String(e) };
  }
}

const SPACE = 32;
const TAB = 9;
const HASH = 35;

/**
 * ATX 제목 줄 하나. 앞머리(`#` 과 첫 공백)만 정규식으로 잡고, 꼬리의 닫는 `#` 과 공백은 뒤에서부터 걷는다.
 * 꼬리까지 정규식 하나로 잡으면(`(.*?)[ \t]*#*[ \t]*$`) 같은 공백을 여러 조각이 나눠 가져 공백 수의 세제곱으로 느려지고,
 * 그런 줄 하나가 색인을 멈춘다(`pnpm --filter @keyring-notes/core test headings` 가 공백 20,000칸으로 잰다).
 */
function atxHeading(line: string): { level: number; text: string } | null {
  const open = /^ {0,3}(#{1,6})[ \t]+/.exec(line);
  // 줄 안에 CR·줄 구분 문자(U+2028·U+2029)가 남은 줄은 제목이 아니다 — 정규식의 `.` 이 건너지 못해 제목으로 읽히지 않던 줄이라 그대로 둔다
  if (!open || /[\r\u2028\u2029]/.test(line)) return null;
  const from = open[0].length;
  let end = line.length;
  const blank = () => {
    while (end > from && (line.charCodeAt(end - 1) === SPACE || line.charCodeAt(end - 1) === TAB)) end--;
  };
  blank();
  while (end > from && line.charCodeAt(end - 1) === HASH) end--;
  blank();
  return { level: open[1].length, text: line.slice(from, end).trim() };
}

/** 코드 블록 밖의 ATX 제목(`#`~`######`)을 찾는다. */
export function headings(content: string): Heading[] {
  const lines = content.split("\n");
  const out: Heading[] = [];
  let fence: string | null = null;
  for (let i = frontmatterLineCount(content); i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, "");
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (fence === null) fence = f[1][0].repeat(f[1].length);
      else if (f[1].startsWith(fence)) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const h = atxHeading(line);
    if (h) out.push({ level: h.level, text: h.text, line: i + 1, endLine: lines.length });
  }
  // 섹션은 같거나 높은 수준의 다음 제목 앞에서 끝난다. 아직 안 끝난 제목만 쌓아 두고 한 번 훑는다 —
  // 제목마다 뒤쪽을 다시 찾으면 제목 수의 제곱이 된다(제목만 수만 줄인 문서에서 색인이 수십 초 멈춘다)
  const open: Heading[] = [];
  for (const h of out) {
    while (open.length && open[open.length - 1].level >= h.level) open.pop()!.endLine = h.line - 1;
    open.push(h);
  }
  return out;
}

export interface Section {
  heading: string | null;
  startLine: number;
  endLine: number;
  totalLines: number;
  content: string;
}

/** 줄 번호(0부터) → 그 줄이 든 펜스 코드 블록의 여는 줄과 닫는 줄. 닫히지 않은 블록은 문서 끝까지다 */
type CodeBlocks = Map<number, { start: number; end: number }>;

/**
 * 펜스 코드 블록을 찾는다. 판정은 headings() 와 같고, 목록 안에 네 칸 넘게 들여 쓴 펜스는 닫는 펜스가 있을 때만 더한다
 * (닫히지 않은 것까지 세면 들여 쓴 코드의 펜스 글자 하나가 문서 나머지를 코드로 만든다)
 */
function codeBlocks(lines: string[], from: number): CodeBlocks {
  const out: CodeBlocks = new Map();
  // 닫는 줄은 펜스 줄에서만 찾는다. 모든 줄을 훑으면 닫히지 않은 펜스마다 문서 끝까지 다시 읽는다
  const fences: { line: number; mark: string; deep: boolean }[] = [];
  for (let i = from; i < lines.length; i++) {
    const f = /^(\s*)(`{3,}|~{3,})/.exec(lines[i]);
    if (f) fences.push({ line: i, mark: f[2], deep: !/^ {0,3}$/.test(f[1]) });
  }
  for (let k = 0; k < fences.length; k++) {
    const open = fences[k];
    let c = k + 1;
    while (c < fences.length && ((fences[c].deep && !open.deep) || !fences[c].mark.startsWith(open.mark))) c++;
    if (c === fences.length && open.deep) continue;
    const end = c < fences.length ? fences[c].line : lines.length - 1;
    for (let i = open.line; i <= end; i++) out.set(i, { start: open.line, end });
    k = c;
  }
  return out;
}

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
const QUOTE = /^ {0,3}>/;
/** 문단 바로 아래에서 그 문단을 제목으로 만드는 밑줄. 하나뿐인 `-` 는 빈 목록 항목과 가릴 수 없어 빼 둔다 */
const UNDERLINE = /^ {0,3}(?:=+|-{2,})[ \t]*$/;

// 아래 둘은 공백을 여러 조각이 나눠 갖는 정규식을 쓰지 않는다(atxHeading 과 같은 까닭)

/** 구분선. 붙여 쓴 `---` 는 바로 위가 글이면 제목 밑줄이라 UNDERLINE 이 본다 */
function isRule(line: string): boolean {
  return !/^(?:\t| {4})/.test(line) && !UNDERLINE.test(line) && /^(?:\*{3,}|_{3,}|-{3,})$/.test(line.replace(/[ \t]/g, ""));
}

/** 표의 제목 줄 아래 구분 줄(`| --- | :-: |`) */
function isTableDelimiter(line: string): boolean {
  if (!line.includes("|")) return false;
  const cells = line.split("|").map((c) => c.trim());
  if (!cells[0]) cells.shift();
  if (!cells[cells.length - 1]) cells.pop();
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c));
}

/** 블록 ID 를 찾을 때 함께 쓰는 문서의 모양 */
function blockLines(content: string, id: string) {
  const lines = content.split("\n").map((l) => l.replace(/\r$/, ""));
  const from = frontmatterLineCount(content);
  const code = codeBlocks(lines, from);
  const esc = id.replace(/^\^/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const own = new RegExp(`^\\s*\\^${esc}\\s*$`);
  const tail = new RegExp(`\\s\\^${esc}\\s*$`);
  // 프런트매터와 코드 블록 안의 `^id` 는 블록 ID 가 아니다(미리보기도 붙이지 않는다)
  const at = lines.flatMap((l, i) => (i >= from && !code.has(i) && (tail.test(l) || own.test(l)) ? [i] : []));
  return { lines, from, code, at, own };
}

/** 블록 ID 표시가 있는 줄 번호들(1부터). blockRange 는 이 중 첫 줄의 블록을 고른다 */
export function blockIdLines(content: string, id: string): number[] {
  return blockLines(content, id).at.map((i) => i + 1);
}

/**
 * 블록 ID(`^id`)가 붙은 블록의 줄 범위(1부터, 포함). 줄 끝에 ` ^id`면 그 문단이나 목록 항목(이어진 줄까지, 중첩한 항목은 빼고),
 * `^id`만 있는 줄이면 바로 앞 블록 전체(표·인용·목록·코드 블록 등). 없으면 null.
 * 편집(editDocument.ts)이 이 범위를 지우고 바꾸므로 블록이 아닌 줄(프런트매터·제목·바로 위의 다른 블록)을 넣지 않는다 —
 * 읽기에서는 글이 더 딸려 올 뿐이지만 편집에서는 그 줄이 조용히 사라진다.
 */
export function blockRange(content: string, id: string): { start: number; end: number } | null {
  const { lines, from, code, at: found, own } = blockLines(content, id);
  if (found.length === 0) return null;
  let at = found[0];
  /** `^id` 만 있는 줄: 앞 블록 전체를 가리킨다 */
  const whole = own.test(lines[at]);
  if (whole) {
    at--;
    while (at >= from && !lines[at].trim()) at--;
    if (at < from) return null;
  }
  if (atxHeading(lines[at])) return { start: at + 1, end: at + 1 };

  const blank = (i: number) => !lines[i].trim();
  const item = (i: number) => LIST_ITEM.test(lines[i]) && !isRule(lines[i]);
  const tableHead = (i: number) => lines[i].includes("|") && i + 1 < lines.length && isTableDelimiter(lines[i + 1]);
  /** 바로 위 줄이 글이어도 새 블록을 시작하는 줄인지 */
  const begins = (i: number) => isRule(lines[i]) || (QUOTE.test(lines[i]) && (i === from || !QUOTE.test(lines[i - 1]))) || tableHead(i) || (!whole && item(i));

  let start = at;
  let end = at;
  const inCode = code.get(at);
  if (inCode) {
    start = inCode.start;
    end = inCode.end;
    // 들여 쓰지 않은 코드 블록은 그 자체가 블록이다. 들여 썼으면 목록 항목에 든 것일 수 있어 위를 더 본다
    if (!/^\s/.test(lines[start])) return { start: start + 1, end: end + 1 };
  }
  while (start > from && !blank(start - 1) && (code.has(start) || !begins(start))) {
    const above = code.get(start - 1);
    if (above) {
      if (!whole || !/^\s/.test(lines[above.start])) break;
      start = above.start;
    } else {
      if (atxHeading(lines[start - 1]) || isRule(lines[start - 1]) || UNDERLINE.test(lines[start - 1])) break;
      start--;
    }
  }
  if (whole) {
    // 목록이면 첫 항목부터(목록을 여는 글은 다른 블록이다). 빈 줄 없이 붙어도 표시(`-`·`*`·`1.`·`1)`)가 다르면 다른 목록이라 마지막 목록만 고른다.
    // 항목이 없으면 들여 쓴 코드 블록만
    let first = -1;
    let kind = "";
    let width = 0;
    for (let i = start; i <= at; i++) {
      const m = !code.has(i) && item(i) ? /^(\s*)(\d*)([-*+.)])\s/.exec(lines[i]) : null;
      // 앞 항목의 글 자리보다 깊이 들여 썼으면 그 항목에 든 목록이다
      if (!m || (first >= 0 && m[1].length >= width)) continue;
      if (kind !== m[3]) first = i;
      kind = m[3];
      width = m[0].length;
    }
    if (first >= 0) return { start: first + 1, end: end + 1 };
    return { start: (inCode?.start ?? start) + 1, end: end + 1 };
  }
  while (end + 1 < lines.length && !blank(end + 1) && !own.test(lines[end + 1]) && !code.has(end + 1) && !atxHeading(lines[end + 1]) && !begins(end + 1)) {
    if (UNDERLINE.test(lines[end + 1])) {
      // 목록·인용 아래의 `---` 는 구분선이다
      if (!item(start) && !QUOTE.test(lines[start])) end++;
      break;
    }
    end++;
  }
  return { start: start + 1, end: end + 1 };
}

/** 블록 ID가 붙은 블록의 원문(` ^id` 표시는 뺀다). 없으면 null. */
export function blockText(content: string, id: string): string | null {
  const r = blockRange(content, id);
  if (!r) return null;
  const tail = new RegExp(`\\s\\^${id.replace(/^\^/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`);
  return content
    .split("\n")
    .slice(r.start - 1, r.end)
    .map((l) => l.replace(tail, ""))
    .join("\n");
}

/** `#제목` 또는 `#^블록`이 문서에 있는지(출처 점검용) */
export function anchorExists(content: string, anchor: string): boolean {
  if (anchor.startsWith("^")) return blockRange(content, anchor.slice(1)) !== null;
  try {
    section(content, { heading: anchor });
    return true;
  } catch {
    return false;
  }
}

/** 제목 이름(대소문자 무시)이나 `상위 > 하위` 경로에 맞는 제목인지 보는 함수(headings 결과의 번호를 받는다) */
export function headingMatcher(hs: Heading[], heading: string): (idx: number) => boolean {
  const want = heading
    .split(">")
    .map((s) =>
      s
        .trim()
        .replace(/^#+\s*/, "")
        .toLowerCase(),
    )
    .filter(Boolean);
  return (idx) => {
    if (hs[idx].text.toLowerCase() !== want[want.length - 1]) return false;
    // 상위 제목 경로 확인
    let level = hs[idx].level;
    let wi = want.length - 2;
    for (let j = idx - 1; j >= 0 && wi >= 0; j--) {
      if (hs[j].level < level) {
        if (hs[j].text.toLowerCase() === want[wi]) wi--;
        level = hs[j].level;
      }
    }
    return wi < 0;
  };
}

/**
 * 제목 이름(대소문자 무시) 또는 줄 범위로 문서 일부를 자른다.
 * 제목은 "상위 > 하위"처럼 경로로 좁힐 수 있고, `^id`면 그 블록(블록 ID)이다.
 */
export function section(content: string, opts: { heading?: string; startLine?: number; endLine?: number }): Section {
  const lines = content.split("\n");
  const total = lines.length;
  let start: number;
  let end: number;
  let headingText: string | null = null;
  if (opts.heading?.trim().startsWith("^")) {
    const id = opts.heading.trim().slice(1);
    const r = blockRange(content, id);
    if (!r) throw new PathError("block_missing", { id });
    return { heading: `^${id}`, startLine: r.start, endLine: r.end, totalLines: total, content: lines.slice(r.start - 1, r.end).join("\n") };
  }
  if (opts.heading) {
    const hs = headings(content);
    const matches = headingMatcher(hs, opts.heading);
    const match = hs.find((_, idx) => matches(idx));
    if (!match) throw new PathError("heading_missing", { heading: opts.heading });
    start = match.line;
    end = match.endLine;
    headingText = match.text;
  } else {
    start = Math.max(1, opts.startLine ?? 1);
    end = Math.min(total, opts.endLine ?? total);
    if (start > end) throw new PathError("line_range");
  }
  return { heading: headingText, startLine: start, endLine: end, totalLines: total, content: lines.slice(start - 1, end).join("\n") };
}

/** 주석을 줄 단위로 읽는 동안의 상태. 처음은 `{ fence: null, inComment: false }` */
export interface CommentState {
  fence: string | null;
  inComment: boolean;
}

/**
 * 한 줄에서 주석인 구간들 `[시작, 끝)`(%% 포함). state 를 다음 줄 것으로 바꾼다.
 * 펜스도 `%%` 도 없는 줄은 상태를 바꾸지 않는다 — Live Preview 의 목차가 이것에 기대 그런 줄을 건너뛴다(web 의 tocMarks.ts)
 */
export function commentSpans(line: string, state: CommentState): [number, number][] {
  if (!state.inComment) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (state.fence === null) state.fence = f[1][0].repeat(f[1].length);
      else if (f[1].startsWith(state.fence)) state.fence = null;
      return [];
    }
    if (state.fence !== null) return [];
  }
  const spans: [number, number][] = [];
  let start = 0;
  let pos = 0;
  // 앞서 찾은 자리가 아직 앞에 있으면 다시 찾지 않는다 — 주석마다 줄 끝까지 백틱을 찾으면 긴 한 줄에서 길이의 제곱이 된다
  const from = (known: number, mark: string) => {
    if (known >= pos) return known;
    const at = line.indexOf(mark, pos);
    return at < 0 ? Infinity : at;
  };
  let tick = -1;
  let pct = -1;
  while (pos < line.length) {
    pct = from(pct, "%%");
    if (pct === Infinity) break;
    if (state.inComment) {
      state.inComment = false;
      pos = pct + 2;
      spans.push([start, pos]);
      continue;
    }
    tick = from(tick, "`");
    if (tick < pct) {
      // 인라인 코드: 같은 길이의 백틱까지 그대로
      let open = tick;
      while (line[open] === "`") open++;
      const close = line.indexOf(line.slice(tick, open), open);
      pos = close < 0 ? open : close + open - tick;
      continue;
    }
    state.inComment = true;
    start = pct;
    pos = pct + 2;
  }
  if (state.inComment) spans.push([start, line.length]);
  return spans;
}

/**
 * Obsidian 주석 `%%…%%`(여러 줄 가능)을 지운다. 줄바꿈은 남겨 줄 번호(할 일 체크 등)가 그대로다.
 * 펜스 코드 블록과 인라인 코드 안의 %%는 주석이 아니다.
 * 주석 안의 링크·태그·할 일은 Obsidian처럼 세지 않는다(미리보기에서도 보이지 않는 내용이라).
 */
export function stripComments(content: string): string {
  if (!content.includes("%%")) return content;
  const state: CommentState = { fence: null, inComment: false };
  return content
    .split("\n")
    .map((line) => {
      let out = "";
      let pos = 0;
      for (const [from, to] of commentSpans(line, state)) {
        out += line.slice(pos, from);
        pos = to;
      }
      return out + line.slice(pos);
    })
    .join("\n");
}

/** `[[대상#제목|별칭]]` 위키링크 대상 이름들(코드 블록·주석 밖, 중복 제거). */
export function wikilinkTargets(content: string): string[] {
  content = stripComments(content);
  const out = new Set<string>();
  let fence = false;
  // 프런트매터(sources 등)의 [[ ]]는 본문 링크로 세지 않는다. 출처는 sourceTargets로 따로 다룬다.
  const lines = content.split("\n").slice(parseFrontmatter(content).lines);
  for (const line of lines) {
    if (/^ {0,3}(`{3,}|~{3,})/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    for (const m of wikilinkMatches(line.replace(/`[^`]*`/g, ""))) {
      const t = m.target.trim();
      if (t) out.add(t);
    }
  }
  return [...out];
}

export interface ResolveOptions {
  /**
   * 링크를 쓴 문서 경로. 주면 그 문서의 워크스페이스(볼트 루트 노드) 안에서 먼저 찾고, 없으면 볼트 전체에서 찾는다.
   * `[[업무/…]]`처럼 경로를 쓰면 그 경로가 정확히 맞는 것이 늘 먼저다.
   */
  from?: string | null;
  /** 워크스페이스별 데일리 설정: 주면 `[[2026-10-07]]`처럼 날짜만 쓴 링크가 그날 데일리 노트(날짜 뒤 제목 포함)를 가리킨다 */
  daily?: DailyLookup | null;
}

/** 경로의 워크스페이스(맨 앞 이름. 루트의 X.md는 X) */
function wsOf(p: string): string | null {
  const i = p.indexOf("/");
  if (i >= 0) return p.slice(0, i);
  return /\.md$/i.test(p) ? p.slice(0, -3) : null;
}

/**
 * 링크 해석용 경로 색인(같은 목록으로 여러 번 해석할 때 미리 만들어 둔다: 웹 미리보기·트리).
 */
export class LinkIndex {
  readonly paths: string[];
  private exact = new Map<string, string>();
  /** 파일 이름(소문자) → 경로들 */
  private byBase = new Map<string, string[]>();

  constructor(paths: Iterable<string>) {
    this.paths = [...paths];
    for (const p of this.paths) {
      const l = p.toLowerCase();
      if (!this.exact.has(l)) this.exact.set(l, p);
      const base = l.slice(l.lastIndexOf("/") + 1);
      const list = this.byBase.get(base);
      if (list) list.push(p);
      else this.byBase.set(base, [p]);
    }
  }

  /** 정확한 경로(대소문자 무시) */
  get(path: string): string | null {
    return this.exact.get(path.toLowerCase()) ?? null;
  }

  /**
   * Obsidian식 링크 해석: 정확한 경로가 없으면 같은 파일 이름 중 가장 얕은 경로. 링크를 쓴 문서(from)가 있으면
   * 그 워크스페이스 안의 것이 먼저다. 그래도 없고 대상이 데일리 날짜면 그날 데일리 노트(같은 워크스페이스 먼저,
   * 날짜만 있는 이름 먼저). 정확한 이름의 문서가 늘 먼저다.
   */
  resolve(target: string, opts: ResolveOptions = {}): string | null {
    const t = target.trim().replace(/^\/+/, "").toLowerCase();
    if (!t) return null;
    const candidates = /\.[a-z0-9]+$/i.test(t) ? [t] : [`${t}.md`, t];
    for (const c of candidates) {
      const exact = this.exact.get(c);
      if (exact) return exact;
    }
    const ws = opts.from ? wsOf(opts.from) : null;
    const shallowest = (hits: string[]) => [...hits].sort((a, b) => a.split("/").length - b.split("/").length || (a < b ? -1 : a > b ? 1 : 0))[0];
    const byName = (inWs: boolean): string | null => {
      for (const c of candidates) {
        const base = c.slice(c.lastIndexOf("/") + 1);
        const hits = (this.byBase.get(base) ?? []).filter((p) => {
          const l = p.toLowerCase();
          return (l === c || l.endsWith("/" + c)) && (!inWs || wsOf(p) === ws);
        });
        if (hits.length) return shallowest(hits);
      }
      return null;
    };
    const byDaily = (which: "here" | "others" | "all"): string | null => {
      if (!opts.daily) return null;
      for (const { workspace, config } of opts.daily.all()) {
        if ((which === "here" && workspace !== ws) || (which === "others" && workspace === ws)) continue;
        const day = dailyLinkDate(target, config);
        const hit = day ? dailyNotesOn(this.paths, config, day)[0] : undefined;
        if (hit) return hit.path;
      }
      return null;
    };
    // 같은 워크스페이스(이름 → 그날 데일리 노트) → 볼트 전체(이름 → 다른 워크스페이스의 데일리 노트)
    if (ws !== null) return byName(true) ?? byDaily("here") ?? byName(false) ?? byDaily("others");
    return byName(false) ?? byDaily("all");
  }
}

/** 링크 해석(LinkIndex.resolve). 같은 경로 목록으로 여러 번 해석하면 LinkIndex를 만들어 넘긴다 */
export function resolveLink(target: string, paths: string[] | LinkIndex, opts: ResolveOptions = {}): string | null {
  return (paths instanceof LinkIndex ? paths : new LinkIndex(paths)).resolve(target, opts);
}

export interface TaskItem {
  /** 1부터 시작하는 문서 전체 기준 줄 번호. */
  line: number;
  done: boolean;
  text: string;
}

/**
 * 프런트매터 sources(출처) 목록의 링크 대상. "[[경로|이름]]", "[[경로#제목]]", "경로", "경로.md" 모두 받는다.
 * URL(http…)은 볼트 문서가 아니므로 뺀다.
 */
export function sourceTargets(frontmatter: Record<string, unknown> | null): string[] {
  return [...new Set(sourceRefs(frontmatter).map((r) => r.target))];
}

/**
 * sources 항목마다 대상과 위치(`#제목`·`#^블록`). "[[원본#^p3|문단]]"처럼 원본의 문단을 가리키는 인용.
 */
export function sourceRefs(frontmatter: Record<string, unknown> | null): { target: string; anchor?: string }[] {
  const raw = frontmatter?.sources ?? frontmatter?.source;
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  const out: { target: string; anchor?: string }[] = [];
  const seen = new Set<string>();
  for (const v of list) {
    if (typeof v !== "string") continue;
    const ref = v
      .trim()
      .replace(/^\[\[|\]\]$/g, "")
      .split("|")[0];
    const hash = ref.indexOf("#");
    const t = (hash < 0 ? ref : ref.slice(0, hash)).trim();
    const anchor = hash < 0 ? undefined : ref.slice(hash + 1).trim() || undefined;
    if (!t || /^[a-z]+:\/\//i.test(t)) continue;
    const key = `${t}#${anchor ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(anchor ? { target: t, anchor } : { target: t });
  }
  return out;
}

export interface Analysis {
  /** 프런트매터 sources의 링크 대상 */
  sources: string[];
  title: string;
  /** 한 줄 요약: 프런트매터 summary/description, 없으면 본문 첫 문단. */
  summary: string;
  /** summary 에서 위키링크였던 자리 [처음, 다음](summaryOf). 화면이 방향을 격리해 그린다 */
  summaryLinks?: [number, number][];
  frontmatter: Record<string, unknown> | null;
  tags: string[];
  links: string[];
  tasks: TaskItem[];
}

const TASK_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/;
// Obsidian 태그: 글자·숫자·_·-·/ 로 이루어지고 숫자만으로 된 것은 제외
const TAG_RE = /(?:^|[\s(])#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu;

function normalizeTag(t: string): string {
  return t.replace(/^#/, "").replace(/\/+$/, "").trim().toLowerCase();
}

/** 프런트매터 tags(배열·쉼표 문자열)와 본문 #태그. */
function collectTags(fm: Record<string, unknown> | null, bodyLines: string[], fenced: boolean[]): string[] {
  const out = new Set<string>();
  const raw = fm?.tags ?? fm?.tag;
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,\s]+/) : [];
  for (const t of list) if (typeof t === "string" || typeof t === "number") out.add(normalizeTag(String(t)));
  bodyLines.forEach((line, i) => {
    if (fenced[i] || /^ {0,3}#{1,6}\s/.test(line)) return; // 코드 블록·제목 줄의 # 는 태그가 아님
    for (const m of line.replace(/`[^`]*`/g, "").matchAll(TAG_RE)) out.add(normalizeTag(m[1]));
  });
  out.delete("");
  return [...out].sort();
}

/** 요약: 링크는 글만, 강조 기호는 빼고, 120자까지. summaryLinks 는 오른쪽에서 왼쪽으로 쓰는 글자가 든 요약에만 있다(linkParts 와 같은 까닭) */
function summaryOf(raw: string): Pick<Analysis, "summary" | "summaryLinks"> {
  let summary = "";
  const links: [number, number][] = [];
  const add = (part: string, link: boolean) => {
    const from = summary.length;
    summary += part.replace(/[*_`]/g, "");
    if (link && summary.length > from) links.push([from, summary.length]);
  };
  const rtl = hasRtl(raw);
  // 글로 풀리지 않고 남는 링크(`[[그림[1].png]]`)도 링크로 센다
  for (const p of wikilinkLabels(raw))
    if (p.link || !rtl) add(p.text, p.link);
    else for (const q of linkParts(p.text)) add(q.text, !!q.link);
  const chars = [...summary];
  let end = summary.length;
  if (chars.length > 120) {
    const cut = chars.slice(0, 119).join("");
    end = cut.length;
    summary = cut + "…";
  }
  const kept = links.filter(([from]) => from < end).map(([from, to]): [number, number] => [from, Math.min(to, end)]);
  return { summary, ...(rtl && kept.length ? { summaryLinks: kept } : {}) };
}

/** 인덱스에 넣을 문서 정보를 한 번에 뽑는다. */
export function analyze(relPath: string, content: string): Analysis {
  // 주석(%%…%%) 안의 링크·태그·할 일·요약은 세지 않는다(줄 번호는 그대로)
  content = stripComments(content);
  const fm = parseFrontmatter(content);
  const lines = content.split("\n");
  const bodyLines = lines.slice(fm.lines);
  // 각 줄이 코드 블록 안인지
  const fenced: boolean[] = [];
  let fence: string | null = null;
  for (const line of bodyLines) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      fenced.push(true);
      if (fence === null) fence = f[1][0].repeat(f[1].length);
      else if (f[1].startsWith(fence)) fence = null;
      continue;
    }
    fenced.push(fence !== null);
  }
  const tasks: TaskItem[] = [];
  bodyLines.forEach((line, i) => {
    if (fenced[i]) return;
    const m = TASK_RE.exec(line.replace(/\r$/, ""));
    if (m) tasks.push({ line: fm.lines + i + 1, done: m[1] !== " ", text: m[2].trim() });
  });
  const fmTitle = fm.data && typeof fm.data.title === "string" ? fm.data.title.trim() : "";
  const h1 = headings(content).find((h) => h.level === 1)?.text;
  const fileName = relPath.split("/").pop()!.replace(/\.md$/i, "");
  const fmSummary = [fm.data?.summary, fm.data?.description].find((v) => typeof v === "string" && v.trim()) as string | undefined;
  let summary = fmSummary?.trim() ?? "";
  if (!summary) {
    // 제목·코드·목록·인용·표가 아닌 첫 문단
    for (let i = 0; i < bodyLines.length; i++) {
      const l = bodyLines[i].trim();
      if (!l || fenced[i] || /^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||!\[\[|<)/.test(l)) continue;
      summary = l;
      break;
    }
  }
  return {
    title: fmTitle || h1 || fileName,
    ...summaryOf(summary),
    sources: sourceTargets(fm.data),
    frontmatter: fm.data,
    tags: collectTags(fm.data, bodyLines, fenced),
    // keyring-widget 데이터 파일(state.file)도 첨부 링크로 친다 — 깨진 링크·백링크 색인에 잡히게
    links: [...new Set([...wikilinkTargets(content), ...widgetFileRefs(content)])],
    tasks,
  };
}

/** 줄 하나의 할 일 체크 상태를 바꾼다. 할 일 줄이 아니면 null. */
export function setTaskState(content: string, line: number, done: boolean): string | null {
  const lines = content.split("\n");
  const cur = lines[line - 1];
  if (cur === undefined || !TASK_RE.test(cur.replace(/\r$/, ""))) return null;
  lines[line - 1] = cur.replace(/\[([ xX])\]/, done ? "[x]" : "[ ]");
  return lines.join("\n");
}

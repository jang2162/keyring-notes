import { frontmatterLineCount, stripComments } from "./markdown.js";

/**
 * 블록 ID 로 고쳐도 되는 블록인지(editDocument.ts). blockRange 는 마크다운을 어림으로 읽어, 수식·각주·HTML·콜아웃 안의 목록 같은 것이
 * 곁에 있으면 옆의 글까지 고를 수 있다. 읽기에서는 글이 더 딸려 올 뿐이지만 편집에서는 그 글이 조용히 사라진다.
 * 그래서 **허용하는 모양만 적고 나머지는 모두 거부한다** — 빠뜨린 모양이 있어도 글이 지워지지 않고 거부로 끝난다.
 */

const blank = (line: string) => /^[ \t]*$/.test(line);
const heading = (line: string) => /^#{1,6}[ \t]/.test(line);

/** 들여쓰기 칸 수(탭은 4칸 자리까지) */
function indent(line: string): number {
  let col = 0;
  for (const ch of line) {
    if (ch === " ") col++;
    else if (ch === "\t") col += 4 - (col % 4);
    else break;
  }
  return col;
}

/** 보통 글이 아닌 줄의 첫머리 */
const SPECIAL = [
  /^\$\$/,
  /^\[[^\]]*\]:/, // 각주와 링크 정의
  /^<[A-Za-z/!?]/,
  /^[|>]/,
  /^(?:[-*+]|\d+[.)])(?:\s|$)/,
  /^(?:`{3,}|~{3,})/,
  /^#{1,6}(?:\s|$)/,
  /^%%/,
  /^=+$/, // 윗줄을 제목으로 만드는 밑줄
  /^(?:[-:|\s]+|[*\s]+|[_\s]+)$/, // 구분선, 밑줄, 세로줄로 시작하지 않는 표의 구분 줄
];

/** 줄의 마지막 낱말. `/\S*$/` 로 찾으면 낱말마다 줄 끝까지 다시 읽어, 긴 줄 하나가 글자 수의 제곱으로 느려진다 */
function lastWord(line: string): string {
  const text = line.trimEnd();
  let at = text.length;
  while (at > 0 && !/\s/.test(text[at - 1])) at--;
  return text.slice(at);
}

function plain(line: string): boolean {
  const t = line.trim();
  return t !== "" && !SPECIAL.some((re) => re.test(t));
}

/** 보통 글로만 된 문단(목록 표시를 뗀 항목의 글도) */
function paragraph(lines: string[]): boolean {
  const text = lines.join("\n");
  const even = (re: RegExp) => (text.match(re)?.length ?? 0) % 2 === 0;
  // 링크 정의의 이름은 여러 줄일 수 있다
  return lines.length > 0 && lines.every(plain) && even(/\$\$/g) && even(/`{3,}/g) && even(/~{3,}/g) && !/^\s*\[(?:\\[^]|[^\\\]])*\]:/.test(text);
}

/** 들여 쓰지 않은 목록 표시. kind 가 다르면 다른 목록이다 */
function marker(line: string): { kind: string; width: number; text: string | null } | null {
  const m = /^(?:([-*+])|\d{1,9}([.)]))([ \t]+|$)/.exec(line);
  if (!m || /^(?:[-\s]{3,}|[*\s]{3,})$/.test(line)) return null;
  // 표시 뒤가 빈칸 1~4개가 아니면 항목의 첫 줄이 글이 아니다(빈 항목·들여 쓴 코드)
  const text = /^ {1,4}$/.test(m[3]) && m[0].length < line.length;
  return { kind: m[1] ?? m[2], width: text ? m[0].length : m[0].length - m[3].length + 1, text: text ? line.slice(m[0].length) : null };
}

/** 모든 줄이 빈 줄 없는 한 목록의 줄인지 */
function list(lines: string[], kind?: string): boolean {
  let width = 0;
  /** 항목의 첫 문단이 이어지는 중인지. 그때만 들여 쓰지 않은 글이 항목에 든다 */
  let open = false;
  for (const [i, line] of lines.entries()) {
    if (blank(line)) return false;
    // 탭은 항목의 글 자리를 바꾸고, `$$` 는 다음 항목까지 가고, 구분 줄은 윗줄과 함께 표가 된다(칸이 하나면 `|` 없이 `---` 만으로도)
    if (line.includes("\t") || line.includes("$$") || /^[-:|\s]+$/.test(line)) return false;
    const m = marker(line);
    if (m) {
      kind ??= m.kind;
      if (m.kind !== kind) return false;
      width = m.width;
      open = m.text !== null && plain(m.text);
      continue;
    }
    if (i === 0) return false;
    open = open && plain(line);
    if (indent(line) < width && !open) return false;
  }
  return lines.length > 0;
}

/** 여는 줄부터 닫는 줄까지 온전한 코드 블록 하나 */
function codeBlock(lines: string[]): boolean {
  const open = /^(?:(`{3,})[^`]*|(~{3,}).*)$/s.exec(lines[0]);
  if (!open) return false;
  const mark = open[1] ?? open[2];
  const close = new RegExp(`^ {0,3}${mark[0]}{${mark.length},}[ \\t]*$`);
  return lines.findIndex((l, i) => i > 0 && close.test(l)) === lines.length - 1;
}

/** 모든 줄이 세로줄로 시작하는 표 하나. 제목 줄과 구분 줄의 칸 수가 다르면 표가 아니거나 아래 줄에서 시작하는 다른 표다 */
function table(lines: string[]): boolean {
  if (lines.length < 2 || !lines.every((l) => l.startsWith("|"))) return false;
  const cells = (line: string) => {
    const out = line
      .trim()
      .split(/(?<!\\)\|/)
      .slice(1);
    if (out[out.length - 1] === "") out.pop();
    return out;
  };
  const rule = cells(lines[1]);
  return rule.length > 0 && rule.every((c) => /^\s*:?-+:?\s*$/.test(c)) && rule.length === cells(lines[0]).length;
}

/** 여러 줄에 걸쳐 열려 있을 수 있는 것. null 은 아무것도 열리지 않음, "nested" 는 목록·각주 안의 코드나 HTML 이 열려 있을 수 있음 */
type Open = null | "nested" | { type: "math" } | { type: "html"; end: RegExp | null; indent: number } | { type: "code"; mark: string; indent: number };

/** 빈 줄을 넘어가는 HTML 의 여는 글과 닫는 글 */
const HTML: [RegExp, RegExp][] = [
  [/^<(?:script|pre|style|textarea)(?=\s|>|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^<!--/, /-->/],
  [/^<\?/, /\?>/],
  [/^<!\[CDATA\[/, /\]\]>/],
  [/^<![A-Za-z]/, />/],
];

const CONTAINER = /^(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)|\[\^[^\]\s]+\]:[ \t]*|>[ \t]?)+/;

function opened(text: string, col: number): Exclude<Open, null | "nested"> | null {
  const code = /^(`{3,})[^`]*$/.exec(text) ?? /^(~{3,})/.exec(text);
  if (code) return { type: "code", mark: code[1], indent: col };
  if (text.startsWith("$$")) {
    const rest = text.slice(2).trim();
    return rest.length > 2 && rest.endsWith("$$") ? null : { type: "math" };
  }
  const raw = HTML.find(([start]) => start.test(text));
  if (raw) return raw[1].test(text) ? null : { type: "html", end: raw[1], indent: col };
  return /^<[A-Za-z/]/.test(text) ? { type: "html", end: null, indent: col } : null;
}

/** 한 줄을 읽은 뒤 열려 있을 수 있는 것들. 확실하지 않으면 여러 가능성을 모두 돌려준다 */
function next(open: Open, line: string): Open[] {
  const col = indent(line);
  const isBlank = blank(line);
  if (open === null || open === "nested") {
    if (isBlank) return [open];
    const text = line.replace(/^[ \t]+/, "");
    // 들여 쓰지 않은 줄은 목록·각주 안의 코드와 HTML 을 끝낸다
    if (col === 0 && text[0] !== ">") open = null;
    // 인용 안에서 열린 것은 인용과 함께 끝난다
    if (col <= 3 && text[0] === ">") return [open];
    const inside = CONTAINER.exec(text)?.[0].length ?? 0;
    const found = opened(text.slice(inside), col);
    if (!found) return [open];
    // 목록·각주 안의 수식만은 들여쓰기와 무관하게 다음 `$$` 까지 간다(web/src/markdown.ts mathBlock)
    if (inside > 0 || col > 3) return found.type === "math" ? [open, found] : ["nested"];
    return open === null && !(found.type === "html" && found.end === null) ? [found] : [open, found];
  }
  if (open.type === "math") return [line.includes("$$") ? null : open];
  const closes =
    open.type === "code" ? new RegExp(`^[ \\t]*${open.mark[0]}{${open.mark.length},}[ \\t]*$`).test(line) : open.end ? open.end.test(line) : isBlank;
  // 들여 쓴 것은 목록 안일 수 있다. 그러면 덜 들여 쓴 줄에서 끝나고, 닫는 줄은 더 들여 쓸 수 있다
  if (open.indent > 0 && !isBlank && col < open.indent) return [closes ? null : open, ...next(null, line)];
  if (!closes) return [open];
  if (open.type === "code" && col > 3) return open.indent > 0 && col < open.indent + 4 ? [open, "nested"] : [open];
  return [null];
}

/** lines[from] 부터 읽어 s 와 e 바로 앞에서 열려 있는 것이 확실히 없는지 */
function nothingOpen(lines: string[], from: number, s: number, e: number): boolean {
  let states: Open[] = [null];
  const none = () => states.every((o) => o === null || o === "nested");
  for (let i = from; i < e; i++) {
    if (i === s && !none()) return false;
    states = states.flatMap((o) => next(o, lines[i]));
    if (states.length === 1) continue;
    states = [...new Map(states.map((o) => [JSON.stringify(o, (_, v) => (v instanceof RegExp ? String(v) : v)), o])).values()];
    // 가능성이 이만큼 갈리면 이미 알 수 없는 문서다
    if (states.length > 16) return false;
  }
  return none();
}

/**
 * blockRange 가 고른 범위(start~end, 1부터)를 블록 ID 로 고쳐도 되는지. idLine: 블록 ID 가 있는 줄. 범위 안이면 줄 끝의 ` ^id`,
 * 범위 아래면 `^id` 만 있는 줄이다. 허용하는 모양은 이 함수의 아래쪽에 적힌 것이 전부다.
 */
export function isEditableBlock(content: string, range: { start: number; end: number }, idLine: number): boolean {
  // 홀로 있는 CR 을 미리보기는 줄바꿈으로 읽는다
  if (/\r(?!\n)/.test(content)) return false;
  const raw = content.split("\n").map((l) => l.replace(/\r$/, ""));
  const from = frontmatterLineCount(content);
  // 미리보기는 주석을 지운 글을 읽는다. 원문과 지운 글이 모두 허용하는 모양이어야 한다
  const shown = [...raw.slice(0, from), ...stripComments(raw.slice(from).join("\n")).split("\n")];
  const [s, e, id] = [range.start - 1, range.end, idLine - 1];
  if (lastWord(raw[id]) !== lastWord(shown[id])) return false;
  // 블록의 주석은 블록 안에서 열리고 닫혀야 한다
  if (stripComments(raw.slice(s, e).join("\n")) !== shown.slice(s, e).join("\n")) return false;
  if (!nothingOpen(shown, from, s, e)) return false;
  return [raw, shown].every((lines) => allowed(lines, from, s, e, id));
}

/** 블록은 lines[s..e) 다 */
function allowed(lines: string[], from: number, s: number, e: number, id: number): boolean {
  const block = lines.slice(s, e);
  /** 위가 문서 처음·프런트매터 끝·빈 줄·제목 */
  const top = s === from || blank(lines[s - 1]) || heading(lines[s - 1]);
  /** 아래(i)가 문서 끝·빈 줄·제목 */
  const bottom = (i: number) => i >= lines.length || blank(lines[i]) || heading(lines[i]);
  /** i 위로 빈 줄·제목 없이 이어진 줄들 */
  const chunkAbove = (i: number) => {
    let a = i;
    while (a > from && !blank(lines[a - 1]) && !heading(lines[a - 1])) a--;
    return lines.slice(a, i);
  };
  if (!/^\S/.test(block[0])) return false;

  if (id >= e) {
    // `^id` 만 있는 줄이 가리키는 앞 블록 전체
    if (!top || !/^\^\S+[ \t]*$/.test(lines[id]) || !lines.slice(e, id).every(blank) || !bottom(id + 1)) return false;
    if (codeBlock(block) || table(block) || block.every((l) => l.startsWith(">")) || paragraph(block)) return true;
    if (!list(block)) return false;
    // 빈 줄을 사이에 두고 위의 목록과 이어지면 목록의 일부만 고른 것이다
    let above = s;
    while (above > from && blank(lines[above - 1])) above--;
    const before = chunkAbove(above);
    const kind = marker(block[0])!.kind;
    return before.length === 0 || (/^\S/.test(before[before.length - 1]) && !before.some((l) => marker(l.trimStart())?.kind === kind));
  }

  // 문단
  if (paragraph(block)) return top && bottom(e);
  // 목록 항목 하나
  const item = marker(block[0]);
  if (!item || item.text === null || !paragraph([item.text, ...block.slice(1)])) return false;
  if (!top && !list(chunkAbove(s), item.kind)) return false;
  if (e < lines.length && marker(lines[e])?.kind === item.kind) return true;
  if (!bottom(e)) return false;
  // 빈 줄 뒤의 들여 쓴 줄은 이 항목에 딸린 것이다
  let after = e;
  while (after < lines.length && blank(lines[after])) after++;
  return after === lines.length || /^\S/.test(lines[after]);
}

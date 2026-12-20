import { isSpaceCode, previewWikilinkSpans } from "./linkScan.js";

/**
 * 글의 어떤 자리가 무엇 안인지, 그 앞에 아직 닫히지 않은 문법이 있는지. 링크 자동 갱신(linkEdits.ts)이 새 이름의 글자가 링크 밖에서
 * 뜻을 얻는지 가리는 데 쓴다. 미리보기(web/src/markdown.ts)가 읽는 순서대로 한 번 훑는다: 위키링크는 통째로 한 글자처럼 지나가므로
 * 링크로 그려지는 이름 안의 기호는 밖의 기호와 짝이 되지 않는다. 확실하지 않은 자리는 걸리는 쪽으로 답하고, 글의 길이에 비례한다.
 */
export interface Place {
  /** 여기서 시작하는 위키링크를 미리보기가 링크로 읽는다 */
  link: boolean;
  /** HTML 블록 안이거나 `\` 로 이스케이프했다 */
  literal: boolean;
  /** 태그나 주소 안이라 빈칸도 뜻이 있다 */
  strict: boolean;
  /** 수식 안 */
  tex: boolean;
  /** 앞의 `$` 가 닫는 짝을 찾고 있다 */
  dollar: boolean;
  /** 앞에서 열린 문법을 닫을 수 있는 글자들 */
  closers: string;
  /** 이 자리가 든 문단(표면 칸)의 끝 */
  end: number;
}

interface Block {
  start: number;
  end: number;
  kind: "text" | "html" | "math";
  /** 이 덩어리를 연 줄의 인용 겹과, 목록 항목이면 그 글이 시작하는 칸 */
  quotes?: number;
  indent?: number;
}

/** 인용·목록 표시와 들여쓰기 */
const PREFIX = /^(?:[ \t>]|[-*+][ \t]|\d+[.)][ \t])*/;
/** 앞 문단을 끝내는 줄: 제목과 글머리 목록 */
const BREAKS = /^(?: {0,3}>[ \t]?)* {0,3}(?:(#{1,6})(?:[ \t]|$)|[-*+][ \t]+\S)/;
const TABLE_RULE = /^[ \t>]*[|:\- \t]*-[|:\- \t]*$/;
/** 빈 줄까지 HTML 로 읽는 블록의 첫 줄: CommonMark 의 블록 태그, 주석·선언, 태그 하나만 있는 줄 */
const HTML_BLOCK =
  /^<(?:[!?]|\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|pre|script|search|section|source|style|summary|table|tbody|td|textarea|tfoot|th|thead|title|tr|track|ul)(?:[\s/>]|$)|\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>\s*$)/i;

/** 표를 끝내는 줄: 목록, 제목, 펜스, 가로줄 */
const ENDS_TABLE = /^(?:[ \t]*>)*[ \t]*(?:[-*+][ \t]|\d+[.)][ \t]|#{1,6}(?:[ \t]|$)|`{3}|~{3}|([-*_])[ \t]*(?:\1[ \t]*){2,}$)/;
const quotesOf = (line: string) => /^[ \t>]*/.exec(line)![0].split(">").length - 1;
/** 인용 표시 뒤의 들여쓰기 */
const indentOf = (line: string) => /^(?:[ \t]*>[ \t]?)*([ \t]*)/.exec(line)![1].length;

/** 표 한 줄의 칸들. 양 끝의 세로줄 바깥은 칸이 아니다 */
function cells(line: string, at: number): Block[] {
  const out: Block[] = [];
  let start = 0;
  for (let i = 0; i <= line.length; i++) {
    if (line[i] === "\\") i++;
    else if (i === line.length || line[i] === "|") {
      out.push({ start: at + start, end: at + i, kind: "text" });
      start = i + 1;
    }
  }
  const blank = (b: Block) => /^[ \t>]*$/.test(line.slice(b.start - at, b.end - at));
  if (out.length > 1 && blank(out[0])) out.shift();
  if (out.length > 1 && blank(out[out.length - 1])) out.pop();
  return out;
}

/** 따로따로 읽히는 덩어리: 문단, 표의 칸, HTML 블록, `$$` 수식 블록(빈 줄을 건넌다) */
function blocks(text: string): Block[] {
  const out: Block[] = [];
  const lines = text.split("\n");
  let open: Block | null = null;
  /** 지금 표의 인용 겹. 표 안이 아니면 -1 */
  let table = -1;
  let at = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const end = at + line.length;
    const rest = line.replace(PREFIX, "");
    const start = at;
    at = end + 1;
    if (!rest.trim()) {
      open = null;
      table = -1;
      continue;
    }
    if (open?.kind === "html") {
      open.end = end;
      continue;
    }
    if (table >= 0) {
      if (quotesOf(line) === table && !ENDS_TABLE.test(line) && !HTML_BLOCK.test(rest)) {
        for (const c of cells(line, start)) out.push(c);
        continue;
      }
      table = -1;
    }
    if (rest.startsWith("$$")) {
      const tail = rest.slice(2).trimEnd();
      let to = tail.endsWith("$$") && tail.trim().length > 2 ? i : -1;
      for (let k = i + 1; to < 0 && k < lines.length; k++) if (lines[k].includes("$$")) to = k;
      if (to >= 0) {
        for (; i < to; i++) at += lines[i + 1].length + 1;
        out.push({ start, end: at - 1, kind: "math" });
        open = null;
        continue;
      }
    }
    const rule = lines[i + 1];
    // 목록 항목이나 인용의 문단을 표시 없이 이어 쓴 줄은 표를 시작하지 못한다
    const lazy = open !== null && rule !== undefined && (Math.min(quotesOf(line), quotesOf(rule)) < open.quotes! || indentOf(rule) < open.indent!);
    if (!lazy && rule?.includes("|") && TABLE_RULE.test(rule) && cells(line, 0).length === cells(rule, 0).length) {
      for (const c of cells(line, start)) out.push(c);
      at += rule.length + 1;
      i++;
      open = null;
      table = quotesOf(line);
      continue;
    }
    const html = HTML_BLOCK.test(rest);
    const breaks = BREAKS.exec(line);
    const item = /^(?:[ \t]*>[ \t]?)*([ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)+)/.exec(line);
    const quote = open !== null && /^ {0,3}>/.test(line) && quotesOf(line) > open.quotes!;
    if (!open || html || breaks || quote)
      out.push((open = { start, end, kind: html ? "html" : "text", quotes: quotesOf(line), indent: item ? item[1].length : 0 }));
    else open.end = end;
    if (breaks?.[1]) open = null;
  }
  return out;
}

const NOWHERE: Place = { link: false, literal: true, strict: true, tex: false, dollar: false, closers: "", end: 0 };
const ATTR = `\\s+[A-Za-z_:][\\w:.-]*(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'=<>\`]+))?`;
/** 온전한 태그나 `<주소>` */
const TAG = new RegExp(`<(?:[A-Za-z][A-Za-z0-9-]*(?:${ATTR})*\\s*/?>|/[A-Za-z][A-Za-z0-9-]*\\s*>|[!?][^>]*>|[A-Za-z][\\w+.-]*:[^\\s<>]*>)`, "y");
const DEFINITION = /(?:[ \t>]|[-*+][ \t]|\d+[.)][ \t])*\[(?!\^)(?:[^\][\\\n]|\\.)+\]:/y;
const isSpace = (s: string, i: number) => i >= s.length || isSpaceCode(s.charCodeAt(i));

/** at(오름차순)의 자리마다 */
export function placesIn(text: string, at: number[]): Place[] {
  const out: Place[] = [];
  let next = 0;
  for (const b of blocks(text)) {
    while (next < at.length && at[next] < b.start) out[next++] = NOWHERE;
    if (next >= at.length) break;
    if (at[next] >= b.end) continue;
    if (b.kind === "math")
      while (next < at.length && at[next] < b.end) out[next++] = { ...NOWHERE, literal: false, strict: false, tex: true, closers: "$", end: b.end };
    else next = scan(text.slice(b.start, b.end), b, at, next, out);
  }
  while (next < at.length) out[next++] = NOWHERE;
  return out;
}

/** 덩어리 하나를 훑어 그 안의 자리들을 채우고, 다음에 볼 자리의 번호를 준다 */
function scan(s: string, b: Block, at: number[], next: number, out: Place[]): number {
  const n = s.length;
  const html = b.kind === "html";
  const links = new Map(previewWikilinkSpans(s));
  /** 닫히지 않은 문법을 닫을 수 있는 글자. 이 덩어리의 끝까지 */
  let closers = "";
  /** 이 자리 앞까지는 주소 안이다 */
  let strictTo = 0;
  /** 앞의 `$` 가 처음 만나는 `$` 의 자리. 거기까지의 링크가 그 사이에 `$` 를 넣거나 뺄 수 있다 */
  let dollarTo = -1;
  let inTag = false;
  const here = (i: number, more: Partial<Place> = {}): Place => ({
    link: !html && links.has(s[i] === "!" ? i + 1 : i),
    literal: html,
    strict: inTag || i < strictTo,
    tex: false,
    dollar: i <= dollarTo,
    closers,
    end: b.end,
    ...more,
  });
  /** end 앞까지의 자리는 모두 이 안이다 */
  const inside = (end: number, more: Partial<Place>) => {
    while (next < at.length && at[next] - b.start < end) {
      out[next] = here(at[next] - b.start, { link: false, ...more });
      next++;
    }
  };
  /** 찾는 글이 from 뒤에 없으면 다시 찾지 않는다 */
  const missing = new Set<string>();
  const find = (what: string, from: number): number => {
    if (missing.has(what)) return -1;
    const i = s.indexOf(what, from);
    if (i < 0) missing.add(what);
    return i;
  };
  const unescaped = (what: string, from: number): number => {
    let i = find(what, from);
    while (i > 0 && s[i - 1] === "\\") i = find(what, i + 1);
    return i;
  };
  const pass = (i: number) => {
    while (i < n && isSpace(s, i)) i++;
    return i;
  };
  /** 주소의 끝(꺾쇠면 그 다음, 아니면 빈칸이나 짝 없는 `)`) */
  const urlEnd = (i: number): number => {
    if (s[i] === "<") {
      for (let k = i + 1; k < n && s[k] !== "\n" && s[k] !== "<"; k++) if (s[k] === ">") return k + 1;
    }
    let depth = 0;
    for (; i < n && !isSpace(s, i); i++) {
      if (s[i] === "\\" && !isSpace(s, i + 1)) i++;
      else if (s[i] === "(") depth++;
      else if (s[i] === ")" && depth-- === 0) break;
    }
    return i;
  };
  for (let i = 0; i < n && next < at.length;) {
    while (next < at.length && at[next] - b.start <= i) out[next++] = here(i);
    if (i === 0 || s[i - 1] === "\n") {
      DEFINITION.lastIndex = i;
      if (!html && DEFINITION.test(s)) {
        const url = pass(DEFINITION.lastIndex);
        strictTo = urlEnd(url);
        const title = pass(strictTo);
        if (`"'(`.includes(s[title] ?? "x")) closers += s[title] === "(" ? ")" : s[title];
        i = url;
        continue;
      }
    }
    const c = s[i];
    if (c === "<" && /[A-Za-z/!?]/.test(s[i + 1] ?? "")) {
      const comment = s.startsWith("<!--", i) ? find("-->", i + 4) : -1;
      TAG.lastIndex = i;
      const end = comment >= 0 ? comment + 3 : find(">", i) >= 0 && TAG.test(s) ? TAG.lastIndex : -1;
      if (end >= 0) {
        inside(end, { strict: true, closers: `${closers}<>"'` });
        i = end;
        continue;
      }
      closers += html || /^<(?:[!?]|[A-Za-z][\w+.-]*:)/.test(s.slice(i, i + 40)) ? `>"'` : `"'`;
      if (html) inTag = true;
    }
    if (html) {
      i++;
      continue;
    }
    if (c === "\\") {
      inside(i + 2, { literal: true });
      i += 2;
    } else if (c === "`") {
      let run = i;
      while (s[run] === "`") run++;
      const ticks = s.slice(i, run);
      let close = find(ticks, run);
      // 길이가 같은 백틱만 닫는다
      while (close >= 0) {
        let to = close;
        while (s[to] === "`") to++;
        if (to - close === ticks.length) break;
        close = find(ticks, to);
      }
      if (close >= 0) {
        inside(close, { closers: `${closers}\`` });
        i = close + ticks.length;
      } else {
        closers += "`";
        i = run;
      }
    } else if (c === "$") {
      const display = s[i + 1] === "$" ? unescaped("$$", i + 2) : -1;
      const end = display >= 0 || isSpace(s, i + 1) ? display : unescaped("$", i + 1);
      const closed = display >= 0 ? s.slice(i + 2, end).trim() !== "" : end >= 0 && closesMath(s[end - 1], s[end + 1]);
      if (closed) {
        inside(end + 1, { tex: true, closers: `${closers}$` });
        i = end + (display >= 0 ? 2 : 1);
      } else {
        if (!isSpace(s, i + 1)) dollarTo = Math.max(dollarTo, end < 0 ? n : end);
        i++;
      }
    } else if (links.has(i)) {
      // 링크 안의 글자는 밖에서 짝을 찾지 않는다. 앞의 `$` 는 링크 안의 `$` 도 본다
      const end = links.get(i)!;
      inside(end, {});
      i = end;
    } else if (c === "]" && s[i + 1] === "(") {
      const url = pass(i + 2);
      const to = urlEnd(url);
      const title = pass(to);
      let end = s[title] === ")" ? title : -1;
      let quote = "";
      if (end < 0 && title > to && `"'(`.includes(s[title] ?? "x")) {
        quote = s[title] === "(" ? ")" : s[title];
        const close = unescaped(quote, title + 1);
        if (close >= 0 && s[pass(close + 1)] === ")") end = pass(close + 1);
      }
      if (end >= 0) {
        inside(to, { strict: true, closers: `${closers}()<>` });
        inside(end, { closers: `${closers}${quote})` });
        i = end + 1;
      } else {
        strictTo = Math.max(strictTo, to);
        closers += quote;
        i += 2;
      }
    } else i++;
  }
  return next;
}

/** `$` 하나가 앞의 `$` 를 닫는가: 앞이 빈칸이거나 뒤가 숫자면 금액이다(미리보기의 mathInline 과 같다) */
export function closesMath(before: string | undefined, after: string | undefined): boolean {
  return before !== undefined && !/\s/.test(before) && !/\d/.test(after ?? "");
}

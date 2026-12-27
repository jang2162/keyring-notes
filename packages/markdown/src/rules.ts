/// <reference path="./plugins.d.ts" />
import MarkdownItClass from "markdown-it";
import type { StateBlock, StateCore, StateInline, Token } from "markdown-it";
import footnote from "markdown-it-footnote";
import mark from "markdown-it-mark";
import { frontmatterBlock, KEYRING_WIDGET_LANG } from "@keyring-notes/core";
import { headingName, tocEntries, type LinkText, type TocEntry } from "./toc.js";

export type MarkdownIt = InstanceType<typeof MarkdownItClass>;

/**
 * 노트를 읽는 규칙. 웹의 미리보기(web/src/markdown.ts)와 서버의 공유 화면(server/src/share/render.ts)이 같이 쓴다 — 같은 노트가 두
 * 곳에서 다르게 읽히지 않게. 링크·이미지·수식·코드를 무엇으로 그리는지는 쓰는 쪽이 렌더러 규칙으로 정한다.
 */
export const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp)$/i;

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** `[[대상#제목|별칭]]`, `![[첨부]]` 를 읽는 인라인 규칙. */
function wikilinkRule(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  let pos = state.pos;
  const embed = src.charCodeAt(pos) === 0x21; /* ! */
  if (embed) pos++;
  if (src.charCodeAt(pos) !== 0x5b || src.charCodeAt(pos + 1) !== 0x5b) return false;
  const end = src.indexOf("]]", pos + 2);
  if (end < 0) return false;
  const inner = src.slice(pos + 2, end);
  if (!inner || inner.includes("\n") || inner.includes("[[")) return false;
  if (!silent) {
    const [targetPart, alias] = inner.split("|", 2);
    const [target, heading] = targetPart.split("#", 2);
    const token = state.push(embed ? "wikiembed" : "wikilink", "", 0);
    token.meta = { target: target.trim(), heading: heading?.trim(), alias: alias?.trim() };
  }
  state.pos = end + 2;
  return true;
}

export function dirname(p: string) {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

export function joinRelative(base: string, rel: string): string {
  const out = base ? base.split("/") : [];
  for (const seg of rel.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}

/** 문서(docPath) 기준 상대 경로를 볼트 경로로 */
export function vaultRelative(docPath: string, rel: string): string {
  return joinRelative(dirname(docPath), rel);
}

export interface WikiMeta {
  target: string;
  heading?: string;
  alias?: string;
}

/** task_box 조각의 meta. line 은 본문 첫 줄이 0 이다 */
export interface TaskBox {
  checked: boolean;
  line: number;
}

/** 위키링크에 보일 글 */
export function wikiLabel({ target, heading, alias }: WikiMeta): string {
  return alias || (heading ? `${target}${target ? " › " : ""}${heading.replace(/^\^/, "")}` : target);
}

function mathInline(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  const start = state.pos;
  if (src.charCodeAt(start) !== 0x24 /* $ */) return false;
  const display = src.charCodeAt(start + 1) === 0x24;
  const open = display ? 2 : 1;
  // 인라인 $: 여는 $ 바로 뒤가 공백이면 수식이 아니다(금액 "$5 and $6" 등)
  if (!display && /\s/.test(src[start + 1] ?? " ")) return false;
  let end = start + open;
  for (;;) {
    end = src.indexOf(display ? "$$" : "$", end);
    if (end < 0) return false;
    if (src[end - 1] === "\\") {
      end++;
      continue;
    }
    break;
  }
  const tex = src.slice(start + open, end);
  if (!tex.trim()) return false;
  // 닫는 $ 앞이 공백이거나 바로 뒤가 숫자면 수식이 아니다
  if (!display && (/\s/.test(tex[tex.length - 1]) || /\d/.test(src[end + 1] ?? ""))) return false;
  if (!silent) {
    const token = state.push(display ? "math_display" : "math_inline", "", 0);
    token.content = tex;
  }
  state.pos = end + open;
  return true;
}

function mathBlock(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  const lineStart = state.bMarks[startLine] + state.tShift[startLine];
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  const first = state.src.slice(lineStart, state.eMarks[startLine]);
  if (!first.startsWith("$$")) return false;
  if (silent) return true;
  let tex: string;
  let next = startLine;
  const rest = first.slice(2);
  if (rest.trimEnd().endsWith("$$") && rest.trim().length > 2) {
    tex = rest.trimEnd().slice(0, -2);
  } else {
    const lines = [rest];
    let closed = false;
    while (++next < endLine) {
      const line = state.src.slice(state.bMarks[next] + state.tShift[next], state.eMarks[next]);
      const at = line.indexOf("$$");
      if (at >= 0) {
        lines.push(line.slice(0, at));
        closed = true;
        break;
      }
      lines.push(line);
    }
    if (!closed) return false;
    tex = lines.join("\n");
  }
  state.line = next + 1;
  const token = state.push("math_block", "div", 0);
  token.block = true;
  token.content = tex.trim();
  token.map = [startLine, state.line];
  return true;
}

/**
 * 미리보기(markdown.ts)의 ```keyring-widget 자리. Live Preview 와 같은 범위만 위젯으로 친다 —
 * 문서 최상위(level 0)이고 닫는 펜스가 있는 것(blockEdit.ts 「위젯 블록은 문서 최상위…」).
 */
export function isKeyringFence(info: string, level: number, closed: boolean): boolean {
  return level === 0 && closed && info.trim().split(/\s+/)[0] === KEYRING_WIDGET_LANG;
}

/**
 * markdown-it 의 fence 토큰이 닫혔는가: map 의 마지막 줄이 여는 펜스와 같은 글자이고 그만큼 이상 긴 펜스만 있는 줄인가.
 * lines 는 src.split("\n") — 줄 끝의 \r 은 정규식의 \s* 가 먹는다
 */
export function fenceClosedIn(lines: readonly string[], map: [number, number], markup: string): boolean {
  const last = map[1] - 1;
  if (last <= map[0]) return false;
  const line = lines[last];
  const m = line === undefined ? null : /^\s*(`{3,}|~{3,})\s*$/.exec(line);
  return !!m && m[1]![0] === markup[0] && m[1]!.length >= markup.length;
}

/**
 * 닫힌 fence 토큰에 meta.kwClosed 를 단다(markdown.ts 의 kw_fence 규칙). 문서는 한 번만 줄로 나눈다 —
 * 펜스마다 나누면 펜스 수 × 문서 크기라 펜스가 많은 큰 문서에서 렌더 한 번에 수백 ms 가 든다.
 */
export function markClosedFences(src: string, tokens: readonly { type: string; map: [number, number] | null; markup: string; meta: unknown }[]): void {
  let lines: string[] | null = null;
  for (const t of tokens) {
    if (t.type !== "fence" || !t.map) continue;
    lines ??= src.split("\n");
    if (fenceClosedIn(lines, t.map, t.markup)) t.meta = { ...(t.meta as object | null), kwClosed: true };
  }
}

// ── 콜아웃 > [!note] 제목 (+/-로 접기), 블록 ID ^id, 제목 위치 속성, 단독 임베드 ──
const CALLOUT_RE = /^\[!([A-Za-z][\w-]*)\]([+-]?)[ \t]*/;

/** 콜아웃 기본 제목: 종류 → 메시지 키(같은 뜻은 한 키로) */
const CALLOUT_LABEL: Record<string, string> = {
  note: "note",
  info: "info",
  todo: "todo",
  abstract: "summary",
  summary: "summary",
  tldr: "summary",
  tip: "tip",
  hint: "tip",
  important: "important",
  success: "success",
  check: "success",
  done: "success",
  question: "question",
  help: "question",
  faq: "faq",
  warning: "warning",
  caution: "warning",
  attention: "warning",
  failure: "failure",
  fail: "failure",
  missing: "missing",
  danger: "danger",
  error: "error",
  bug: "bug",
  example: "example",
  quote: "quote",
  cite: "quote",
};
/** 콜아웃 종류 → 색 묶음(styles.css의 .callout-*) */
const CALLOUT_GROUP: Record<string, string> = {
  note: "blue",
  info: "blue",
  todo: "blue",
  abstract: "teal",
  summary: "teal",
  tldr: "teal",
  tip: "green",
  hint: "green",
  important: "green",
  success: "green",
  check: "green",
  done: "green",
  question: "yellow",
  help: "yellow",
  faq: "yellow",
  warning: "orange",
  caution: "orange",
  attention: "orange",
  failure: "red",
  fail: "red",
  missing: "red",
  danger: "red",
  error: "red",
  bug: "red",
  example: "purple",
  quote: "gray",
  cite: "gray",
};

const BLOCK_ID_RE = /[ \t]\^([A-Za-z0-9-]+)[ \t]*$/;
const BLOCK_ID_ONLY_RE = /^\^([A-Za-z0-9-]+)$/;

export interface MarkdownOptions {
  /** 제목 없는 콜아웃의 이름. key 는 메시지 키(callout.<key>)의 끝이다 */
  calloutLabel: (key: string, env: unknown) => string;
}

export function createMarkdown(options: MarkdownOptions): MarkdownIt {
  const md = new MarkdownItClass({ html: true, linkify: true, breaks: false });
  md.inline.ruler.before("link", "wikilink", wikilinkRule);
  // ==하이라이트== → <mark>, 각주 [^1]
  md.use(mark);
  md.use(footnote);
  // 수식: $…$(인라인), $$…$$(블록)
  md.inline.ruler.after("escape", "math_inline", mathInline);
  md.block.ruler.before("fence", "math_block", mathBlock, { alt: ["paragraph", "reference", "blockquote", "list"] });
  // ```keyring-widget 의 닫힘은 렌더러가 볼 수 없는 원문 줄로 정한다(닫히지 않은 펜스는 위젯이 아니라 코드 블록)
  md.core.ruler.push("kw_fence", (state: StateCore) => markClosedFences(state.src, state.tokens as Parameters<typeof markClosedFences>[1]));

  md.core.ruler.push("callouts", (state: StateCore) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== "blockquote_open") continue;
      const p = tokens[i + 1];
      const inline = tokens[i + 2];
      if (p?.type !== "paragraph_open" || inline?.type !== "inline" || !inline.children) continue;
      const m = CALLOUT_RE.exec(inline.content);
      if (!m) continue;
      // 첫 줄(첫 줄바꿈까지)은 제목, 나머지는 본문
      const kids = inline.children;
      const br = kids.findIndex((k) => k.type === "softbreak" || k.type === "hardbreak");
      const titleKids = br < 0 ? kids : kids.slice(0, br);
      const bodyKids = br < 0 ? [] : kids.slice(br + 1);
      if (titleKids[0]?.type !== "text" || !CALLOUT_RE.test(titleKids[0].content)) continue;
      titleKids[0].content = titleKids[0].content.replace(CALLOUT_RE, "");
      inline.children = bodyKids;
      if (bodyKids.length === 0) {
        p.hidden = true;
        tokens[i + 3].hidden = true;
      }
      // 짝이 되는 blockquote_close
      let depth = 0;
      let close = -1;
      for (let j = i; j < tokens.length; j++) {
        if (tokens[j].type === "blockquote_open") depth++;
        else if (tokens[j].type === "blockquote_close" && --depth === 0) {
          close = j;
          break;
        }
      }
      const kind = m[1].toLowerCase();
      const meta = { kind, fold: m[2], title: titleKids };
      tokens[i].meta = { callout: meta };
      if (close >= 0) tokens[close].meta = { callout: meta };
    }
  });

  md.renderer.rules.blockquote_open = (tokens, idx, opts, env, self) => {
    const c = tokens[idx].meta?.callout as { kind: string; fold: string; title: Token[] } | undefined;
    if (!c) return self.renderToken(tokens, idx, opts);
    const title =
      md.renderer.renderInline(c.title, opts, env).trim() || escapeHtml(CALLOUT_LABEL[c.kind] ? options.calloutLabel(CALLOUT_LABEL[c.kind], env) : c.kind);
    const cls = `callout callout-${CALLOUT_GROUP[c.kind] ?? "blue"}`;
    const line = tokens[idx].attrGet("data-line");
    const at = line ? ` data-line="${escapeHtml(String(line))}"` : "";
    if (c.fold)
      return `<details class="${cls}" data-callout="${escapeHtml(c.kind)}"${c.fold === "+" ? " open" : ""}><summary class="callout-title">${title}</summary><div class="callout-body">\n`;
    return `<div class="${cls}" data-callout="${escapeHtml(c.kind)}"${at}><div class="callout-title">${title}</div><div class="callout-body">\n`;
  };
  md.renderer.rules.blockquote_close = (tokens, idx, opts, _env, self) => {
    const c = tokens[idx].meta?.callout as { fold: string } | undefined;
    if (!c) return self.renderToken(tokens, idx, opts);
    return c.fold ? "</div></details>\n" : "</div></div>\n";
  };

  md.core.ruler.push("blocks", (state: StateCore) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      // 제목: 위치 이동용 속성
      if (t.type === "heading_open" && tokens[i + 1]?.type === "inline") {
        t.attrSet("data-heading", headingName(tokens[i + 1].content).toLowerCase());
        continue;
      }
      if (t.type !== "inline" || !t.children?.length || tokens[i - 1]?.type !== "paragraph_open") continue;
      const open = tokens[i - 1];
      // 단독 임베드: 문단에 ![[…]] 하나만
      const real = t.children.filter((k) => !(k.type === "text" && !k.content.trim()));
      if (real.length === 1 && real[0].type === "wikiembed") {
        real[0].meta = { ...real[0].meta, standalone: true };
        open.hidden = true;
        tokens[i + 1].hidden = true;
      }
      // 줄 끝 ^id: 표시는 숨기고 그 블록(문단, 목록 항목이면 그 항목)의 위치로 쓴다
      const last = t.children[t.children.length - 1];
      if (last.type === "text") {
        const only = BLOCK_ID_ONLY_RE.exec(t.content.trim());
        if (only && t.children.length === 1) {
          // ^id만 있는 줄: 바로 앞 블록(표·인용 등)의 위치
          last.content = "";
          open.hidden = true;
          tokens[i + 1].hidden = true;
          for (let j = i - 2; j >= 0; j--) {
            if (tokens[j].nesting === 1 && tokens[j].level === open.level) {
              tokens[j].attrSet("data-block", only[1]);
              break;
            }
          }
          continue;
        }
        const m = BLOCK_ID_RE.exec(last.content);
        if (m) {
          last.content = last.content.slice(0, m.index);
          const owner = tokens[i - 2]?.type === "list_item_open" ? tokens[i - 2] : open;
          owner.attrSet("data-block", m[1]);
        }
      }
    }
  });

  // "- [ ] 할 일" 목록을 체크박스로. 상자는 task_box 조각이다(meta: TaskBox)
  md.core.ruler.push("tasks", (state) => {
    const tokens = state.tokens;
    for (let i = 2; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.type !== "inline" || tokens[i - 1].type !== "paragraph_open" || tokens[i - 2].type !== "list_item_open") continue;
      const m = /^\[([ xX])\]\s+/.exec(t.content);
      const first = t.children?.[0];
      if (!m || !first || first.type !== "text" || !first.content.startsWith(m[0].trimEnd()) || !t.map) continue;
      first.content = first.content.slice(m[0].trimEnd().length).replace(/^\s+/, "");
      const box = new state.Token("task_box", "input", 0);
      box.meta = { checked: m[1] !== " ", line: t.map[0] };
      t.children!.unshift(box);
      tokens[i - 2].attrJoin("class", "task-item");
    }
  });

  return md;
}

/** 목차에 넣을 링크의 글자 */
export const tocLinkText = (token: Token) => {
  const meta = token.meta as unknown as WikiMeta;
  // 이미지 임베드의 별칭은 크기다(![[img.png|300]])
  return token.type === "wikiembed" && /^\d+$/.test(meta.alias ?? "") ? meta.target : wikiLabel(meta);
};
/** 노트 전체의 제목(줄 번호는 노트 전체 기준). body 는 프런트매터와 주석을 뗀 본문이다 */
export function headingsOf(md: MarkdownIt, body: string, lineOffset: number, env: unknown, linkText: LinkText = tocLinkText): TocEntry[] {
  // markdown-it 은 Token 을 규칙의 state 로만 준다
  const TokenCtor = new md.core.State("", md, {}).Token;
  return tocEntries(md.parse(body, env as Record<string, unknown>), lineOffset, TokenCtor, linkText);
}

/** 프런트매터를 뗀 본문과 그 앞의 줄 수 */
export function bodyOf(content: string): { body: string; lineOffset: number; frontmatter: string | null } {
  const { body, frontmatter } = splitFrontmatter(content);
  return { body, frontmatter, lineOffset: content.slice(0, content.length - body.length).split("\n").length - 1 };
}

/**
 * 맨 앞 YAML 프런트매터를 본문과 분리한다. 어디까지가 프런트매터인지는 core 의 frontmatterBlock 이 정한다 —
 * 색인·속성 패널(parseFrontmatter)과 다른 줄에서 끊으면 한쪽이 속성으로 읽은 줄을 미리보기가 본문으로 그린다.
 * 닫는 줄 뒤의 빈 줄은 본문에서 뺀다(본문 첫 줄의 들여쓰기는 남긴다).
 */
export function splitFrontmatter(content: string): { frontmatter: string | null; body: string } {
  // frontmatterBlock 은 BOM 을 뗀 글을 받고 자리(end)도 뗀 글 기준이다
  const bom = content.startsWith("\uFEFF") ? 1 : 0;
  const block = frontmatterBlock(bom ? content.slice(bom) : content);
  if (!block) return { frontmatter: null, body: content };
  const rest = content.slice(bom + block.end);
  return { frontmatter: block.yaml, body: rest.slice(/^\s*(?:\n|$)/.exec(rest)?.[0].length ?? 0) };
}

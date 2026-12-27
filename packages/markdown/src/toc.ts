import type MarkdownItClass from "markdown-it";
import type { StateCore, Token } from "markdown-it";

type MarkdownIt = InstanceType<typeof MarkdownItClass>;

/**
 * `[TOC]` 목차. 최상위 문단이 `[TOC]`(대소문자 무시) 하나뿐이면 그 노트의 제목 목록으로 그린다.
 * 인용·목록 안, 다른 글과 섞인 줄, 제목이 없는 노트에서는 글 그대로 둔다. `\[TOC]` 로 쓰면 목차가 되지 않는다.
 * 제목은 최상위의 것(`#`·밑줄 제목)만 센다 — 인용·목록 안의 제목은 그 안의 글이다.
 * 미리보기는 여기의 markdown-it 규칙이, Live Preview 는 liveBlocks.ts 의 블록 찾기와 liveToc.ts 가 같은 판정으로 그린다.
 */
export const TOC_TEXT = /^\[toc\]$/i;

/** 한 노트에서 그리는 목차 수. 나머지 [TOC] 는 글 그대로다 — 목차마다 제목 전부를 그리므로 둘이 함께 많으면 작은 노트로도 화면이 멈춘다 */
export const MAX_TOCS = 10;

const HEADING_BLOCK_ID = /[ \t]\^[A-Za-z0-9-]+[ \t]*$/;

/** 제목 원문에서 끝의 블록 ID 를 뺀 것. 제목을 찾는 이름(data-heading)과 목차가 같이 쓴다 */
export const headingName = (raw: string): string => raw.replace(HEADING_BLOCK_ID, "").trim();

/** HTML 주석을 뺀 글(markdown-it 이 줄 안의 주석으로 보는 꼴) */
const withoutHtmlComments = (text: string): string => (text.includes("<!--") ? text.replace(/<!---?>|<!--(?:(?!-->)[^])*-->/g, "").trim() : text);

/** 목차에 넣을 제목의 이름. 주석뿐인 제목은 빈 글이고 목차에 넣지 않는다 — 보일 글이 없어 주석 원문이 나온다 */
export function tocName(raw: string): string {
  const name = headingName(raw);
  return withoutHtmlComments(name) && name;
}

export interface TocEntry {
  level: number;
  /** 제목의 첫 줄(문서 전체 기준, 1부터) */
  line: number;
  /** 제목 원문(tocName) */
  name: string;
  /** 목차에 보일 조각(tocLabel) */
  label: Token[];
}

/** 위키링크·임베드 조각을 글로 바꾸는 법은 markdown.ts 가 갖는다 */
export type LinkText = (token: Token) => string;

/**
 * 제목의 줄 안 조각을 목차에 넣을 것으로 바꾼다: 강조·코드·하이라이트·수식은 남기고, 링크는 글자만, 이미지는 대체 글자로.
 * 원시 HTML 과 각주 번호는 뺀다 — 목차 한 줄이 이미 링크라 안에 링크를 넣을 수 없고, 태그의 짝이 목차 밖까지 이어질 수 있다.
 * 모르는 조각은 버린다(남길 것을 적은 목록이라 새 플러그인의 조각이 저절로 들어오지 않는다)
 */
export function tocLabel(children: readonly Token[], TokenCtor: StateCore["Token"], linkText: LinkText): Token[] {
  const out: Token[] = [];
  const text = (s: string) => {
    const tk = new TokenCtor("text", "", 0);
    tk.content = s;
    out.push(tk);
  };
  for (const c of children) {
    if (/^(?:em|strong|s|mark)_(?:open|close)$/.test(c.type) || c.type === "code_inline" || c.type === "math_inline") out.push(c);
    else if (c.type === "text") text(c.content);
    else if (c.type === "softbreak" || c.type === "hardbreak") text(" ");
    else if (c.type === "image") text(c.content);
    else if (c.type === "wikilink" || c.type === "wikiembed") {
      // 링크의 이름은 다른 노트의 이동을 따라 바뀐다 — 본문의 링크처럼 방향을 격리해 옆 글의 순서를 바꾸지 않게
      const open = new TokenCtor("link_name_open", "span", 1);
      open.attrSet("class", "link-name");
      out.push(open);
      text(linkText(c));
      out.push(new TokenCtor("link_name_close", "span", -1));
    } else if (c.type === "math_display") {
      // 한 줄 안이므로 줄 안 수식으로
      const tk = new TokenCtor("math_inline", "", 0);
      tk.content = c.content;
      out.push(tk);
    }
  }
  const last = out.at(-1);
  if (last?.type === "text") last.content = last.content.replace(HEADING_BLOCK_ID, "");
  return out;
}

/** 최상위 제목들. offset: 본문 첫 줄 앞의 줄 수 */
export function tocEntries(tokens: readonly Token[], offset: number, TokenCtor: StateCore["Token"], linkText: LinkText): TocEntry[] {
  const out: TocEntry[] = [];
  for (let i = 0; i + 1 < tokens.length; i++) {
    const h = tokens[i];
    const inline = tokens[i + 1];
    if (h.type !== "heading_open" || h.level !== 0 || !h.map || inline.type !== "inline") continue;
    const name = tocName(inline.content);
    if (name) out.push({ level: Number(h.tag[1]), line: offset + h.map[0] + 1, name, label: tocLabel(inline.children ?? [], TokenCtor, linkText) });
  }
  return out;
}

/** 들여 쓸 단계: 노트에서 가장 높은 수준이 0 */
export function tocDepths(levels: readonly number[]): number[] {
  const min = levels.reduce((a, b) => Math.min(a, b), 6);
  return levels.map((l) => l - min);
}

/**
 * 목차 한 줄. 링크는 위키링크와 같은 속성(data-wikilink·data-heading)이라 누름 처리를 그대로 지나고,
 * 같은 이름의 제목이 둘일 때 가를 줄 번호(data-heading-line)를 더 갖는다
 */
export function tocRow(row: { depth: number; line: number; name: string; html: string }, docPath: string, escape: (s: string) => string): string {
  return (
    `<li class="toc-d${row.depth}"><a href="#" class="toc-link" data-wikilink="${escape(docPath)}" data-resolved="1"` +
    ` data-heading="${escape(row.name.toLowerCase())}" data-heading-line="${row.line}">${row.html.trim() || escape(withoutHtmlComments(row.name))}</a></li>`
  );
}

interface TocOptions {
  linkText: LinkText;
  /** 그리는 맥락에서: 줄 번호 앞자리, 문서 경로, 본문 밖에서 온 제목(노트의 한 부분만 임베드했을 때의 노트 전체 제목) */
  context: (env: unknown) => { lineOffset: number; docPath: string; headings?: () => TocEntry[] };
  label: () => string;
}

export function tocPlugin(md: MarkdownIt, opts: TocOptions) {
  md.core.ruler.push("toc", (state: StateCore) => {
    const tokens = state.tokens;
    let entries: TocEntry[] | null = null;
    let drawn = 0;
    for (let i = 0; i + 2 < tokens.length && drawn < MAX_TOCS; i++) {
      const open = tokens[i];
      if (open.type !== "paragraph_open" || open.level !== 0 || !open.map) continue;
      if (tokens[i + 1].type !== "inline" || !TOC_TEXT.test(tokens[i + 1].content.trim())) continue;
      if (!entries) {
        const ctx = opts.context(state.env);
        entries = ctx.headings?.() ?? tocEntries(tokens, ctx.lineOffset, state.Token, opts.linkText);
      }
      if (entries.length === 0) return;
      const toc = new state.Token("toc", "nav", 0);
      toc.block = true;
      toc.map = open.map;
      toc.meta = { entries };
      // 다음 줄의 ^id 가 이 문단에 단 위치(data-block)를 옮긴다
      toc.attrs = open.attrs;
      tokens.splice(i, 3, toc);
      drawn++;
    }
  });

  md.renderer.rules.toc = (tokens, idx, options, env, self) => {
    const entries = (tokens[idx].meta as { entries: TocEntry[] }).entries;
    const { docPath } = opts.context(env);
    const escape = md.utils.escapeHtml;
    const depths = tocDepths(entries.map((e) => e.level));
    const rows = entries.map((e, i) =>
      tocRow({ depth: depths[i], line: e.line, name: e.name, html: self.renderInline(e.label, options, env) }, docPath, escape),
    );
    return `<nav class="toc" aria-label="${escape(opts.label())}"${self.renderAttrs(tokens[idx])}><ul>${rows.join("")}</ul></nav>\n`;
  };
}

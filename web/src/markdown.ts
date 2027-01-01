import DOMPurify from "dompurify";
import type { StateCore } from "markdown-it";
import { LinkIndex, linkParts, stripComments, type DailyLookup } from "@keyring-notes/core";
import {
  bodyOf,
  createMarkdown,
  decodedPaths,
  dirname,
  escapeHtml,
  headingsOf,
  IMAGE_EXT,
  isKeyringFence,
  joinRelative,
  safeDecode,
  tocLabel,
  tocLinkText,
  tocPlugin,
  tocRow,
  vaultRelative,
  wikiLabel,
  type TaskBox,
  type TocEntry,
  type WikiMeta,
} from "@keyring-notes/markdown";
import { api, type TreeNode } from "./api";
import { t } from "./i18n";
import { keyringSlotHtml } from "./widgets/slot";

/**
 * DOMPurify 기본 허용 URI에 앱의 첨부 URL을 더한다: 데스크톱·모바일 앱의 파일(asset:), 브라우저 로컬 볼트의 blob:.
 * javascript: 등 나머지는 그대로 막힌다.
 */
export const SAFE_URI = /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix|asset|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i;

/**
 * 위키링크 대상 이름 → 실제 경로. Obsidian처럼 경로 없이 파일 이름만 써도 찾는다. core의 LinkIndex(resolveLink와 같은 규칙):
 * 링크를 쓴 문서(from)의 워크스페이스 안에서 먼저 찾고, 데일리 설정이 있으면 `[[2026-10-07]]`도 그날 데일리 노트로.
 */
export class LinkResolver {
  private index: LinkIndex;

  constructor(
    tree: TreeNode[],
    readonly daily: DailyLookup | null = null,
  ) {
    const paths: string[] = [];
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        if (n.type === "dir") walk(n.children ?? []);
        else paths.push(n.path);
      }
    };
    walk(tree);
    this.index = new LinkIndex(paths);
  }

  /** 정확한 경로(대소문자 무시)로만 찾는다(상대 경로 마크다운 링크용) */
  exact(path: string): string | null {
    return this.index.get(path);
  }

  get paths(): string[] {
    return this.index.paths;
  }

  /** from: 링크를 쓴 문서(같은 워크스페이스 먼저) */
  resolve(target: string, from?: string | null): string | null {
    return this.index.resolve(target, { daily: this.daily, from });
  }
}

/**
 * 수식·다이어그램 원문을 속성(data-tex·data-src)에 넣을 글로. 꺼낼 때는 safeDecode.
 * 짝 없는 서로게이트는 U+FFFD 로 바꾼다 — encodeURIComponent 가 거기서 던진다
 */
export function encodeSource(s: string): string {
  return encodeURIComponent(s.replace(/\p{Surrogate}/gu, "\uFFFD"));
}

export interface RenderContext {
  resolver: LinkResolver;
  docPath: string;
}

interface RenderEnv extends RenderContext {
  widgets: string[];
  keyringWidgets: { body: string; line: number }[];
  lineOffset: number;
  /** 각주 id 앞붙임(임베드한 문서의 각주가 본문 것과 겹치지 않게) */
  docId: string;
  /** [TOC] 가 쓸 제목을 본문 말고 이 노트 전체에서 찾는다(노트의 한 부분만 임베드했을 때) */
  tocSource?: string;
}

const ctxOf = (env: unknown) => env as RenderEnv;

const md = createMarkdown({ calloutLabel: (key) => t(`callout.${key}`) });

// ── 수식: 여기서는 자리만 만들고 KaTeX는 그린 뒤에 불러 채운다(enhance.ts) ──
// 원문은 속성에 퍼센트 인코딩해 넣는다: DOMPurify가 "-->" 같은 값이 든 속성을 지우기 때문(SAFE_FOR_XML)
const srcAttr = (s: string) => escapeHtml(encodeSource(s));
md.renderer.rules.math_inline = (tokens, idx) => `<span class="math" data-tex="${srcAttr(tokens[idx].content)}">${escapeHtml(tokens[idx].content)}</span>`;
md.renderer.rules.math_display = (tokens, idx) =>
  `<span class="math math-display" data-tex="${srcAttr(tokens[idx].content)}">${escapeHtml(tokens[idx].content)}</span>`;
md.renderer.rules.math_block = (tokens, idx) =>
  `<div class="math math-display" data-tex="${srcAttr(tokens[idx].content)}">${escapeHtml(tokens[idx].content)}</div>\n`;

/** `#제목`·`#^블록` 부분을 링크 속성으로(문서를 연 뒤 그 위치로 이동) */
function anchorAttrs(heading?: string): string {
  if (!heading) return "";
  return heading.startsWith("^") ? ` data-block="${escapeHtml(heading.slice(1))}"` : ` data-heading="${escapeHtml(heading.toLowerCase())}"`;
}

/** 참조 링크 정의의 이름을 견주는 꼴(대소문자·공백 무시) */
export const referenceKey = (label: string): string => md.utils.normalizeReference(label);

md.renderer.rules.wikilink = (tokens, idx, _opts, env) => {
  const { resolver, docPath } = ctxOf(env);
  const meta = tokens[idx].meta as unknown as WikiMeta;
  const { target, heading } = meta;
  const resolved = target ? resolver.resolve(target, docPath) : docPath;
  const label = wikiLabel(meta);
  const cls = resolved ? "wikilink" : "wikilink unresolved";
  return `<a href="#" class="${cls}" data-wikilink="${escapeHtml(resolved ?? target)}" data-resolved="${resolved ? 1 : 0}"${anchorAttrs(heading)}>${escapeHtml(label)}</a>`;
};

md.renderer.rules.wikiembed = (tokens, idx, _opts, env) => {
  const { resolver, docPath } = ctxOf(env);
  const token = tokens[idx];
  const { target, heading, alias } = token.meta as unknown as WikiMeta;
  const resolved = target ? resolver.resolve(target, docPath) : heading ? docPath : null;
  if (resolved && IMAGE_EXT.test(resolved)) {
    // Obsidian의 ![[img.png|300]] 크기 지정
    const width = alias && /^\d+$/.test(alias) ? ` width="${alias}"` : "";
    return `<img src="${escapeHtml(api.rawUrl(resolved))}" alt="${escapeHtml(target)}"${width}>`;
  }
  const cls = resolved ? "wikilink embed" : "wikilink unresolved";
  const link = `<a href="#" class="${cls}" data-wikilink="${escapeHtml(resolved ?? target)}" data-resolved="${resolved ? 1 : 0}"${anchorAttrs(heading)}>↪ ${escapeHtml(alias || target || heading || "")}</a>`;
  // 문단에 임베드만 있으면(standalone) 문서 내용을 끼워 넣을 자리를 만든다. 내용은 enhance.ts가 권한 계층(API)으로 읽어 채운다.
  if (resolved && /\.md$/i.test(resolved) && token.meta?.standalone) {
    return `<div class="note-embed" data-embed="${escapeHtml(resolved)}"${heading ? ` data-anchor="${escapeHtml(heading)}"` : ""}>${link}</div>`;
  }
  return link;
};

// 상대 경로 마크다운 링크([x](a.md))는 문서 위치 기준으로 볼트 문서를 열게 한다(외부 주소·#앵커는 그대로).
md.renderer.rules.link_open = (tokens, idx, opts, env, self) => {
  const { resolver, docPath } = ctxOf(env);
  const token = tokens[idx];
  const href = String(token.attrGet("href") ?? "");
  if (href && !/^[a-z][a-z0-9+.-]*:|^\/\/|^#|^\//i.test(href)) {
    const hashAt = href.indexOf("#");
    const pathPart = hashAt < 0 ? href : href.slice(0, hashAt);
    // 잘못된 퍼센트 인코딩은 경로도 앵커도 원문 그대로 쓴다
    const rel = joinRelative(dirname(docPath), safeDecode(pathPart));
    const resolved = resolver.exact(rel);
    const anchor = hashAt < 0 ? undefined : safeDecode(href.slice(hashAt + 1));
    token.attrSet("href", "#");
    token.attrSet("data-wikilink", resolved ?? rel);
    token.attrSet("data-resolved", resolved ? "1" : "0");
    token.attrJoin("class", resolved ? "wikilink mdlink" : "wikilink mdlink unresolved");
    if (anchor) token.attrSet(anchor.startsWith("^") ? "data-block" : "data-heading", anchor.startsWith("^") ? anchor.slice(1) : anchor.toLowerCase());
  }
  return self.renderToken(tokens, idx, opts);
};

// 상대 경로 이미지(![](img/a.png))는 문서 위치 기준으로 볼트 파일을 가리키게 한다.
const defaultImage = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, idx, opts, env, self) => {
  const { resolver, docPath } = ctxOf(env);
  const token = tokens[idx];
  const src = String(token.attrGet("src") ?? "");
  if (src && !/^[a-z]+:|^\/\//i.test(src)) {
    const rels = decodedPaths(src).map((path) => vaultRelative(docPath, path));
    const found = rels.map((rel) => resolver.resolve(rel, docPath)).find((path) => path !== null);
    token.attrSet("src", api.rawUrl(found ?? rels[0]));
  }
  return defaultImage(tokens, idx, opts, env, self);
};

// ```widget 블록은 자리만 만들고, 실제 위젯은 React가 그 자리에 그린다. ```keyring-widget 도 같은 방식, 다른 클래스(DocPane.tsx)
const defaultFence = md.renderer.rules.fence!;
md.renderer.rules.fence = (tokens, idx, opts, env, self) => {
  const token = tokens[idx];
  if (token.map && isKeyringFence(token.info, token.level, token.meta?.kwClosed === true)) {
    const ctx = ctxOf(env);
    // 줄 번호는 할 일·접기 줄과 같은 계산(문서 전체 기준, 1부터) — 미리보기 위젯은 이 줄로 숨은 편집기의 블록을 찾는다
    const line = ctx.lineOffset + token.map[0] + 1;
    ctx.keyringWidgets.push({ body: token.content.replace(/\n$/, ""), line });
    return keyringSlotHtml(ctx.keyringWidgets.length - 1, line);
  }
  const info = tokens[idx].info.trim().split(/\s+/)[0];
  if (info === "widget") {
    const ctx = ctxOf(env);
    ctx.widgets.push(tokens[idx].content);
    return `<div class="widget-slot" data-widget="${ctx.widgets.length - 1}"></div>`;
  }
  // Mermaid: 원문을 먼저 보이고, 다이어그램은 enhance.ts가 필요할 때만 불러 그린다
  if (info === "mermaid") {
    const src = tokens[idx].content;
    return `<div class="mermaid-slot" data-src="${srcAttr(src)}"><pre><code>${escapeHtml(src)}</code></pre></div>\n`;
  }
  return defaultFence(tokens, idx, opts, env, self);
};

// 접기(folds.ts)에 쓰는 줄 번호: 제목·목록 항목·표·코드 블록·인용(콜아웃)의 첫 줄(문서 전체 기준, 1부터)
md.core.ruler.before("tasks", "fold_lines", (state: StateCore) => {
  const offset = ctxOf(state.env).lineOffset;
  for (const t of state.tokens) {
    if (!t.map) continue;
    if (t.type === "heading_open" || t.type === "list_item_open" || t.type === "table_open" || t.type === "fence" || t.type === "blockquote_open") {
      t.attrSet("data-line", String(offset + t.map[0] + 1));
    }
  }
});

// 읽던 자리(scrollAnchor.ts)에 쓰는 줄 범위: 블록의 첫 줄과 다음 줄(문서 전체 기준, 1부터). 접기가 쓰는 data-line 과 따로 둔다 —
// 그쪽은 접을 수 있는 블록을 고르는 데도 쓴다
const LINE_BLOCKS = new Set(["paragraph_open", "heading_open", "table_open", "fence", "code_block", "hr"]);
md.core.ruler.before("tasks", "scroll_lines", (state: StateCore) => {
  const offset = ctxOf(state.env).lineOffset;
  for (const t of state.tokens) if (t.map && LINE_BLOCKS.has(t.type)) t.attrSet("data-lines", `${offset + t.map[0] + 1}-${offset + t.map[1] + 1}`);
});

// data-task-line은 문서 전체 기준 줄 번호(1부터). 이름은 뒤에 오는 글이다 — 없으면 낭독기가 무엇을 체크하는지 모른다
md.renderer.rules.task_box = (tokens, idx, _opts, env) => {
  const { checked, line } = tokens[idx].meta as unknown as TaskBox;
  const name = tokens
    .slice(idx + 1)
    .map((x) => (x.type === "text" || x.type === "code_inline" ? x.content : /^wiki/.test(x.type) ? tocLinkText(x) : x.type.endsWith("break") ? " " : ""))
    .join("")
    .trim();
  return `<input type="checkbox" class="task" aria-label="${escapeHtml(name)}" data-task-line="${ctxOf(env).lineOffset + line + 1}"${checked ? " checked" : ""}> `;
};

// [TOC] 한 줄 → 그 노트의 제목 목차
md.use(tocPlugin, {
  linkText: tocLinkText,
  context: (env: unknown) => {
    const { lineOffset, docPath, tocSource } = ctxOf(env);
    return { lineOffset, docPath, headings: tocSource === undefined ? undefined : () => noteTocEntries(tocSource, ctxOf(env)) };
  },
  label: () => t("toc.label"),
});

/** 노트 전체의 제목(줄 번호는 노트 전체 기준) */
function noteTocEntries(content: string, ctx: RenderContext): TocEntry[] {
  const { body, lineOffset } = bodyOf(content);
  const env: RenderEnv = { resolver: ctx.resolver, docPath: ctx.docPath, widgets: [], keyringWidgets: [], lineOffset, docId: "toc" };
  return headingsOf(md, stripComments(body), lineOffset, env);
}

/** markdown-it 은 Token 을 규칙의 state 로만 준다 */
const TokenCtor = new md.core.State("", md, {}).Token;

export interface Rendered {
  html: string;
  /** 위젯 블록 원문. html 안의 .widget-slot[data-widget=i] 자리와 순서가 같다. */
  widgets: string[];
  /** ```keyring-widget 본문과 여는 펜스 줄. html 안의 .kw-slot[data-kw=i] 자리와 순서가 같다 */
  keyringWidgets: { body: string; line: number }[];
}

export interface RenderOptions extends RenderContext {
  docId?: string;
  hideFrontmatter?: boolean;
  /** 노트의 한 부분을 그릴 때 그 앞의 줄 수. 줄 번호를 노트 전체 기준으로 맞춘다 */
  lineBase?: number;
  /** 노트의 한 부분을 그릴 때 그 노트 전체. [TOC] 가 노트 전체의 제목을 쓴다 */
  tocSource?: string;
}

/** 원문을 글자 그대로 보일 HTML. 위키링크마다 방향을 격리한다(LinkText.tsx 와 같다) */
const linkTextHtml = (s: string) =>
  linkParts(s)
    .map((p) => (p.link ? `<bdi dir="ltr">${escapeHtml(p.text)}</bdi>` : escapeHtml(p.text)))
    .join("");

export function renderMarkdown(content: string, ctx: RenderOptions): Rendered {
  const split = bodyOf(content);
  const frontmatter = ctx.hideFrontmatter ? null : split.frontmatter;
  // 주석 %%…%%은 미리보기에서 숨긴다(줄 수는 그대로라 할 일 줄 번호가 맞는다)
  const body = stripComments(split.body);
  let html = "";
  if (frontmatter !== null) {
    html += `<pre class="frontmatter">${linkTextHtml(frontmatter)}</pre>`;
  }
  const lineOffset = (ctx.lineBase ?? 0) + split.lineOffset;
  const env: RenderEnv = { ...ctx, widgets: [], keyringWidgets: [], lineOffset, docId: ctx.docId ?? "d" };
  html += md.render(body, env as unknown as Record<string, unknown>);
  // DOMPurify 기본 설정(HTML·SVG·MathML, data-* 허용)에 링크 target과 앱 첨부 URL(asset:·blob:)만 더한다.
  // 수식·다이어그램은 여기서는 원문 자리뿐이고, 그린 결과는 enhance.ts에서 따로 정화한다.
  return { html: DOMPurify.sanitize(html, { ADD_ATTR: ["target"], ALLOWED_URI_REGEXP: SAFE_URI }), widgets: env.widgets, keyringWidgets: env.keyringWidgets };
}

/**
 * 줄 안 마크다운 한 조각(표 칸 등)을 HTML 로. 블록 규칙 없이 renderInline — 위키링크·굵게·링크·인라인 수식 자리·이미지.
 * 정화는 renderMarkdown 과 같은 설정이다
 */
export function renderInlineMarkdown(raw: string, ctx: RenderContext): string {
  const env: RenderEnv = { ...ctx, widgets: [], keyringWidgets: [], lineOffset: 0, docId: "lp" };
  return DOMPurify.sanitize(md.renderInline(raw, env as unknown as Record<string, unknown>), { ADD_ATTR: ["target"], ALLOWED_URI_REGEXP: SAFE_URI });
}

/**
 * Live Preview 의 목차 줄들(`<li>` 를 이은 것). 제목 원문을 미리보기의 목차와 같은 조각으로 그리고 같은 설정으로 정화한다.
 * 줄 번호는 비워 둔다(0) — 글을 칠 때마다 밀리므로 누를 때 채운다(liveToc.ts).
 * defs: 제목이 부르는 이름 중 노트에 정의가 있는 것(각주는 ^ 로 시작). 정의 없이 제목만 읽으면 각주·참조 링크가 글자로 남는다
 */
export function renderTocRows(rows: readonly { depth: number; name: string; defs: readonly string[] }[], ctx: RenderContext): string {
  const html = rows.map(({ depth, name, defs }) => {
    const notes = defs.filter((d) => d.startsWith("^")).map((d) => [`:${d.slice(1)}`, -1]);
    // 목차에는 글자만 남으므로 주소는 비운다
    const links = defs.filter((d) => !d.startsWith("^")).map((d) => [d, { href: "", title: "" }]);
    const env: Record<string, unknown> = {
      ...ctx,
      widgets: [],
      keyringWidgets: [],
      lineOffset: 0,
      docId: "toc",
      footnotes: { refs: Object.fromEntries(notes) },
      references: Object.fromEntries(links),
    };
    const inline = md.parseInline(name, env)[0];
    const label = tocLabel(inline?.children ?? [], TokenCtor, tocLinkText);
    return tocRow({ depth, line: 0, name, html: md.renderer.renderInline(label, md.options, env) }, ctx.docPath, escapeHtml);
  });
  return DOMPurify.sanitize(`<ul>${html.join("")}</ul>`, { ADD_ATTR: ["target"], ALLOWED_URI_REGEXP: SAFE_URI });
}

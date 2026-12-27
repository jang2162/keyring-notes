import { createHmac, randomBytes } from "node:crypto";
import { blockText, section, stripComments } from "@keyring-notes/core";
import {
  createMarkdown,
  decodedPaths,
  dirname,
  escapeHtml,
  headingsOf,
  IMAGE_EXT,
  joinRelative,
  safeDecode,
  splitFrontmatter,
  tocPlugin,
  vaultRelative,
  type TaskBox,
  type TocEntry,
  type WikiMeta,
} from "@keyring-notes/markdown";
import { highlightPieces } from "@keyring-notes/markdown/code";
import katex from "katex";
import type { StateCore, Token } from "markdown-it";
import { cleanHtml } from "./clean.js";

/**
 * 노트를 공유 화면의 HTML 로 그린다. 읽는 규칙은 미리보기와 같고(@keyring-notes/markdown), 그리는 규칙은 바깥에 내보내도 되는 것만
 * 만든다. 원문은 바깥에 보내지 않는다 — 여기서 만든 HTML 이 나가는 것의 전부다.
 *
 * **공유에 들지 않은 노트는 없는 노트와 같다.** `resolve` 가 둘 다 null 을 주므로 이 파일은 둘을 가를 수 없다. 이름도 보이지 않는다
 * (별칭은 노트를 쓴 사람이 적은 글이라 보인다): 비공개 노트의 이름을 바꾸면 앱이 이 노트의 링크 글자도 고쳐서, 이름을 보이면 새 이름이
 * 저절로 나간다. 원문의 제목도 `id` 에 쓰지 않는다(anchorId) — 제목 안의 링크에 폴더와 이름이 들어 있다.
 */
export type Target = { kind: "note"; path: string; href: string } | { kind: "file"; path: string; href: string } | null;

export interface ShareContext {
  docPath: string;
  /** from 노트에 적은 대상이 공유 안의 무엇인가. exact 면 볼트 경로로만 찾는다(상대 경로 링크) */
  resolve: (target: string, from: string, exact: boolean) => Target;
  /** 공유에 든 노트의 글 */
  content: (path: string) => Promise<string | null>;
  /** 자리 이름을 만드는 비밀 */
  secret: string;
  report?: (what: ShareReport) => void;
}

/** 나가는 것과 빠지는 것. 공유 창의 목록이 이것을 보인다. label 은 소유자에게만 보인다 */
export type ShareReport =
  | { kind: "file"; path: string }
  | { kind: "note"; path: string }
  | { kind: "link" | "embed" | "external"; label: string }
  | { kind: "widget" };

/**
 * 읽는 사람의 언어로 바꿀 글. HTML 에는 자리만 남기고 내보낼 때 바꾼다(page.ts) — 언어마다 다시 그리지 않게.
 * 노트에 같은 글자가 있으면 그리기 전에 지운다
 */
const L = "\uE000";
const R = "\uE001";
export const TEXT_SLOT = /\uE000([\w.]+)\uE001/g;
export const textSlot = (key: string) => `${L}${key}${R}`;
const NOT_SHARED = textSlot("hidden");
const OMITTED = textSlot("omitted");

const MAX_EMBED_DEPTH = 3;
/** 이보다 긴 코드는 칠하지 않는다 */
const MAX_PAINT = 100_000;

interface RenderEnv {
  share: ShareContext;
  docId: string;
  /** 노트의 한 부분만 그릴 때 그 노트 전체([TOC] 가 쓴다) */
  whole?: string;
  /** 정화를 지난 뒤 끼울 우리 HTML */
  raw: (string | Promise<string>)[];
  slot: string;
  chain: string[];
}
interface SharedMeta extends WikiMeta {
  to: Target;
  /** 바깥에 보일 글 */
  shown: string;
  standalone?: boolean;
}

const envOf = (env: unknown) => env as RenderEnv;
const metaOf = (t: Token) => t.meta as unknown as SharedMeta;
const slot = (env: RenderEnv, html: string | Promise<string>) => `<kn-slot data-i="${env.slot}-${env.raw.push(html) - 1}"></kn-slot>`;
const nameOf = (target: string) => target.split("/").pop()!.replace(/\.md$/i, "");

/** 제목과 블록의 자리 이름. 글을 되짚을 수 없고, 같은 공유 안에서는 링크와 맞는다 */
const anchorId = (share: ShareContext, kind: "h" | "b", name: string) =>
  `k-${createHmac("sha256", share.secret).update(`${kind}\0${name.trim().toLowerCase()}`).digest("base64url").slice(0, 10)}`;
const anchorHref = (share: ShareContext, heading?: string) =>
  !heading ? "" : `#${heading.startsWith("^") ? anchorId(share, "b", heading.slice(1)) : anchorId(share, "h", heading.split(">").pop()!)}`;

const md = createMarkdown({ calloutLabel: (key) => textSlot(`callout.${key}`) });

/** 위키링크가 어디로 가고 무엇으로 보이는지. 본문과 목차가 같은 것을 쓰게 그리기 전에 정한다 */
md.core.ruler.push("share_links", (state: StateCore) => {
  const { share } = envOf(state.env);
  const visit = (tokens: Token[]) => {
    for (const t of tokens) {
      if (t.children) visit(t.children);
      const callout = (t.meta as { callout?: { title: Token[] } } | null)?.callout;
      if (callout && t.nesting === 1) visit(callout.title);
      if (t.type !== "wikilink" && t.type !== "wikiembed") continue;
      const m = metaOf(t);
      m.to = m.target ? share.resolve(m.target, share.docPath, false) : m.heading ? { kind: "note", path: share.docPath, href: "" } : null;
      const heading = m.heading?.replace(/^\^/, "");
      const name = [nameOf(m.target), heading].filter(Boolean).join(" › ");
      m.shown = m.alias || (m.to ? name : NOT_SHARED);
    }
  };
  visit(state.tokens);
});

md.core.ruler.push("share_anchors", (state: StateCore) => {
  const { share } = envOf(state.env);
  for (const t of state.tokens) {
    const block = t.attrGet("data-block");
    const heading = t.attrGet("data-heading");
    // 한 요소에 이름은 하나다. 블록 ID 는 사람이 일부러 단 것이라 먼저다
    if (block) t.attrSet("id", anchorId(share, "b", String(block)));
    else if (heading) t.attrSet("id", anchorId(share, "h", String(heading)));
  }
});

const linkText = (t: Token) => metaOf(t).shown;
md.use(tocPlugin, {
  linkText,
  context: (env: unknown) => {
    const { share, whole } = envOf(env);
    return { lineOffset: 0, docPath: share.docPath, headings: whole === undefined ? undefined : () => tocOf(whole, share) };
  },
  label: () => "",
});
md.renderer.rules.toc = (tokens, idx, options, env, self) => {
  const { entries } = tokens[idx].meta as { entries: TocEntry[] };
  const { share } = envOf(env);
  const top = Math.min(...entries.map((e) => e.level));
  const row = (e: TocEntry) =>
    `<li class="toc-${e.level - top}"><a href="${anchorHref(share, e.name.toLowerCase())}">${self.renderInline(e.label, options, env)}</a></li>`;
  return `<ul class="toc">${entries.map(row).join("")}</ul>\n`;
};

function tocOf(whole: string, share: ShareContext): TocEntry[] {
  const env = newEnv({ ...share, report: undefined }, []);
  return headingsOf(md, stripComments(splitFrontmatter(whole).body), 0, env, linkText);
}

const tex = (s: string, displayMode: boolean) =>
  katex.renderToString(s, { displayMode, throwOnError: false, trust: false, strict: "ignore", output: "htmlAndMathml", maxExpand: 1000, maxSize: 50 });
md.renderer.rules.math_inline = (tokens, idx, _o, env) => slot(envOf(env), tex(tokens[idx].content, false));
md.renderer.rules.math_display = (tokens, idx, _o, env) => slot(envOf(env), tex(tokens[idx].content, true));
md.renderer.rules.math_block = (tokens, idx, _o, env) => `${slot(envOf(env), tex(tokens[idx].content, true))}\n`;
md.renderer.rules.task_box = (tokens, idx, _o, env) =>
  slot(envOf(env), `<input type="checkbox" disabled${(tokens[idx].meta as unknown as TaskBox).checked ? " checked" : ""}> `);

md.renderer.rules.wikilink = (tokens, idx, _o, env) => {
  const e = envOf(env);
  const { share } = e;
  const { target, heading, to, shown } = metaOf(tokens[idx]);
  if (!to) {
    share.report?.({ kind: "link", label: nameOf(target) });
    return `<span class="plain-link">${escapeHtml(shown)}</span>`;
  }
  if (target) share.report?.({ kind: to.kind, path: to.path });
  const anchor = to.kind === "note" ? anchorHref(share, heading) : "";
  return slot(e, `<a class="${to.kind}-link" href="${escapeHtml(to.href)}${anchor}">${escapeHtml(shown)}</a>`);
};

md.renderer.rules.wikiembed = (tokens, idx, _o, env) => {
  const e = envOf(env);
  const { share } = e;
  const { target, heading, alias, to, shown, standalone } = metaOf(tokens[idx]);
  if (!to) {
    share.report?.({ kind: "embed", label: nameOf(target) || heading || "" });
    const tag = standalone ? "p" : "span";
    return slot(e, `<${tag} class="omitted">${OMITTED}</${tag}>`);
  }
  if (to.kind === "file") {
    share.report?.({ kind: "file", path: to.path });
    if (!IMAGE_EXT.test(to.path)) return slot(e, `<a class="file-link" href="${escapeHtml(to.href)}">${escapeHtml(shown)}</a>`);
    // Obsidian 의 ![[img.png|300]] 크기 지정
    const width = alias && /^\d{1,4}$/.test(alias) ? alias : null;
    const alt = alias && !width ? alias : nameOf(target).replace(IMAGE_EXT, "");
    return slot(e, `<img src="${escapeHtml(to.href)}" alt="${escapeHtml(alt)}"${width ? ` width="${width}"` : ""} loading="lazy">`);
  }
  if (target) share.report?.({ kind: "note", path: to.path });
  const link = `<a class="note-link" href="${escapeHtml(to.href)}${anchorHref(share, heading)}">${escapeHtml(shown)}</a>`;
  const key = `${to.path}#${heading ?? ""}`;
  const loops = e.chain.includes(key) || (e.chain.includes(to.path) && !heading);
  if (!standalone || loops || e.chain.length > MAX_EMBED_DEPTH) return slot(e, link);
  return slot(
    e,
    share.content(to.path).then(async (whole) => {
      const part = whole === null ? null : partOf(whole, heading);
      if (part === null) return link;
      const html = await renderShared(part, { ...share, docPath: to.path }, { chain: [...e.chain, key], whole: heading ? whole! : undefined });
      return `<div class="embed"><div class="embed-head">${link}</div>${html ?? ""}</div>`;
    }),
  );
};

function partOf(whole: string, heading?: string): string | null {
  if (!heading) return splitFrontmatter(whole).body;
  try {
    return heading.startsWith("^") ? blockText(whole, heading.slice(1)) : section(whole, { heading }).content;
  } catch {
    return null;
  }
}

async function paint(code: string, lang: string): Promise<string> {
  const pieces = lang && code.length <= MAX_PAINT ? await highlightPieces(code, lang).catch(() => null) : null;
  const html = pieces
    ? pieces.map((p) => (p.cls ? `<span class="${escapeHtml(p.cls)}">${escapeHtml(p.text)}</span>` : escapeHtml(p.text))).join("")
    : escapeHtml(code);
  return `<pre><code>${html}</code></pre>`;
}

md.renderer.rules.fence = (tokens, idx, _o, env) => {
  const e = envOf(env);
  const { content, info } = tokens[idx];
  const lang = info.trim().split(/\s+/)[0] ?? "";
  // 위젯은 볼트 전체를 읽거나 제3자의 코드로 돈다. 결과도 원문도 내보내지 않는다
  if (lang === "widget" || lang === "keyring-widget") {
    e.share.report?.({ kind: "widget" });
    return slot(e, `<p class="omitted">${textSlot("widget")}</p>`);
  }
  // 도표는 읽는 사람의 브라우저에서 우리 스크립트가 그린다(assets/share/reader.js). 못 그리면 원문이 남는다
  if (lang === "mermaid") return slot(e, `<div class="diagram"><pre class="diagram-source"><code>${escapeHtml(content)}</code></pre></div>`);
  return slot(e, paint(content, lang));
};

const newEnv = (share: ShareContext, chain: string[]): RenderEnv => ({
  share,
  docId: `d${chain.length}`,
  raw: [],
  slot: randomBytes(9).toString("hex"),
  chain,
});

/** 노트의 본문을 그린다. 속성(프런트매터)과 주석은 여기서 빠진다. 너무 깊이 겹쳐 그릴 수 없으면 null */
export async function renderShared(
  content: string,
  share: ShareContext,
  at: { chain: string[]; whole?: string } = { chain: [share.docPath] },
): Promise<string | null> {
  const env: RenderEnv = { ...newEnv(share, at.chain), whole: at.whole };
  const body = stripComments(splitFrontmatter(content).body).replace(/[\uE000\uE001]/g, "\uFFFD");
  const html = cleanHtml(md.render(body, env as unknown as Record<string, unknown>), {
    href: (href) => linkOf(href, share),
    image: (src) => imageOf(src, share),
    external: (alt) => {
      share.report?.({ kind: "external", label: alt });
      return `${alt ? `${alt} ` : ""}(${textSlot("external")})`;
    },
    missing: (alt) => {
      share.report?.({ kind: "embed", label: alt });
      return OMITTED;
    },
    slot: env.slot,
  });
  // 끼울 것은 거른 뒤에 넣는다. 버릴 때도 기다린다 — 남은 약속의 실패가 처리되지 않은 채 남지 않게
  const raw = await Promise.all(env.raw);
  return html === null ? null : html.replace(new RegExp(`<!--${env.slot}-(\\d+)-->`, "g"), (_, i: string) => raw[Number(i)] ?? "");
}

const SCHEME = /^[a-z][a-z0-9+.-]*:|^\/\//i;

function linkOf(href: string, share: ShareContext): { href: string; external?: boolean } | null {
  if (href.startsWith("#")) {
    // 각주와 목차는 우리가 만든 이름이다. 나머지는 노트에 적은 제목이다
    const ours = /^#(?:fn(?:ref)?[\w:-]*|k-[\w-]{10})?$/.test(href);
    return { href: ours ? href : anchorHref(share, safeDecode(href.slice(1))) };
  }
  if (/^(?:https?|mailto|tel):/i.test(href)) return { href, external: true };
  if (SCHEME.test(href)) return null;
  const at = href.indexOf("#");
  const path = joinRelative(dirname(share.docPath), safeDecode(at < 0 ? href : href.slice(0, at)));
  const to = share.resolve(path, share.docPath, true);
  if (!to) {
    share.report?.({ kind: "link", label: nameOf(path) });
    return null;
  }
  share.report?.({ kind: to.kind, path: to.path });
  return { href: to.href + (to.kind === "note" && at >= 0 ? anchorHref(share, safeDecode(href.slice(at + 1))) : "") };
}

function imageOf(src: string, share: ShareContext): { src: string } | "external" | null {
  if (/^(?:https?:)?\/\//i.test(src)) return "external";
  if (/^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(src)) return { src };
  if (SCHEME.test(src)) return null;
  for (const p of decodedPaths(src)) {
    const to = share.resolve(vaultRelative(share.docPath, p), share.docPath, false);
    if (to?.kind !== "file" || !IMAGE_EXT.test(to.path)) continue;
    share.report?.({ kind: "file", path: to.path });
    return { src: to.href };
  }
  return null;
}

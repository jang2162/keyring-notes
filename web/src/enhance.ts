import DOMPurify from "dompurify";
import { blockRange, blockText, section } from "@keyring-notes/core";
import { api } from "./api";
import { renderMarkdown, SAFE_URI, type LinkResolver } from "./markdown";
import { safeDecode, splitFrontmatter } from "@keyring-notes/markdown";
import { t } from "./i18n";
import { paintCode, pieceCache } from "./codeHighlight";
import { openDiagram, withOwnIds } from "./DiagramViewer";
import { addOpenButtons, markImages } from "./images";

/**
 * 미리보기를 그린 뒤 채우는 것들: 수식(KaTeX), 다이어그램(Mermaid), 문서 임베드(![[문서]]).
 * KaTeX·Mermaid는 처음 쓸 때만 불러온다(Mermaid는 수 MB). 같은 원문은 결과를 기억해 두어,
 * 입력할 때마다 미리보기가 다시 그려져도 깜빡이지 않게 바로 채운다.
 */
export interface EnhanceContext {
  resolver: LinkResolver;
  docPath: string;
  /** 임베드 깊이(0: 열린 문서) */
  depth?: number;
  /** 임베드 경로(순환 막기) */
  chain?: string[];
  /** 인쇄할 종이(Print.tsx): 다이어그램을 화면 테마와 상관없이 밝게, 「크게 보기」 단추 없이 그린다 */
  print?: boolean;
  /** 늦게 끝나는 일(불러오기·그리기)을 하나씩 건넨다. 실패해도 이행하고, 임베드 안의 일은 그 임베드가 끝나기 전에 건넨다 */
  track?: (work: Promise<unknown>) => void;
  /** 편집기 안의 그림: 누르면 커서가 가므로 이미지에 「크게 보기」 버튼을 따로 단다 */
  editing?: boolean;
}

const MAX_EMBED_DEPTH = 3;

let katexMod: typeof import("./render/katex") | null = null;
let katexLoading: Promise<typeof import("./render/katex")> | null = null;
const mermaidCache = new Map<string, string>();
const embedCache = new Map<string, Promise<string>>();
const codeCache = pieceCache(300);

function paintCodes(root: HTMLElement, alive: () => boolean, track: (work: Promise<unknown>) => void) {
  for (const el of root.querySelectorAll<HTMLElement>("pre > code[class*='language-']:not([data-done])")) {
    if (el.closest(".mermaid-slot")) continue;
    const lang = /(?:^|\s)language-(\S+)/.exec(el.className)?.[1];
    if (!lang) continue;
    el.dataset.done = "1";
    const code = el.textContent ?? "";
    const cached = codeCache.peek(code, lang);
    if (cached !== undefined) {
      if (cached) paintCode(el, cached);
      continue;
    }
    const work = codeCache.load(code, lang).then(
      (pieces) => {
        // 늦게 끝났을 때 그 자리 글이 바뀌었으면 칠하지 않는다(모르는 언어면 글자 그대로)
        if (pieces && alive() && el.textContent === code) paintCode(el, pieces);
      },
      // 파서를 불러오지 못하면(오프라인) 글자 그대로 둔다. 기억하지 않으므로 다음에 그릴 때 다시 시도한다
      () => {},
    );
    track(work);
  }
}

/** 볼트가 바뀌면 임베드한 문서 내용을 다시 읽게 한다. */
export function invalidateEmbeds() {
  embedCache.clear();
}

/** 설정에서 고른 테마(html[data-theme]), 없으면 시스템 설정 */
const isDark = () => {
  const t = document.documentElement.getAttribute("data-theme");
  if (t) return t === "dark";
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
};

/** 그린 수식은 KaTeX 출력(HTML+MathML)만 남기고 정화한다 */
function cleanMath(html: string) {
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true, mathMl: true }, ALLOWED_URI_REGEXP: SAFE_URI });
}

/** Mermaid SVG는 SVG만 허용해 정화한다(라벨은 SVG 글자로 그려 foreignObject가 필요 없다) */
function cleanSvg(svg: string) {
  return DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, ADD_TAGS: ["style"] });
}

function fillMath(el: HTMLElement) {
  if (!katexMod) return false;
  el.innerHTML = cleanMath(katexMod.renderTex(safeDecode(el.dataset.tex ?? ""), el.classList.contains("math-display")));
  el.dataset.done = "1";
  return true;
}

/** 그린 다이어그램과 「크게 보기」 단추. 단추는 정화한 그림 밖에 따로 단다. html 은 cleanSvg 를 지난 것 */
function fillDiagram(el: HTMLElement, html: string, print?: boolean) {
  if (print) {
    // 화면의 같은 그림은 인쇄할 때 숨는다 — id 를 나눠 쓰면 숨은 쪽의 화살촉을 가리켜 화살촉이 빠진다
    el.innerHTML = withOwnIds(html, "print");
    return;
  }
  el.innerHTML = html;
  const bar = document.createElement("div");
  bar.className = "mermaid-bar";
  const open = document.createElement("button");
  open.type = "button";
  open.className = "mermaid-open";
  open.textContent = t("diagram.open");
  open.addEventListener("click", () => openDiagram(html));
  bar.append(open);
  el.prepend(bar);
}

async function fillEmbed(el: HTMLElement, ctx: EnhanceContext, alive: () => boolean) {
  const path = el.dataset.embed!;
  const anchor = el.dataset.anchor;
  const depth = ctx.depth ?? 0;
  const chain = ctx.chain ?? [ctx.docPath];
  el.dataset.done = "1";
  const key = `${path}#${anchor ?? ""}`;
  if (depth >= MAX_EMBED_DEPTH || chain.includes(key) || (chain.includes(path) && !anchor)) {
    el.classList.add("note-embed-stop");
    el.title = depth >= MAX_EMBED_DEPTH ? t("embed.tooDeep") : t("embed.self");
    return;
  }
  let content: string;
  try {
    let p = embedCache.get(path);
    if (!p) {
      // 권한 계층을 그대로 지나는 API로 읽는다(로컬 모드면 기기 볼트)
      p = api.read(path).then((d) => d.content);
      embedCache.set(path, p);
      p.catch(() => embedCache.delete(path));
    }
    content = await p;
  } catch {
    // 읽을 수 없거나 없는 문서는 끊어진 링크로
    el.querySelector("a")?.classList.add("unresolved");
    el.querySelector("a")?.setAttribute("data-resolved", "0");
    el.classList.add("note-embed-stop");
    return;
  }
  if (!alive()) return;
  let text: string | null = splitFrontmatter(content).body;
  // 임베드 안의 줄 번호는 원본 노트 기준이다 — 목차 링크로 원본 노트를 열 때도 같은 줄을 쓴다
  let lineBase = content.slice(0, content.length - text.length).split("\n").length - 1;
  if (anchor?.startsWith("^")) {
    text = blockText(content, anchor.slice(1));
    lineBase = (blockRange(content, anchor.slice(1))?.start ?? 1) - 1;
  } else if (anchor) {
    try {
      const part = section(content, { heading: anchor });
      text = part.content;
      lineBase = part.startLine - 1;
    } catch {
      text = null;
    }
  }
  if (text === null) {
    el.querySelector("a")?.classList.add("unresolved");
    el.classList.add("note-embed-stop");
    el.title = t("embed.missingAnchor");
    return;
  }
  const r = renderMarkdown(text, {
    resolver: ctx.resolver,
    docPath: path,
    docId: `e${depth + 1}`,
    hideFrontmatter: true,
    lineBase,
    tocSource: anchor ? content : undefined,
  });
  const head = el.querySelector("a")?.outerHTML ?? "";
  el.innerHTML = `<div class="note-embed-head">${head}</div><div class="note-embed-body">${r.html}</div>`;
  const body = el.querySelector<HTMLElement>(".note-embed-body")!;
  // 임베드 안의 위젯·할 일 체크는 원본 문서에서 다룬다(여기서 누르면 열린 문서의 줄이 바뀌므로)
  for (const slot of body.querySelectorAll<HTMLElement>(".widget-slot")) {
    slot.className = "widget-embedded-note meta";
    slot.textContent = t("embed.widgetInSource");
  }
  for (const box of body.querySelectorAll<HTMLInputElement>("input.task")) {
    box.removeAttribute("data-task-line");
    box.disabled = true;
  }
  enhance(body, { ...ctx, docPath: path, depth: depth + 1, chain: [...chain, key] }, alive);
}

/**
 * root 안의 자리(.math, .mermaid-slot, .note-embed)를 채우고 코드 블록(pre > code.language-*)을 언어별로 칠한다. 돌려준 함수를 부르면 늦게 끝난 작업이 더는 손대지 않는다.
 */
export function enhance(root: HTMLElement, ctx: EnhanceContext, parentAlive?: () => boolean): () => void {
  let live = true;
  const alive = () => live && (parentAlive ? parentAlive() : true);
  const track = ctx.track ?? (() => {});

  const maths = [...root.querySelectorAll<HTMLElement>(".math[data-tex]:not([data-done])")];
  const pending = maths.filter((el) => !fillMath(el));
  if (pending.length) {
    katexLoading ??= import("./render/katex");
    const work = katexLoading.then((m) => {
      katexMod = m;
      if (alive()) for (const el of pending) fillMath(el);
    });
    if (ctx.track) track(work.catch(() => {}));
  }

  const dark = !ctx.print && isDark();
  for (const el of root.querySelectorAll<HTMLElement>(".mermaid-slot[data-src]:not([data-done])")) {
    const src = safeDecode(el.dataset.src ?? "");
    const key = `${dark ? "d" : "l"}:${src}`;
    el.dataset.done = "1";
    const cached = mermaidCache.get(key);
    if (cached !== undefined) {
      fillDiagram(el, cached, ctx.print);
      continue;
    }
    const work = import("./render/mermaid")
      .then((m) => m.renderMermaid(src, dark))
      .then((svg) => {
        const clean = `<div class="mermaid-svg">${cleanSvg(svg)}</div>`;
        mermaidCache.set(key, clean);
        if (alive()) fillDiagram(el, clean, ctx.print);
      })
      .catch((e) => {
        if (!alive()) return;
        const pre = document.createElement("pre");
        pre.className = "mermaid-error";
        pre.textContent = t("embed.diagramError", { message: e instanceof Error ? e.message : String(e) });
        el.prepend(pre);
      });
    track(work);
  }

  for (const el of root.querySelectorAll<HTMLElement>(".note-embed[data-embed]:not([data-done])")) {
    track(fillEmbed(el, ctx, alive));
  }

  paintCodes(root, alive, track);
  if (!ctx.print) (ctx.editing ? addOpenButtons : markImages)(root);

  return () => {
    live = false;
  };
}

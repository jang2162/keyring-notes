import { WidgetType, type EditorView } from "@codemirror/view";
import { enhance } from "./enhance";
import type { LiveRenderContext } from "./liveBlocks";
import { renderTocRows } from "./markdown";
import { t } from "./i18n";
import { tocDepths } from "@keyring-notes/markdown";

/** 편집 중인 글의 제목 하나. name 은 주석과 블록 ID 를 뺀 원문(toc.ts tocName) */
export interface LiveHeading {
  from: number;
  to: number;
  level: number;
  name: string;
  /** 이름이 부르는 각주·참조 링크 중 노트에 정의가 있는 것(markdown.ts renderTocRows). 없으면 비워 둔다 */
  defs?: string[];
}

interface Row {
  depth: number;
  name: string;
  defs: readonly string[];
}

const NO_DEFS: readonly string[] = [];
const sameRow = (a: Row, b: Row) => a.depth === b.depth && a.name === b.name && (a.defs === b.defs || a.defs.join("\n") === b.defs.join("\n"));

/**
 * 그 DOM 을 마지막으로 그린 위젯. 편집기는 위젯이 바뀌어도 DOM 을 다시 쓰므로(updateDOM) 누름 처리는 만든 위젯이 아니라 이것을 본다.
 * 줄들(rows)은 제목이 바뀔 때 다른 줄만 다시 그리는 데 쓴다
 */
const drawnBy = new WeakMap<HTMLElement, TocWidget>();

function drawRows(rows: readonly Row[], ctx: LiveRenderContext): HTMLElement[] {
  const box = document.createElement("div");
  box.innerHTML = renderTocRows(rows, ctx);
  return [...box.querySelectorAll<HTMLElement>(":scope > ul > li")];
}

/**
 * Live Preview 의 목차 블록. 글을 칠 때마다 위젯을 새로 만들지만 제목이 그대로면 DOM 을 두고,
 * 제목을 고치는 중이면 앞뒤로 같은 줄을 빼고 가운데만 다시 그린다 — 제목이 많은 노트에서 키마다 목차 전체를 그리고 정화하지 않게.
 */
export class TocWidget extends WidgetType {
  private readonly rows: Row[];
  constructor(
    readonly src: string,
    headings: readonly LiveHeading[],
    readonly getCtx: () => LiveRenderContext | null,
    /** 누를 때의 제목들(줄 번호는 글을 칠 때마다 밀린다) */
    readonly current: (view: EditorView) => readonly LiveHeading[],
  ) {
    super();
    const depths = tocDepths(headings.map((h) => h.level));
    this.rows = headings.map((h, i) => ({ depth: depths[i]!, name: h.name, defs: h.defs ?? NO_DEFS }));
  }

  eq(o: TocWidget) {
    // Live Preview 를 다시 켜면 맥락·상태 필드가 새것이다 — 같은 제목이어도 옛 위젯으로 두면 누름이 옛 필드를 읽는다
    return o.current === this.current && o.getCtx === this.getCtx && o.rows.length === this.rows.length && o.rows.every((r, i) => sameRow(r, this.rows[i]!));
  }

  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = "cm-lp-block cm-lp-toc markdown-body";
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const li = (e.target as HTMLElement).closest("li");
      const a = li?.querySelector<HTMLAnchorElement>("a.toc-link");
      const { getCtx, current } = drawnBy.get(el) ?? this;
      const ctx = getCtx();
      if (li && a && a.contains(e.target as Node) && ctx?.onLink) {
        const h = current(view)[[...li.parentElement!.children].indexOf(li)];
        if (!h) return;
        a.dataset.wikilink = ctx.docPath;
        a.dataset.heading = h.name.toLowerCase();
        a.dataset.headingLine = String(view.state.doc.lineAt(h.from).number);
        ctx.onLink(a, e.ctrlKey || e.metaKey);
        return;
      }
      // 링크 밖을 누르면 원문으로
      view.dispatch({ selection: { anchor: Math.min(view.posAtDOM(el), view.state.doc.length) } });
      view.focus();
    });
    // href="#" 로 주소가 바뀌지 않게
    el.addEventListener("click", (e) => e.preventDefault());
    this.paint(el, view);
    return el;
  }

  updateDOM(dom: HTMLElement, view: EditorView) {
    if (!drawnBy.has(dom)) return false;
    this.paint(dom, view);
    return true;
  }

  /** 던지지 않는다(liveBlocks.ts 의 paintBlock 과 같은 이유) */
  private paint(el: HTMLElement, view: EditorView) {
    const ctx = this.getCtx();
    if (!ctx) {
      el.textContent = this.src;
      return;
    }
    try {
      const old = drawnBy.get(el)?.rows ?? [];
      let ul = el.querySelector("ul");
      if (!ul) {
        const nav = document.createElement("nav");
        nav.className = "toc";
        nav.setAttribute("aria-label", t("toc.label"));
        ul = document.createElement("ul");
        nav.append(ul);
        el.replaceChildren(nav);
      }
      const rows = this.rows;
      let head = 0;
      while (head < old.length && head < rows.length && sameRow(old[head]!, rows[head]!)) head++;
      let tail = 0;
      while (tail < old.length - head && tail < rows.length - head && sameRow(old[old.length - 1 - tail]!, rows[rows.length - 1 - tail]!)) tail++;
      const fresh = head < rows.length - tail ? drawRows(rows.slice(head, rows.length - tail), ctx) : [];
      const keep = [...ul.children];
      for (const li of keep.slice(head, keep.length - tail)) li.remove();
      const before = keep[keep.length - tail] ?? null;
      for (const li of fresh) ul.insertBefore(li, before);
      drawnBy.set(el, this);
      if (fresh.length) enhance(el, { resolver: ctx.resolver, docPath: ctx.docPath }, () => el.isConnected || !view.dom.isConnected);
    } catch (e) {
      console.error("keyring: live preview table of contents failed", e);
      drawnBy.delete(el);
      el.textContent = this.src;
      el.classList.add("cm-lp-failed");
    }
  }

  ignoreEvent() {
    return true;
  }

  get estimatedHeight() {
    return this.rows.length * 26 + 24;
  }
}

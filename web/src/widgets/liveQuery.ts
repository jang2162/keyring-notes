import { isolateHistory } from "@codemirror/commands";
import { Facet, type EditorState, type TransactionSpec } from "@codemirror/state";
import { WidgetType, type EditorView } from "@codemirror/view";
import { widgetBlockAt, widgetBlocks, type WidgetBlockRange } from "./blockEdit";

/** 노트를 모아 보이는 블록(```widget). 칸반, 표, 카드, 목록, 할 일, 차트 */
export const QUERY_LANG = "widget";

/** 편집기가 준 자리 하나. 그 안은 React 가 그린다(LiveQueries.tsx) */
export interface QueryHost {
  readonly el: HTMLElement;
  readonly source: string;
  readonly readOnly: boolean;
  /** 커서를 블록 안에 두어 원문을 보인다 */
  readonly raw: () => void;
  /** 그린 것의 높이가 바뀌었다 */
  readonly measure: () => void;
}

/** 편집기 하나가 그리고 있는 블록들. 편집기의 장식과 React 사이를 잇는다 */
export class QueryHosts {
  private list: readonly QueryHost[] = [];
  private readonly listeners = new Set<() => void>();
  /** 마지막으로 그린 높이. 커서가 드나들며 다시 만들 때 글이 튀지 않게 한다 */
  readonly heights = new Map<string, number>();

  readonly get = (): readonly QueryHost[] => this.list;
  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  private set(list: readonly QueryHost[]) {
    this.list = list;
    for (const fn of this.listeners) fn();
  }
  add(host: QueryHost) {
    this.set([...this.list, host]);
  }
  change(el: HTMLElement, source: string) {
    this.set(this.list.map((h) => (h.el === el ? { ...h, source } : h)));
  }
  remove(el: HTMLElement) {
    this.set(this.list.filter((h) => h.el !== el));
  }
}

/** 이 편집기의 블록들. 없으면 그리지 않고 글로 보인다 */
export const queryHosts = Facet.define<QueryHosts, QueryHosts | null>({ combine: (v) => v[0] ?? null });

export const queryBlocks = (state: EditorState): WidgetBlockRange[] => widgetBlocks(state, QUERY_LANG);

/** Live Preview 에서 ```widget 블록을 대신 그리는 자리. 블록의 위치는 늘 posAtDOM 으로 다시 찾는다(문서가 바뀌어도 맞게) */
export class QueryBlockWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly readOnly: boolean,
    readonly hosts: QueryHosts,
  ) {
    super();
  }

  eq(o: QueryBlockWidget) {
    return o.source === this.source && o.readOnly === this.readOnly && o.hosts === this.hosts;
  }

  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = "cm-lp-block cm-lp-query markdown-body";
    const height = this.hosts.heights.get(this.source);
    if (height) el.style.minHeight = `${height}px`;
    this.hosts.add({
      el,
      source: this.source,
      readOnly: this.readOnly,
      raw: () => {
        const block = widgetBlockAt(view.state, view.posAtDOM(el), QUERY_LANG);
        if (!block) return;
        view.dispatch({ selection: { anchor: block.bodyFrom }, scrollIntoView: true });
        view.focus();
      },
      measure: () => view.requestMeasure(),
    });
    return el;
  }

  updateDOM(el: HTMLElement, _view: EditorView, from: this) {
    if (from.readOnly !== this.readOnly || from.hosts !== this.hosts) return false;
    this.hosts.change(el, this.source);
    return true;
  }

  destroy(el: HTMLElement) {
    this.hosts.remove(el);
  }

  get estimatedHeight() {
    return this.hosts.heights.get(this.source) ?? 300;
  }

  /** 안의 마우스와 키를 편집기가 받지 않는다. 카드를 누르거나 칸을 고치는데 커서가 블록 안으로 들어가 글로 바뀌지 않게 */
  ignoreEvent() {
    return true;
  }
}

/**
 * 블록 하나의 글을 바꾼다. drawn: 고치기 시작할 때의 글. 그사이 글이 바뀌었으면 null 이다. 같은 글의 블록이 여럿이면 line(여는 줄)으로 가린다.
 * 한 번에 되돌릴 수 있게 따로 묶는다
 */
export function rewriteQuery(state: EditorState, line: number, drawn: string, next: string): TransactionSpec | null {
  if (state.readOnly) return null;
  const same = queryBlocks(state).filter((b) => b.body === drawn);
  const block = same.length === 1 ? same[0] : same.find((b) => b.line === line);
  if (!block) return null;
  const empty = block.bodyFrom === block.bodyTo;
  return {
    changes: { from: block.bodyFrom, to: block.bodyTo, insert: empty ? `${next}\n` : next },
    annotations: isolateHistory.of("full"),
    userEvent: "input.widget",
  };
}

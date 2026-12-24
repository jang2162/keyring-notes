import { useLayoutEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

/**
 * 줄이 많은 트리는 보이는 줄과 그 둘레만 그린다. 모두 그리면 노트 4,000개에서 요소가 6만 개가 되어, 메뉴나 창이 뜰 때마다
 * (바깥이 통째로 막히며 스타일을 모두 다시 계산한다) 수백 ms 멈추고 화살표 한 번에도 100ms 가 걸린다.
 */
export const WINDOW_FROM = 300;
/** 보이는 범위의 앞뒤로 더 그리는 줄 수이자, 스크롤이 이만큼 넘어갈 때마다 다시 그린다 */
const STEP = 20;

export interface TreeView {
  /** 그릴 첫 줄과 끝 줄(그 앞까지) */
  from: number;
  to: number;
  rowHeight: number;
}

const ALL: TreeView = { from: 0, to: Infinity, rowHeight: 0 };

/** 스크롤 자리 → 그릴 범위. 스크롤이 STEP 안에서 움직이면 같은 값이다 */
export function viewAt(scrollTop: number, height: number, rowHeight: number, count: number): TreeView {
  const visible = Math.ceil(height / rowHeight);
  const first = Math.min(Math.floor(scrollTop / rowHeight), Math.max(0, count - visible));
  const start = Math.floor(first / STEP) * STEP;
  return { from: Math.max(0, start - STEP), to: Math.min(count, start + visible + 2 * STEP), rowHeight };
}

/** 그릴 줄들. 건너뛴 자리에는 그 높이의 빈칸을 둔다. keep: 범위 밖이어도 그릴 줄 */
export function shownRows<R extends object>(rows: readonly R[], view: TreeView, keep: (row: R) => boolean): (R | { gap: number })[] {
  if (view.to === Infinity) return [...rows];
  const out: (R | { gap: number })[] = [];
  let skipped = 0;
  const flush = () => {
    if (skipped) out.push({ gap: skipped * view.rowHeight });
    skipped = 0;
  };
  rows.forEach((row, i) => {
    if ((i < view.from || i >= view.to) && !keep(row)) return void skipped++;
    flush();
    out.push(row);
  });
  flush();
  return out;
}

export function useTreeWindow(box: RefObject<HTMLElement | null>, count: number): TreeView {
  const on = count > WINDOW_FROM;
  const [view, setView] = useState<TreeView>(() => viewAt(0, window.innerHeight, 32, count));
  useLayoutEffect(() => {
    const el = box.current;
    if (!on || !el) return;
    const measure = () => {
      const drawn = el.querySelector<HTMLElement>(".tree-row")?.offsetHeight;
      setView((v) => {
        const next = viewAt(el.scrollTop, el.clientHeight, drawn || v.rowHeight, count);
        return v.from === next.from && v.to === next.to && v.rowHeight === next.rowHeight ? v : next;
      });
    };
    // 스크롤한 그 그림에 새 줄이 있게 바로 그린다
    const onScroll = () => flushSync(measure);
    measure();
    el.addEventListener("scroll", onScroll, { passive: true });
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    resized?.observe(el);
    return () => {
      el.removeEventListener("scroll", onScroll);
      resized?.disconnect();
    };
  }, [box, on, count]);
  return on ? view : ALL;
}

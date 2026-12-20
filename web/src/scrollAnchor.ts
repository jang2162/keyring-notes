import { foldedRanges, syntaxTree } from "@codemirror/language";
import { BlockType, type BlockInfo, type EditorView } from "@codemirror/view";
import { drawnRanges, overlaps } from "./drawnBlocks";

/**
 * 스크롤 자리를 원본 줄로 재고 되돌린다. 픽셀은 폭·글꼴·보기 모드·늦게 그려지는 그림에 따라 달라지지만 줄은 그대로다.
 * 편집기(editorSide)와 미리보기(previewSide)가 같은 줄 값을 주고받으므로 한쪽에서 잰 자리를 다른 쪽에 쓸 수 있다.
 */
export interface ScrollAnchor {
  /** 화면 맨 위에 걸린 원본 줄(문서 전체 기준, 1부터). 0 은 본문 위의 제목 자리 */
  line: number;
  /** 그 줄 안의 비율(0~1) */
  ratio: number;
}

export const TOP: ScrollAnchor = { line: 0, ratio: 0 };

/** 스크롤되는 칸 하나와 그 안의 줄 ↔ 세로 위치(스크롤 영역 맨 위에서의 px) */
export interface AnchorSide {
  scroller: HTMLElement;
  /** 크기가 바뀌면 자리를 다시 맞출 요소 */
  content: Element;
  /** 지금 화면 맨 위의 자리. 안 보이거나 그린 것이 없으면 null */
  measure(): ScrollAnchor | null;
  /** 그 자리의 세로 위치. 줄이 없으면 끝 */
  offset(anchor: ScrollAnchor): number | null;
  /** 맞추기가 스크롤을 옮긴 뒤. 편집기는 보이는 범위를 다시 재야 한다 — 안 재면 그려 둔 줄 밖이라 칸이 빈 채로 남는다 */
  moved?(): void;
  /** 요소의 크기는 그대로인데 줄의 위치를 새로 잰 것을 알린다(편집기). 돌려준 함수로 그만 듣는다 */
  onMeasured?(listener: () => void): () => void;
}

interface Knot {
  /** 줄 + 비율 */
  at: number;
  y: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const toAnchor = (at: number): ScrollAnchor => ({ line: Math.floor(at), ratio: at - Math.floor(at) });

/** 매듭을 이은 꺾은선에서 from 축의 값 v 에 맞는 to 축의 값. 양 끝 밖은 끝 값이다 */
export function between(knots: Knot[], from: "at" | "y", v: number): number {
  const to = from === "at" ? "y" : "at";
  for (let i = 1; i < knots.length; i++) {
    const [a, b] = [knots[i - 1], knots[i]];
    if (v > b[from] && i < knots.length - 1) continue;
    const span = b[from] - a[from];
    return a[to] + (span > 0 ? clamp((v - a[from]) / span, 0, 1) : 0) * (b[to] - a[to]);
  }
  return knots[0]?.[to] ?? 0;
}

/** 스크롤 영역 맨 위에서 화면 좌표 top 까지 */
const within = (scroller: HTMLElement, top: number) => top - scroller.getBoundingClientRect().top + scroller.scrollTop;

const isFolded = (view: EditorView, block: BlockInfo): boolean => {
  let folded = false;
  foldedRanges(view.state).between(block.from, block.to, () => {
    folded = true;
    return false;
  });
  return folded;
};

/** 블록의 첫 줄부터 다음 줄까지. 접은 구역은 첫 줄만 보이므로 첫 줄로 친다 */
const lineKnots = (view: EditorView, block: BlockInfo, head: number): Knot[] => {
  const first = view.state.doc.lineAt(block.from).number;
  const last = isFolded(view, block) ? first : view.state.doc.lineAt(block.to).number;
  return [
    { at: first, y: head + block.top },
    { at: last + 1, y: head + block.bottom },
  ];
};

/**
 * 편집기(Live Preview 포함). 여러 줄을 한 덩어리로 그린 것(표·콜아웃 위젯)은 그 높이를 줄 수로 나눠 잰다
 */
export function editorSide(view: EditorView, scroller: HTMLElement, onMeasured?: AnchorSide["onMeasured"]): AnchorSide {
  const shown = () => scroller.clientHeight > 0;
  return {
    scroller,
    content: scroller.firstElementChild ?? view.dom,
    onMeasured,
    moved: () => view.requestMeasure(),
    measure() {
      if (!shown()) return null;
      const head = within(scroller, view.documentTop);
      const y = scroller.scrollTop;
      if (y < head) return { line: 0, ratio: y / head };
      const at = between(lineKnots(view, view.lineBlockAtHeight(y - head), head), "y", y);
      const { lines } = view.state.doc;
      return at > lines ? { line: lines, ratio: Math.min(at - lines, 1) } : toAnchor(at);
    },
    offset({ line, ratio }) {
      if (!shown()) return null;
      // 밀린 재기를 먼저 시킨다. lineBlockAt 은 재지 않고 답해, 막 만든 편집기에서는 모든 줄이 기본 높이(14px)인 자리가 나온다
      view.lineBlockAtHeight(0);
      const head = within(scroller, view.documentTop);
      if (line < 1) return ratio * head;
      const { doc } = view.state;
      if (line > doc.lines) return head + view.lineBlockAt(doc.length).bottom;
      return between(lineKnots(view, view.lineBlockAt(doc.line(line).from), head), "at", line + ratio);
    },
  };
}

/** 그려질 수 있는 줄의 시작. 파싱이 닿기 전에는 이것으로만 짐작한다 */
const DRAWN_LINE = /^\s*(?:\||```|~~~|>|\$\$|!\[|<|%%|\[toc\])/i;

/**
 * 커서를 쉬게 할 자리. 다시 연 노트에서 누르지 않고 친 글이 화면에 보이는 곳에 들어가게 늘 답을 낸다:
 *
 * 1. 화면에 보이는 줄. 온전히 보이는 것을 먼저, 그 안에서 글 줄 → 빈 줄 → 인용이나 원문으로 보이는 표·콜아웃 → 파싱이 아직 닿지
 *    않아 그려질지 모르는 줄 순서로, 같으면 화면 가운데에 가까운 것. 가운데여야 타자기 모드에서 첫 글자를 쳐도 화면이 튀지 않는다
 * 2. 그린 것(표·그림)이 화면을 채웠으면 위아래로 가장 가까운 줄. 그린 것과 접은 구역에 두면 원문으로 펴지거나 접은 것이 풀린다
 * 3. 문서에 그런 줄이 하나도 없으면 화면 가운데 줄
 *
 * 파싱이 닿지 않은 줄을 골랐으면 부르는 쪽이 닿은 뒤 다시 정한다(Editor.tsx 의 restCursor).
 * scrollTop: 화면이 갈 자리. 막 만든 편집기는 내용의 높이가 덜 잡혀 지금 스크롤이 그보다 위에서 잘려 있을 수 있다
 */
export function restPosition(view: EditorView, scroller: HTMLElement, scrollTop: number): number | null {
  const { doc } = view.state;
  const top = scrollTop - within(scroller, view.documentTop);
  const bottom = top + scroller.clientHeight;
  const middle = (top + bottom) / 2;
  const drawn = drawnRanges(view.state);
  const parsed = drawn ? syntaxTree(view.state).length : doc.length;
  /** 작을수록 좋다. 커서를 둘 수 없으면 null */
  const rank = (b: BlockInfo): number | null => {
    const line = doc.lineAt(b.from);
    if (b.type !== BlockType.Text || b.to !== line.to || isFolded(view, b) || (drawn && overlaps(drawn, b.from, b.to))) return null;
    if (DRAWN_LINE.test(line.text)) return b.to <= parsed ? 2 : 3;
    return b.to === b.from ? 1 : 0;
  };
  const step = (b: BlockInfo, dir: 1 | -1) => {
    const at = dir > 0 ? b.to + 1 : b.from - 1;
    return at < 0 || at > doc.length ? null : view.lineBlockAt(at);
  };

  const first = view.lineBlockAtHeight(Math.max(top, 0));
  let last: BlockInfo = first;
  let best: { block: BlockInfo; score: number; off: number; y: number | null } | null = null;
  for (let b: BlockInfo | null = first; b && b.top < bottom; b = step(b, 1)) {
    last = b;
    const r = rank(b);
    if (r === null) continue;
    const whole = b.top >= top && b.bottom <= bottom;
    const y = (Math.max(b.top, top) + Math.min(b.bottom, bottom)) / 2;
    const score = whole ? r : r + 4;
    const off = Math.abs(y - middle);
    if (!best || score < best.score || (score === best.score && off < best.off)) best = { block: b, score, off, y: whole ? null : y };
  }
  if (best && best.y === null) return best.block.from;
  if (best) {
    // 화면보다 긴 문단은 보이는 부분의 안
    const x = view.contentDOM.getBoundingClientRect().left + 1;
    return clamp(view.posAtCoords({ x, y: view.documentTop + best.y! }, false), best.block.from, best.block.to);
  }
  let down = step(last, 1);
  let up = step(first, -1);
  while (down || up) {
    const below = !!down && (!up || down.top - bottom <= top - up.bottom);
    const b = (below ? down : up)!;
    if (rank(b) !== null) return b.from;
    if (below) down = step(b, 1);
    else up = step(b, -1);
  }
  const at = between(lineKnots(view, view.lineBlockAtHeight(clamp(middle, 0, view.contentHeight)), 0), "y", middle);
  return doc.line(clamp(Math.floor(at), 1, doc.lines)).from;
}

/** 커서가 화면 가운데 절반 안에 있는가. 거기 있으면 다시 옮기지 않는다 */
export function restsInView(view: EditorView, scroller: HTMLElement): boolean {
  const caret = view.coordsAtPos(view.state.selection.main.head);
  if (!caret) return false;
  const box = scroller.getBoundingClientRect();
  return caret.top >= box.top + box.height / 4 && caret.bottom <= box.bottom - box.height / 4;
}

interface PreviewBlock {
  el: HTMLElement;
  from: number;
  /** 블록 다음 줄. 아래 끝을 모르면(목록 항목은 하위 항목까지 감싼다) null */
  to: number | null;
}

/** 조건이 참인 마지막 것의 자리(없으면 -1). 앞쪽이 참, 뒤쪽이 거짓으로 갈리고, null(안 보이는 것)은 건너뛴다 */
export function lastWhere(count: number, test: (i: number) => boolean | null): number {
  let lo = -1;
  let hi = count;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    let k = mid;
    let r = test(k);
    while (r === null && ++k < hi) r = test(k);
    if (r) lo = k;
    else hi = mid;
  }
  return lo;
}

const isShown = (el: Element) => el.getClientRects().length > 0;

/**
 * 미리보기. 블록의 줄 범위(markdown.ts 의 data-lines, 목록 항목은 data-line)를 매듭으로 삼고 그 사이는 고르게 나눈다.
 * 줄 표시가 없는 것(위젯·다이어그램·HTML)은 앞뒤 블록 사이의 자리로 잰다. 임베드한 노트 안의 줄은 다른 문서의 것이라 뺀다.
 * lines: 그린 본문의 줄 수
 */
export function previewSide(root: HTMLElement, scroller: HTMLElement, lines: number): AnchorSide {
  const blocks = (): PreviewBlock[] => {
    // 본문을 다시 그리면 자식이 통째로 바뀐다 — 첫 자식이 그대로면 앞서 모은 것을 쓴다(스크롤마다 잰다)
    const cached = blockCache.get(root);
    if (cached && cached.first === root.firstElementChild) return cached.list;
    const list: PreviewBlock[] = [];
    for (const el of root.querySelectorAll<HTMLElement>("[data-lines], li[data-line]")) {
      if (el.closest(".note-embed")) continue;
      const [from, to] = (el.dataset.lines ?? el.dataset.line!).split("-").map(Number);
      if (from) list.push({ el, from, to: to || null });
    }
    blockCache.set(root, { first: root.firstElementChild, list });
    return list;
  };
  const topOf = (el: Element) => within(scroller, el.getBoundingClientRect().top);
  const bottomOf = (el: Element) => within(scroller, el.getBoundingClientRect().bottom);
  /** i 번째 블록의 위·아래와 다음 보이는 블록의 위. i 가 -1 이면 칸 맨 위부터 첫 블록까지 */
  const knotsFrom = (list: PreviewBlock[], i: number): Knot[] => {
    const b = list[i];
    const knots: Knot[] = [b ? { at: b.from, y: topOf(b.el) } : { at: 0, y: 0 }];
    if (b?.to) knots.push({ at: b.to, y: bottomOf(b.el) });
    const next = list.slice(i + 1).find((n) => isShown(n.el));
    knots.push(next ? { at: next.from, y: topOf(next.el) } : { at: lines + 1, y: bottomOf(root) });
    return knots.filter((k, n) => n === 0 || (k.at >= knots[n - 1].at && k.y >= knots[n - 1].y));
  };
  const shown = () => scroller.clientHeight > 0 && isShown(root);
  return {
    scroller,
    content: scroller.firstElementChild ?? root,
    measure() {
      if (!shown()) return null;
      const list = blocks();
      const y = scroller.scrollTop;
      // 반 픽셀: 되돌린 자리를 다시 잴 때 반올림 때문에 앞 블록으로 넘어가지 않게
      const i = lastWhere(list.length, (n) => (isShown(list[n].el) ? topOf(list[n].el) <= y + 0.5 : null));
      return toAnchor(between(knotsFrom(list, i), "y", y));
    },
    offset({ line, ratio }) {
      if (!shown()) return null;
      const list = blocks();
      const at = line + ratio;
      const i = lastWhere(list.length, (n) => (isShown(list[n].el) ? list[n].from <= at : null));
      return between(knotsFrom(list, i), "at", at);
    },
  };
}

const blockCache = new WeakMap<HTMLElement, { first: Element | null; list: PreviewBlock[] }>();

/** 크기가 바뀐 뒤 자리가 이만큼 잇달아 그대로면 다음 변화까지 쉰다. 편집기는 보이는 줄을 재면서 어림한 높이를 여러 번 고친다 */
const STABLE_FRAMES = 3;
const MAX_FRAMES = 60;

export interface AnchorHold {
  readonly anchor: ScrollAnchor;
  readonly live: boolean;
  release(): void;
}

/**
 * anchor 자리로 스크롤하고, 늦게 그려지는 것(그림·위젯·다이어그램) 때문에 밀리면 다시 맞춘다.
 * 사람이 스크롤·누르기·키 입력을 시작하면 그 자리에서 그만둔다. 부르는 쪽이 다른 곳으로 보낼 때는 release 를 부른다.
 *
 * scrolled: 입력 이벤트 없이 스크롤된 것을 알아채 그만뒀다(Safari 의 스크롤바 끌기는 이벤트가 오지 않는다).
 * settled: 자리를 잡았다. 그 뒤 크기가 바뀌어 다시 맞추면 또 부른다
 */
export function holdAnchor(side: AnchorSide, anchor: ScrollAnchor, on: { scrolled?: () => void; settled?: () => void } = {}): AnchorHold {
  const { scroller } = side;
  let live = true;
  let frame = 0;
  let frames = 0;
  let stable = 0;
  let applied = { top: scroller.scrollTop, height: scroller.scrollHeight };

  /** 맞췄으면 true, 이미 그 자리면 false */
  const apply = (): boolean => {
    const y = side.offset(anchor);
    if (y === null) return false;
    const before = scroller.scrollTop;
    const to = clamp(y, 0, scroller.scrollHeight - scroller.clientHeight);
    if (Math.abs(before - to) >= 1) {
      scroller.scrollTop = to;
      side.moved?.();
    }
    const moved = Math.abs(scroller.scrollTop - before) >= 1 || applied.height !== scroller.scrollHeight;
    applied = { top: scroller.scrollTop, height: scroller.scrollHeight };
    return moved;
  };
  const step = () => {
    frame = 0;
    if (!live) return;
    stable = apply() ? 0 : stable + 1;
    if (stable < STABLE_FRAMES && ++frames < MAX_FRAMES) frame = requestAnimationFrame(step);
    else on.settled?.();
  };
  const start = () => {
    frames = 0;
    stable = 0;
    cancelAnimationFrame(frame);
    step();
  };
  const release = () => {
    if (!live) return;
    live = false;
    cancelAnimationFrame(frame);
    sizes?.disconnect();
    unlisten?.();
    scroller.removeEventListener("wheel", release);
    scroller.removeEventListener("pointerdown", release);
    scroller.removeEventListener("scroll", onScroll);
    window.removeEventListener("keydown", release, true);
  };
  const onScroll = () => {
    // 맞추는 중이거나 내용 크기가 바뀐 스크롤은 브라우저·편집기가 자리를 보정한 것일 수 있다 — 크기 감시가 다시 맞춘다
    if (frame || scroller.scrollHeight !== applied.height || Math.abs(scroller.scrollTop - applied.top) <= 1) return;
    release();
    on.scrolled?.();
  };
  scroller.addEventListener("wheel", release, { passive: true });
  scroller.addEventListener("pointerdown", release);
  scroller.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("keydown", release, true);
  const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(start);
  sizes?.observe(side.content);
  sizes?.observe(scroller);
  // 폭이 바뀌면 편집기는 줄 높이를 몇 프레임 뒤에 다시 잰다. 그때 전체 높이가 그대로면 크기 감시가 울리지 않는다
  const unlisten = side.onMeasured?.(() => {
    frames = 0;
    stable = 0;
    frame ||= requestAnimationFrame(step);
  });
  start();
  return {
    anchor,
    get live() {
      return live;
    },
    release,
  };
}

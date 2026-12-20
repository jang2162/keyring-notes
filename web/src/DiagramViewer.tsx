import { useEffect, useLayoutEffect, useRef, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { t } from "./i18n";
import { Modal } from "./Modal";
import { IconButton } from "./ui";
import { fitView, keepInside, wheelFactor, zoomAt, zoomLimits, type Size, type View } from "./zoomView";

const STEP = 1.25;
const PAN = 60;

/**
 * 같은 그림이 본문에도 있으므로 id 를 바꾼 사본을 쓴다. Mermaid 의 스타일과 화살촉은 svg 의 id 로 묶여 있어,
 * 그대로 두면 본문 쪽이 다시 그려지며 사라질 때 이 창의 화살촉도 사라진다
 */
export function withOwnIds(html: string, suffix = "zoom"): string {
  const id = /<svg\b[^>]*\sid="([^"]+)"/.exec(html)?.[1];
  return id ? html.replaceAll(id, `${id}-${suffix}`) : html;
}

/** 그림의 원래 크기. Mermaid 는 폭을 100% 로 두고 크기를 viewBox 에만 적는다 */
function naturalSize(svg: SVGSVGElement): Size {
  const [, , w, h] = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  if (w > 0 && h > 0) return { w, h };
  const r = svg.getBoundingClientRect();
  return { w: r.width || 300, h: r.height || 150 };
}

/**
 * 이 창이 들을 키인가. 이 창 위에도 명령 팔레트·빠른 열기가 뜨므로 그 입력칸에 치는 글자는 가로채지 않는다.
 * 팔레트를 닫으면 포커스가 body 로 빠진다 — 위에 뜬 것이 없으면 그때도 듣는다
 */
function ownsKey(box: Element, target: Node): boolean {
  if (box.contains(target)) return true;
  if (target !== document.body) return false;
  // 위에 뜨는 것은 body 에 나중에 붙는다
  const others = [...document.querySelectorAll(".kmodal, .modal-backdrop, .ask-dialog, .menu, [role='dialog']")];
  return !others.some((el) => !box.contains(el) && box.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
}

/** html: 정화를 지난 다이어그램(enhance.ts) */
function DiagramViewer({ html, onClose }: { html: string; onClose: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  const content = useRef<Size>({ w: 1, h: 1 });
  const view = useRef<View>({ x: 0, y: 0, k: 1 });
  /** 맞춤인 동안은 창 크기를 따라간다. 사람이 움직이면 풀린다 */
  const fitted = useRef(true);
  const pointers = useRef(new Map<number, { x: number; y: number }>());

  const room = (): Size => ({ w: stage.current?.clientWidth || 1, h: stage.current?.clientHeight || 1 });
  // 배율을 transform 이 아니라 svg 의 크기로 준다 — WebKit 은 transform 으로 키운 그림을 흐리게 둘 때가 있다
  const show = (v: View) => {
    view.current = v;
    const el = svg.current;
    if (!el) return;
    el.style.width = `${content.current.w * v.k}px`;
    el.style.height = `${content.current.h * v.k}px`;
    el.style.transform = `translate(${v.x}px, ${v.y}px)`;
  };
  const move = (v: View) => {
    fitted.current = false;
    show(keepInside(v, room(), content.current));
  };
  const fit = () => {
    fitted.current = true;
    show(fitView(room(), content.current));
  };
  const zoom = (factor: number, p?: { x: number; y: number }) => {
    const r = room();
    move(zoomAt(view.current, factor, p ?? { x: r.w / 2, y: r.h / 2 }, zoomLimits(r, content.current)));
  };
  const at = (e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  useLayoutEffect(() => {
    const el = stage.current!;
    svg.current = el.querySelector("svg");
    if (svg.current) {
      content.current = naturalSize(svg.current);
      svg.current.style.maxWidth = "none";
    }
    fit();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => (fitted.current ? fit() : move(view.current)));
    ro?.observe(el);
    return () => ro?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html]);

  // 휠은 React 가 passive 로 달아 막을 수 없으므로 직접 단다
  useEffect(() => {
    const el = stage.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(wheelFactor(e), at(e));
    };
    // Safari·macOS 앱은 트랙패드를 벌리면 휠이 아니라 gesture 이벤트를 보낸다. 손가락이면 포인터 쪽이 이미 확대한다
    let last = 1;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      last = 1;
    };
    const onGesture = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      if (pointers.current.size === 0 && g.scale > 0) zoom(g.scale / last, at(g));
      last = g.scale;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGesture);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGesture);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    pointers.current.set(e.pointerId, at(e));
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const was = pointers.current.get(e.pointerId);
    if (!was) return;
    const now = at(e);
    const other = [...pointers.current].find(([id]) => id !== e.pointerId)?.[1];
    pointers.current.set(e.pointerId, now);
    if (!other) return move({ ...view.current, x: view.current.x + now.x - was.x, y: view.current.y + now.y - was.y });
    // 두 손가락: 가운데 점이 옮겨 간 만큼 끌고, 벌어진 비율만큼 그 점에서 확대한다
    const spread = (p: { x: number; y: number }) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
    const mid = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 };
    const moved = { ...view.current, x: view.current.x + (now.x - was.x) / 2, y: view.current.y + (now.y - was.y) / 2 };
    move(zoomAt(moved, spread(now) / spread(was), mid, zoomLimits(room(), content.current)));
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => void pointers.current.delete(e.pointerId);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const box = stage.current?.closest(".diagram-viewer");
    if (!box || !ownsKey(box, e.target as Node)) return;
    const pan = (dx: number, dy: number) => move({ ...view.current, x: view.current.x + dx, y: view.current.y + dy });
    const keys: Record<string, () => void> = {
      "+": () => zoom(STEP),
      "=": () => zoom(STEP),
      "-": () => zoom(1 / STEP),
      "0": fit,
      ArrowLeft: () => pan(PAN, 0),
      ArrowRight: () => pan(-PAN, 0),
      ArrowUp: () => pan(0, PAN),
      ArrowDown: () => pan(0, -PAN),
    };
    const run = keys[e.key];
    if (!run) return;
    e.preventDefault();
    run();
  };
  const keyRef = useRef(onKeyDown);
  keyRef.current = onKeyDown;
  // 단추에 포커스가 있어도 듣게 창에 단다. 그림에 포커스를 주면 열 때마다 큰 포커스 테두리가 보인다
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Modal
      title={t("diagram.title")}
      onClose={onClose}
      maximizable
      className="diagram-viewer"
      bodyClassName="flush"
      head={
        <>
          <IconButton icon={ZoomOut} label={t("diagram.zoomOut")} keys="-" onClick={() => zoom(1 / STEP)} />
          <IconButton icon={ZoomIn} label={t("diagram.zoomIn")} keys="+" onClick={() => zoom(STEP)} />
          <IconButton icon={Maximize} label={t("diagram.fit")} keys="0" onClick={fit} />
        </>
      }
    >
      <div
        ref={stage}
        className="diagram-stage"
        role="group"
        aria-label={t("diagram.title")}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </Modal>
  );
}

/** 다이어그램을 확대 창으로 연다. 그림은 React 밖(미리보기 HTML·편집기 위젯)에 있어 창마다 따로 뿌리를 만든다 */
export function openDiagram(html: string) {
  const root = createRoot(document.createElement("div"));
  root.render(<DiagramViewer html={withOwnIds(html)} onClose={() => root.unmount()} />);
}

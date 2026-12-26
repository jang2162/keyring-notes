import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ChevronLeft, ChevronRight, createLucideIcon, Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { Button, Text } from "@develma/ui";
import { api } from "./api";
import { fmtBytes, t } from "./i18n";
import { imageSize, readable } from "./imageActions";
import type { ImageRef } from "./imageRef";
import { Modal } from "./Modal";
import { tipProps } from "./Tooltip";
import { IconButton, type MenuEntry, type MenuItem } from "./ui";
import { fitView, keepInside, wheelFactor, zoomAt, zoomLimits, type Size, type View } from "./zoomView";

const STEP = 1.25;
const PAN = 60;

/** 「1:1」 아이콘. lucide 에 없어 같은 틀(24칸, 선)로 그린다 */
const OneToOne = createLucideIcon("one-to-one", [
  ["path", { d: "M5 8l2-1v10", key: "a" }],
  ["path", { d: "M17 8l2-1v10", key: "b" }],
  ["path", { d: "M12 10v.01", key: "c" }],
  ["path", { d: "M12 14v.01", key: "d" }],
]);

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
 * 이 창이 들을 키인가. 이 창 위에도 메뉴·명령 팔레트·빠른 열기가 뜨므로 그 입력칸에 치는 글자는 가로채지 않는다.
 * 팔레트를 닫으면 포커스가 body 로 빠진다 — 위에 뜬 것이 없으면 그때도 듣는다
 */
function ownsKey(box: Element, target: Node): boolean {
  if (box.contains(target)) return true;
  if (target !== document.body) return false;
  // 위에 뜨는 것은 body 에 나중에 붙는다
  const others = [...document.querySelectorAll(".ask-dialog, [role='menu'], [role='dialog']")];
  return !others.some((el) => !box.contains(el) && box.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
}

type Drawing = SVGSVGElement | HTMLImageElement;

/**
 * 확대 창의 틀: 맞춤·확대·끌기. 다이어그램과 이미지가 함께 쓴다.
 * draw 는 무대에 그린 그림을 place 로 알린다. 이미지는 크기를 받은 뒤에 알리므로 그때까지 숨는다
 */
function ZoomViewer({
  title,
  label,
  draw,
  onClose,
  onKey,
  onZoom,
  maxFit,
  footer,
}: {
  title: ReactNode;
  label: string;
  draw: (place: (el: Drawing | null, size: Size) => void) => ReactNode;
  onClose: () => void;
  /** 틀보다 먼저 듣는다. 처리했으면 true. fitted: 맞춤이라 옮길 것이 없다 */
  onKey?: (key: string, fitted: boolean) => boolean;
  onZoom?: (k: number) => void;
  /** 작은 그림을 맞춤으로 키우는 한도 */
  maxFit?: number;
  footer?: ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const drawing = useRef<Drawing | null>(null);
  const content = useRef<Size>({ w: 1, h: 1 });
  const view = useRef<View>({ x: 0, y: 0, k: 1 });
  /** 맞춤인 동안은 창 크기를 따라간다. 사람이 움직이면 풀린다 */
  const fitted = useRef(true);
  const pointers = useRef(new Map<number, { x: number; y: number }>());

  const room = (): Size => ({ w: stage.current?.clientWidth || 1, h: stage.current?.clientHeight || 1 });
  // 배율을 transform 이 아니라 그림의 크기로 준다 — WebKit 은 transform 으로 키운 그림을 흐리게 둘 때가 있다
  const show = (v: View) => {
    view.current = v;
    const el = drawing.current;
    if (!el) return;
    el.style.width = `${content.current.w * v.k}px`;
    el.style.height = `${content.current.h * v.k}px`;
    el.style.transform = `translate(${v.x}px, ${v.y}px)`;
    onZoom?.(v.k);
  };
  const move = (v: View) => {
    fitted.current = false;
    show(keepInside(v, room(), content.current));
  };
  const fit = () => {
    fitted.current = true;
    show(fitView(room(), content.current, maxFit));
  };
  const zoom = (factor: number, p?: { x: number; y: number }) => {
    const r = room();
    move(zoomAt(view.current, factor, p ?? { x: r.w / 2, y: r.h / 2 }, zoomLimits(r, content.current)));
  };
  /** 그림의 1px 을 화면의 1px 로 */
  const original = () => {
    const r = room();
    move({ x: (r.w - content.current.w) / 2, y: (r.h - content.current.h) / 2, k: 1 });
  };
  const place = (el: Drawing | null, size: Size) => {
    drawing.current = el;
    content.current = size;
    if (el) el.style.maxWidth = "none";
    fit();
  };
  const at = (e: { clientX: number; clientY: number }) => {
    const r = stage.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  useLayoutEffect(() => {
    const el = stage.current!;
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => (fitted.current ? fit() : move(view.current)));
    ro?.observe(el);
    return () => ro?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    if (onKey?.(e.key, fitted.current)) return e.preventDefault();
    const pan = (dx: number, dy: number) => move({ ...view.current, x: view.current.x + dx, y: view.current.y + dy });
    const keys: Record<string, () => void> = {
      "+": () => zoom(STEP),
      "=": () => zoom(STEP),
      "-": () => zoom(1 / STEP),
      "0": fit,
      "1": original,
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
      title={title}
      label={label}
      onClose={onClose}
      maximizable
      className="diagram-viewer"
      flush
      head={
        <>
          <span className="zoom-steps">
            <IconButton icon={ZoomOut} label={t("diagram.zoomOut")} keys="-" onClick={() => zoom(1 / STEP)} />
            <IconButton icon={ZoomIn} label={t("diagram.zoomIn")} keys="+" onClick={() => zoom(STEP)} />
          </span>
          <IconButton icon={Maximize} label={t("diagram.fit")} keys="0" onClick={fit} />
          <IconButton icon={OneToOne} label={t("diagram.original")} keys="1" onClick={original} />
        </>
      }
    >
      <div
        ref={stage}
        className="diagram-stage"
        role="group"
        aria-label={label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        {draw(place)}
      </div>
      {footer}
    </Modal>
  );
}

/** html: 정화를 지난 다이어그램(enhance.ts) */
function Diagram({ html, place }: { html: string; place: (el: Drawing | null, size: Size) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const svg = box.current!.querySelector("svg");
    place(svg, svg ? naturalSize(svg) : { w: 1, h: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html]);
  return <div ref={box} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** 다이어그램을 확대 창으로 연다. 그림은 React 밖(미리보기 HTML·편집기 위젯)에 있어 창마다 따로 뿌리를 만든다 */
export function openDiagram(html: string) {
  const root = createRoot(document.createElement("div"));
  const own = withOwnIds(html);
  root.render(
    <ZoomViewer title={t("diagram.title")} label={t("diagram.title")} draw={(place) => <Diagram html={own} place={place} />} onClose={() => root.unmount()} />,
  );
}

/** 막대의 자리. line: 한 줄에 다, rows: 버튼과 크기 글을 두 줄로, icons: 두 줄이고 버튼은 아이콘만 */
type BarRoom = "line" | "rows" | "icons";
/** 한 줄일 때 버튼 옆의 크기 글과 넘기기에 남기는 폭. 크기 글은 배율에 따라 길이가 바뀌어 재지 않는다 */
const BESIDE = 400;

/**
 * 글자까지 보이는 버튼들의 폭을 재서 자리를 정한다. 글꼴과 언어마다 달라 폭을 숫자로 정해 두면 넘친다.
 * names 가 바뀌면 글자를 보인 채로 한 번 그려 다시 잰다. 화면에 나오기 전이라 깜빡이지 않는다
 */
function useBarRoom(names: string) {
  const bar = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(0);
  const [need, setNeed] = useState<{ names: string; px: number } | null>(null);
  const known = need?.names === names ? need.px : null;
  useLayoutEffect(() => {
    if (known !== null) return;
    const all = [...actions.current!.children];
    const gap = parseFloat(getComputedStyle(actions.current!).columnGap) || 0;
    setNeed({ names, px: Math.ceil(all.reduce((sum, el) => sum + el.getBoundingClientRect().width + gap, 0)) });
  }, [names, known]);
  useLayoutEffect(() => {
    const el = bar.current!;
    const page = document.documentElement;
    const measure = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(el);
      setWidth(el.clientWidth - (parseFloat(paddingLeft) || 0) - (parseFloat(paddingRight) || 0));
      page.style.setProperty("--image-bar-top", `${Math.max(0, window.innerHeight - el.getBoundingClientRect().top)}px`);
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
      page.style.removeProperty("--image-bar-top");
    };
  }, []);
  const room: BarRoom = known === null || width >= known + BESIDE ? "line" : width >= known ? "rows" : "icons";
  return { bar, actions, room };
}

/** 막대의 버튼. 폭이 바뀌어도 같은 요소라 포커스가 남는다. 꺼져도 까닭(why)을 볼 수 있게 aria 로 막는다 */
function ActionButton({ item, iconOnly }: { item: MenuItem; iconOnly: boolean }) {
  const Icon = item.glyph;
  const tip = iconOnly || item.disabled ? tipProps({ label: item.label, why: item.disabled ? item.why : undefined, side: "top" }) : {};
  return (
    <Button
      color="neutral"
      buttonStyle="plain"
      sizing={iconOnly ? "square" : "compact"}
      startIcon={Icon && <Icon size={18} strokeWidth={1.75} aria-hidden />}
      label={iconOnly ? undefined : item.label}
      aria-label={item.label}
      disabled={item.disabled}
      disabledMode="aria"
      onClick={item.run}
      {...tip}
    />
  );
}

/**
 * 이미지를 확대 창으로. images 는 같은 노트의 이미지이고 앞뒤로 넘긴다.
 * SVG 도 언제나 <img> 로만 그린다 — 문서로 열면 노트를 쓴 사람의 스크립트가 돈다
 */
export function ImageViewer({
  images,
  start = 0,
  menu,
  onClose,
}: {
  images: readonly ImageRef[];
  start?: number;
  menu: (image: ImageRef) => MenuEntry[];
  onClose: () => void;
}) {
  const [index, setIndex] = useState(start);
  const [size, setSize] = useState<Size | null>(null);
  const [bytes, setBytes] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [failed, setFailed] = useState(false);
  const [, redraw] = useState(0);
  const image = images[Math.min(index, images.length - 1)]!;
  const items = menu(image).filter((it) => it !== "-");
  const { bar, actions, room } = useBarRoom(items.map((it) => it.label).join("\n"));
  // 첨부가 바뀌거나(교체·동기화) 기기 볼트가 바이트를 다 읽으면 주소가 달라진다
  const src = image.kind === "vault" ? api.rawUrl(image.path!) : image.src;
  useEffect(() => {
    const on = () => redraw((n) => n + 1);
    window.addEventListener("keyring:asset-loaded", on);
    return () => window.removeEventListener("keyring:asset-loaded", on);
  }, []);
  useEffect(() => {
    setSize(null);
    setFailed(false);
    setBytes(null);
    if (!readable(image)) return;
    let alive = true;
    imageSize(image).then(
      (n) => alive && setBytes(n),
      () => undefined,
    );
    return () => void (alive = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  const go = (by: number) => {
    const next = index + by;
    if (next < 0 || next >= images.length) return false;
    setIndex(next);
    return true;
  };
  const onKey = (key: string, fitted: boolean) => {
    if (images.length < 2) return false;
    const by = key === "PageDown" || (fitted && key === "ArrowRight") ? 1 : key === "PageUp" || (fitted && key === "ArrowLeft") ? -1 : 0;
    return by !== 0 && (go(by), true);
  };
  const facts = [size && `${size.w} × ${size.h}`, bytes !== null && fmtBytes(bytes), size && `${Math.round(zoom * 100)}%`].filter(Boolean).join(" · ");

  return (
    <>
      <ZoomViewer
        title={image.name}
        label={image.name}
        maxFit={1}
        onClose={onClose}
        onKey={onKey}
        onZoom={setZoom}
        draw={(place) =>
          failed ? (
            <Text as="p" color="muted" className="image-failed">
              {t("image.loadFailed")}
            </Text>
          ) : (
            <img
              key={src}
              src={src}
              alt={image.alt || image.name}
              draggable={false}
              data-image="open"
              style={{ visibility: size ? undefined : "hidden" }}
              onLoad={(e) => {
                const el = e.currentTarget;
                // 크기를 적지 않은 SVG 는 0 으로 주는 브라우저가 있다
                const natural = { w: el.naturalWidth || 300, h: el.naturalHeight || 150 };
                place(el, natural);
                setSize(natural);
              }}
              onError={() => !src.startsWith("data:,") && setFailed(true)}
            />
          )
        }
        footer={
          <div ref={bar} className={`image-bar ${room}`}>
            <span className="image-facts">{facts}</span>
            <span ref={actions} className="image-actions">
              {items.map((it, i) => (
                <ActionButton key={i} item={it} iconOnly={room === "icons"} />
              ))}
            </span>
            {images.length > 1 && (
              <span className="image-nav">
                <IconButton icon={ChevronLeft} label={t("image.prev")} keys="PageUp" disabled={index === 0} onClick={() => go(-1)} />
                <span aria-live="polite">
                  {index + 1} / {images.length}
                </span>
                <IconButton icon={ChevronRight} label={t("image.next")} keys="PageDown" disabled={index === images.length - 1} onClick={() => go(1)} />
              </span>
            )}
          </div>
        }
      />
    </>
  );
}

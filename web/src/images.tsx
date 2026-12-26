import { contextMenuPoint } from "@develma/ui";
import { isTauri } from "@tauri-apps/api/core";
import { EditorView } from "@codemirror/view";
import { AppWindow, Code, Copy, Download, ExternalLink, Link, LocateFixed } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { appMode } from "./api";
import { ImageViewer } from "./DiagramViewer";
import { t } from "./i18n";
import { canCopyImage, canOpenInApp, copyImage, downloadImage, openInApp, readable } from "./imageActions";
import { readImage, type ImageRef } from "./imageRef";
import { listenLongPress } from "./longPress";
import { renderMarkdown, type LinkResolver } from "./markdown";
import { tipProps } from "./Tooltip";
import { Menu, type MenuEntry } from "./ui";

/**
 * 화면에 나오는 이미지의 공통 동작(docs/guides/ui.md 「이미지」): 누르면 크게 보기, 우클릭·길게 누르기·메뉴 키로 메뉴.
 * 이미지는 대부분 React 밖(미리보기 HTML, 편집기 위젯)에 있어 문서에서 한 번에 듣는다(ImageLayer).
 */
type Ctx = () => { resolver: LinkResolver; docPath: string } | null;

const editors = new WeakMap<EditorView, Ctx>();
/** 편집기가 보고 있는 노트. 편집기는 화면 밖의 줄을 그리지 않아, 앞뒤 이미지를 원문에서 찾는다 */
export const registerEditorImages = (view: EditorView, ctx: Ctx) => void editors.set(view, ctx);

const nameOf = (img: HTMLImageElement) => img.alt || readImage(img.getAttribute("src"))?.name || t("image.untitled");

/** React 가 그리는 이미지에 주는 속성. 키보드로도 닿게 한다 */
export const zoomable = (name: string) =>
  ({ "data-image": "zoom", role: "button", tabIndex: 0, "aria-haspopup": "dialog", "aria-label": t("image.openOf", { name }) }) as const;

/** 읽기 화면(root 안)의 이미지를 누를 수 있게 한다. 링크가 걸린 이미지는 링크를 여는 것이 먼저라 두고, 메뉴로만 크게 본다 */
export function markImages(root: HTMLElement) {
  for (const img of root.querySelectorAll<HTMLImageElement>("img:not([data-image])")) {
    if (img.closest("a, button")) continue;
    for (const [k, v] of Object.entries(zoomable(nameOf(img)))) img.setAttribute(k === "tabIndex" ? "tabindex" : k, String(v));
  }
}

/** 편집기의 이미지 위에 「크게 보기」 버튼을 얹는다. 이미지를 누르면 커서가 그 줄로 가는 것은 그대로다 */
export function withOpenButton(img: HTMLImageElement): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = "img-wrap";
  const open = document.createElement("button");
  open.type = "button";
  open.className = "img-open";
  open.setAttribute("aria-label", t("image.openOf", { name: nameOf(img) }));
  for (const [k, v] of Object.entries(tipProps({ label: t("diagram.open") }))) open.setAttribute(k, v);
  // lucide 의 maximize-2
  open.innerHTML =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';
  // 포커스와 커서를 편집기에 남긴다. 닫으면 치던 자리로 돌아온다
  open.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  img.replaceWith(wrap);
  wrap.append(img, open);
  return wrap;
}

export function addOpenButtons(root: HTMLElement) {
  for (const img of root.querySelectorAll<HTMLImageElement>("img:not([data-image])")) {
    // 표의 칸은 좁고 누르면 칸을 고친다. 메뉴로 크게 본다
    if (img.closest("a, .img-wrap, .cm-lp-table")) continue;
    withOpenButton(img);
  }
}

/** 이미지 위의 우클릭인가. 편집기가 커서를 옮겨 이미지를 원문으로 바꾸면 메뉴를 열 이미지가 사라진다. macOS 는 Ctrl+클릭도 우클릭이다 */
export const pressesImageMenu = (e: MouseEvent) => (e.button === 2 || (e.button === 0 && e.ctrlKey)) && imageUnder(e.target) !== null;

/** 메뉴가 뜨는 이미지. 「파일」 패널과 정리 점검의 작은 그림은 줄의 것이라 뺀다 */
function imageUnder(target: EventTarget | null): HTMLImageElement | null {
  if (!(target instanceof Element)) return null;
  const img = target.closest(".img-wrap")?.querySelector("img") ?? target.closest("img") ?? target.closest("a[href]")?.querySelector("img");
  return img && img.matches("[data-image], .markdown-body img, .cm-editor img") && !img.closest(".attachment-thumb, .print-sheet") ? img : null;
}

const refOf = (img: HTMLImageElement) => readImage(img.getAttribute("src"), img.alt);
const refsIn = (root: ParentNode) => [...root.querySelectorAll("img")].map(refOf).filter((x) => x !== null);

/** 이미지가 든 본문. 임베드한 노트 안이면 바깥 노트의 것 */
function bodyOf(img: HTMLElement): HTMLElement | null {
  let root = img.closest<HTMLElement>(".markdown-body");
  for (let up = root; up; up = up.parentElement?.closest<HTMLElement>(".markdown-body") ?? null) root = up;
  return root;
}

const zooms = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('img[data-image="zoom"]')];

/**
 * 닫은 뒤 포커스를 돌려줄 곳. 크게 보는 동안 본문이 다시 그려지면(동기화, 늦게 읽힌 첨부) 누른 이미지는 사라지고 같은 자리에
 * 새것이 있다. 편집기에서 열었으면 포커스가 편집기에 남아 있으므로 없다
 */
function wayBack(img: HTMLImageElement): (() => HTMLElement | undefined) | null {
  if (img.dataset.image !== "zoom") return null;
  const root = bodyOf(img);
  const at = root ? zooms(root).indexOf(img) : -1;
  return () => (img.isConnected ? img : root?.isConnected ? zooms(root)[at] : undefined);
}

/** 같은 노트의 이미지들과 그 가운데 이 이미지의 순번 */
function siblings(img: HTMLImageElement): { images: ImageRef[]; index: number } | null {
  const me = refOf(img);
  if (!me) return null;
  const editor = img.closest<HTMLElement>(".cm-editor");
  if (editor) {
    const view = EditorView.findFromDOM(editor);
    const ctx = view && editors.get(view)?.();
    if (view && ctx) {
      const html = renderMarkdown(view.state.doc.toString(), { ...ctx, hideFrontmatter: true }).html;
      // DOMParser 의 문서는 그림을 받지 않는다
      const images = refsIn(new DOMParser().parseFromString(html, "text/html"));
      const index = images.findIndex((x) => (me.path === null ? x.src === me.src : x.path === me.path));
      if (index >= 0) return { images, index };
    }
  }
  // 임베드한 노트의 이미지도 보고 있는 노트의 것으로 친다
  const root = bodyOf(img);
  const shown = root ? [...root.querySelectorAll("img")].filter((x) => refOf(x) !== null) : [];
  const index = shown.indexOf(img);
  return index < 0 ? { images: [me], index: 0 } : { images: shown.map((x) => refOf(x)!), index };
}

export interface ImageHost {
  /** 노트에 넣을 글(`![[이름]]`) */
  embedText: (path: string) => string;
  copyText: (text: string, what: "link") => unknown;
  /** 「파일」 패널에 보이는 첨부인가 */
  canReveal: (path: string) => boolean;
  reveal: (path: string) => void;
}
let host: ImageHost | null = null;

const opensOriginal = (image: ImageRef) =>
  // 서버의 첨부 주소만. 기기 볼트의 blob: 주소는 앱과 출처가 같고, SVG 는 문서로 열면 스크립트가 돈다
  !isTauri() && !appMode.local && image.path !== null && !/\.svg$/i.test(image.name);

/** 복사가 꺼진 까닭 */
const noCopy = () => (window.isSecureContext ? t("image.whyBrowser") : t("image.whyInsecure"));

/** 이미지 메뉴이자 크게 보기 창의 막대. 무엇이 나오고 꺼지는지는 여기서만 정한다. open: 「크게 보기」(이미 크게 보는 중이면 없다), inFiles: 「파일」 패널의 줄이다 */
export function imageMenu(image: ImageRef, o: { open?: () => void; inFiles?: boolean; leave?: () => void } = {}): MenuEntry[] {
  const { path } = image;
  const vault = image.kind === "vault" ? path : null;
  const items: MenuEntry[] = [];
  if (o.open) items.push({ label: t("diagram.open"), run: o.open }, "-");
  const remote = !readable(image);
  items.push({
    label: t("image.copy"),
    glyph: Copy,
    disabled: remote || !canCopyImage(),
    why: remote ? t("image.whyRemote") : noCopy(),
    run: () => void copyImage(image),
  });
  if (vault !== null && host)
    items.push({
      label: t("image.copyMarkdown"),
      glyph: Code,
      disabled: !navigator.clipboard,
      why: noCopy(),
      run: () => void host!.copyText(host!.embedText(vault), "link"),
    });
  if (image.kind === "remote")
    items.push({
      label: t("image.copyUrl"),
      glyph: Link,
      disabled: !navigator.clipboard,
      why: noCopy(),
      run: () => void host?.copyText(image.src, "link"),
    });
  items.push({ label: t("image.download"), glyph: Download, disabled: remote, why: t("image.whyRemote"), run: () => void downloadImage(image) });
  const more: MenuEntry[] = [];
  if (vault !== null && host && !o.inFiles)
    more.push({
      label: t("image.reveal"),
      glyph: LocateFixed,
      disabled: !host.canReveal(vault),
      why: t("image.whyUnlisted"),
      run: () => {
        o.leave?.();
        host!.reveal(vault);
      },
    });
  if (canOpenInApp(image)) more.push({ label: t("image.openInApp"), glyph: AppWindow, run: () => void openInApp(image) });
  if (opensOriginal(image)) more.push({ label: t("file.openOriginal"), glyph: ExternalLink, run: () => void window.open(image.src, "_blank", "noreferrer") });
  return more.length ? [...items, "-", ...more] : items;
}

/** 앱에 하나만 둔다 */
export function ImageLayer(props: ImageHost) {
  host = props;
  useEffect(() => () => void (host = null), []);
  const [view, setView] = useState<{ images: ImageRef[]; index: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; img: HTMLImageElement; image: ImageRef } | null>(null);
  const back = useRef<ReturnType<typeof wayBack>>(null);
  const open = (img: HTMLImageElement) => {
    back.current = wayBack(img);
    setView(siblings(img));
  };
  useEffect(() => {
    if (view) return;
    back.current?.()?.focus({ preventScroll: true });
    back.current = null;
  }, [view]);
  /** 다른 곳으로 가면서 닫는다 */
  const leave = () => {
    back.current = null;
    setView(null);
  };
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || !(e.target instanceof Element)) return;
      const button = e.target.closest(".img-open");
      const img = button ? imageUnder(button) : e.target.closest<HTMLImageElement>('img[data-image="zoom"]');
      if (!img || (!button && img.closest("a"))) return;
      e.preventDefault();
      // Safari 는 누른 것에 포커스를 주지 않을 때가 있다. 닫으면 여기로 돌아온다
      if (!button) img.focus({ preventScroll: true });
      openRef.current(img);
    };
    const onMenu = (e: MouseEvent | KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const img = imageUnder(e.target);
      const image = img && refOf(img);
      const at = image && contextMenuPoint(e, img);
      if (!at) return;
      // WebKit 은 우클릭한 이미지를 골라 파랗게 칠한다. 편집기의 선택은 편집기가 쥔다
      if (!img.closest(".cm-editor")) getSelection()?.removeAllRanges();
      setMenu({ ...at, img, image });
    };
    const onKey = (e: KeyboardEvent) => {
      const img = e.target instanceof HTMLImageElement && e.target.dataset.image === "zoom" ? e.target : null;
      if (img && !e.defaultPrevented && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        return openRef.current(img);
      }
      // 편집기의 글에서는 편집기와 브라우저가 처리한다
      if (e.target instanceof Element && !e.target.matches(".cm-content")) onMenu(e);
    };
    document.addEventListener("click", onClick);
    document.addEventListener("contextmenu", onMenu);
    document.addEventListener("keydown", onKey);
    const offPress = listenLongPress((target) => imageUnder(target) !== null || (target instanceof Element && target.closest("[data-press-menu]") !== null));
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("contextmenu", onMenu);
      document.removeEventListener("keydown", onKey);
      offPress();
    };
  }, []);

  return (
    <>
      {view && <ImageViewer images={view.images} start={view.index} menu={(image) => imageMenu(image, { leave })} onClose={() => setView(null)} />}
      {menu && (
        <Menu
          at={menu}
          label={t("image.menu")}
          items={imageMenu(menu.image, menu.img.dataset.image === "open" ? { leave } : { open: () => open(menu.img) })}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

import { isTauri } from "@tauri-apps/api/core";
import { api, ApiError } from "./api";
import { t } from "./i18n";
import { safeFileName, typeOf, type ImageRef } from "./imageRef";
import { saveBlob, writeWithDialog } from "./saveFile";
import { toast } from "./toast";

/** 복사할 PNG 의 한 변과 넓이의 한도. 넘으면 비율대로 줄인다(WebKit 은 큰 캔버스를 빈 그림으로 준다) */
const MAX_SIDE = 8192;
const MAX_AREA = 40_000_000;
/** SVG 는 원래 크기가 작을 때가 많아 두 배로 그린다 */
const SVG_SCALE = 2;

/**
 * 원본 바이트. 바깥 주소는 읽지 않는다 — 앱의 CSP 가 막고, 서버가 대신 받아 오게 하지도 않는다
 */
async function readBlob(image: ImageRef): Promise<Blob> {
  if (image.kind === "vault") return new Blob([(await api.readBytes(image.path!)) as Uint8Array<ArrayBuffer>], { type: typeOf(image.name) });
  if (image.kind === "trash") {
    const res = await fetch(image.src, { credentials: "same-origin" });
    if (!res.ok) throw new ApiError(res.status, "error", res.statusText);
    return new Blob([await res.arrayBuffer()], { type: typeOf(image.name) });
  }
  if (image.kind === "data") {
    // CSP 의 connect-src 가 data: 를 막아 fetch 로 읽을 수 없다
    const comma = image.src.indexOf(",");
    const body = image.src.slice(comma + 1);
    const bytes = /;base64$/i.test(image.src.slice(0, comma))
      ? Uint8Array.from(atob(decodeURIComponent(body).replace(/\s/g, "")), (c) => c.charCodeAt(0))
      : new TextEncoder().encode(decodeURIComponent(body));
    return new Blob([bytes], { type: typeOf(image.name) });
  }
  throw new Error("remote image");
}

export const imageSize = async (image: ImageRef): Promise<number> => (await readBlob(image)).size;

export const readable = (image: ImageRef) => image.kind !== "remote";

/** 클립보드에 넣을 그림의 크기 */
export function pasteSize(w: number, h: number, svg: boolean): { w: number; h: number } {
  const scale = Math.min(svg ? SVG_SCALE : 1, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_AREA / (w * h)));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

/**
 * 브라우저가 클립보드에 받는 그림은 PNG 뿐이다. 나머지는 화면에 보이는 대로 PNG 로 바꾼다(움직이는 GIF·WebP 는 첫 장면).
 * SVG 는 <img> 로만 읽어 안의 스크립트가 돌지 않는다
 */
async function toPng(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png") return blob;
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const svg = blob.type === "image/svg+xml";
    const { w, h } = pasteSize(img.naturalWidth || 300, img.naturalHeight || 150, svg);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(img, 0, 0, w, h);
    return await new Promise((resolve, reject) => canvas.toBlob((png) => (png ? resolve(png) : reject(new Error("toBlob"))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** http 로 연 서버(localhost 제외)에는 클립보드가 없다 */
export const canCopyImage = () => typeof ClipboardItem !== "undefined" && !!navigator.clipboard?.write;

/** 누른 그 자리에서 바로 부른다. WebKit 은 바이트를 기다린 뒤에 부르면 막으므로 약속째로 넘긴다 */
export async function copyImage(image: ImageRef) {
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": readBlob(image).then(toPng) })]);
    toast(t("image.copied"), { kind: "success", duration: 2500 });
  } catch (e) {
    console.error("keyring: copy image failed", e);
    toast(t("copy.failed"), { kind: "error" });
  }
}

export async function downloadImage(image: ImageRef) {
  try {
    const blob = await readBlob(image);
    const name = safeFileName(image.name);
    if (!isTauri()) return saveBlob(blob, name);
    const ext = name.split(".").pop()!;
    const saved = await writeWithDialog(
      (async function* () {
        yield new Uint8Array(await blob.arrayBuffer());
      })(),
      name,
      { name: ext.toUpperCase(), extensions: [ext] },
    );
    if (saved) toast(t("image.saved", { name }), { kind: "success", duration: 2500 });
  } catch (e) {
    console.error("keyring: download image failed", e);
    toast(t("image.downloadFailed", { name: image.name }), { kind: "error" });
  }
}

type Opener = (path: string) => Promise<void>;
let opener: Opener | null = null;
/** 데스크톱 앱이 시작할 때 준다(local/boot.ts) */
export const setImageOpener = (open: Opener | null) => void (opener = open);

/** SVG 는 기본 앱이 브라우저일 때가 많아 안의 스크립트가 돈다. 앱의 명령(open_image.rs)도 같은 목록으로 막는다 */
const OPENABLE = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;
export const canOpenInApp = (image: ImageRef) => opener !== null && image.kind === "vault" && OPENABLE.test(image.name);

export async function openInApp(image: ImageRef) {
  try {
    await opener!(image.path!);
  } catch (e) {
    console.error("keyring: open image failed", e);
    toast(t("image.openFailed", { name: image.name }), { kind: "error" });
  }
}

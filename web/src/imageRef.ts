import { api } from "./api";

/** 화면에 그린 이미지 하나 */
export interface ImageRef {
  /** vault: 볼트의 첨부, trash: 휴지통에 남은 첨부, data: 노트에 글로 박힌 것, remote: 바깥 주소 */
  kind: "vault" | "trash" | "data" | "remote";
  src: string;
  /** 볼트 안의 경로(vault·trash) */
  path: string | null;
  name: string;
  alt: string;
}

export const IMAGE_RE = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
};
const extOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
export const typeOf = (name: string): string => TYPES[extOf(name)] ?? "";
const extOfType = (type: string) => Object.keys(TYPES).find((ext) => TYPES[ext] === type) ?? "";

const baseName = (path: string) => path.split("/").pop()!;

export const vaultImage = (path: string): ImageRef => ({ kind: "vault", src: api.rawUrl(path), path, name: baseName(path), alt: baseName(path) });

/**
 * 그려진 주소에서 이미지를 읽는다. 경로는 노트가 적은 속성이 아니라 주소에서만 얻는다 —
 * 남이 쓴 노트가 보이는 그림과 다른 파일을 내려받게 할 수 없다. 모르는 주소(같은 서버의 다른 길 등)는 null
 */
export function readImage(src: string | null, alt = ""): ImageRef | null {
  if (!src) return null;
  const at = api.imageAt(src);
  if (at) return { kind: at.trash ? "trash" : "vault", src, path: at.path, name: baseName(at.path), alt };
  const data = /^data:(image\/[a-z0-9.+-]+)[;,]/i.exec(src);
  if (data) {
    const ext = extOfType(data[1]!.toLowerCase());
    return ext ? { kind: "data", src, path: null, name: `image.${ext}`, alt } : null;
  }
  let url: URL;
  try {
    url = new URL(src, location.href);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.origin === location.origin) return null;
  let last = baseName(url.pathname);
  try {
    last = decodeURIComponent(last);
  } catch {
    /* 잘못된 퍼센트 인코딩은 적힌 그대로 */
  }
  return { kind: "remote", src: url.href, path: null, name: last || url.hostname, alt };
}

/**
 * 저장할 파일의 이름. 경로 구분자, 제어 문자, 글 방향을 뒤집는 문자(`gpj.exe` 를 `exe.jpg` 로 보이게 한다),
 * Windows 가 못 쓰는 글자를 없앤다
 */
export function safeFileName(name: string): string {
  const clean = name
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, "")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  const ext = extOf(clean);
  const stem = ext ? clean.slice(0, -ext.length - 1) : clean;
  // 파일 시스템의 한도는 255바이트다. 한글은 글자마다 3바이트
  const short = [...stem].slice(0, 70).join("") || "image";
  return ext ? `${short}.${ext}` : short;
}

import { invoke, isTauri } from "@tauri-apps/api/core";
import { notePathOfHash } from "./settingsNav";

/**
 * 공유 창을 브라우저에서 여는 주소: `<서버>/?share#/<노트>`. 기기 볼트로 도는 화면(맥 앱, 브라우저의 로컬 모드)은 기기 토큰으로 서버에
 * 들어가 공유할 수 없어, 메뉴가 이 주소를 연다. 노트의 경로는 `#` 뒤에 둔다 — 프록시의 접근 로그에 남지 않는다
 */
const PARAM = "share";

export const shareHref = (server: string, path: string): string => `${new URL(server).origin}/?${PARAM}#/${encodeURIComponent(path)}`;

/** 데스크톱 앱에는 명령(open_share.rs)이 있고 모바일 앱에는 없다 */
let command: ((url: string) => Promise<void>) | null = null;
export const setShareOpener = (open: typeof command) => void (command = open);
export const canOpenShare = (): boolean => command !== null || !isTauri();
export const desktopShareOpener = (url: string): Promise<void> => invoke("open_share", { url });

export async function openShare(server: string, path: string): Promise<void> {
  const url = shareHref(server, path);
  if (command) return command(url);
  window.open(url, "_blank", "noreferrer");
}

let pending: string | null = null;
/** 이 주소로 열렸으면 그 노트를 기억하고 주소에서 표시를 뗀다. 로그인 화면을 지나도 남는다 */
export function readShareAddress(loc: Pick<Location, "href" | "hash">, history: Pick<History, "replaceState" | "state">): void {
  const url = new URL(loc.href);
  if (!url.searchParams.has(PARAM)) return;
  pending = notePathOfHash(loc.hash);
  url.searchParams.delete(PARAM);
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
}
/** 한 번만 준다 */
export function takeShareNote(): string | null {
  const p = pending;
  pending = null;
  return p;
}

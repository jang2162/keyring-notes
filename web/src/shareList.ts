import { stripMd } from "@keyring-notes/core";
import { useSyncExternalStore } from "react";
import { ApiError, shares as api, type ShareInfo } from "./api";
import { t } from "./i18n";

/** 공유한 노트의 목록. 노트의 「공유 중」 표시와 삭제 확인이 본다. 연결이 없으면 마지막에 받은 것이다 */
interface Known {
  /** 서버가 공유를 켜 두었는가. 받아 보기 전에는 모르므로 false */
  on: boolean;
  list: ShareInfo[];
}
let known: Known = { on: false, list: [] };
const subs = new Set<() => void>();
const set = (next: Known) => {
  known = next;
  for (const fn of subs) fn();
};

export async function loadShares(): Promise<ShareInfo[]> {
  try {
    const list = await api.list();
    set({ on: true, list });
    return list;
  } catch (e) {
    if (e instanceof ApiError && e.key === "share_off") set({ on: false, list: [] });
    // 서버가 DB 에 닿지 못하는 동안에도 메뉴는 둔다. 공유 창이 까닭을 알린다
    else if (e instanceof ApiError && e.key === "share_unavailable") set({ ...known, on: true });
    throw e;
  }
}
export const useShares = (): Known =>
  useSyncExternalStore(
    (fn) => (subs.add(fn), () => subs.delete(fn)),
    () => known,
  );

/** 이 노트가 보이는 공유. 이 노트에서 시작한 것이 먼저다. 닫힌 것(만료, 멈춤)은 빼지 않는다 — 표시를 눌러 다시 연다 */
export const shareOf = (list: readonly ShareInfo[], path: string): ShareInfo | null => {
  const live = list.filter((s) => s.exists);
  return live.find((s) => s.path === path) ?? live.find((s) => s.notes.includes(path)) ?? null;
};

/** 이 노드를 지우면 닫히거나 줄어드는 공유와, 고정해서 그대로 남는 공유가 있는가 */
export function sharesUnder(node: string, list: readonly ShareInfo[] = known.list): { live: boolean; pinned: boolean } {
  const inside = list.filter((s) => s.exists && s.notes.some((p) => stripMd(p) === node || p.startsWith(`${node}/`)));
  return { live: inside.some((s) => !s.pinned), pinned: inside.some((s) => s.pinned) };
}

/** 노트의 표시. 닫혀 있는데 「공유 중」 이라고 하지 않는다 */
export const stateOf = (s: ShareInfo): string => (s.paused ? t("share.paused") : s.expired ? t("share.expiredState") : t("share.on"));

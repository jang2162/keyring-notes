import { isDirty, type DocStore } from "./openDocs";
import { panesOf, type Layout } from "./panes";

/**
 * 목록에서 빠진 워크스페이스에 그대로 머물러야 하는가. 마지막 노트가 다른 곳에서 지워지거나 옮겨지면 워크스페이스도 사라지는데,
 * 그때 다른 워크스페이스로 넘기면 보던 노트와 쓰던 글이 알림도 없이 화면에서 없어지고 전환 메뉴로도 돌아갈 수 없다.
 * 탭을 닫거나 다른 워크스페이스를 고르면 풀린다
 */
export function holdsWorkspace(layout: Layout | undefined, docs: DocStore): boolean {
  if (!layout) return false;
  const unfinished = (p: string) => !!docs[p] && (isDirty(docs[p]) || !!docs[p].conflict);
  const reading = (p: string | null | undefined) => !!p && !!docs[p] && !docs[p].doc.virtual;
  return panesOf(layout).some((pane) => reading(pane.active) || pane.tabs.some(unfinished));
}

/**
 * 보여 줄 워크스페이스. names: 트리를 받기 전이면 null, boot: 주소로 들어온 노트의 워크스페이스. picked: 사람이 고른 것(고른 적이 없으면 ""), shown: 바로 전까지 보여 주던 것, held: 머물러야 하는가(holdsWorkspace).
 * 고른 적이 없으면 목록의 첫 번째를 보여 주는데, 다른 곳에서 워크스페이스를 만들거나 지워 첫 번째가 바뀌어도 보던 것을 바꾸지 않는다.
 * 트리를 받기 전에는 들어온 노트의 워크스페이스로 본다 — 모른다고 하면 다른 배치에 열었다가 트리가 온 순간 치던 노트가 화면에서 사라진다
 */
export function currentWorkspace(names: string[] | null, picked: string, shown: string, held: (name: string) => boolean, boot = ""): string {
  if (!names) return boot;
  if (names.includes(picked)) return picked;
  return [picked, shown].find((w) => !!w && held(w)) ?? (names.includes(shown) ? shown : (names[0] ?? ""));
}

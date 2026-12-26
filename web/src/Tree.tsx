import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ArrowRight, Check, ChevronRight, File, FileImage, FileText, FileType, Folder, FolderOpen, Lock, LockOpen, Paperclip, Plus } from "lucide-react";
import { contextMenuPoint } from "@develma/ui";
import { tipProps } from "./Tooltip";
import { stripMd, type ChildSort, type VaultNode } from "@keyring-notes/core";
import type { Held, MenuHeld } from "./heldNode";
import type { Prefs } from "./prefs";
import { Menu, type MenuEntry, type MenuItem } from "./ui";
import { openEntries } from "./Attachments";
import { t } from "./i18n";
import { childSortMenu, edgeDrop, shownChildren } from "./childSortUi";
import { useViewedVersion, viewedSnapshot } from "./viewed";
import { isTouch } from "./touch";
import { nodeTap, showOpenButton } from "./treeTap";
import { shownRows, useTreeWindow } from "./treeWindow";
import { isMac } from "./shortcuts";
import { locksOf, type Locks } from "./lockUi";

const NO_LOCKS = locksOf([]);

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

/** 노드·파일 이름으로 못 쓰는 글자. 이유(없으면 null) */
export function invalidNameReason(name: string): string | null {
  const n = name.trim();
  if (!n) return t("name.empty");
  const bad = /[\\/:*?"<>|]/.exec(n);
  if (bad) return t("name.badChar", { char: bad[0] });
  if (n.startsWith(".")) return t("name.dotStart");
  if (/[#^[\]]/.test(n)) return t("name.linkChar");
  return null;
}

export const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
export const stemOf = (p: string) => p.split("/").pop()!.replace(/\.md$/i, "");

export interface TreeActions {
  /** 메뉴나 이름 칸을 띄운 동안 노드를 쥐고 있는다. 그사이 옮겨져도 옛 자리에 쓰지 않게(heldNode.ts) */
  hold: (node: string) => Held;
  /** 메뉴를 연 노드. 잠그기와 풀기는 이때 본 노트에만 건다 */
  holdMenu: (node: string) => MenuHeld;
  /** 쥐고 있던 노드의 지금 자리. 없어졌거나 다른 노트가 됐으면 알리고 null */
  still: (held: Held, o?: { locked: boolean }) => Promise<string | null>;
  /** 노드 열기(노트가 없으면 빈 노드로 연다) */
  open: (node: VaultNode, opts?: { newTab?: boolean }) => void;
  /** 노드 안의 첨부 열기 */
  openAttachment: (path: string) => void;
  /** 첨부를 문서로 끌어 놓을 때 넣을 글(embed 링크). 없으면 경로 */
  embedText?: (path: string) => string;
  /** 하위 노트 만들기(parent ""면 맨 위 = 지금 워크스페이스) */
  newChild: (parent: string) => void;
  /** 노드 이름 바꾸기(노트와 하위를 한 번에) 또는 첨부 이름 바꾸기 */
  rename: (path: string, kind: "node" | "file", name: string) => Promise<boolean>;
  /** 끌어 놓기: target 노드의 하위로(""면 맨 위) */
  move: (path: string, kind: "node" | "file", target: string) => void;
  /** 노드 고르기 창으로 옮기기 */
  moveTo: (path: string, kind: "node" | "file") => void;
  /** 옮기거나 이름을 바꿀 수 있는 노드인가. 아니면 부른 쪽이 까닭을 알린다(이름 칸을 띄우기 전에 묻는다) */
  canMove: (node: string) => boolean;
  duplicate: (node: VaultNode) => void;
  /** held: 메뉴가 쥐고 있던 노드. 지울 것은 누른 때 바로 쥐어야 하므로 지금 자리를 묻는 것도 받는 쪽이 한다 */
  remove: (path: string, kind: "node" | "file", held?: MenuHeld) => void;
  /** 첨부 내용 바꾸기(같은 경로에 새 파일 — 링크 그대로) */
  replace: (path: string) => void;
  copyPath: (path: string) => void;
  /** 노드를 하위·첨부와 함께 ZIP 으로 내보낸다 */
  exportZip: (node: string) => void;
  copyLink: (path: string) => void;
  openOther: (path: string) => void;
  /** 아이콘 고르기(노드 노트의 icon 속성. 노트가 없으면 그때 만든다) */
  pickIcon: (held: MenuHeld, at: { x: number; y: number }) => void;
  /** 고정했는지·고정 바꾸기(워크스페이스 노드는 고정하지 않는다) */
  pinned: (node: string) => boolean;
  togglePin: (node: string) => void;
  /** 「폴더로 쓰기」 켜고 끄기(노드 노트의 folder 속성. 켤 때 노트가 없으면 그때 만든다) */
  setFolder: (held: MenuHeld, on: boolean) => void;
  /** 잠그기·풀기(노드 노트의 locked 속성. 잠글 때 노트가 없으면 그때 만든다) */
  setLock: (held: MenuHeld, on: boolean) => void;
  /** 하위 노트 정렬 고르기(node null 이면 지금 워크스페이스의 맨 위). 부모 노트의 sort 를 적고, 노트가 없으면 만든다 */
  setChildSort: (node: VaultNode | null, sort: ChildSort) => void;
  /** 커스텀 순서 바꾸기: 같은 부모 안에서 path 를 beforePath 앞으로(null 이면 맨 뒤) */
  reorder: (path: string, beforePath: string | null) => void;
  /** 「위로」·「아래로」: 같은 부모 안에서 한 칸(rank 를 적을 수 있는 형제 사이에서 센다) */
  moveSibling: (path: string, dir: -1 | 1) => void;
}

/** 노드가 그사이 path 로 옮겨졌으면 그 경로로 */
const nodeAt = (n: VaultNode, path: string): VaultNode => (path === n.path ? n : { ...n, path, name: stemOf(path), note: n.note && `${path}.md` });

/** 하위 노트 정렬 메뉴(childSortMenu: 항목 넷 → 구분선 → 오름차순·내림차순) */
export function childSortItems(sort: ChildSort | undefined | null, descending: boolean, pick: (sort: ChildSort) => void): MenuEntry[] {
  return childSortMenu(sort, descending).map((r) =>
    r === "-" ? r : { label: t(r.label), icon: r.checked ? Check : undefined, disabled: r.disabled || undefined, run: () => pick(r.value) },
  );
}

/**
 * 「폴더로 쓰기」 메뉴 항목 — 트리 노드 메뉴와 노트 머리의 노트 메뉴가 같이 쓴다. checked 를 주어 켜짐·꺼짐이
 * 보조기기에도 전해진다(혼자 켜고 끄는 항목이라 menuitemcheckbox·aria-checked). 고르면 지금과 반대로 바꾼다
 */
export function folderMenuItem(on: boolean, disabled: boolean, set: (on: boolean) => void): MenuItem {
  return {
    label: t("tree.useAsFolder"),
    checked: on,
    checkKind: "checkbox",
    disabled: disabled || undefined,
    run: () => set(!on),
  };
}

/** 「잠그기」·「풀기」 메뉴 항목 — 트리 노드 메뉴와 노트 메뉴가 같이 쓴다. on: 그 노드가 스스로 잠겼다 */
export function lockMenuItem(on: boolean, disabled: boolean, set: (on: boolean) => void): MenuItem {
  return { label: on ? t("lock.off") : t("lock.on"), icon: on ? LockOpen : Lock, disabled: disabled || undefined, run: () => set(!on) };
}

/** 트리 표시를 바꾸는 것들(모두 선택) */
export interface TreeDecor {
  /** 이름 대신 보일 것(데일리 노트: 날짜 흐리게·제목 진하게) */
  label?: (node: VaultNode) => ReactNode;
  /** 노드 아이콘(이모지) */
  icon?: (node: VaultNode) => string | null;
  /** 이 노드의 하위는 이름 내림차순(데일리 폴더: 최신이 위로) */
  descending?: (node: string) => boolean;
}

export interface TreeHandle {
  /** 지금 문서가 보이게 상위 노드를 펴고 그 줄로 */
  reveal: () => void;
  collapseAll: () => void;
  focus: () => void;
  /** 그 노드를 이름 바꾸기 상태로 */
  startRename: (path: string) => void;
  /** 트리에 포커스가 있으면 고른 노드 행의 경로(「위로」·「아래로」 단축키의 대상). 아니면 null */
  focusedNode: () => string | null;
}

/**
 * 노드 행. custom: 부모가 커스텀 정렬이라 순서를 바꿀 수 있다. prev·next: 보이는 순서의 앞·뒤 형제(없으면 null).
 * canUp·canDown: 「위로」·「아래로」 를 켤지 — 읽기 전용(자동 생성) 노트는 rank 를 못 적어 세지 않는다
 */
type Row = { depth: number; /** 같은 단의 몇 번째인지 — 보이는 줄만 그리므로 보조기기에 따로 알린다 */ pos: number; of: number } & (
  | { kind: "node"; node: VaultNode; custom: boolean; prev: string | null; next: string | null; canUp: boolean; canDown: boolean }
  | { kind: "attachments"; node: VaultNode }
  | { kind: "file"; path: string; owner: VaultNode }
);

/** 이 키 입력·클릭이 Mod(macOS ⌘, 그 밖 Ctrl)를 눌렀는가 */
const modOf = (e: { metaKey: boolean; ctrlKey: boolean }) => (isMac ? e.metaKey : e.ctrlKey);

const rowKey = (r: Row) => (r.kind === "node" ? r.node.path : r.kind === "attachments" ? `${r.node.path}/\u0000att` : r.path);

function loadOpen(key: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

function FileIcon({ path }: { path: string }) {
  const props = { size: 15, strokeWidth: 1.75, "aria-hidden": true, className: "tree-icon" } as const;
  if (IMAGE.test(path)) return <FileImage {...props} />;
  if (/\.pdf$/i.test(path)) return <FileType {...props} />;
  return <File {...props} />;
}

export const Tree = forwardRef<
  TreeHandle,
  {
    nodes: VaultNode[];
    /** 맨 위 노드 경로(워크스페이스, 모든 워크스페이스면 "") */
    root: string;
    current: string | null;
    prefs: Prefs;
    actions: TreeActions;
    readOnly?: (path: string) => boolean;
    /** 잠긴 노트(lockUi.ts) */
    locks?: Locks;
    decor?: TreeDecor;
    /** 펼친 노드를 기억할 localStorage 키(워크스페이스마다) */
    storageKey: string;
    /** 맨 위 목록의 정렬(워크스페이스 하나를 볼 때 그 워크스페이스 노트의 sort). 모든 워크스페이스 보기면 null */
    rootSort?: ChildSort | null;
    /** 메뉴에 보일 「위로」·「아래로」 단축키(키 설정에서 바꾼 것) */
    moveKeys?: { up?: string; down?: string };
  }
>(function Tree(
  { nodes, root, current, prefs, actions, readOnly = () => false, locks = NO_LOCKS, decor = {}, storageKey, rootSort = null, moveKeys = {} },
  ref,
) {
  const currentNode = current ? stripMd(current) : null;
  const [open, setOpen] = useState(() => loadOpen(storageKey));
  const [focused, setFocused] = useState<string | null>(currentNode);
  const [renamingAt, setRenamingAt] = useState<{ path: string; held: Held | null } | null>(null);
  const renaming = renamingAt && (renamingAt.held?.at() ?? renamingAt.path);
  const setRenaming = (path: string | null, kind: "node" | "file" = "node") => {
    if (path !== null && kind === "node" && !actions.canMove(path)) return;
    setRenamingAt(path === null ? null : { path, held: kind === "node" ? actions.hold(path) : null });
  };
  const [menu, setMenuAt] = useState<{ x: number; y: number; row: Row | null; held: MenuHeld | null } | null>(null);
  const setMenu = (at: { x: number; y: number; row: Row | null } | null) =>
    setMenuAt(at && { ...at, held: at.row?.kind === "node" ? actions.holdMenu(at.row.node.path) : null });
  /** 「하위 노트 정렬」 을 누르면 같은 자리에 띄우는 둘째 메뉴 */
  const [sortMenu, setSortMenu] = useState<{ x: number; y: number; node: VaultNode; held: Held } | null>(null);
  // 조회순으로 정렬한 목록은 이 기기의 조회 기록이 바뀌면 다시 정렬한다
  const viewedVersion = useViewedVersion();
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  /** 커스텀 부모 아래 행의 위·아래 가장자리에 끌고 있을 때 삽입선 자리 */
  const [dropLine, setDropLine] = useState<{ path: string; side: "before" | "after" } | null>(null);
  const dragging = useRef<{ path: string; kind: "node" | "file"; held: Held | null } | null>(null);
  /** 끌고 있는 줄. 잠겨서 옮기지 못하는 줄(dragging 이 null)도 문서에 링크로 놓을 수 있다 */
  const dragKey = useRef<string | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const loadedKey = useRef(storageKey);

  // 워크스페이스를 바꾸면 그 워크스페이스의 펼침을 읽는다
  useEffect(() => {
    if (loadedKey.current === storageKey) return;
    loadedKey.current = storageKey;
    setOpen(loadOpen(storageKey));
  }, [storageKey]);

  useEffect(() => {
    if (loadedKey.current !== storageKey) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify([...open].slice(0, 500)));
    } catch {
      /* 저장소를 못 쓰는 환경 */
    }
  }, [open, storageKey]);

  const nodeLocked = (n: VaultNode) => locks.by(n.note ?? `${n.path}.md`) !== null;
  /** 노드 노트를 고칠 수 없다(자동 생성 노트, 잠긴 것) */
  const noteRo = (n: VaultNode) => (n.note !== null && readOnly(n.note)) || nodeLocked(n);
  /** 이름을 바꾸거나 옮기거나 지울 수 없는 행 */
  const rowFixed = (r: Row) =>
    r.kind === "node" ? noteRo(r.node) || locks.fixed(r.node.path) || !r.node.path.includes("/") : r.kind === "file" && locks.by(r.path) !== null;

  const ancestors = (p: string) => {
    const parts = p.split("/");
    const out: string[] = [];
    for (let i = 1; i < parts.length; i++) out.push(parts.slice(0, i).join("/"));
    return out;
  };

  // 지금 문서의 상위 노드는 편다
  useEffect(() => {
    if (!currentNode) return;
    setFocused(currentNode);
    setOpen((o) => {
      const add = ancestors(currentNode).filter((p) => !o.has(p));
      return add.length ? new Set([...o, ...add]) : o;
    });
  }, [currentNode]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    // 부모의 정렬은 바로 아래 하위에만 쓴다(물려받지 않는다). 조회 기록은 그릴 때 한 번 읽는다
    const viewedAt = viewedSnapshot();
    const walk = (ns: VaultNode[], depth: number, parent: string, sort: ChildSort | null, tail: number) => {
      const list = shownChildren(ns, sort, !!decor.descending?.(parent), viewedAt);
      const of = list.length + tail;
      const movable = list.filter((n) => !noteRo(n));
      list.forEach((n, i) => {
        const at = movable.indexOf(n);
        out.push({
          kind: "node",
          node: n,
          depth,
          pos: i + 1,
          of,
          custom: sort === "custom",
          prev: list[i - 1]?.path ?? null,
          next: list[i + 1]?.path ?? null,
          canUp: at > 0,
          canDown: at >= 0 && at < movable.length - 1,
        });
        if (!open.has(n.path)) return;
        const files = prefs.treeAttachments === "hide" ? [] : n.attachments;
        walk(n.children, depth + 1, n.path, n.sort ?? null, files.length ? 1 : 0);
        if (files.length) {
          const last = n.children.length + 1;
          out.push({ kind: "attachments", node: n, depth: depth + 1, pos: last, of: last });
          if (open.has(`${n.path}/\u0000att`))
            files.forEach((path, k) => out.push({ kind: "file", path, owner: n, depth: depth + 2, pos: k + 1, of: files.length }));
        }
      });
    };
    walk(nodes, 0, root, root ? rootSort : null, 0);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, open, prefs.treeAttachments, decor, root, rootSort, viewedVersion, locks]);

  const view = useTreeWindow(box, rows.length);

  const scrollTo = (key: string) => {
    requestAnimationFrame(() => box.current?.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest" }));
  };

  useImperativeHandle(ref, () => ({
    reveal() {
      if (!currentNode) return;
      setOpen((o) => new Set([...o, ...ancestors(currentNode)]));
      setFocused(currentNode);
      scrollTo(currentNode);
      box.current?.focus();
    },
    collapseAll() {
      setOpen(new Set());
    },
    focus() {
      box.current?.focus();
    },
    startRename(path) {
      setRenaming(stripMd(path));
      scrollTo(stripMd(path));
    },
    focusedNode() {
      if (!focused || !box.current?.contains(document.activeElement)) return null;
      return rows.some((r) => r.kind === "node" && r.node.path === focused) ? focused : null;
    },
  }));

  const toggle = (key: string, to?: boolean) =>
    setOpen((o) => {
      const next = new Set(o);
      if (to ?? !next.has(key)) next.add(key);
      else next.delete(key);
      return next;
    });

  const touch = isTouch();
  const expandable = (n: VaultNode) => n.children.length > 0 || (prefs.treeAttachments !== "hide" && n.attachments.length > 0);

  /**
   * 노트는 새 탭에 연다(이미 열린 노트면 Workspace 가 그 탭으로 간다). 워크스페이스 행(모든 워크스페이스 보기의 맨 위)은
   * 그 노트를 열지 않으므로(workspaceNote.ts) 펴고 접기만 한다
   */
  const activate = (r: Row) => {
    setFocused(rowKey(r));
    if (r.kind === "node" && !r.node.path.includes("/")) toggle(r.node.path);
    else if (r.kind === "node") actions.open(r.node, { newTab: true });
    else if (r.kind === "attachments") toggle(rowKey(r));
    else actions.openAttachment(r.path);
  };

  /** 메뉴를 연 자리(아이콘 고르기 창을 그 근처에) */
  const menuAt = () => ({ x: menu?.x ?? 40, y: menu?.y ?? 40 });

  /** 쥐고 있던 노드가 지금 자리에 있을 때만 run */
  const onNode = async (held: Held, node: VaultNode, run: (node: VaultNode) => void, o?: { locked: boolean }) => {
    const path = await actions.still(held, o);
    if (path !== null) run(nodeAt(node, path));
  };

  const menuFor = (r: Row | null, held: MenuHeld | null): MenuEntry[] => {
    if (!r) return root ? [{ label: t("tree.newNote"), run: () => actions.newChild("") }] : [];
    if (r.kind === "attachments") return [];
    if (r.kind === "file")
      return [
        ...openEntries(r.path, () => actions.openAttachment(r.path), false),
        "-",
        { label: t("file.replace"), disabled: rowFixed(r), run: () => actions.replace(r.path) },
        { label: t("common.rename"), keys: "F2", disabled: rowFixed(r), run: () => setRenaming(r.path, "file") },
        { label: t("tree.moveTo"), disabled: rowFixed(r), run: () => actions.moveTo(r.path, "file") },
        "-",
        { label: t("tree.copyPath"), run: () => actions.copyPath(r.path) },
        { label: t("tree.copyLink"), run: () => actions.copyLink(r.path) },
        "-",
        { label: t("common.delete"), danger: true, disabled: rowFixed(r), run: () => actions.remove(r.path, "file") },
      ];
    if (!held) return [];
    // 열기·복사처럼 노트를 고치지 않는 것은 이 창이 아는 자리로 바로 한다(클립보드는 누른 그 자리에서만 쓸 수 있다)
    const n = nodeAt(r.node, held.at());
    const on = (run: (node: VaultNode) => void, o?: { locked: boolean }) => () => void onNode(held, n, run, o);
    const ro = noteRo(n);
    const stuck = rowFixed({ ...r, node: n });
    const parent = parentOf(n.path);
    const parentLocked = parent !== "" && locks.by(`${parent}.md`) !== null;
    const isWs = !n.path.includes("/");
    return [
      ...(isWs
        ? []
        : ([
            { label: t("tree.openHere"), run: () => actions.open(n) },
            { label: t("tree.openNewTab"), keys: "Mod+Enter", run: () => actions.open(n, { newTab: true }) },
            ...(n.note ? [{ label: t("doc.openOther"), run: () => actions.openOther(n.note!) }] : []),
            "-",
          ] satisfies MenuEntry[])),
      { label: t("tree.newChild"), disabled: nodeLocked(n), run: on((x) => actions.newChild(x.path)) },
      "-",
      { label: t("common.rename"), keys: "F2", disabled: stuck, run: () => setRenaming(n.path) },
      { label: t("tree.moveTo"), disabled: stuck, run: on((x) => actions.moveTo(x.path, "node")) },
      ...(n.note && !isWs ? [{ label: t("tree.duplicate"), disabled: parentLocked, run: on(actions.duplicate, { locked: true }) }] : []),
      // 지금 자리는 적을 때 본다. 기다렸다 띄우면 늦게 뜬 창이 그사이 치던 글의 포커스를 가져간다
      { label: t("tree.changeIcon"), disabled: ro, run: () => actions.pickIcon(held, menuAt()) },
      { label: t("tree.childSort"), disabled: ro, run: () => setSortMenu({ ...menuAt(), node: n, held }) },
      ...(isWs ? [] : [folderMenuItem(!!n.folder, ro, (to) => actions.setFolder(held, to))]),
      // 상위가 잠근 동안에는 바꿀 수 없다(노트 띠에서 상위부터 푼다)
      lockMenuItem(!!n.locked, parentLocked || (n.note !== null && readOnly(n.note)), (to) => actions.setLock(held, to)),
      // 부모가 커스텀일 때만 순서를 바꾼다. 워크스페이스 행의 순서는 workspaceOrder 가 맡는다
      ...(isWs
        ? []
        : ([
            { label: t("tree.moveUp"), keys: moveKeys.up, disabled: ro || !r.custom || !r.canUp, run: on((x) => actions.moveSibling(x.path, -1)) },
            { label: t("tree.moveDown"), keys: moveKeys.down, disabled: ro || !r.custom || !r.canDown, run: on((x) => actions.moveSibling(x.path, 1)) },
          ] satisfies MenuEntry[])),
      ...(isWs ? [] : [{ label: actions.pinned(n.path) ? t("tree.unpin") : t("tree.pin"), run: () => actions.togglePin(n.path) }]),
      "-",
      { label: t("tree.copyPath"), run: () => actions.copyPath(n.note ?? n.path) },
      ...(n.note ? [{ label: t("tree.copyLink"), run: () => actions.copyLink(n.note!) }] : []),
      { label: t("tree.exportZip"), run: on((x) => actions.exportZip(x.path), { locked: true }) },
      "-",
      { label: t("tree.deleteNode"), keys: "Delete", danger: true, disabled: stuck, run: () => actions.remove(held.at(), "node", held) },
    ];
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (renaming || (e.target as HTMLElement).tagName === "INPUT") return;
    const i = rows.findIndex((r) => rowKey(r) === focused);
    const row = rows[i];
    const go = (j: number) => {
      const r = rows[Math.max(0, Math.min(rows.length - 1, j))];
      if (!r) return;
      setFocused(rowKey(r));
      scrollTo(rowKey(r));
    };
    const isOpen = (r: Row) => open.has(rowKey(r));
    const canOpen = (r: Row) => (r.kind === "node" ? expandable(r.node) : r.kind === "attachments");
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        go(i + 1);
        break;
      case "ArrowUp":
        e.preventDefault();
        go(i < 0 ? 0 : i - 1);
        break;
      case "Home":
        e.preventDefault();
        go(0);
        break;
      case "End":
        e.preventDefault();
        go(rows.length - 1);
        break;
      case "ArrowRight":
        if (!row) return;
        e.preventDefault();
        if (canOpen(row)) {
          if (!isOpen(row)) toggle(rowKey(row), true);
          else go(i + 1);
        }
        break;
      case "ArrowLeft": {
        if (!row) return;
        e.preventDefault();
        if (canOpen(row) && isOpen(row)) toggle(rowKey(row), false);
        else {
          const parentDepth = row.depth - 1;
          for (let j = i - 1; j >= 0; j--) {
            if (rows[j].depth === parentDepth) {
              go(j);
              break;
            }
          }
        }
        break;
      }
      case "Enter":
        if (!row) return;
        e.preventDefault();
        // 폴더로 쓰는 노트는 Enter 도 펴고 접기, Mod+Enter 는 연다(메뉴 「새 탭에서 열기」 의 키)
        if (row.kind === "node" && row.node.path.includes("/")) {
          const how = nodeTap({ touch: false, canExpand: expandable(row.node), hasNote: true, onChevron: false, folder: row.node.folder, mod: modOf(e) });
          if (how === "toggle") {
            toggle(row.node.path);
            break;
          }
        }
        activate(row);
        break;
      case "F2":
        if (!row || row.kind === "attachments") return;
        if (rowFixed(row)) return;
        e.preventDefault();
        setRenaming(row.kind === "node" ? row.node.path : row.path, row.kind);
        break;
      case "Delete":
        if (!row || row.kind === "attachments") return;
        if (rowFixed(row)) return;
        e.preventDefault();
        actions.remove(row.kind === "node" ? row.node.path : row.path, row.kind === "node" ? "node" : "file");
        break;
      case "ContextMenu":
      case "F10": {
        if (!row) return;
        const at = contextMenuPoint(e, box.current?.querySelector(`[data-key="${CSS.escape(rowKey(row))}"]`));
        if (at) setMenu({ ...at, row });
        break;
      }
    }
  };

  // ── 끌어 옮기기: 노드를 다른 노드 위에 놓으면 그 노드의 하위가 된다(빈 곳 = 맨 위)
  const parentOfKey = (p: string, kind: "node" | "file") => (kind === "node" ? parentOf(p) : parentOf(p));
  const canDrop = (target: string) => {
    const d = dragging.current;
    if (!d) return false;
    if (parentOfKey(d.path, d.kind) === target) return false;
    if (d.kind === "node" && (target === d.path || target.startsWith(d.path + "/"))) return false;
    if (target && locks.by(`${target}.md`) !== null) return false;
    // 맨 위(모든 워크스페이스 보기)에는 놓을 수 없다: 루트에 일반 노트를 두지 않는다
    if (target === "") return false;
    return true;
  };
  /** 커스텀 부모 아래 노드 행 위에서의 놓기 판정(edgeDrop). 노드를 끌 때만, 자기 자신 위에서는 하지 않는다 */
  const edgeOf = (e: DragEvent, r: Row & { kind: "node" }) => {
    const d = dragging.current;
    if (!d || d.kind !== "node" || d.path === r.node.path) return null;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const parent = parentOf(r.node.path);
    return edgeDrop((e.clientY - rect.top) / rect.height, {
      custom: r.custom,
      sameParent: parentOf(d.path) === parent,
      parentOk: canDrop(parent),
      expanded: open.has(r.node.path) && expandable(r.node),
    });
  };
  const dragOverRow = (e: DragEvent, r: Row & { kind: "node" }) => {
    const edge = edgeOf(e, r);
    // 다른 부모의 행 가장자리: 그 부모 안으로 옮긴다 — 가운데 놓기처럼 부모(맨 위면 트리 전체)를 강조한다
    if (edge?.kind !== "line") return dragOver(e, edge ? parentOf(r.node.path) : r.node.path, edge ? undefined : r.node);
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    showTarget(null);
    showLine({ path: r.node.path, side: edge.side });
  };
  const dropRow = (e: DragEvent, r: Row & { kind: "node" }) => {
    const edge = edgeOf(e, r);
    const d = dragging.current;
    if (!edge || !d) return drop(e, r.node.path);
    if (edge.kind === "parent") return drop(e, parentOf(r.node.path));
    e.preventDefault();
    e.stopPropagation();
    dragEnd();
    const before = edge.side === "before" ? r.node.path : r.next;
    // 제자리(바로 앞·뒤 행의 맞닿은 가장자리)면 아무것도 하지 않는다
    if (before === d.path || (edge.side === "before" ? r.prev : r.node.path) === d.path) return;
    actions.reorder(d.held?.at() ?? d.path, before);
  };
  /**
   * 끄는 중의 강조(놓을 노드)·삽입선. 바뀌었는지는 상태값이 아니라 ref 로 본다 — dragover 는 렌더보다 자주 와서
   * 처리기가 든 상태값이 낡아, 그것으로 견주면 지나온 행의 강조가 남거나 새 강조가 안 켜진다
   */
  const hoverTarget = useRef<string | null>(null);
  const showTarget = (target: string | null, node?: VaultNode) => {
    setDropTarget(target);
    if (hoverTarget.current === target) return;
    hoverTarget.current = target;
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    // 닫힌 노드 위에 잠시 머무르면 편다
    if (node && expandable(node) && !open.has(node.path)) hoverTimer.current = setTimeout(() => toggle(node.path, true), 650);
  };
  const showLine = (line: { path: string; side: "before" | "after" } | null) =>
    setDropLine((p) => (p?.path === line?.path && p?.side === line?.side ? p : line));
  const dragOver = (e: DragEvent, target: string, node?: VaultNode) => {
    if (!dragging.current) return;
    showLine(null);
    if (!canDrop(target)) return showTarget(null);
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    showTarget(target, node);
  };
  const drop = (e: DragEvent, target: string) => {
    const d = dragging.current;
    if (!d || !canDrop(target)) return;
    e.preventDefault();
    e.stopPropagation();
    dragEnd();
    if (d.held) void actions.still(d.held).then((path) => path !== null && actions.move(path, d.kind, target));
    else actions.move(d.path, d.kind, target);
  };
  const dragEnd = () => {
    dragging.current = null;
    dragKey.current = null;
    hoverTarget.current = null;
    setDropTarget(null);
    setDropLine(null);
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
  };

  /**
   * 마우스가 올라간 줄(data-hover). :hover 를 쓰지 않는다 — Safari 는 끄는 동안 지나온 줄의 :hover 를 놓은 뒤에도 풀지 않아
   * 줄 여럿에 강조와 + 가 남는다. 움직일 때마다 트리를 다시 그리지 않게 상태가 아니라 속성으로 적는다
   */
  const hovered = useRef<Element | null>(null);
  const hoverRow = (to: Element | null) => {
    if (hovered.current === to) return;
    hovered.current?.removeAttribute("data-hover");
    to?.setAttribute("data-hover", "");
    hovered.current = to;
  };
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType !== "touch" && dragKey.current === null) hoverRow((e.target as Element).closest(".tree-row"));
  };

  const inCurrent = (node: string) => !!currentNode && currentNode.startsWith(node + "/");
  /** 화면 밖이어도 그려 두는 줄: 고른 줄(스크롤해 갈 곳), 이름을 치는 줄(치던 글), 끌고 있는 줄(사라지면 끌기가 끝난다) */
  const kept = new Set([focused, renaming, dragKey.current]);

  return (
    <div
      ref={box}
      className={`tree${dropTarget === root && root ? " drop-root" : ""}`}
      role="tree"
      aria-label={t("tree.label")}
      tabIndex={0}
      aria-activedescendant={focused ? `tree-${encodeURIComponent(focused)}` : undefined}
      onKeyDown={onKey}
      onContextMenu={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, row: null });
      }}
      onPointerOver={onPointer}
      onPointerMove={onPointer}
      onPointerLeave={() => hoverRow(null)}
      onDragStart={() => hoverRow(null)}
      onDragOver={(e) => dragOver(e, root)}
      onDragLeave={(e) => {
        if (e.target !== e.currentTarget) return;
        showTarget(null);
        showLine(null);
      }}
      onDrop={(e) => drop(e, root)}
    >
      {shownRows(rows, view, (r) => kept.has(rowKey(r))).map((r, i, all) => {
        // 빈칸의 이름은 뒤따르는 줄의 것이다. 순번으로 지으면 빈칸이 새로 생길 때 React 가 이름을 치거나 끌고 있는 줄을 떼었다 붙인다
        const next = all[i + 1];
        if ("gap" in r)
          return <div key={`\u0000gap ${next && !("gap" in next) ? rowKey(next) : ""}`} className="tree-gap" style={{ height: r.gap }} role="presentation" />;
        const key = rowKey(r);
        const place = { "aria-level": r.depth + 1, "aria-posinset": r.pos, "aria-setsize": r.of };
        const guides = Array.from({ length: r.depth }, (_, i) => <span key={i} className="tree-guide" style={{ left: 13 + i * 14 }} aria-hidden />);
        if (r.kind === "attachments") {
          const isOpen = open.has(key);
          return (
            <div
              key={key}
              id={`tree-${encodeURIComponent(key)}`}
              data-key={key}
              role="treeitem"
              {...place}
              aria-expanded={isOpen}
              className={`tree-row attachments-row${key === focused ? " focused" : ""}`}
              style={{ paddingLeft: 6 + r.depth * 14 }}
              onClick={() => activate(r)}
            >
              {guides}
              <span className={`tree-chevron${isOpen ? " open" : ""}`} aria-hidden>
                <ChevronRight size={14} strokeWidth={2} />
              </span>
              <Paperclip size={14} strokeWidth={1.75} aria-hidden className="tree-icon" />
              <span className="tree-name meta">{t("tree.attachments", { count: r.node.attachments.length })}</span>
            </div>
          );
        }
        if (r.kind === "file") {
          const cls = ["tree-row", "file", "attachment", key === focused ? "focused" : ""].filter(Boolean).join(" ");
          return (
            <div
              key={key}
              id={`tree-${encodeURIComponent(key)}`}
              data-key={key}
              role="treeitem"
              {...place}
              className={cls}
              style={{ paddingLeft: 6 + r.depth * 14 }}
              draggable={renaming !== key}
              onDragStart={(e) => {
                // 잠긴 첨부는 옮기지 않지만 문서에 링크로 놓을 수는 있다
                dragKey.current = key;
                dragging.current = rowFixed(r) ? null : { path: r.path, kind: "file", held: null };
                // 트리 안에서는 옮기기, 문서(에디터)에 놓으면 embed 링크가 들어간다
                e.dataTransfer.effectAllowed = "copyMove";
                e.dataTransfer.setData("text/plain", actions.embedText?.(r.path) ?? r.path);
              }}
              onDragEnd={dragEnd}
              onClick={() => renaming !== key && activate(r)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setFocused(key);
                setMenu({ x: e.clientX, y: e.clientY, row: r });
              }}
            >
              {guides}
              <span className="tree-chevron" aria-hidden />
              <FileIcon path={r.path} />
              {renaming === key ? (
                <RenameInput
                  initial={r.path.split("/").pop()!}
                  onDone={async (name) => {
                    if (name === null || (await actions.rename(r.path, "file", name))) {
                      setRenaming(null);
                      box.current?.focus();
                    }
                  }}
                />
              ) : (
                <span className="tree-name">{r.path.split("/").pop()}</span>
              )}
            </div>
          );
        }
        const n = r.node;
        const isOpen = open.has(n.path);
        const canExpand = expandable(n);
        const hasNote = n.path.includes("/");
        const emoji = decor.icon?.(n);
        const cls = [
          "tree-row",
          "node",
          n.note ? "" : "empty-node",
          n.path === currentNode ? "current" : "",
          inCurrent(n.path) ? "ancestor" : "",
          key === focused ? "focused" : "",
          dropTarget === n.path ? "drop" : "",
          dropLine?.path === n.path ? `drop-${dropLine.side}` : "",
        ]
          .filter(Boolean)
          .join(" ");
        const stuck = rowFixed(r);
        return (
          <div
            key={key}
            id={`tree-${encodeURIComponent(key)}`}
            data-key={key}
            role="treeitem"
            {...place}
            aria-expanded={canExpand ? isOpen : undefined}
            aria-selected={n.path === currentNode}
            className={cls}
            style={{ paddingLeft: 6 + r.depth * 14, ["--drop-indent" as string]: `${20 + r.depth * 14}px` }}
            draggable={renaming !== n.path && !(n.note !== null && readOnly(n.note)) && n.path.includes("/")}
            onDragStart={(e) => {
              // 잠긴 노드는 옮기지 않지만 에디터에 링크로 놓을 수는 있다
              dragKey.current = key;
              dragging.current = stuck ? null : { path: n.path, kind: "node", held: actions.hold(n.path) };
              e.dataTransfer.effectAllowed = "move";
              // 에디터에 놓으면 링크가 들어가게
              e.dataTransfer.setData("text/plain", `[[${n.name}]]`);
            }}
            onDragEnd={dragEnd}
            onDragOver={(e) => dragOverRow(e, r)}
            onDrop={(e) => dropRow(e, r)}
            onClick={(e) => {
              if (renaming === n.path) return;
              // 화살표를 누르면 펴기·접기만, 이름을 누르면 노트를 연다(터치에서 하위가 있는 노트·폴더로 쓰는 노트는 행 전체가 펴기·접기,
              // Mod+클릭은 늘 연다)
              if ((e.target as HTMLElement).closest(".tree-chevron")) {
                if (canExpand) toggle(n.path);
                return;
              }
              if (hasNote && nodeTap({ touch, canExpand, hasNote, onChevron: false, folder: n.folder, mod: modOf(e) }) === "toggle") {
                setFocused(key);
                toggle(n.path);
                return;
              }
              activate(r);
            }}
            onAuxClick={(e) => {
              if (e.button !== 1) return;
              e.preventDefault();
              if (n.path.includes("/")) actions.open(n, { newTab: true });
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setFocused(key);
              setMenu({ x: e.clientX, y: e.clientY, row: r });
            }}
          >
            {guides}
            <span className={`tree-chevron${isOpen ? " open" : ""}${canExpand ? " can" : ""}`} aria-hidden>
              {canExpand && <ChevronRight size={14} strokeWidth={2} />}
            </span>
            {emoji ? (
              <span className="doc-icon" aria-hidden>
                {emoji}
              </span>
            ) : n.folder ? (
              // 폴더로 쓰는 노트: 고른 아이콘(이모지)이 없을 때만 폴더 모양
              isOpen && canExpand ? (
                <FolderOpen size={15} strokeWidth={1.75} aria-hidden className="tree-icon" />
              ) : (
                <Folder size={15} strokeWidth={1.75} aria-hidden className="tree-icon" />
              )
            ) : (
              <FileText size={15} strokeWidth={1.75} aria-hidden className="tree-icon" />
            )}
            {renaming === n.path ? (
              <RenameInput
                initial={n.name}
                onDone={async (name) => {
                  const path = name !== null && renamingAt?.held ? await actions.still(renamingAt.held) : n.path;
                  if (name === null || path === null || (await actions.rename(path, "node", name))) {
                    setRenaming(null);
                    box.current?.focus();
                  }
                }}
              />
            ) : (
              <span className="tree-name">{decor.label?.(n) ?? n.name}</span>
            )}
            {n.locked && renaming !== n.path && (
              <span className="tree-lock" role="img" aria-label={t("lock.mark")}>
                <Lock size={12} strokeWidth={2} aria-hidden />
              </span>
            )}
            {renaming !== n.path && !nodeLocked(n) && (
              // 마우스를 올리면 보이는 "하위 노트 추가"(메뉴의 같은 항목). 행 클릭·끌기와 따로 논다
              <button
                type="button"
                className="tree-add"
                tabIndex={-1}
                draggable={false}
                {...tipProps({ label: t("tree.newChild"), side: "right" })}
                aria-label={t("tree.newChildOf", { name: n.name })}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  actions.newChild(n.path);
                }}
              >
                <Plus size={14} strokeWidth={2} aria-hidden />
              </button>
            )}
            {renaming !== n.path && showOpenButton({ touch, canExpand, hasNote }) && (
              <button
                type="button"
                className="tree-open"
                tabIndex={-1}
                draggable={false}
                aria-label={t("tree.openNote", { name: n.name })}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  setFocused(key);
                  actions.open(n, { newTab: true });
                }}
              >
                <ArrowRight size={16} strokeWidth={2} aria-hidden />
              </button>
            )}
          </div>
        );
      })}
      {rows.length === 0 &&
        (root ? (
          <div className="tree-empty">
            <button type="button" onClick={() => actions.newChild("")}>
              <Plus size={14} strokeWidth={1.75} aria-hidden /> {t("tree.newNote")}
            </button>
          </div>
        ) : (
          <p className="meta tree-empty">{t("tree.emptyAll")}</p>
        ))}
      {menu && menuFor(menu.row, menu.held).length > 0 && <Menu at={menu} items={menuFor(menu.row, menu.held)} onClose={() => setMenu(null)} />}
      {sortMenu && (
        <Menu
          at={sortMenu}
          label={t("tree.childSort")}
          items={childSortItems(
            sortMenu.node.sort,
            !!decor.descending?.(sortMenu.node.path),
            (s) => void onNode(sortMenu.held, sortMenu.node, (x) => actions.setChildSort(x, s)),
          )}
          onClose={() => setSortMenu(null)}
        />
      )}
    </div>
  );
});

function RenameInput({ initial, onDone }: { initial: string; onDone: (name: string | null) => Promise<void> | void }) {
  const [v, setV] = useState(initial);
  const err = v.trim() === initial ? null : invalidNameReason(v);
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    const n = name?.trim() ?? null;
    if (n !== null && n !== initial && invalidNameReason(n)) return; // 고칠 때까지 그대로
    done.current = true;
    // Enter 뒤 칸이 사라지며 생기는 blur로 두 번 부르지 않는다. 실패해서 칸이 남으면 다시 고칠 수 있게 푼다
    void Promise.resolve(onDone(n === null || n === initial ? null : n)).finally(() => (done.current = false));
  };
  return (
    <span className="tree-rename">
      <input
        autoFocus
        value={v}
        aria-label={t("tree.newName")}
        aria-invalid={!!err}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setV(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            finish(v);
          } else if (e.key === "Escape") {
            e.preventDefault();
            finish(null);
          }
        }}
        onBlur={() => finish(err ? null : v)}
      />
      {err && (
        <span className="tree-rename-error" role="alert">
          {err}
        </span>
      )}
    </span>
  );
}

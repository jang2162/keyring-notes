import {
  Alert,
  Button,
  Code,
  Heading,
  Kbd,
  List,
  ListItem,
  ResizeHandle,
  SearchInput,
  StatusBar,
  StatusBarButton,
  StatusBarItem,
  Text,
  ToggleButton,
  Tooltip,
} from "@develma/ui";
import { Glyph } from "./Glyph";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import {
  BrushCleaning,
  CalendarDays,
  Check,
  ChevronRight,
  ArrowRightLeft,
  Columns2,
  ExternalLink,
  Copy,
  Ellipsis,
  FileArchive,
  FilePlus,
  Files,
  FileText,
  FolderInput,
  History,
  House,
  Inbox,
  Keyboard,
  Layers,
  Link,
  Link2,
  Paperclip,
  PanelRightClose,
  ListChecks,
  LocateFixed,
  LogOut,
  Pencil,
  Pin,
  PinOff,
  Printer,
  RefreshCw,
  Rows2,
  Search,
  Settings as SettingsIcon,
  SmilePlus,
  SlidersHorizontal,
  TableOfContents,
  Tag,
  Trash2,
  Waypoints,
  ChevronsDownUp,
  ChevronsUpDown,
  Maximize2,
  X,
  Share2,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  api,
  ApiError,
  appMode,
  isOwnRev,
  onOwnWrite,
  review,
  type CommitInfo,
  type FileState,
  type ProposalSummary,
  type SearchHit,
  type SourcesInfo,
  type TreeNode,
} from "./api";
import type { EditorHandle, LinkCandidate } from "./Editor";
import { HistoryList } from "./HistoryList";
import { LintPanel } from "./Lint";
import { ReviewPanel } from "./Review";
import { TrashPanel } from "./Trash";
import { ShareDialog } from "./Share";
import { useApprovalCode } from "./approval";
import { canOpenShare, openShare, takeShareNote } from "./shareLink";
import { forgetShares, loadShares, sharesUnder, useShares } from "./shareList";
import { GraphView } from "./Graph";
import { IngestDialog } from "./Ingest";
import { invalidateWidgets } from "./Widget";
import { notePathOfHash, replaceSettingsSection, settingsBack, settingsCloseTarget, SETTINGS_HASH } from "./settingsNav";
import { isNetworkError, offline, outboxFailure, rejectionsToClear, searchFailedOffline } from "./offline";
import { copyBeside, LOCK_BLOCKED_COMMANDS, locksOf } from "./lockUi";
import { lateLast, rootId, type NamedItem } from "./outbox";
import { CreatedNotes, dropFromNav, hasNodeChildren, isBlankNote, openAnywhere } from "./emptyNote";
import { LinkResolver } from "./markdown";
import { anchorOf, type LinkAnchor } from "./anchorTarget";
import { invalidateEmbeds } from "./enhance";
import { OpenMark } from "./OpenMark";
import { Palette, type PaletteItem } from "./Palette";
import { dailyTarget } from "./dailyPick";
import { dailyLabel, dailySearchLabel } from "./dailyLabel";
import {
  APP_VERSION,
  applyTemplate,
  attachmentDirFor,
  buildNodeTree,
  conflictCopyPath,
  countNode,
  dailyLookup,
  dailyNotePath,
  dailyNotes,
  dailyOfPath,
  findNode,
  flattenNodes,
  FOLDER_FIELD,
  headings,
  inWorkspace,
  isVaultSettingsPath,
  moveNodePath,
  nodeFiles,
  noteLocked,
  officialLangOf,
  orderRootNodes,
  orderWorkspaces,
  parentNode,
  planDailyMigration,
  PACKAGE_ID_RE,
  setFrontmatterField,
  setLocked,
  sha256Hex,
  shiftDays,
  stripMd,
  textLocked,
  templateDirFor,
  updateDailyTags,
  vaultText,
  withDailyTags,
  workspaceOf,
  workspacesOf,
  workspaceSettings,
  ymd,
  type DailyConfig,
  type ChildSort,
  type DailyNote,
  type PropertyStat,
  type VaultNode,
} from "@keyring-notes/core";
import { Properties } from "./Properties";
import { PdfViewer } from "./PdfViewer";
import { localContext } from "./local/boot";
import { useSyncStatus } from "./Sync";
import { attachmentDeleteText, extOf, sameKind } from "./attachmentManage";
import { chooseDialog, confirmDialog, promptDialog } from "./dialog";
import { mentionTarget, References, UnlinkedMentions } from "./Links";
import { LinkText } from "./LinkText";
import { LogoMark } from "./Logo";
import { DEFAULT_PREFS, setPrefs, usePrefs, type Prefs } from "./prefs";
import { toastMoved } from "./movedNotice";
import { keepCopy, rememberVersion } from "./appDataBackup";
import { uploadStem } from "./uploadName";
import { dismissToast, errorText, toast, toastError } from "./toast";
import { exportBlocker, flushDocs, logoutLoss, settleGate, unsavedAfterSaving, unsavedInNode, unsentAfterSending } from "./saveFlow";
import { commandKey, formatCombo, keyCapture, matchCommand, type Command } from "./shortcuts";
import { IconButton, Menu, Segmented, type MenuEntry } from "./ui";
import {
  childSortItems,
  folderMenuItem,
  invalidNameReason,
  lockMenuItem,
  parentOf,
  stemOf,
  Tree,
  type TreeActions,
  type TreeDecor,
  type TreeHandle,
} from "./Tree";
import { SettingsModal, KeySettings, type SettingsSection, type WorkspaceOps } from "./Settings";
import { setMarketFocus } from "./MarketSettings";
import { attemptCloseTopModal, Modal } from "./Modal";
import { newestAnswer } from "./newestAnswer";
import {
  ensureVaultSettings,
  reloadVaultSettings,
  updateVaultSetting,
  useVaultSettings,
  vaultLang,
  vaultSettingsReady,
  getVaultSettings,
} from "./vaultSettings";
import { DocIcon, IconLookup, IconPicker } from "./IconPicker";
import { getFolds, moveFolds, onFoldsChange, resolveFolds } from "./folds";
import { FileViewer } from "./Aside";
import { ImageLayer } from "./images";
import { fmtNumber, language, missingPack, t, timeAgo, useLang } from "./i18n";
import {
  createDataFile,
  dataFileStem,
  discardDataFiles,
  flushDataFiles,
  onDataFilesChange,
  renameDataFileOwner,
  setDataFileOptions,
  unsavedDataFileOwners,
  unsavedDataFiles,
} from "./widgets/dataFile";
import { apiDataFileIO } from "./widgets/dataFileIo";
import { OPEN_MARKET_EVENT, OPEN_PATH_EVENT } from "./widgets/mount";
import { widgetInsertText, widgetPaletteItems } from "./widgets/registry";
import type { WidgetDefinition } from "./widgets/types";
import { tipProps } from "./Tooltip";
import { AttachmentList } from "./Attachments";
import { mirrorTargets } from "./mirror";
import { followVault } from "./changeFeed";
import { NoteRefresh } from "./noteRefresh";
import { openConflictDrafts } from "./conflictDrafts";
import { ConflictDialog } from "./ConflictDialog";
import { NoteSync, type NoteSyncEnv } from "./noteSync";
import { currentWorkspace, holdsWorkspace } from "./heldWorkspace";
import { ASK_MS, holdFiles, holdNode, MoveTrail, type Held, type HeldFiles, type MenuHeld } from "./heldNode";
import { isWikiFolder, takesWikiFolder } from "./wikiFolder";
import { remapPosition } from "./useReadPosition";
import { canPrint, PrintStage, type PrintJob } from "./Print";
import { exportNodeZip } from "./exportZip";
import { DocPane, docMeta, type PaneContext, type PaneHandle, type PendingAnchor, type RevisionView } from "./DocPane";
import { settleTitles, titlePendingIn } from "./titleEdit";
import { isRecordOf, isStringArray, readStored } from "./stored";
import {
  dirtyPaths,
  docKeyOf,
  dropUnused,
  isDirty,
  patchDoc as patchStoreDoc,
  isUnsaved,
  renameClash,
  renameDoc,
  replaceDoc,
  setDraft,
  reloadDoc,
  serverWrote,
  upsertDoc,
  type DocStore,
  type NewDoc,
  type OpenDoc,
  type SaveState,
} from "./openDocs";
import {
  canSplitRect,
  clearActive,
  closeIn,
  dragSizes,
  dropTab,
  dropZone,
  emptyLayout,
  focusPane,
  isLayout,
  isSplit,
  mergePanes,
  migrateLayouts,
  migrateLegacyPanes,
  minExtent,
  moveTab,
  neighborOf,
  openIn,
  nodeAt,
  otherPaneOf,
  paneOf,
  panesOf,
  removePaths,
  renamePath,
  rightPanelFloats,
  setMode as setPaneMode,
  setSizes,
  splitPane,
  rectsOf,
  handlesOf,
  type SplitHandle,
  type DropZone,
  type Layout,
  type LayoutNode,
  type Pane,
  type Side,
  type ViewMode,
} from "./panes";
import { TabSwitcher } from "./TabSwitcher";
import { BottomBar, MoreSheet, type MoreEntry, type MoreStatusLine } from "./BottomBar";
import { keyboardState, moreBadge, type KeyboardState } from "./bottomBarState";
import { moreEntrySpecs, moreStatusLines, moreStatusOf, saveAttention, type MoreEntryId, type MoreInput, type MoreStatusId } from "./moreMenu";
import { dropWorkspaceLayout, dropWorkspaceRefs, restoreWorkspaceRefs, workspaceAfterDelete, workspaceRefs } from "./workspaceDelete";
import { addPin, dropWorkspacePins, movePins, pinExists, removePin, restoreWorkspacePins, shownPins, updatePins, usePins, type SavedPins } from "./pins";
import { readPositions } from "./readPositions";
import { forgetViewed, lastOpenedFirst, markViewed, renameViewed, useViewedVersion, viewedSnapshot } from "./viewed";
import {
  childSortWrites,
  fillBlankNote,
  isGeneratedNote,
  planWritable,
  rankWrites,
  reorderHintKey,
  seedWritable,
  shownChildren,
  siblingTarget,
  writableSiblings,
  type NoteState,
  type NoteWrite,
} from "./childSortUi";
import { canOpenSolo, canTearOut, openSolo, SOLO } from "./soloWindow";
import {
  ackCloseAsk,
  canCloseWindow,
  cancelQuit,
  closeAskHandler,
  closeCurrentWindow,
  closeWindowCommands,
  destroyCurrentWindow,
  dropAutosaves,
  listenCloseAsks,
  listenRestartCancelled,
  closeGuarded,
  reloadAfterSaving,
  savesHeld,
  setCloseGuard,
  unsavedSummary,
  type SaveHold,
} from "./closeWindow";
import { onNewVersion } from "./pwaUpdate";
import { tearOutAt } from "./tearOut";
import { DockTitle } from "./DockTitle";
import { FocusBar, focusStatus, otherSaveIssue, useFocusMode } from "./FocusMode";
import { DRAG_REGION, DRAG_SELF } from "./windowChrome";
import { switcherSpot } from "./topbar";
import { isTouch } from "./touch";
import { pathLabel } from "./pathLabel";
import { backStack, pushOverlay } from "./backStack";
import { bootOpen, isWorkspaceNote, withoutWorkspaceBacklinks } from "./workspaceNote";
import { useAvailableUpdate } from "./update";
import { SearchFilters, SearchResults } from "./Search";
import { folderChoices, folderInScope, hasSearchTerms, NO_FILTER, SEARCH_LINES_FETCH, searchKey, type SearchFilter } from "./searchFilter";

/** 비율(0~1) → CSS 퍼센트 */
const pct = (v: number) => `${(v * 100).toFixed(4)}%`;

/** 칸 방향 → 단축키의 방향키 이름 */
const ARROW: Record<Side, string> = { left: "ArrowLeft", right: "ArrowRight", top: "ArrowUp", bottom: "ArrowDown" };

/** 칸이 없는 배치(매번 새 객체를 만들지 않게 하나만 둔다) */
const NO_PANES: Layout = emptyLayout();
const IDLE: SaveState = { kind: "idle" };
/** 다른 곳에서 쓰기가 이어질 때 트리·목록을 다시 받는 간격 */
const LISTS_EVERY_MS = 3000;
/** 다른 창이 보내는 중이라 건너뛴 대기분을 다시 볼 때까지(ms) */
const SKIPPED_RETRY = 5000;

function pathFromLocation(): string | null {
  return notePathOfHash(location.hash);
}

function settingsFromLocation(): SettingsSection | null {
  if (!location.hash.startsWith(SETTINGS_HASH)) return null;
  return (location.hash.slice(SETTINGS_HASH.length + 1) || "general") as SettingsSection;
}

/** 오프라인 대기열의 글이 남기는 사본. 답을 받지 못해 다시 보내도 같은 이름이어야 하므로, 시간대가 바뀌어도 같은 UTC 로 적는다 */
function offlineCopyPath(path: string, label: string, at = new Date()) {
  const stamp = at.toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  return path.replace(/\.md$/i, ` (${label} ${stamp}).md`);
}

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** 같은 이름이 있으면 " 2", " 3"… (노드 이름: 노트 A.md와 하위 폴더 A/가 모두 비어 있어야 한다) */
function uniquePath(dir: string, stem: string, taken: string[], ext = ".md"): string {
  const set = new Set(taken.map((p) => p.toLowerCase()));
  const dirs = new Set(taken.map((p) => parentOf(p).toLowerCase()));
  for (let i = 1; ; i++) {
    const name = `${stem}${i > 1 ? ` ${i}` : ""}`;
    const p = join(dir, `${name}${ext}`);
    if (!set.has(p.toLowerCase()) && (ext !== ".md" || !dirs.has(join(dir, name).toLowerCase()))) return p;
  }
}

/** 이 기기에 기억하는 값(localStorage JSON). 모양이 맞지 않는 저장값(예전 형식 등)은 버리고 initial로 시작한다. */
function useStored<T>(key: string, initial: T | (() => T), valid: (v: unknown) => v is T, memoryOnly = false): [T, (v: T | ((p: T) => T)) => void] {
  const [v, setV] = useState<T>(() => {
    const init = () => (typeof initial === "function" ? (initial as () => T)() : initial);
    if (memoryOnly) return init();
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? init() : readStored(raw, init(), valid);
    } catch {
      return init();
    }
  });
  useEffect(() => {
    if (memoryOnly) return;
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* 저장소를 못 쓰는 환경 */
    }
  }, [key, v]);
  return [v, setV];
}

/** 노드 경로가 들어 있는 경로 목록에서 그 노드가 있는지(노트 또는 하위) */
function nodeExists(node: string, paths: string[]): boolean {
  const lower = node.toLowerCase();
  return paths.some((p) => {
    const l = p.toLowerCase();
    return l === `${lower}.md` || l.startsWith(lower + "/");
  });
}

/** 읽으니 없던 노트가 지금은 어떤가. 물을 수 없으면 undefined */
const stateOf = (path: string): Promise<FileState | undefined> =>
  api.fileStates([path]).then(
    (s) => s[0],
    () => undefined,
  );
/** 여는 사이 자리가 거듭 바뀌는 노트를 다시 읽는 횟수 */
const READ_TRIES = 5;
/** 노트를 연 순서(n)와, 그때 포커스가 있던 칸 */
interface Turn {
  n: number;
  focused: string;
}

/** 방금 쓴 노트가 서버에 없을 수 있어 먼저 동기화한다. 브라우저는 누른 자리에서 바로 열지 않으면 새 창을 막는다 */
async function shareInBrowser(server: string, path: string): Promise<void> {
  const synced = localContext!.sync.run();
  try {
    if (localContext!.kind === "app") {
      await synced;
      const { lastError } = localContext!.sync.get();
      if (lastError) return void toast(lastError, { kind: "error" });
    }
    await openShare(server, path);
  } catch (e) {
    console.error("keyring: open share window failed", e);
    toast(t("share.openFailed"), { kind: "error" });
  }
}

/** 「더 보기」 항목의 아이콘(레일과 같은 것) */
const MORE_ICONS: Record<MoreEntryId, LucideIcon> = {
  daily: CalendarDays,
  tags: Tag,
  attachments: Paperclip,
  graph: Waypoints,
  ingest: Inbox,
  review: ListChecks,
  lint: BrushCleaning,
  sync: RefreshCw,
  settings: SettingsIcon,
  logout: LogOut,
};

/** 탭·마지막 문서를 기억하는 범위 이름: 워크스페이스, 모든 워크스페이스면 "*" */
const scopeKeyOf = (all: boolean, ws: string) => (all ? "*" : ws);

/** onLogout: 서버에 로그아웃을 보내고 이 기기의 것을 지운다. 서버에 닿지 않았으면 아무것도 지우지 않고 던진다 */
export function Workspace({ onLogout }: { onLogout: () => void | Promise<void> }) {
  const prefs = usePrefs();
  const lang = useLang();
  const local = appMode.local;
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [treeLoaded, setTreeLoaded] = useState(false);
  /** 열린 문서 전부(경로 → 초안·저장 상태·충돌). 어느 칸에서 열었든 같은 문서는 원본이 하나다 */
  const [docs, setDocs] = useState<DocStore>({});
  /** 늘 최신 저장소. 저장·이동처럼 await 사이에 읽는 곳이 낡은 값을 보지 않게 바꾸는 즉시 고친다 */
  const docsRef = useRef(docs);
  const [conflictDrafts] = useState(openConflictDrafts);
  const updateDocs = (fn: (s: DocStore) => DocStore) => {
    const before = docsRef.current;
    const changed = fn(before);
    if (changed === before) return;
    const next = conflictDrafts.restore(before, changed);
    conflictDrafts.follow(next);
    docsRef.current = next;
    setDocs(next);
  };
  // 좁은 화면에서는 나란히 보기 대신 미리보기로 시작. Live Preview가 기본이라 넓은 화면은 편집으로
  const narrow = () => window.matchMedia?.("(max-width: 800px)").matches ?? false;
  const [isNarrow, setIsNarrow] = useState(narrow);
  /** 좁은 화면의 열린 탭 목록을 보고 있는 칸 */
  const [tabSheet, setTabSheet] = useState<string | null>(null);
  /** 좁은 화면 하단 바의 「더 보기」 시트 */
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia?.("(max-width: 800px)");
    if (!mq) return;
    const on = () => {
      setIsNarrow(mq.matches);
      setDrawer(null);
      setTabSheet(null);
      setMoreOpen(false);
    };
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  /**
   * 좁은 화면: 화면 키보드가 올라와 있으면 하단 바를 숨긴다(.shell.kb-up). 보이는 높이를 지금까지 본 가장 큰 높이와 견준다 —
   * 안드로이드는 키보드가 창 높이(innerHeight)까지 줄인다. 확대(핀치)는 높이에 scale 을 곱해 키보드로 보지 않는다.
   * 키보드가 올라온 채 회전하는 경우는 bottomBarState.keyboardState 가 맡는다
   */
  const [kbUp, setKbUp] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let kb: KeyboardState | null = null;
    const editing = () => {
      const a = document.activeElement;
      return a instanceof HTMLElement && (a.matches("input, textarea, select") || a.isContentEditable);
    };
    const check = () => {
      const height = vv.height * vv.scale;
      kb = keyboardState(kb, { width: window.innerWidth, height, editing: editing() });
      setKbUp(kb.up);
    };
    // focusout 동안에는 activeElement 가 아직 정해지지 않았다 — 다음 틱에 본다
    const later = () => setTimeout(check, 0);
    check();
    vv.addEventListener("resize", check);
    document.addEventListener("focusin", later);
    document.addEventListener("focusout", later);
    return () => {
      vv.removeEventListener("resize", check);
      document.removeEventListener("focusin", later);
      document.removeEventListener("focusout", later);
    };
  }, []);
  /** 창 폭: 오른쪽 패널을 붙일 자리가 있는지(rightPanelFloats) */
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  /** 가운데(main.center) 크기: 칸 경계를 끌 때 비율을 px 로 바꿔 칸마다 최소 크기를 지킨다 */
  const centerRef = useRef<HTMLElement>(null);
  const [centerSize, setCenterSize] = useState({ w: 0, h: 0 });
  const isNarrowRef = useRef(isNarrow);
  isNarrowRef.current = isNarrow;
  useEffect(() => {
    const el = centerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setCenterSize((c) => (c.w === el.clientWidth && c.h === el.clientHeight ? c : { w: el.clientWidth, h: el.clientHeight }));
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  /** 접힌 상태가 바뀔 때 올린다(미리보기·개요를 다시 맞춘다) */
  const [foldVersion, setFoldVersion] = useState(0);
  const [commits, setCommits] = useState<CommitInfo[]>([]);
  /** 칸(id)마다 보고 있는 과거 판 */
  const [revisions, setRevisions] = useState<Record<string, RevisionView | null>>({});
  const revisionsRef = useRef(revisions);
  revisionsRef.current = revisions;
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<(SearchHit & { score?: number })[] | null>(null);
  /** 지난 검색이 연결이 없어 실패했다(서버 모드) */
  const [searchOffline, setSearchOffline] = useState(false);
  /** 검색 패널의 폴더·태그 필터(앱이 떠 있는 동안만) */
  const [searchFilter, setSearchFilter] = useState<SearchFilter>(NO_FILTER);
  /** 필터에 고를 수 있는 태그(지금 범위, 폴더를 골랐으면 그 안) */
  const [filterTags, setFilterTags] = useState<{ tag: string; count: number }[]>([]);
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([]);
  const [refs, setRefs] = useState<SourcesInfo | null>(null);
  /** 변경 검토 창. at: 먼저 보일 제안 */
  const [reviewOpen, setReviewOpen] = useState<{ at: string | null } | null>(null);
  /** 충돌을 비교하는 창을 연 노트 */
  const [comparing, setComparing] = useState<string | null>(null);
  const [lintOpen, setLintOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  /** 사람을 기다리는 제안(최신 먼저) */
  const [proposals, setProposals] = useState<ProposalSummary[]>([]);
  const pendingCount = proposals.length;
  /** 공유 창을 연 노트 */
  const [shareFor, setShareFor] = useState<string | null>(takeShareNote);
  const { on: sharing, old: shareOld } = useShares();
  const [graphOpen, setGraphOpen] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [outboxCount, setOutboxCount] = useState(0);
  /** 좁은 화면: 왼쪽·오른쪽 서랍 */
  const [drawer, setDrawer] = useState<"left" | "right" | null>(null);
  // 뒤로가기(터치)로 서랍 닫기. 왼쪽 보기를 바꾸거나 서랍을 갈아도 같은 등록이다
  const drawerOpen = drawer !== null;
  useEffect(() => (drawerOpen ? pushOverlay(() => setDrawer(null)) : undefined), [drawerOpen]);
  const [semanticOn, setSemanticOn] = useState(false);
  const [searchMode, setSearchMode] = useState<"text" | "semantic">("text");
  /** 볼트 내용이 바뀔 때마다 올려 태그·백링크·위젯을 다시 불러온다. */
  const [vaultVersion, setVaultVersion] = useState(0);
  /** 칸(id)마다 에디터·칸 동작. 명령·패널은 활성 칸의 것을 쓴다. 칸이 닫혀도 지우지 않는다 — 다시 생긴 같은 id 의 칸이 그린 뒤 다시 채운다 */
  const paneRefs = useRef(
    new Map<string, { handle: MutableRefObject<EditorHandle | null>; api: MutableRefObject<PaneHandle | null>; el: MutableRefObject<HTMLElement | null> }>(),
  );
  /** 칸마다의 제목 확정(titleEdit.ts) */
  const titleHandles = () => [...paneRefs.current.values()].map((r) => r.api.current);

  /** 칸 요소(el)는 보이는 에디터가 없는 칸(미리보기·과거 판 보기)으로 포커스를 옮길 때 쓴다 */
  const refsOf = (id: string) => {
    let r = paneRefs.current.get(id);
    if (!r) {
      r = { handle: { current: null }, api: { current: null }, el: { current: null } };
      paneRefs.current.set(id, r);
    }
    return r;
  };
  /** 활성 칸의 에디터 */
  const editorHandle = {
    get current() {
      return paneRefs.current.get(curLayout().focused)?.handle.current ?? null;
    },
  };
  const treeRef = useRef<TreeHandle>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [ingestOpen, setIngestOpen] = useState(false);
  const [settings, setSettings] = useState<SettingsSection | null>(settingsFromLocation);
  const newVersion = useAvailableUpdate();
  const [keysOpen, setKeysOpen] = useState(false);
  const [fileView, setFileView] = useState<string | null>(null);
  /** 「파일」 패널에서 찾아갈 첨부(이미지 메뉴의 「파일 목록에서 보기」) */
  const [revealFile, setRevealFile] = useState<{ path: string } | null>(null);
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  const [docMenu, setDocMenu] = useState<{ x: number; y: number; alignEnd?: boolean; held: MenuHeld } | null>(null);
  /** 탭 오른쪽 클릭 메뉴 */
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; pane: string; path: string } | null>(null);
  /** 탭을 끄는 동안: 끌기 시작한 칸과 탭. 칸마다 놓을 자리를 덮는다 */
  const [tabDrag, setTabDrag] = useState<{ pane: string; path: string } | null>(null);
  /** 끌고 있는 탭이 올라간 칸과 놓을 자리 */
  const [dropAt, setDropAt] = useState<{ pane: string; zone: DropZone } | null>(null);
  const [wsMenu, setWsMenu] = useState<{ x: number; y: number; spot: string } | null>(null);
  /** 사이드바를 접었을 때 첫 줄 왼쪽 칸이 맨 위 왼쪽 탭 줄 위에 걸친 폭(DockTitle) */
  const [titleOver, setTitleOver] = useState(0);
  /** 칸(id)마다 커서 줄·칸 */
  const [cursors, setCursors] = useState<Record<string, { line: number; col: number }>>({});
  /** 제목 칸에 커서를 둘 문서(새 문서·F2). 문서가 열린 뒤 에디터보다 늦게 잡는다 */
  const [titleFocus, setTitleFocus] = useState<{ path: string; n: number } | null>(null);
  const focusTitle = (path: string) => setTitleFocus({ path, n: Date.now() });
  const [now, setNow] = useState(Date.now());
  const closedTabs = useRef<string[]>([]);
  /**
   * 이 창에서 「새 노트」(createDoc)로 만든 노트. 사람이 손대지 않고 닫으면 지운다(discardIfBlank).
   * 데일리·템플릿·원래 있던 노트는 들지 않는다. 언제 빠지는지는 emptyNote.ts 의 CreatedNotes
   */
  const createdRef = useRef(new CreatedNotes());
  /** afterMove 의 최신 판(먼저 정의되는 다시 읽기가 부른다) */
  const afterMoveRef = useRef<(from: string, to: string, content: string | null, hash: string | null) => Promise<void>>(async () => undefined);
  /** discardIfBlank 의 최신 판(먼저 정의되는 open 이 부른다) */
  const discardRef = useRef<(path: string) => Promise<void>>(async () => undefined);
  const [recent, setRecent] = useStored<string[]>("keyring:recent", [], isStringArray);
  /** 고정한 노드(이 기기, pins.ts) */
  const pins = usePins();
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  /** 열어 본 문서 기록(뒤로·앞으로) */
  const nav = useRef<{ list: string[]; i: number }>({ list: [], i: -1 });
  const [palette, setPalette] = useState<
    "files" | "commands" | "templates" | "new-from-template" | "move" | "daily" | "daily-ws" | "search-folder" | "widgets" | null
  >(null);
  const [moveTarget, setMoveTarget] = useState<{ held: Held; kind: "node" | "file" } | null>(null);
  const shared = useVaultSettings();
  const [propStats, setPropStats] = useState<PropertyStat[]>([]);
  const [pendingAnchor, setPendingAnchor] = useState<PendingAnchor | null>(null);
  // 앱 안 PDF 보기(주석 달기)
  const [pdfView, setPdfView] = useState<{ path: string; page?: number } | null>(null);
  /** 브라우저 로컬 볼트의 첨부(blob URL)가 준비되면 올려 미리보기를 다시 그린다 */
  const [assetVersion, setAssetVersion] = useState(0);
  const syncStatus = useSyncStatus(localContext);
  const approvalCode = useApprovalCode(localContext?.shares?.approval ?? null);
  const shareServer = local && canOpenShare() ? syncStatus?.settings?.server : undefined;
  /** 데스크톱 앱에서 이 서버로 공유할 수 있다 */
  const appShare = local && sharing && !!syncStatus?.settings && !!localContext?.shares;
  /** 서버의 공유 창을 브라우저로 연다: 브라우저의 로컬 모드, 앱의 공유를 모르는 옛 서버 */
  const shareByBrowser = !!shareServer && (!localContext?.shares || shareOld);
  /** 공유 창을 연다. 공유할 수 없는 화면이면 null */
  const shareNote: ((path: string) => void) | null =
    appShare || (!local && sharing)
      ? (path) => void flushRef.current([path]).finally(() => setShareFor(path))
      : shareByBrowser
        ? (path) => void shareInBrowser(shareServer, path)
        : null;
  const canShare = (d: { virtual?: boolean; generated?: boolean }) => !d.virtual && !d.generated && online;

  // ── 워크스페이스: 볼트 루트 노드. 트리·빠른 열기·검색·태그·그래프·홈을 지금 워크스페이스로 좁힌다
  const wsNames = useMemo(() => orderWorkspaces(shared, workspacesOf(tree)), [shared, tree]);
  /**
   * 워크스페이스마다 칸 배치(나눈 트리·칸마다 탭·보고 있는 문서·보기 모드·비율, 이 기기). 처음에는 옛 좌우 두 칸
   * 배치(keyring:panes, 두 칸 비율은 prefs.splitRatio)를, 그것도 없으면 더 옛 탭 목록(keyring:tabs)과 마지막 문서
   * (keyring:last-doc)를 옮겨 온다 — 모양이 달라 같은 키를 덮어쓰면 예전 판으로 돌아갈 때 깨진다.
   */
  const [layoutByScope, setLayoutByScope] = useStored<Record<string, Layout>>(
    "keyring:pane-tree",
    () => {
      try {
        return (
          migrateLegacyPanes(localStorage.getItem("keyring:panes"), prefs.splitRatio) ??
          migrateLayouts(localStorage.getItem("keyring:tabs"), localStorage.getItem("keyring:last-doc"), narrow() ? "preview" : "edit")
        );
      } catch {
        return {};
      }
    },
    isRecordOf(isLayout),
    SOLO,
  );
  const scopeRef = useRef({ allWs: true, ws: "", scopeKey: scopeKeyOf(true, "") });
  /** 주소로 들어온 노트의 워크스페이스. 새 창(solo)은 트리를 받은 뒤에 연다 */
  const [bootWs] = useState(() => (SOLO ? "" : workspaceOf(pathFromLocation() ?? "")) ?? "");
  const ws = currentWorkspace(treeLoaded ? wsNames : null, prefs.workspace, scopeRef.current.ws, (w) => holdsWorkspace(layoutByScope[w], docs), bootWs);
  const allWs = prefs.allWorkspaces || !ws;
  const scope = allWs ? "" : ws;
  const scopeKey = scopeKeyOf(allWs, ws);
  scopeRef.current = { allWs, ws, scopeKey };
  const inScope = (p: string) => !scope || inWorkspace(p, scope);
  useEffect(() => {
    // 새 창(solo)은 배치를 기억하지 않으므로 옮긴 결과도 남기지 않는다 — 여기서 지우면 원래 창의 옛 배치를 잃는다
    if (SOLO) return;
    try {
      const old = ["keyring:panes", "keyring:tabs", "keyring:last-doc"];
      if (keepCopy(localStorage, old)) for (const k of old) localStorage.removeItem(k);
      rememberVersion(localStorage, APP_VERSION);
    } catch {
      /* 저장소를 못 쓰는 환경 */
    }
  }, []);
  /** 늘 최신 배치(docsRef 와 같은 이유) */
  const layoutsRef = useRef(layoutByScope);
  // 워크스페이스 루트 노트를 열 수 있던 때 기억한 탭은 닫는다(workspaceNote.ts)
  useEffect(() => {
    setAllLayouts((l) => removePaths(l, isWorkspaceNote));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setLayouts = (fn: (m: Record<string, Layout>) => Record<string, Layout>) => {
    const next = fn(layoutsRef.current);
    if (next === layoutsRef.current) return;
    layoutsRef.current = next;
    setLayoutByScope(next);
  };
  const setLayoutFor = (key: string, fn: (l: Layout) => Layout) =>
    setLayouts((m) => {
      const cur = m[key] ?? NO_PANES;
      const next = fn(cur);
      if (next === cur) return m;
      const out = { ...m, [key]: next };
      if (!next.root) delete out[key];
      return out;
    });
  /** 모든 워크스페이스의 배치를 같은 규칙으로 고친다(이동·삭제는 범위를 가리지 않는다) */
  const setAllLayouts = (fn: (l: Layout) => Layout) =>
    setLayouts((m) => {
      let changed = false;
      const out: Record<string, Layout> = {};
      for (const [k, l] of Object.entries(m)) {
        const next = fn(l);
        if (next !== l) changed = true;
        if (next.root) out[k] = next;
      }
      return changed ? out : m;
    });
  const setLayout = (fn: (l: Layout) => Layout) => setLayoutFor(scopeRef.current.scopeKey, fn);
  const curLayout = () => layoutsRef.current[scopeRef.current.scopeKey] ?? NO_PANES;
  const layout = layoutByScope[scopeKey] ?? NO_PANES;
  /** 지금 배치의 칸들(읽는 순서) */
  const panes = useMemo(() => panesOf(layout), [layout]);
  const focusedPane = panes.find((p) => p.id === layout.focused);
  const focusMode = useFocusMode(!!focusedPane?.active);
  /** 지금 배치의 모든 칸의 탭 */
  const allTabs = panes.flatMap((p) => p.tabs);
  /** 활성 칸의 문서(오른쪽 패널·상태 표시줄·명령의 대상) */
  const entry = focusedPane?.active ? docs[focusedPane.active] : undefined;
  const doc: OpenDoc | null = entry?.doc ?? null;
  const saveState = entry?.save ?? IDLE;
  const conflict = entry?.conflict ?? null;
  /** 지금 활성 칸의 문서(늘 최신 저장소·배치에서 읽는다) */
  const docRef = useMemo(
    () => ({
      get current(): OpenDoc | null {
        const l = layoutsRef.current[scopeRef.current.scopeKey] ?? NO_PANES;
        const p = paneOf(l, l.focused)?.active;
        return p ? (docsRef.current[p]?.doc ?? null) : null;
      },
    }),
    [],
  );
  const revisionOf = (pane: string): RevisionView | null => {
    const r = revisions[pane];
    return r && r.path === paneOf(layout, pane)?.active ? r : null;
  };
  const revision = revisionOf(layout.focused);
  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const setPaneRevision = (pane: string, r: RevisionView | null) => setRevisions((rs) => (rs[pane] === r ? rs : { ...rs, [pane]: r }));
  const setRevision = (r: RevisionView | null) => setPaneRevision(curLayout().focused, r);
  /** 칸에 새로 만들 때의 보기 모드: 마지막으로 쓴 것(처음에는 좁은 화면이면 미리보기) */
  const lastMode = useRef<ViewMode>(narrow() ? "preview" : "edit");
  if (focusedPane) lastMode.current = focusedPane.mode;
  const mode: ViewMode = focusedPane?.mode ?? lastMode.current;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const setFocusedMode = (m: ViewMode | ((m: ViewMode) => ViewMode)) =>
    setLayout((l) => {
      const cur = paneOf(l, l.focused)?.mode ?? lastMode.current;
      return setPaneMode(l, l.focused, typeof m === "function" ? m(cur) : m);
    });

  const uiLang = officialLangOf(lang);
  const daily = useMemo(() => dailyLookup(shared, () => wsNames, uiLang), [shared, wsNames, uiLang]);
  const live = prefs.live;
  const rightTab = prefs.rightTab;
  const rightOpen = prefs.rightOpen;
  const propsShown = ((rightOpen && !isNarrow) || drawer === "right") && rightTab === "props";

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!propsShown) return;
    api
      .properties()
      .then(setPropStats)
      .catch(() => undefined);
  }, [propsShown, vaultVersion]);

  const resolver = useMemo(() => new LinkResolver(tree, daily), [tree, daily]);

  // 다른 곳(다른 기기·탭·에이전트)에서 지워지거나 옮겨진 노트의 탭은 트리를 받은 뒤 정리한다(빈 노드의 탭은 폴더가 있으면 남긴다)
  useEffect(() => {
    if (!tree.length) return;
    const files = new Set(resolver.paths);
    const dirs = new Set(
      resolver.paths.flatMap((p) =>
        p
          .split("/")
          .slice(0, -1)
          .map((_, i, a) => a.slice(0, i + 1).join("/")),
      ),
    );
    // 지금 보고 있는 노트·저장 안 한 탭(오프라인에서 만든 것 포함)·다른 곳에서 지워졌다고 알리는 중인 탭은 남긴다
    const shown = new Set(panesOf(curLayout()).map((p) => p.active));
    const keep = (p: string) =>
      shown.has(p) || conflictDrafts.waiting(p) || (!!docsRef.current[p] && (isDirty(docsRef.current[p]) || !!docsRef.current[p].conflict));
    const alive = (p: string) => files.has(p) || dirs.has(stripMd(p)) || keep(p);
    setAllLayouts((l) => removePaths(l, (p) => !alive(p)));
    readPositions().forget((p) => !alive(p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolver]);
  const resolverRef = useRef(resolver);
  resolverRef.current = resolver;

  /** 워크스페이스 첨부 폴더(트리에서 숨긴다) */
  const attachDirs = useMemo(() => new Set(wsNames.map((w) => attachmentDirFor(shared, w, uiLang))), [shared, wsNames, uiLang]);
  /** 노드 트리(공통 설정 파일·워크스페이스 첨부 폴더는 빼고) */
  const nodeTree = useMemo(
    () => buildNodeTree(tree, { hidden: (p, type) => isVaultSettingsPath(p) || (type === "dir" && attachDirs.has(p)) }),
    [tree, attachDirs],
  );
  // 잠긴 노트(noteLock.ts). 화면이 아는 잠금은 트리 하나뿐이다 — 잠금이 바뀐 것을 알면 트리를 다시 받는다
  const locks = useMemo(() => locksOf(tree), [tree]);
  const lockOf = locks.by;
  const lockOfRef = useRef(lockOf);
  lockOfRef.current = lockOf;
  const docLock = doc ? lockOf(doc.path) : null;
  /** rank 를 적을 수 없는 노트(자동 생성 노트, 잠긴 것) */
  const treeReadOnly = useCallback((p: string) => isGeneratedNote(p) || locks.by(p) !== null, [locks]);
  // 모든 워크스페이스 보기의 루트는 전환 메뉴와 같은 순서(설정의 워크스페이스 순서, 나머지는 이름순)
  const viewNodes = useMemo(() => (allWs ? orderRootNodes(nodeTree, wsNames) : (findNode(nodeTree, ws)?.children ?? [])), [nodeTree, allWs, ws, wsNames]);
  const wsNode = (name: string) => findNode(nodeTree, name);

  const linkCandidates = useMemo<LinkCandidate[]>(() => {
    const paths = resolver.paths.filter((p) => !isVaultSettingsPath(p) && !isWorkspaceNote(p));
    const nameCount = new Map<string, number>();
    for (const p of paths) {
      const n = p.split("/").pop()!.replace(/\.md$/i, "").toLowerCase();
      nameCount.set(n, (nameCount.get(n) ?? 0) + 1);
    }
    return paths.map((p) => {
      const isMd = /\.md$/i.test(p);
      const name = p.split("/").pop()!;
      const base = isMd ? name.replace(/\.md$/i, "") : name;
      // 같은 이름이 여러 개면 경로로 구분한다
      const label = (nameCount.get(base.toLowerCase()) ?? 0) > 1 ? (isMd ? p.replace(/\.md$/i, "") : p) : base;
      return { label, detail: p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : undefined, attachment: !isMd };
    });
  }, [resolver]);
  const dirty = doc !== null && doc.draft !== doc.saved;

  // 지금 문서의 속성: 개수(오른쪽 패널 탭)와 아이콘. 저장 전 초안 기준
  const { propCount, icon: docIcon } = useMemo(() => docMeta(doc?.draft ?? ""), [doc?.draft]);

  /** 노드 아이콘(트리에서 받은 노트의 icon, 지금 문서는 초안의 icon) */
  const iconMap = useMemo(() => {
    const m = new Map<string, string>();
    const walk = (ns: TreeNode[]) => {
      for (const n of ns) {
        if (n.type === "dir") walk(n.children ?? []);
        else if (n.icon) m.set(n.path, n.icon);
      }
    };
    walk(tree);
    return m;
  }, [tree]);
  /** 문서(노드 노트) 경로 → 아이콘 */
  const iconOf = (path: string): string | null => {
    if (!prefs.showIcons) return null;
    if (doc && path === doc.path) return docIcon;
    return iconMap.get(path) ?? null;
  };
  const [iconPick, setIconPick] = useState<{ x: number; y: number; held: MenuHeld } | null>(null);

  /** 문서 이름 보이기: 데일리 노트는 날짜를 흐리게·제목을 진하게. 설정이 켜져 있으면 날짜는 읽기 좋은 날짜(툴팁에 원래 날짜) */
  const docLabel = (path: string, opts: { plain?: boolean } = {}): ReactNode => {
    if (!/\.md$/i.test(path)) return path.split("/").pop();
    const d = dailyOfPath(path, daily);
    if (!d) return stemOf(path);
    const l = dailyLabel(d, { friendly: prefs.dailyFriendly, plain: opts.plain, lang });
    const tip = l.tip ? tipProps({ label: l.tip }) : {};
    if (!l.title) return l.tip ? <span {...tip}>{l.date}</span> : l.date;
    return (
      <>
        <span className="daily-date" {...tip}>
          {l.date}
        </span>
        {l.sep}
        <span className="daily-title">{l.title}</span>
      </>
    );
  };

  const [askTree] = useState(newestAnswer);
  const refreshTree = useCallback(() => {
    const usable = askTree();
    return api
      .tree()
      .then((tr) => {
        // 먼저 물은 답이 늦게 오면 옛 잠금이 다시 보인다
        if (!usable()) return;
        setTree(tr);
        setTreeLoaded(true);
      })
      .catch(toastError);
  }, [askTree]);

  const vaultChanged = useCallback(() => {
    invalidateWidgets();
    invalidateEmbeds();
    setVaultVersion((v) => v + 1);
    // 공통 설정 파일이 바뀌었을 수 있다(다른 탭·동기화·직접 고침)
    void reloadVaultSettings();
    // 위키 index·log를 열어 두었다면 서버가 새로 만든 내용으로 바꾼다.
    const cur = docRef.current;
    if (cur?.generated) setTimeout(() => void noteRefresh.current.refresh([cur.path]), 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 자동 저장 뒤에는 잠시 모아서 알린다(위젯·백링크를 몇 초마다 다시 읽지 않게) */
  const lazyChanged = useRef<ReturnType<typeof setTimeout> | null>(null);
  const vaultChangedSoon = useCallback(() => {
    if (lazyChanged.current) clearTimeout(lazyChanged.current);
    lazyChanged.current = setTimeout(() => {
      lazyChanged.current = null;
      vaultChanged();
    }, 4000);
  }, [vaultChanged]);

  useEffect(() => {
    api
      .tags(scope || undefined)
      .then(setTags)
      .catch(() => undefined);
  }, [vaultVersion, scope]);

  // 검토 대기 수와 공유한 노트: 볼트가 바뀔 때와 1분마다
  useEffect(() => {
    if (local) return;
    const refresh = () => {
      void review.list("pending").then(
        (l) => l && setProposals(l),
        () => undefined,
      );
      // 다른 창에서 공유하거나 중지한 것, 만료와 복원으로 닫힌 것을 따라간다
      void loadShares().catch(() => undefined);
    };
    refresh();
    const timer = setInterval(refresh, 60_000);
    return () => clearInterval(timer);
  }, [vaultVersion]);

  // 앱: 연결한 서버의 공유. 동기화할 때마다 다시 본다
  const appServer = localContext?.shares ? syncStatus?.settings?.server : undefined;
  useEffect(() => {
    if (!local || !appServer) return forgetShares();
    const refresh = () => void loadShares().catch(() => undefined);
    refresh();
    const timer = setInterval(refresh, 60_000);
    return () => clearInterval(timer);
  }, [appServer, syncStatus?.lastSync]);

  useEffect(() => {
    if (!doc?.path || doc.virtual) return setRefs(null);
    api
      .sources(doc.path)
      .then((r) => setRefs(withoutWorkspaceBacklinks(r)))
      .catch(() => setRefs(null));
  }, [doc?.path, doc?.virtual, vaultVersion]);

  useEffect(() => {
    api
      .semanticStatus()
      .then((s) => setSemanticOn(s.enabled))
      .catch(() => undefined);
  }, []);

  // 소유자 화면이 처음 열릴 때 공통 설정 파일이 없으면 만든다(볼트 언어 = 지금 화면 언어)
  useEffect(() => {
    void ensureVaultSettings();
  }, []);

  // 고른 화면 언어의 언어팩이 이 기기에 없으면 알린다
  useEffect(() => {
    const id = missingPack();
    if (id) toast(t("lang.missingPack", { id }), { kind: "warn", duration: 8000 });
  }, [lang]);

  useEffect(() => {
    const q = query.trim();
    // 필터는 글 검색에만 쓴다(의미 검색 칸에서는 필터 줄이 숨는다)
    const filter = searchMode === "text" ? searchFilter : NO_FILTER;
    if (!hasSearchTerms(q, filter)) return setHits(null);
    const semantic = searchMode === "semantic" && !q.startsWith("#");
    const timer = setTimeout(
      () => {
        (semantic
          ? api
              .semantic(q, scope || undefined)
              .then((hs) =>
                hs.map((h) => ({ path: h.path, title: h.title, line: 1, snippet: (h.heading ? `${h.heading} · ` : "") + h.snippet, score: h.score })),
              )
          : api.search(q, { folder: filter.folder || scope || undefined, tags: filter.tags, lines: SEARCH_LINES_FETCH })
        )
          .then((hs) => {
            setSearchOffline(false);
            setHits(hs.filter((h) => !isWorkspaceNote(h.path)));
          })
          .catch((e) => {
            setHits([]);
            // 서버 모드에서 연결이 없으면 「결과 없음」이 아니라 검색할 수 없다고 말한다(결과 칸이 말하니 알림은 띄우지 않는다)
            const off = searchFailedOffline(appMode.local, e);
            setSearchOffline(off);
            if (!off) toastError(e);
          });
      },
      semantic ? 400 : 200,
    );
    return () => clearTimeout(timer);
  }, [query, vaultVersion, searchMode, scope, searchFilter]);

  // 워크스페이스를 바꿔 고른 폴더가 범위 밖이 되면 폴더 필터만 걷는다(태그는 칩으로 보이니 둔다)
  useEffect(() => {
    if (searchFilter.folder && !folderInScope(searchFilter.folder, scope)) setSearchFilter((f) => ({ ...f, folder: "" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  // 필터의 태그 목록: 검색 패널이 보일 때만 부른다
  const searchPanelShown = prefs.leftOpen && prefs.leftView === "search" && searchMode === "text";
  useEffect(() => {
    if (!searchPanelShown) return;
    api
      .tags(searchFilter.folder || scope || undefined)
      .then(setFilterTags)
      .catch(() => setFilterTags([]));
  }, [searchPanelShown, searchFilter.folder, scope, vaultVersion]);

  const remember = (path: string) => {
    setRecent((r) => [path, ...r.filter((p) => p !== path)].slice(0, 30));
    markViewed(path);
  };

  /** 이 창이 아는 옮김. 경로를 쥐고 기다렸으면 쓰기 전에 이것으로 지금 자리를 본다(heldNode.ts) */
  const [trail] = useState(() => new MoveTrail());
  const hold = (node: string): Held =>
    holdNode(node, {
      trail,
      docs: () => docsRef.current,
      states: (paths) => api.fileStates(paths),
      refresh: (paths) => noteRefresh.current.refresh(paths),
      exists: (n) => nodeExists(n, resolverRef.current.paths),
      moved: (from, to) => afterMoveRef.current(from, to, null, null),
    });
  /** 남이 바꾼 것을 듣는 이들(heldNode.ts 의 holdFiles) */
  const [othersHeard] = useState(() => new Set<(paths: string[] | null) => void>());
  const onOthersChange = (heard: (paths: string[] | null) => void) => {
    othersHeard.add(heard);
    return () => void othersHeard.delete(heard);
  };
  const [toldHashes] = useState(() => new Map<string, string>());
  const holdPaths = (paths: string[], within: (p: string) => boolean): HeldFiles =>
    holdFiles(paths, { trail, docs: () => docsRef.current, states: (p) => api.fileStates(p), onOwnWrite, onOthersChange, told: toldHashes, within });
  /** 메뉴는 한 번에 하나만 뜬다. 고르지 않고 닫은 메뉴가 쥔 것은 다음 메뉴가 놓는다 */
  const menuFile = useRef<HeldFiles | null>(null);
  const holdMenu = (node: string): MenuHeld => {
    menuFile.current?.release();
    // 앱 밖에서 만든 노트는 확장자가 대문자일 수 있다(`글.MD`)
    const path = findNode(nodeTree, node)?.note ?? `${node}.md`;
    const file = (menuFile.current = holdPaths([path], () => false));
    const open = docsRef.current[path]?.doc;
    return { ...hold(node), note: { path, file, key: open ? docKeyOf(open) : null } };
  };
  /** 쥐고 있던 노드의 지금 자리. 없어졌거나 다른 노트가 됐거나 그사이 잠겼으면 알리고 null. locked: 잠긴 노드에도 하는 일 */
  const still = async (held: Held, o: { locked?: boolean } = {}): Promise<string | null> => stillHere(held, await held.now(), o);
  const stillHere = (held: Held, node: string | null, o: { locked?: boolean } = {}): string | null => {
    if (held.lock() !== null && !o.locked) {
      toast(t("error.locked", { path: `${node ?? held.at()}.md` }), { kind: "error" });
      return null;
    }
    if (node === null) toast(t("node.changedRetry"), { kind: "error" });
    return node;
  };

  /**
   * 문서를 읽는다(저장소에는 넣지 않는다). 노트 없는 노드면 빈 노드로. 못 읽으면 알리고 null.
   * 읽기 전이나 읽는 사이에 옮겨졌으면 탭을 새 자리로 돌리고 그 자리의 노트를 준다
   */
  const fetchDoc = useCallback(async (path: string, tries = READ_TRIES): Promise<NewDoc | null> => {
    const follow = trail.follow();
    const again = (p: string) => {
      if (tries > 1) return fetchDoc(p, tries - 1);
      toast(t("doc.changedRetry"), { kind: "error" });
      return null;
    };
    try {
      const d = await api.read(path);
      if (follow(path) !== path) return again(follow(path));
      return {
        path,
        saved: d.content,
        hash: d.hash,
        draft: d.content,
        generated: d.generated === true,
        cachedOffline: d.cachedOffline === true,
        unsent: d.pending,
      };
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        const state = follow(path) === path ? await stateOf(path) : undefined;
        if (state?.movedTo && follow(path) === path) {
          conflictDrafts.move(path, state.movedTo);
          await afterMoveRef.current(path, state.movedTo, null, null);
          void refreshTree();
        }
        if (follow(path) !== path) return again(follow(path));
        // 읽은 뒤에 다른 노트가 이 자리에 왔다. 빈 노드로 열면 있는 노트가 없는 것으로 보인다
        if (state?.hash) return again(path);
        // 충돌한 채로 새로 고쳤는데 그사이 지워졌다. 남겨 둔 내 글로 연다
        const kept = conflictDrafts.takeMissing(path);
        if (kept) return { path, ...kept, generated: false };
      }
      // 노트 없는 노드(A/만 있음): 빈 노드로 연다. 내용을 쓰면 그때 A.md를 만든다
      if (e instanceof ApiError && e.status === 404 && /\.md$/i.test(path) && nodeExists(stripMd(path), resolverRef.current.paths)) {
        return { path, saved: "", hash: "", draft: "", generated: false, virtual: true };
      }
      toastError(e);
      return null;
    }
  }, []);

  /** 그 문서의 과거 판 보기를 모두 닫는다 */
  const closeRevisions = (path: string) =>
    setRevisions((rs) => (Object.values(rs).some((r) => r?.path === path) ? Object.fromEntries(Object.entries(rs).filter(([, r]) => r?.path !== path)) : rs));
  /**
   * 문서를 (다시) 읽어 저장소에 넣는다. 그 문서를 보는 칸의 에디터를 새로 만들고 과거 판 보기를 닫는다.
   * 서버가 받지 않은 글은 남긴다(openDocs.ts 의 reloadDoc). 초안을 버리기로 했으면 noteSync.ts 의 takeServer 를 쓴다.
   * 연 것으로 적지 않는다: 새로 고친 뒤 칸마다 되살린 노트가 한꺼번에 최근에 연 노트가 된다. 사람이 연 것이면 부르는 쪽이 적는다
   */
  const loadingRef = useRef(new Set<string>());
  const load = useCallback(async (path: string): Promise<boolean> => {
    loadingRef.current.add(path);
    const before = docsRef.current[path]?.doc.hash;
    const d = await fetchDoc(path).finally(() => loadingRef.current.delete(path));
    if (!d) return false;
    // 읽는 사이 옮겨졌다. 이미 열린 글은 옮길 때 맞췄다
    if (d.path !== path && docsRef.current[d.path]) return true;
    // 읽는 사이 저장했거나 새 내용을 받았으면 읽은 것이 옛글일 수 있다
    const stale = before !== undefined && docsRef.current[path] && docsRef.current[path].doc.hash !== before;
    // 판이 바뀐 뒤 옛 편집기를 치우기 전에 친 글은 갈 곳이 없다 — 저장소와 화면을 한 번에 바꾼다
    if (!stale) flushSync(() => updateDocs((s) => reloadDoc(s, d)));
    if (stale || d.cachedOffline) void noteRefresh.current.refresh([path]);
    closeRevisions(d.path);
    return true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** 문서 하나의 변경을 저장소에 반영한다(그 문서를 연 모든 칸이 따라간다) */
  const patchDoc = (path: string, patch: (d: OpenDoc) => OpenDoc) => updateDocs((s) => patchStoreDoc(s, path, patch));

  /** 어느 칸이든 그 문서를 과거 판으로 보는 중인가(그동안은 저장하지 않는다) */
  const viewingRevision = (path: string) => panesOf(curLayout()).some((p) => p.active === path && revisionsRef.current[p.id]?.path === path);

  /** 그 문서를 지금 판으로 열어 둔 에디터들 */
  const editorsOf = (path: string): EditorHandle[] => {
    const d = docsRef.current[path]?.doc;
    if (!d) return [];
    return [...paneRefs.current.values()].flatMap((r) => (r.handle.current?.docKey === docKeyOf(d) ? [r.handle.current] : []));
  };
  // ── 저장·대기열·병합·다른 곳의 변경 반영(noteSync.ts). 판단은 거기에, 여기는 화면에 닿는 손만 둔다
  const noteSyncEnv: NoteSyncEnv = {
    local,
    docs: () => docsRef.current,
    update: updateDocs,
    editors: editorsOf,
    remapPosition,
    viewingRevision,
    busy: (p) =>
      loadingRef.current.has(p) ||
      // 속성 입력은 확정하기 전까지 이 칸 안에만 있다
      (docRef.current?.path === p && !!document.activeElement?.closest(".properties")),
    renaming: (p) => titlePendingIn(titleHandles(), p),
    open: () => [...new Set([...Object.keys(docsRef.current), ...panesOf(curLayout()).flatMap((p) => p.tabs)])].filter((p) => /\.md$/i.test(p)),
    api,
    outbox: offline,
    lockOf,
    locksChanged: () => void refreshTree(),
    copyPath: (p, queued, at) => {
      const text = vaultText(vaultLang());
      if (queued) return offlineCopyPath(p, text.offlineConflictCopy, at ? new Date(at) : undefined);
      // 잠긴 노드 안에는 새 노트를 둘 수 없어 잠근 노드 옆에 둔다
      const lock = lockOf(p);
      return conflictCopyPath((lock && copyBeside(p, lock)) || p, text.conflictCopy, () => false);
    },
    errorText,
    missing: (p, movedTo) => {
      // 탭이 있으면 배너가 알린다. 탭 없이 저장 안 한 글만 남은 노트는 트리에서도 사라져 다시 열 길이 없다
      if (openAnywhere(p, Object.values(layoutsRef.current))) return;
      const message = movedTo ? t("doc.movedUnsaved", { path: stripMd(movedTo) }) : t("doc.deletedElsewhere");
      const follow = trail.follow();
      toast(`${stemOf(p)}: ${message}`, {
        kind: "warn",
        duration: 0,
        action: { label: t("common.open"), run: () => void openRef.current(follow(p), { newTab: true }) },
      });
    },
    // 앞 노트의 에디터에 친 글이 갈 곳을 잃지 않게 한 번에 바꾼다(load 와 같다)
    replace: (path, next) => flushSync(() => updateDocs((s) => replaceDoc(s, { path, draft: next.saved, generated: false, ...next }))),
    afterMove: (from, to, content, hash) => afterMoveRef.current(from, to, content, hash),
    saved: (before, content, auto) => {
      // 노트 없는 노드에 처음 쓰면 노트가 생겼다(트리 아이콘·노드 모양)
      // 아이콘·폴더로 쓰기·잠금이 바뀌었으면 트리를 다시 받는다. 탭·트리·위젯·검색 결과의 아이콘과 잠금 띠는 트리에서 오기 때문
      const [was, now] = [docMeta(before.saved), docMeta(content)];
      if (
        before.virtual ||
        now.icon !== was.icon ||
        now.fm?.[FOLDER_FIELD] !== was.fm?.[FOLDER_FIELD] ||
        noteLocked(before.path, content) !== noteLocked(before.path, before.saved)
      )
        void refreshTree();
      if (auto) vaultChangedSoon();
      else vaultChanged();
    },
    merged: () => {
      toast(t("save.merged"), { kind: "info" });
      vaultChanged();
      void refreshTree();
    },
    conflicted: () => toast(t("save.conflict"), { kind: "warn", duration: 8000 }),
    failed: (p, message, { auto, again, locked }) => {
      if (locked) {
        // 초안은 그대로 두고 트리를 다시 받아 띠(풀기·사본으로 저장)를 보인다
        // 트리가 잠금을 알기 전에 이미 풀렸을 수 있다 — 잠겨 있지 않으면 다시 저장해 본다
        autosaveArmed.current.delete(p);
        if (!auto || !again) toast(t("lock.saveRefused", { name: stemOf(p) }), { kind: "warn", duration: 8000 });
        return void refreshTree();
      }
      // 자동 저장이 잇달아 실패하면 처음 한 번만 알린다(상태 표시줄에는 계속 보인다)
      const follow = trail.follow();
      if (!auto || !again)
        toast(t("save.failed", { message }), { kind: "error", action: { label: t("common.retry"), run: () => void saveRef.current(follow(p)) } });
    },
    queueChanged: () =>
      void offline.pending().then(
        (p) => setOutboxCount(p.length),
        () => undefined,
      ),
  };
  const noteSyncEnvRef = useRef(noteSyncEnv);
  noteSyncEnvRef.current = noteSyncEnv;
  const [noteSync] = useState(() => new NoteSync(() => noteSyncEnvRef.current));
  const save = useCallback(
    (path?: string, opts: { auto?: boolean } = {}): Promise<boolean> => {
      const p = path ?? docRef.current?.path;
      return p ? noteSync.save(p, opts) : Promise.resolve(true);
    },
    [noteSync],
  );
  const saveRef = useRef(save);
  saveRef.current = save;

  // 열린 노트가 다른 곳에서 바뀌었을 때(noteRefresh.ts)
  const noteRefresh = useRef<NoteRefresh>(null as never);
  noteRefresh.current ??= new NoteRefresh(() => noteSync.refreshDeps());

  useEffect(() => {
    noteRefresh.current.start();
    if (local) return () => noteRefresh.current.stop();
    let lists: ReturnType<typeof setTimeout> | null = null;
    let last = 0;
    // 트리·목록은 모아서 한 번만. 쓰기가 이어져도 몇 초에 한 번이다
    const listsSoon = () => {
      lists ??= setTimeout(
        () => {
          lists = null;
          last = Date.now();
          vaultChanged();
          void refreshTree();
        },
        Math.max(0, last + LISTS_EVERY_MS - Date.now()),
      );
    };
    const unfollow = followVault(({ paths, notesOnly }) => {
      if (!notesOnly) for (const heard of othersHeard) heard(paths);
      // 열린 노트를 먼저: 옮긴 노트의 탭이 새 경로를 따라간 뒤에 트리를 받아야 사라진 탭으로 치우지 않는다
      void noteRefresh.current.refresh(paths).finally(() => notesOnly || listsSoon());
    }, isOwnRev);
    return () => {
      unfollow();
      noteRefresh.current.stop();
      if (lists) clearTimeout(lists);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultChanged, refreshTree]);
  /** 「저장」(Mod+S·명령·iframe 위젯 안 Mod+S): 지금 노트와 그림(데이터 파일)을 함께 */
  const saveWithDrawings = async () => {
    await saveRef.current();
    await flushDataFiles();
  };
  const saveWithDrawingsRef = useRef(saveWithDrawings);
  saveWithDrawingsRef.current = saveWithDrawings;
  /** 아래 openMarket 이 정의된 뒤 채운다 — 위젯 블록의 「설치」·「마켓에서 보기」 가 부른다 */
  const openMarketRef = useRef<(id?: string) => void>(() => {});
  useEffect(() => {
    const onSave = () => void saveWithDrawingsRef.current();
    const onOpenPath = (e: Event) => {
      const p = (e as CustomEvent<unknown>).detail;
      if (typeof p === "string") void openRef.current(p);
    };
    // 위젯(iframe 밖의 앱 코드)이 보내지만 detail 은 블록 글에서 온다 — 패키지 id 꼴일 때만
    const onOpenMarket = (e: Event) => {
      const id = (e as CustomEvent<unknown>).detail;
      if (typeof id === "string" && PACKAGE_ID_RE.test(id)) openMarketRef.current(id);
    };
    window.addEventListener("keyring:save", onSave);
    window.addEventListener(OPEN_PATH_EVENT, onOpenPath);
    window.addEventListener(OPEN_MARKET_EVENT, onOpenMarket);
    return () => {
      window.removeEventListener("keyring:save", onSave);
      window.removeEventListener(OPEN_PATH_EVENT, onOpenPath);
      window.removeEventListener(OPEN_MARKET_EVENT, onOpenMarket);
    };
  }, []);

  /**
   * 다른 일(이동·이름 바꾸기·워크스페이스 바꾸기) 전에 문서를 저장한다(기본은 저장 안 한 문서 전부). 저장 안 한 것이 남았으면 false —
   * 자동 저장을 껐으면 대신 저장하지 않고 false 다(saveFlow.ts). 초안을 덮거나 버리는 일은 false 면 하지 않는다
   */
  const flush = (paths?: string[]): Promise<boolean> =>
    flushDocs(paths ?? dirtyPaths(docsRef.current), {
      dirty: (p) => !!docsRef.current[p] && isDirty(docsRef.current[p]),
      autosave: prefsRef.current.autosave,
      save: (p) => saveRef.current(p, { auto: true }),
    });
  const flushRef = useRef(flush);
  flushRef.current = flush;
  const savingSteps = { dirty: () => dirtyPaths(docsRef.current), saving: () => [...noteSync.saving], flush };
  const [whileSaving] = useState(() =>
    settleGate(() => {
      const id = toast(t("save.waiting"), { duration: 0 });
      return () => dismissToast(id);
    }),
  );
  /**
   * 노드를 지우기 전: 저장해 보고(진행 중인 저장은 끝나기를 기다린다), 그 안에 저장 안 한 초안이 남았으면(자동 저장 끔·충돌·저장 실패) 먼저 저장하라고 알리고 true.
   * 지우면 초안도 사라지고 「되돌리기」 는 저장된 내용만 되살린다. 삭제 확인을 묻기 전에 부른다 — 확인한 뒤에 거절하지 않게
   */
  const unsavedBlocksDelete = (node: string): Promise<boolean> =>
    whileSaving(node, async () => {
      const left = await unsavedAfterSaving(node, savingSteps);
      if (left) toast(t("doc.saveFirst", { name: stemOf(left) }), { kind: "error" });
      return !!left;
    });

  /** 창 닫기 물음이 떠 있거나 닫기로 정해 창이 사라지는 중이다(그동안 자동 저장을 멈춘다. 아래 「창 닫기」) */
  const closeHold = useRef<SaveHold>({ asking: false, closing: false });

  // keyring-widget 데이터 파일(그림)의 쓰기 규칙: 노트와 같은 자동 저장 설정, 닫기 묻는 동안은 쓰지 않는다. 위젯 호스트는 Workspace 를 모르므로 한 번 건다
  useEffect(() => {
    setDataFileOptions({
      autosave: () => prefsRef.current.autosave,
      delay: () => prefsRef.current.autosaveDelay,
      conflictLabel: () => vaultText(vaultLang()).conflictCopy,
      held: () => savesHeld(closeHold.current),
    });
  }, []);
  /** 저장 안 한 그림 경로(모듈 표). 바뀌면 다시 그려 닫기 지킴을 다시 계산한다 */
  const unsavedFiles = useSyncExternalStore(onDataFilesChange, () => unsavedDataFiles().join("\0"));

  // 자동 저장: 문서마다 타이머 하나. 그 문서의 입력이 멈추고 잠시 뒤. 충돌·과거 판 보기 중이거나 잠긴 문서는 건너뛴다.
  // 잠금이 풀리면(이 창이든 다른 곳이든) 다시 걸려 남은 글을 이어서 저장한다
  const autosaveTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  /** 타이머를 건 때의 초안·저장본·간격. 같으면 다시 걸지 않는다(실패한 저장을 혼자 되풀이하지 않게) */
  const autosaveArmed = useRef(new Map<string, string>());
  useEffect(() => {
    const want = new Map<string, string>();
    if (prefs.autosave)
      for (const p of dirtyPaths(docs))
        if (!docs[p].conflict && !viewingRevision(p) && !lockOf(p)) want.set(p, `${prefs.autosaveDelay}\u0000${docs[p].doc.saved}\u0000${docs[p].doc.draft}`);
    for (const [p, timer] of autosaveTimers.current)
      if (want.get(p) !== autosaveArmed.current.get(p)) {
        clearTimeout(timer);
        autosaveTimers.current.delete(p);
      }
    for (const p of autosaveArmed.current.keys()) if (want.get(p) !== autosaveArmed.current.get(p)) autosaveArmed.current.delete(p);
    for (const [p, armed] of want) {
      if (autosaveArmed.current.get(p) === armed) continue;
      autosaveArmed.current.set(p, armed);
      autosaveTimers.current.set(
        p,
        setTimeout(function fire() {
          // 창 닫기 물음이 떠 있는 동안에는 저장하지 않고 미룬다(「저장하지 않고 닫기」를 고를 수 있다). 닫는 중이면 미루기만 하고 저장하지 않는다
          if (savesHeld(closeHold.current)) return void autosaveTimers.current.set(p, setTimeout(fire, prefs.autosaveDelay));
          autosaveTimers.current.delete(p);
          void saveRef.current(p, { auto: true });
        }, prefs.autosaveDelay),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, prefs.autosave, prefs.autosaveDelay, revisions, layout, locks]);
  useEffect(() => () => autosaveTimers.current.forEach(clearTimeout), []);

  // 창에서 포커스가 빠지거나 숨겨질 때도 저장(저장 안 한 문서 전부)
  useEffect(() => {
    if (!prefs.autosave) return;
    const go = () => savesHeld(closeHold.current) || void flushRef.current();
    // 그림은 창 blur 로는 비우지 않는다 — iframe 으로 포커스가 들어가도 창 blur 가 난다. 숨김(visibilitychange)에만
    const hidden = () => savesHeld(closeHold.current) || void flushDataFiles();
    const vis = () => document.visibilityState === "hidden" && (go(), hidden());
    window.addEventListener("blur", go);
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.removeEventListener("blur", go);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [prefs.autosave]);

  const pushNav = (path: string) => {
    const n = nav.current;
    if (n.list[n.i] === path) return;
    n.list = [...n.list.slice(0, n.i + 1), path].slice(-100);
    n.i = n.list.length - 1;
  };

  /**
   * 문서 열기. 탭: 그 칸에 이미 열린 탭이면 그 탭으로, newTab이면 새 탭에, 아니면 그 칸의 지금 탭을 바꾼다.
   * 바꿔친 문서의 저장 안 한 초안은 저장소에 남고 자동 저장이 이어진다. pane 은 열 칸의 id(기본은 활성 칸).
   * 다른 워크스페이스의 문서면(모든 워크스페이스 보기가 아닐 때) 그 워크스페이스로 바꾼다.
   */
  const open = useCallback(
    async (path: string, opts: { newTab?: boolean; noHistory?: boolean; pane?: string; tabOnly?: boolean; turn?: Turn } = {}): Promise<void> => {
      // 화면의 모든 열기(트리·빠른 열기·검색·링크·주소·뒤로 가기)가 여기를 지난다 — 워크스페이스 루트 노트는 열지 않는다(workspaceNote.ts)
      if (isWorkspaceNote(path)) return void toast(t("ws.noteBlocked"));
      if (/\.pdf$/i.test(path)) return setPdfView({ path });
      if (!/\.md$/i.test(path)) return setFileView(path);
      if (settingsFromLocation()) closeSettings(false);
      setDrawer(null);
      const sc = scopeRef.current;
      const target = workspaceOf(path);
      const switching = !sc.allWs && !!target && target !== sc.ws;
      const key = switching ? scopeKeyOf(false, target) : sc.scopeKey;
      const before = layoutsRef.current[key] ?? NO_PANES;
      const beforePanes = panesOf(before);
      // 새 탭으로 열 때 이 칸에 없고 다른 칸에 이미 열려 있으면 새 탭을 만들지 않고 그 칸의 탭으로 간다
      const elsewhere =
        opts.newTab && opts.pane === undefined && !paneOf(before, before.focused)?.tabs.includes(path)
          ? beforePanes.find((p) => p.tabs.includes(path))?.id
          : undefined;
      const pane = switching ? before.focused : (opts.pane ?? elsewhere ?? before.focused);
      const turns = openTurn.current;
      const slot = (p: string) => `${key}\n${p}`;
      /** 사람이 이 칸에서 마지막으로 누른 것으로 적는다. 처음부터 다시 열 때는 누른 순서가 그대로다 */
      const ask = (): Turn => {
        if (opts.turn) return opts.turn;
        turns.asked.set(slot(pane), ++turns.last);
        return { n: turns.last, focused: before.focused };
      };
      if (!switching && pane === before.focused && paneOf(before, pane)?.active === path) return void ask();
      // 이미 있던 탭을 누른 것이면 기다리는 사이 그 탭이 닫혀도 지금 탭을 갈아 끼우지 않는다
      const tabOnly = opts.tabOnly || !!paneOf(before, pane)?.tabs.includes(path);
      if (opts.tabOnly && !paneOf(before, pane)?.tabs.includes(path)) return;
      const turn = ask();
      const follow = trail.follow();
      // 같은 탭에서 갈아 끼우면 앞 문서가 어느 칸에도 안 남을 수 있다 — 비어 있는 새 노트면 지운다
      const replaced = paneOf(before, pane)?.active;
      // 칸의 제목 칸은 이제 열 문서를 보인다 — 앞 문서에 입력해 두고 확정하지 않은 제목을 먼저 확정한다. 못 했으면 열지 않는다(titleEdit.ts).
      // 이름이 바뀌면 배치도 바뀌므로 처음부터 다시 연다
      if (replaced && replaced !== path && titlePendingIn(titleHandles(), replaced)) {
        if ((await settleTitles(titleHandles(), replaced)) === null) return;
        return openRef.current(path, { ...opts, turn });
      }
      // 노트 바꾸기: 앞 노트가 다른 칸에 없으면 그 노트가 연 그림을 비운다. 노트 초안은 저장소에 남아 자동 저장이 이어지지만
      // 그림은 위젯이 사라지면 화면에 안 보이는 바이트만 남으므로 — 노트 선례가 아니라 코디네이터 결정의 새 규칙이다
      if (replaced && replaced !== path && !beforePanes.some((p) => p.id !== pane && p.tabs.includes(replaced)) && !(await flushDataFiles(replaced))) {
        if (!(await confirmDialog(t("kw.discardDrawingClose", { name: stemOf(replaced) }), t("tab.discardCloseButton"), { danger: true }))) return;
        discardDataFiles(follow(replaced));
      }
      // 읽은 문서를 저장소와 배치에 같은 틈에 넣는다(안 쓰는 문서 정리가 그 사이에 치우지 않게)
      const fresh = docsRef.current[path] ? null : await fetchDoc(path);
      if (!docsRef.current[path] && !fresh) return;
      if (fresh && !docsRef.current[fresh.path]) updateDocs((s) => upsertDoc(s, fresh));
      // 기다리는 사이 이 노트가 옮겨졌다: 탭은 이미 새 경로다
      if (follow(path) !== path) return openRef.current(follow(path), { ...opts, turn, ...(tabOnly ? { pane, tabOnly } : {}) });
      const cur = layoutsRef.current[key] ?? NO_PANES;
      // 칸이 없을 때 눌렀으면 그사이 생긴 칸에 연다
      const at = before.root ? pane : cur.focused;
      const now = paneOf(cur, at);
      if (tabOnly && !now?.tabs.includes(path)) return;
      const mode = cur.root ? undefined : lastMode.current;
      // 그 칸에서 나중에 누른 것이 있으면 읽는 중이어도 이것은 띄우지 않는다. 띄웠다 바꾸면 그사이 친 글이 두 노트로 갈린다.
      // 다른 워크스페이스로 옮겨 갔거나 옮겨 가야 하면 어느 칸에서 눌렀든 나중 것을 따른다
      const asked = Math.max(turns.asked.get(slot(pane)) ?? 0, turns.asked.get(slot(at)) ?? 0);
      if (asked > turn.n || (turns.last > turn.n && (switching || scopeRef.current.scopeKey !== key))) {
        if (opts.newTab && !tabOnly) setLayoutFor(key, (l) => openIn(l, at, path, { behind: true, mode }));
        return;
      }
      // 갈아 끼울 탭이 그사이 바뀌었으면 그 탭을 두고 처음부터 다시 정한다
      if (!tabOnly && !opts.newTab && before.root && now && now.active !== (replaced ? follow(replaced) : (replaced ?? null)))
        return openRef.current(path, { ...opts, turn, pane });
      // 기다리는 사이 사람이 다른 칸으로 갔으면 포커스는 거기 둔다
      const stay = !switching && cur.focused !== turn.focused && cur.focused !== at;
      if (switching) {
        setPrefs({ workspace: target! });
        scopeRef.current = { allWs: false, ws: target!, scopeKey: key };
      }
      setLayoutFor(key, (l) => {
        const next = openIn(l, at, path, { newTab: switching || opts.newTab, mode });
        return stay ? focusPane(next, l.focused) : next;
      });
      remember(path);
      if (!opts.noHistory && !stay) pushNav(path);
      if (replaced && replaced !== path) void discardRef.current(follow(replaced));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fetchDoc],
  );
  const openRef = useRef(open);
  openRef.current = open;
  /** 열기를 부른 순서와, 칸마다 마지막으로 누른 것의 순서. 늦게 온 응답이 나중에 누른 탭을 밀어내지 않게 한다 */
  const openTurn = useRef({ last: 0, asked: new Map<string, number>() });

  /** 그 칸을 side 쪽으로 나눌 수 있는가: 칸의 지금 크기(그려진 요소)로 잰다 */
  const canSplitPane = (pane: string, side: Side) => {
    const el = paneRefs.current.get(pane)?.el.current;
    return !!el && canSplitRect(el.clientWidth, el.clientHeight, side, isNarrowRef.current);
  };
  /** 칸을 side 쪽으로 나눠 path 를 연다(나눌 자리가 없으면 false) */
  const splitWith = (pane: string, side: Side, path: string) => {
    if (!canSplitPane(pane, side)) return false;
    setLayout((l) => splitPane(l, pane, side, path));
    return true;
  };
  /** 다른 칸에 새 탭으로 연다. 칸이 하나면 오른쪽으로 나누고, 나눌 수 없으면 같은 칸의 새 탭으로 */
  const openOther = async (path: string) => {
    if (isWorkspaceNote(path)) return void toast(t("ws.noteBlocked"));
    const l = curLayout();
    const other = otherPaneOf(l, l.focused);
    if (other) return open(path, { pane: other, newTab: true });
    if (!l.root || !canSplitPane(l.focused, "right")) return open(path, { newTab: true });
    // 읽은 뒤에 나눈다(못 읽으면 칸을 만들지 않는다)
    if (!docsRef.current[path]) {
      const fresh = await fetchDoc(path);
      if (!fresh) return;
      path = fresh.path;
      if (!docsRef.current[path]) updateDocs((s) => upsertDoc(s, fresh));
    }
    splitWith(l.focused, "right", path);
    remember(path);
    pushNav(path);
  };
  /** 활성 탭을 다른 칸으로(칸이 하나면 오른쪽으로 나눠 옮긴다) */
  const moveActiveTabOther = () => {
    const l = curLayout();
    const active = paneOf(l, l.focused)?.active;
    if (!active) return;
    const other = otherPaneOf(l, l.focused);
    if (other) setLayout((x) => moveTab(x, x.focused, other, active));
    else if (canSplitPane(l.focused, "right")) setLayout((x) => dropTab(x, x.focused, active, x.focused, "right"));
  };
  /** 활성 탭을 side 쪽 이웃 칸으로. 그쪽에 칸이 없으면 그쪽으로 나눠 옮긴다(탭이 둘 이상일 때) */
  const moveActiveTabTo = (side: Side) => {
    const l = curLayout();
    const active = paneOf(l, l.focused)?.active;
    if (!active) return;
    const n = neighborOf(l, l.focused, side);
    if (n) setLayout((x) => moveTab(x, x.focused, n, active));
    else if (canSplitPane(l.focused, side)) setLayout((x) => dropTab(x, x.focused, active, x.focused, side));
  };
  /**
   * 칸으로 포커스를 옮긴다. 보이는 에디터가 없는 칸(미리보기·과거 판 보기)은 칸 요소에 포커스를 준다 — 숨은(display:none)
   * 에디터는 focus() 가 무시돼 포커스가 이전 칸의 에디터에 남고, 활성 칸은 바뀌었는데 키 입력은 이전 칸으로 들어간다
   */
  const focusPaneEl = (pane: string) => {
    const l = curLayout();
    const p = paneOf(l, pane);
    if (!p) return;
    setLayout((x) => focusPane(x, pane));
    const editorHidden = p.mode === "preview" || revisionsRef.current[pane]?.path === p.active;
    setTimeout(() => {
      const r = paneRefs.current.get(pane);
      if (editorHidden) r?.el.current?.focus();
      else r?.handle.current?.focus();
    }, 0);
  };

  /** 노드 열기: 노트가 있으면 그 노트, 없으면 빈 노드(쓰면 노트가 생긴다) */
  const openNode = (node: string | VaultNode, opts: { newTab?: boolean } = {}) => {
    const path = typeof node === "string" ? node : node.path;
    return open(`${path}.md`, opts);
  };

  const goNav = (delta: number) => {
    const n = nav.current;
    const i = n.i + delta;
    if (i < 0 || i >= n.list.length) return;
    n.i = i;
    void open(n.list[i], { noHistory: true });
  };

  /**
   * 그 칸의 탭 닫기. 닫는 탭에 저장 안 한 변경이 있으면 저장(자동 저장)하거나 묻는다(다른 칸에도 열려 있으면 그냥 닫는다).
   * 탭을 닫는 길(키보드·✕·가운데 클릭·탭 메뉴·탭 목록·떼어 내기)은 모두 여기를 지난다 — 제목 칸에 입력하고 확정하지 않은 이름을
   * 먼저 확정하고 바뀐 경로를 닫는다. 확정하지 못했으면(잘못된 이름·같은 이름이 있음) 입력을 잃지 않게 닫지 않는다(titleEdit.ts)
   */
  const closeTab = async (pane: string, tab: string) => {
    const path = titlePendingIn(titleHandles(), tab) ? await settleTitles(titleHandles(), tab) : tab;
    if (path === null) return;
    const follow = trail.follow();
    const elsewhere = panesOf(curLayout()).some((p) => p.id !== pane && p.tabs.includes(path));
    let discard = false;
    let noteLeft = false;
    if (!elsewhere && docsRef.current[path] && isDirty(docsRef.current[path])) {
      await flush([path]);
      const after = docsRef.current[path];
      noteLeft = !!after && isDirty(after);
    }
    // 그 노트가 연 그림은 자동 저장 설정과 상관없이 비운다(코디네이터 결정 — 화면에 안 보이는 「메모리에만 남은 그림」 을 만들지 않는다)
    const drawingsLeft = !elsewhere && !(await flushDataFiles(path));
    if (noteLeft || drawingsLeft) {
      // 둘 다 남았으면 노트 물음 하나로 묻는다
      const ask = noteLeft ? t("tab.discardClose", { name: stemOf(path) }) : t("kw.discardDrawingClose", { name: stemOf(path) });
      if (!(await confirmDialog(ask, t("tab.discardCloseButton"), { danger: true }))) return;
      discard = noteLeft;
      if (drawingsLeft) discardDataFiles(follow(path));
    }
    const closing = follow(path);
    closedTabs.current = [closing, ...closedTabs.current.filter((p) => p !== closing)].slice(0, 20);
    setLayout((l) => closeIn(l, pane, closing));
    // 버리기로 한 초안은 저장소에서도 지운다(남겨 두면 자동 저장이 되살린다)
    if (discard)
      updateDocs((s) => {
        const out = { ...s };
        delete out[closing];
        return out;
      });
    void discardRef.current(closing);
  };

  /**
   * 탭을 창 밖에 놓았으면 그 노트를 놓은 자리에 새 창으로 열고 이 창의 탭은 닫는다(옮기기). 저장하지 않은 초안은 새 창으로
   * 넘어가지 않으므로 먼저 저장하고, 저장하지 못했으면(자동 저장을 끈 경우 등) 옮기지 않는다.
   * 새 창(solo)의 하나뿐인 탭은 떼어 내도 빈 창만 남으므로 그대로 둔다
   */
  const tearOut = async (e: DragEvent, pane: string, tab: string) => {
    if (SOLO && panesOf(curLayout()).reduce((n, p) => n + p.tabs.length, 0) < 2) return;
    const at = await tearOutAt(e);
    if (!at) return;
    // 새 창이 열 경로가 확정 뒤의 이름이어야 한다(closeTab 도 확정하지만 그때는 이미 옛 이름으로 새 창을 연 뒤다)
    const settled = await settleTitles(titleHandles(), tab);
    if (settled === null) return;
    const path = settled;
    await flush([path]);
    const d = docsRef.current[path];
    if (d && isDirty(d)) {
      toast(t("tab.tearOutUnsaved", { name: stemOf(path) }), { kind: "warn" });
      return;
    }
    try {
      await openInNewWindow(path, at);
    } catch (err) {
      toastError(err);
      return;
    }
    await closeTab(pane, path);
  };

  /** 노트를 새 창(solo)으로 연다. 새 창이 그 노트를 열고 있으므로 이 창에서 탭을 닫아도 비어 있는 새 노트로 지우지 않는다 */
  const openInNewWindow = async (path: string, at?: { x: number; y: number }) => {
    await openSolo(path, stemOf(path), at);
    createdRef.current.handedOff(path);
  };

  /**
   * 워크스페이스 바꾸기(또는 모든 워크스페이스 보기 켜고 끄기). 저장 안 한 문서를 저장하고, 그 범위의 칸 배치(마지막으로 본 문서)로 돌아간다.
   * 지금 문서가 새 범위에도 들면 그 문서를 계속 본다.
   */
  const switchScope = async (next: { workspace?: string; all?: boolean }) => {
    await flush();
    const cur = docRef.current;
    const all = next.all ?? (next.workspace ? false : prefs.allWorkspaces);
    const wsName = next.workspace ?? ws;
    setPrefs({ workspace: wsName, allWorkspaces: all });
    const key = scopeKeyOf(all || !wsName, wsName);
    scopeRef.current = { allWs: all || !wsName, ws: wsName, scopeKey: key };
    setDrawer(null);
    if (cur && !isWorkspaceNote(cur.path) && (all || inWorkspace(cur.path, wsName)))
      setLayoutFor(key, (l) =>
        paneOf(l, l.focused)?.active === cur.path ? l : openIn(l, l.focused, cur.path, { newTab: true, mode: l.root ? undefined : lastMode.current }),
      );
  };

  useEffect(() => {
    void refreshTree();
    // 새 창(solo)은 설정 범위가 정해진 뒤 아래 효과가 연다(처음에는 범위가 아직 "*"일 수 있어 배치가 엉뚱한 범위에 들어간다)
    const initial = SOLO ? null : pathFromLocation();
    const boot = bootOpen(initial);
    if (boot === "blocked") toast(t("ws.noteBlocked"));
    if (initial && boot === "open") {
      setLayout((l) => openIn(l, l.focused, initial, { newTab: true, mode: l.root ? undefined : lastMode.current }));
      pushNav(initial);
      // 고른 워크스페이스와 다르면 open 처럼 그 노트의 워크스페이스로 바꾼다
      const follow = trail.follow();
      void load(initial).then((ok) => {
        if (!ok) return;
        remember(follow(initial));
        if (bootWs) setPrefs({ workspace: bootWs });
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTree, load]);

  // 트리를 받은 뒤에 열 노트: 새 창(`?solo`)의 노트, 트리를 받기 전에 바뀐 주소의 노트. 트리가 없으면 어느 워크스페이스의 탭인지 모른다
  const openAfterTree = useRef(SOLO ? pathFromLocation() : null);
  const treeLoadedRef = useRef(treeLoaded);
  treeLoadedRef.current = treeLoaded;
  useEffect(() => {
    if (!treeLoaded || !openAfterTree.current) return;
    const path = openAfterTree.current;
    openAfterTree.current = null;
    void open(path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeLoaded]);

  // 칸이 보고 있는데 아직 읽지 않은 문서(새로고침 뒤 복원한 탭, 닫은 탭의 이웃, 워크스페이스를 바꾼 뒤)를 읽는다.
  // 트리를 받은 뒤에, 볼트에 있는 것만(사라진 탭은 트리 정리가 치운다)
  useEffect(() => {
    if (!treeLoaded) return;
    for (const p of panes) {
      const path = p.active;
      if (!path || docs[path] || loadingRef.current.has(path)) continue;
      if (!resolver.paths.includes(path) && !nodeExists(stripMd(path), resolver.paths) && !conflictDrafts.waiting(path)) continue;
      void load(path);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeLoaded, layout, docs, resolver]);

  // 어느 칸에도(어느 워크스페이스에도) 없는 문서는 저장소에서 치운다. 저장 안 한 것은 저장될 때까지 남긴다
  useEffect(() => {
    const inUse = (p: string) => Object.values(layoutsRef.current).some((l) => panesOf(l).some((pn) => pn.tabs.includes(p)));
    updateDocs((s) => dropUnused(s, inUse));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, layoutByScope]);

  // 탭을 닫은 칸의 읽던 자리는 치운다(노트의 마지막 자리는 남는다)
  useEffect(() => {
    readPositions().retainPanes((id, path) => Object.values(layoutByScope).some((l) => paneOf(l, id)?.tabs.includes(path)));
  }, [layoutByScope]);

  // 좁은 화면(800px 이하)이나 칸이 최소보다 작아질 만큼 좁은 창에서도 배치는 고치지 않는다 — 좁은 화면은 포커스된 칸만
  // 그리고(renderNode), 다시 넓히면 나눈 배치가 그대로 돌아온다

  // 칸이 다른 문서로 바뀌거나 사라지면 그 칸의 과거 판 보기를 닫는다
  useEffect(() => {
    setRevisions((rs) => {
      const keep = Object.entries(rs).filter(([id, r]) => r && r.path === paneOf(layout, id)?.active);
      return keep.length === Object.keys(rs).length ? rs : Object.fromEntries(keep);
    });
  }, [layout]);

  // 주소는 활성 칸의 문서를 따른다(설정 화면이 열려 있을 때는 그대로)
  const activePath = focusedPane?.active ?? null;
  useEffect(() => {
    if (settingsFromLocation()) return;
    const want = activePath ? `#/${encodeURIComponent(activePath)}` : "#";
    // 위에 뜬 것이 있으면(터치) 표시 항목을 지킨 채 바꾼다 — backStack.ts
    if (activePath ? pathFromLocation() !== activePath : pathFromLocation() !== null) backStack.replace(want);
  }, [activePath, settings]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  useEffect(() => {
    const onHash = async () => {
      const next = settingsFromLocation();
      const was = settingsRef.current;
      if (was && !next) {
        // 뒤로 가기로 설정을 닫을 때도 토큰 화면·저장 안 한 입력을 지킨다
        const leaving = location.hash;
        if (!(await attemptCloseTopModal())) {
          // 닫기 확인 창이 쌓았던 표시를 치운 뒤에 설정 주소를 다시 쌓는다(기록이 둘 쌓이지 않게)
          await backStack.navigate(`${SETTINGS_HASH}/${was}`);
          return;
        }
        if (location.hash !== leaving) return;
        backStack.replace(leaving);
        // 설정 아래 남아 있던 것(그래프 등)을 다시 뒤로가기로 닫게 한다
        backStack.resume();
      }
      setSettings(next);
      const p = pathFromLocation();
      if (!p || p === docRef.current?.path) return;
      if (treeLoadedRef.current) void openRef.current(p);
      else openAfterTree.current = p;
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  /**
   * 창 닫기(데스크톱 앱): 닫는 길(닫기 단추·Cmd+Q·「창 닫기」 명령·메뉴·업데이트 뒤 다시 시작)은 모두 이 창의 닫기 요청으로 모인다.
   * 저장 안 한 변경이 있는 동안 지킴을 켜 두면 앱이 그 요청을 막고 여기에 묻게 한다(closeWindow.ts, app/src-tauri/src/close_guard.rs).
   * 묻는 동안과 닫기로 정한 뒤에는 자동 저장을 멈춘다 — 「저장하지 않고 닫기」를 고를 수 있으므로.
   * 닫기로 정했으면 아래 beforeunload 경고도 다시 묻지 않는다
   */
  const guarded =
    closeGuarded({
      desktop: canCloseWindow(),
      dirtyDocs: dirtyPaths(docs).length,
      unsavedFiles: unsavedFiles ? unsavedFiles.split("\0").length : 0,
    }) ||
    // 기다리는 허락의 요청을 거두고 닫는다. 비밀이 사라지면 아무도 거둘 수 없어 10분 동안 새 요청이 막힌다
    approvalCode !== null;
  /** 저장 안 한 문서를 자동 저장 설정과 상관없이 모두 저장한다. 자동 저장이 저장하던 문서는 끝나기를 기다렸다가 다시 저장한다(창 닫기·PWA 새로 고침) */
  const saveAllDirty = async () => {
    for (const p of dirtyPaths(docsRef.current)) {
      while (noteSync.saving.has(p)) await new Promise((r) => setTimeout(r, 50));
      await saveRef.current(p);
    }
    // 그림(데이터 파일)도 자동 저장 설정과 상관없이
    await flushDataFiles();
  };
  useEffect(() => {
    if (!canCloseWindow()) return;
    const text = guarded ? { message: t("window.notResponding"), discard: t("window.closeDiscard"), cancel: t("common.cancel") } : null;
    void setCloseGuard(text).catch(() => undefined);
  }, [guarded, lang]);
  useEffect(() => () => void (canCloseWindow() && setCloseGuard(null).catch(() => undefined)), []);
  useEffect(() => {
    if (!canCloseWindow()) return;
    const onAsk = closeAskHandler({
      ack: ackCloseAsk,
      dirty: () => [...dirtyPaths(docsRef.current), ...unsavedDataFiles()],
      ask: async (paths) => {
        const { names, count, more } = unsavedSummary(paths, stemOf);
        return chooseDialog(t(more ? "window.unsavedMore" : "window.unsaved", { names, count }), { value: "save", label: t("window.closeSave") }, [
          { value: "discard", label: t("window.closeDiscard") },
        ]);
      },
      save: saveAllDirty,
      unsaved: (paths) => toast(t("window.saveFailed", { names: unsavedSummary(paths, stemOf).names }), { kind: "error" }),
      close: async () => {
        await Promise.race([localContext?.shares?.approval.cancel(), new Promise((r) => setTimeout(r, 1500))]);
        await destroyCurrentWindow();
      },
      hold: closeHold.current,
      dropPending: () => dropAutosaves(autosaveTimers.current, autosaveArmed.current),
      cancelled: () => void cancelQuit().catch(() => undefined),
      failed: toastError,
    });
    let gone = false;
    let unlisten: (() => void) | undefined;
    listenCloseAsks((id) => void onAsk(id)).then((u) => (gone ? u() : (unlisten = u)), toastError);
    return () => {
      gone = true;
      unlisten?.();
    };
  }, []);

  /** PWA 새 버전(pwaUpdate.ts) 알림의 「새로 고침」: 창 닫기와 같은 흐름으로 저장을 거친다(판단은 closeWindow.ts 의 reloadAfterSaving) */
  const reloadSafely = () =>
    reloadAfterSaving({
      autosave: () => prefsRef.current.autosave,
      dirty: () => [...dirtyPaths(docsRef.current), ...unsavedDataFiles()],
      ask: async (paths) => {
        const { names, count, more } = unsavedSummary(paths, stemOf);
        return chooseDialog(t(more ? "pwa.unsavedMore" : "pwa.unsaved", { names, count }), { value: "save", label: t("pwa.reloadSave") }, [
          { value: "discard", label: t("pwa.reloadDiscard") },
        ]);
      },
      save: saveAllDirty,
      unsaved: (paths) => toast(t("pwa.saveFailed", { names: unsavedSummary(paths, stemOf).names }), { kind: "error" }),
      close: async () => location.reload(),
      hold: closeHold.current,
      dropPending: () => dropAutosaves(autosaveTimers.current, autosaveArmed.current),
      renotify: () => showNewVersion(),
      failed: toastError,
    });
  const showNewVersion = () => toast(t("pwa.newVersion"), { duration: 0, action: { label: t("pwa.reload"), run: () => void reloadSafelyRef.current() } });
  const reloadSafelyRef = useRef(reloadSafely);
  reloadSafelyRef.current = reloadSafely;
  useEffect(() => onNewVersion(() => showNewVersion()), []);

  // 업데이트 뒤 다시 시작을 누가 취소했으면 새 창(SOLO)에도 알린다. 업데이트 대화상자는 원래 창에만 있고, 그 창은 먼저 닫혔을 수 있다
  useEffect(() => {
    if (!canCloseWindow() || !SOLO) return;
    let gone = false;
    let unlisten: (() => void) | undefined;
    listenRestartCancelled(() => toast(t("update.restartCancelled"))).then((u) => (gone ? u() : (unlisten = u)), toastError);
    return () => {
      gone = true;
      unlisten?.();
    };
  }, []);

  // 저장 안 한 변경(지금 문서 또는 뒤에 있는 탭)이 있으면 창을 닫기 전에 저장을 시도하고 묻는다
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (closeHold.current.closing || !(dirtyPaths(docsRef.current).length + unsavedDataFiles().length)) return;
      void flushRef.current();
      if (prefsRef.current.autosave) void flushDataFiles();
      e.preventDefault();
    };
    const keep = () => conflictDrafts.flush();
    window.addEventListener("beforeunload", warn);
    window.addEventListener("pagehide", keep);
    return () => {
      keep();
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("pagehide", keep);
    };
  }, [conflictDrafts]);

  useEffect(() => {
    if (!(rightOpen || drawer === "right") || rightTab !== "history" || !doc || doc.virtual) return;
    api.history(doc.path).then(setCommits).catch(toastError);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rightOpen, drawer, rightTab, doc?.path, doc?.hash]);

  /**
   * 오프라인 저장분을 서버로 보낸다. 그 사이 서버에서 바뀐 문서는 덮어쓰지 않고 충돌 사본으로 남긴다.
   * 서버가 거절한 항목(400·403·413 등)은 대기열에 남기고 뒤 항목을 계속 보낸다 — 그 노트를 열면 대기 중인 내용이 보인다(api.read).
   * 같은 항목이 같은 이유로 다시 거절되면 되풀이해 알리지 않는다(30초마다 다시 보낸다). manual: 「지금 보내기」를 눌렀으면 다시 알린다.
   * 시간 안에 답이 없는 항목은 건너뛴다. 잇달아 둘이면 서버가 답하지 않는 것이라 멈추고, 다음에는 다른 항목부터 보낸다.
   * 거절됐던 항목이 나중에 보내지면 그 알림을 닫는다.
   * 보내는 동안 다른 창이 얹은 글도 이어서 보낸다. 그 창은 이 창이 보내는 중이라 건너뛰었다(offline.ts 의 alone)
   */
  const flushing = useRef(false);
  const flushAgain = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flushOutboxRef = useRef<() => Promise<void>>(async () => undefined);
  /** 답이 없어 건너뛴 대기분의 rootId(오래된 것부터) */
  const lateItems = useRef(new Set<string>());
  /** 거절을 이미 알린 항목: 경로 → 알린 때의 대기 시각과 이유(told), 띄운 알림(toast) */
  const rejectedTold = useRef(new Map<string, { told: string; toast: string }>());
  const flushOutbox = useCallback(
    async (opts: { manual?: boolean } = {}) => {
      if (flushing.current) return;
      flushing.current = true;
      const synced: string[] = [];
      const conflicts: string[] = [];
      const merged: string[] = [];
      const rejected: { path: string; message: string; told: string; locked: boolean }[] = [];
      /** 이번에 대기열에서 빠진 경로(보냄·합침·사본으로 남김) */
      const done: string[] = [];
      const tried = new Set<string>();
      let skipped = false;
      let silent = 0;
      try {
        const untried = async () =>
          lateLast(
            (await offline.pending()).filter((i) => !tried.has(i.id)),
            lateItems.current,
          );
        const queue: NamedItem[] = [];
        for (;;) {
          if (!queue.length) queue.push(...(await untried()));
          const item = queue.shift();
          if (!item) break;
          tried.add(item.id);
          try {
            const r = await noteSync.send(item);
            if (!r) {
              skipped = true;
              continue;
            }
            silent = 0;
            done.push(item.path);
            if (r.kind === "copied") conflicts.push(r.copy);
            else (r.kind === "sent" ? synced : merged).push(item.path);
          } catch (e) {
            const why = outboxFailure(e);
            // 연결이 없거나 로그인이 필요하거나 서버가 내려가 있다: 뒤 항목도 못 간다
            if (why === "stop") break;
            if (why === "late") {
              lateItems.current.delete(rootId(item));
              lateItems.current.add(rootId(item));
              if (++silent > 1) break;
              continue;
            }
            silent = 0;
            // 서버가 이 항목을 거절했다(사본 쓰기가 거절된 것도 여기로): 대기열에 남기고 뒤 항목을 계속 보낸다
            const message = errorText(e);
            rejected.push({ path: item.path, message, told: `${item.queuedAt}\u0000${message}`, locked: e instanceof ApiError && e.key === "locked" });
          }
        }
        // 대기열에서 빠진 항목의 「알렸음」 기록을 지우고 그 알림을 닫는다
        const pending = (await offline.pending()).map((i) => i.path);
        for (const p of rejectionsToClear([...rejectedTold.current.keys()], pending, done)) {
          dismissToast(rejectedTold.current.get(p)!.toast);
          rejectedTold.current.delete(p);
        }
      } finally {
        flushing.current = false;
        const left = (await offline.pending().catch(() => [])).length;
        setOutboxCount(left);
        // 다른 창이 보내다 멈췄을 수 있다
        clearTimeout(flushAgain.current);
        if (skipped && left) flushAgain.current = setTimeout(() => void flushOutboxRef.current(), SKIPPED_RETRY);
      }
      if (synced.length || conflicts.length || merged.length) {
        vaultChanged();
        void refreshTree();
        // 보낸 글이 다른 곳의 변경과 합쳐졌을 수 있다
        void noteRefresh.current.refresh(done);
        toast(
          [
            t("offline.sent", { count: synced.length + conflicts.length + merged.length }),
            merged.length ? t("offline.merged", { count: merged.length }) : "",
            conflicts.length ? t("offline.copies", { list: conflicts.join(", ") }) : "",
          ]
            .filter(Boolean)
            .join(" "),
          { kind: conflicts.length ? "warn" : "success", duration: conflicts.length ? 0 : 5000 },
        );
      }
      // 화면이 아직 모르는 잠금이면 트리를 다시 받아 띠(풀기·사본으로 저장)를 보인다
      if (rejected.some((r) => r.locked && lockOfRef.current(r.path) === null)) void refreshTree();
      for (const r of rejected) {
        if (!opts.manual && rejectedTold.current.get(r.path)?.told === r.told) continue;
        const id = toast(t("offline.rejected", { name: stemOf(r.path), message: r.message }), {
          kind: "error",
          duration: 0,
          action: { label: t("common.open"), run: () => void openRef.current(r.path, { newTab: true }) },
        });
        rejectedTold.current.set(r.path, { told: r.told, toast: id });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vaultChanged, refreshTree],
  );

  flushOutboxRef.current = flushOutbox;
  useEffect(() => {
    if (local) return;
    const up = () => {
      setOnline(true);
      void flushOutbox();
      // 알림 연결이 끊기지 않았으면 다시 잇지 않으므로, 그사이 실패한 견주기를 여기서 다시 한다
      void noteRefresh.current.refresh(null);
    };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    void offline
      .pending()
      .then((p) => {
        setOutboxCount(p.length);
        if (p.length && navigator.onLine) void flushOutbox();
      })
      .catch(() => undefined);
    // 이 창이 대기열에 넣은 글을 다른 창이 보냈을 수 있다
    const checkUnsent = () => {
      const unsent = noteSync.unsentPaths();
      if (unsent.length) void noteRefresh.current.refresh(unsent);
    };
    const unhear = offline.onSettled(() => {
      checkUnsent();
      void offline.pending().then(
        (p) => setOutboxCount(p.length),
        () => undefined,
      );
    });
    const timer = setInterval(() => {
      if (!navigator.onLine) return;
      checkUnsent();
      void offline
        .pending()
        .then((p) => {
          if (p.length) void flushOutbox();
        })
        .catch(() => undefined);
    }, 30_000);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
      unhear();
      clearInterval(timer);
      clearTimeout(flushAgain.current);
    };
  }, [flushOutbox]);

  // 서버: 이 창에서 첨부 내용을 바꾸면(rawVersion) 미리보기를 새 주소로 다시 그린다. 기기 볼트는 아래에서 함께 듣는다
  useEffect(() => {
    if (localContext) return;
    const onAsset = () => setAssetVersion((v) => v + 1);
    window.addEventListener("keyring:asset-loaded", onAsset);
    return () => window.removeEventListener("keyring:asset-loaded", onAsset);
  }, []);

  // 기기 볼트: 동기화로 받은 변경, 다른 편집기에서 고친 파일을 화면에 반영한다
  useEffect(() => {
    if (!localContext) return;
    const onAsset = () => setAssetVersion((v) => v + 1);
    // 다른 기기에서 동기화로 공통 설정이 바뀌면 다시 읽는다(vaultChanged가 부른다)
    window.addEventListener("keyring:asset-loaded", onAsset);
    const off = localContext.vault.onChange((paths, source) => {
      if (source === "local") return;
      for (const heard of othersHeard) heard(paths);
      vaultChanged();
      void refreshTree();
      // 열린 문서(어느 칸이든)가 바뀌었으면 다시 읽는다. 저장 안 한 변경이 있으면 알리기만
      for (const p of paths) {
        const e = docsRef.current[p];
        if (!e) continue;
        void noteRefresh.current.refresh([p]);
        if (isDirty(e)) toast(source === "sync" ? t("doc.changedBySync") : t("doc.changedOutside"), { kind: "warn", duration: 0 });
      }
    });
    return () => {
      off();
      window.removeEventListener("keyring:asset-loaded", onAsset);
    };
  }, [vaultChanged, refreshTree, load]);

  /** 문서가 든 워크스페이스(없으면 지금 워크스페이스) */
  const wsOfPath = (p: string | null | undefined) => (p ? workspaceOf(p) : null) ?? ws;

  /**
   * 붙여넣거나 끌어 놓은 파일을 워크스페이스 첨부 폴더(공통 설정, 트리에서 숨김)에 올린다(이름이 겹치면 " 2"…).
   * 넣을 링크: 이미지는 ![[이름]], 나머지는 [[이름]]. 같은 이름이 볼트에 또 있으면 전체 경로로.
   * workspace: 올릴 워크스페이스(기본은 from 이 든 곳)
   */
  /** 「위젯 넣기」 의 데이터 파일 위젯: 그 노트의 첨부 위치에 처음 내용으로 파일을 만든 뒤 경로를 담은 블록을 넣는다. 못 만들면 넣지 않는다 */
  const insertDataFileWidget = async (def: WidgetDefinition) => {
    const df = def.dataFile;
    const workspace = wsOfPath(doc?.path);
    if (!df || !workspace) return;
    const vl = vaultLang();
    const stem = dataFileStem(df.name?.[vl] ?? def.title[vl] ?? def.title.en ?? "widget") || "widget";
    try {
      const file = await createDataFile(apiDataFileIO(api), attachmentDirFor(getVaultSettings(), workspace, uiLang), stem, df.ext, df.initial());
      editorHandle.current?.insertWidget(widgetInsertText(def, { ...(def.defaultState() as object), file }));
      vaultChanged();
      void refreshTree();
    } catch (e) {
      toastError(e);
    }
  };

  const uploadFiles = async (files: File[], from = doc?.path, workspace = wsOfPath(from)): Promise<string[]> => {
    if (!workspace) return [];
    const dir = attachmentDirFor(getVaultSettings(), workspace, uiLang);
    const taken = new Set(resolver.paths.map((p) => p.toLowerCase()));
    const vt = vaultText(vaultLang());
    const out: string[] = [];
    for (const f of files) {
      const ext = (
        /\.[A-Za-z0-9]+$/.exec(f.name)?.[0] ?? (f.type.startsWith("image/") ? `.${f.type.slice(6).replace("jpeg", "jpg").replace(/\+.*/, "")}` : "")
      ).toLowerCase();
      const stem = uploadStem(f.name, vt);
      let path = "";
      for (let i = 1; ; i++) {
        const cand = join(dir, `${stem}${i > 1 ? ` ${i}` : ""}${ext}`);
        if (taken.has(cand.toLowerCase())) continue;
        try {
          path = (await api.uploadAttachment(cand, f)).path;
          break;
        } catch (e) {
          if (e instanceof ApiError && e.status === 409 && i < 50) continue;
          toastError(e);
          return out;
        }
      }
      taken.add(path.toLowerCase());
      const name = path.split("/").pop()!;
      const unique = resolver.paths.filter((p) => p.split("/").pop()!.toLowerCase() === name.toLowerCase()).length === 0;
      const target = unique && shared.linkFormat !== "full" ? name : path;
      out.push(/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(path) ? `![[${target}]]` : `[[${target}]]`);
    }
    vaultChanged();
    await refreshTree();
    return out;
  };

  const saveConflictCopy = async (path: string) => {
    try {
      const copy = await noteSync.saveCopy(path);
      if (!copy) return;
      vaultChanged();
      await refreshTree();
      // 지워진 노트면 탭이 이미 사본이다
      const action = docsRef.current[copy] ? undefined : { label: t("common.open"), run: () => void open(copy, { newTab: true }) };
      toast(t("save.copySaved", { path: copy }), { kind: "success", action });
    } catch (e) {
      toastError(e);
    }
  };

  /** 그 글이 버전 기록에 남아 있는가. 마지막 버전만 본다: 방금 읽은 글이면 거기 있다 */
  const inHistory = async (path: string, text: string) => {
    const last = (await api.history(path))[0];
    return !!last && (await api.revision(path, last.rev)) === text;
  };

  /** 충돌 배너에서 저장 안 한 글을 버리기로 확인한 뒤 */
  const takeServer = async (path: string) => {
    try {
      if (!(await noteSync.takeServer(path))) toast(t("save.conflict"), { kind: "warn" });
    } catch (e) {
      toastError(e);
    }
  };

  /** 새로 넣는 링크의 대상 이름(공통 설정의 링크 모양: 가장 짧은 이름 또는 전체 경로). from: 링크를 쓸 문서 */
  /** 첨부를 문서에 넣을 글: 이미지는 그림으로(`![[…]]`), 나머지는 링크 */
  const embedText = (p: string) => (/\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(p) ? `![[${linkTo(p)}]]` : `[[${linkTo(p)}]]`);

  const linkTo = (p: string, from = docRef.current?.path) => {
    const md = /\.md$/i.test(p);
    if (shared.linkFormat === "full") return md ? p.replace(/\.md$/i, "") : p;
    return md ? mentionTarget(p, resolver, from) : resolver.resolve(p.split("/").pop()!, from) === p ? p.split("/").pop()! : p;
  };

  /**
   * 새 노트를 둘 노드: 지금 문서의 형제(지금 문서의 상위 노드). 워크스페이스 밖(볼트 맨 위)에는 두지 않는다
   */
  const currentParent = (): string => {
    const cur = docRef.current;
    const p = cur ? parentNode(stripMd(cur.path)) : "";
    if (p) return p;
    if (cur && !cur.path.includes("/")) return stripMd(cur.path); // 워크스페이스 노트를 보는 중: 그 하위
    return scopeRef.current.ws || wsNames[0] || "";
  };

  /** 새 노트: 노드 아래에 볼트 언어의 "제목 없음"으로 바로 만들고 제목 칸에 커서를 둔다 */
  const createDoc = async (parent = currentParent(), content = "") => {
    if (!parent) {
      toast(t("ws.needOne"), { kind: "info", action: { label: t("settings.title"), run: () => openSettings("workspaces") } });
      return;
    }
    const path = uniquePath(parent, vaultText(vaultLang()).untitled, resolver.paths);
    try {
      await api.write(path, content, null);
      vaultChanged();
      await refreshTree();
    } catch (e) {
      if (!isNetworkError(e)) return toastError(e);
      await offline.queue({ path, content, baseHash: null, baseContent: null }, (p) => offlineCopyPath(p, vaultText(vaultLang()).offlineConflictCopy));
      setOutboxCount((await offline.pending()).length);
    }
    createdRef.current.created(path);
    focusTitle(path);
    await open(path, { newTab: true });
    setFocusedMode((m) => (m === "preview" ? "edit" : m));
  };

  /** 템플릿 문서 원문(없으면 null). 템플릿 자신의 잠금은 그 템플릿의 것이라 새 노트로 옮기지 않는다 */
  const readTemplate = async (path: string): Promise<string | null> => {
    try {
      return setLocked((await api.read(path)).content, false);
    } catch {
      return null;
    }
  };

  /** 설정 화면이 처음 보일 데일리 워크스페이스: 지금 워크스페이스(모든 워크스페이스 보기면 지금 문서의 것) */
  const dailyWs = allWs ? wsOfPath(doc?.path) : ws;
  /** 같은 날 데일리 노트가 여럿일 때 고르는 목록 */
  const [dailyChoices, setDailyChoices] = useState<DailyNote[]>([]);
  /** 데일리를 열 곳: 한 워크스페이스 보기는 그것, 모든 워크스페이스 보기는 데일리가 켜진 워크스페이스(둘 이상이면 고른다) */
  const dailyAt = dailyTarget({ allWs, ws, names: wsNames, hasDaily: (w) => !!daily.of(w) });
  const dailyOn = dailyAt.kind !== "none";
  const [dailyWsPick, setDailyWsPick] = useState<{ workspaces: string[]; run: (w: string) => void } | null>(null);
  /** 데일리를 다룰 워크스페이스를 정해 run(w). w 를 주면(데일리 노트 안 막대처럼 이미 정해진 곳) 그대로 */
  const withDailyWs = (run: (w: string) => void, w?: string) => {
    if (w) return run(w);
    if (dailyAt.kind === "none") return toast(t("daily.off"), { kind: "info" });
    if (dailyAt.kind === "one") return run(dailyAt.workspace);
    setDailyWsPick({ workspaces: dailyAt.workspaces, run });
    setPalette("daily-ws");
  };

  /**
   * 그날 데일리 노트 열기(워크스페이스 w). 그날 날짜로 시작하는 노트가 있으면 그것(제목이 붙어 있어도), 둘 이상이면 고르는 목록,
   * 없으면 날짜만으로 새로 만들고(템플릿 + 자동 속성) 제목 칸에 커서를 둔다(터치에서는 두지 않는다).
   */
  const openDailyOn = async (day: Date, w: string) => {
    await vaultSettingsReady();
    const s = getVaultSettings();
    const cfg = w ? dailyLookup(s, () => wsNames, uiLang).of(w) : null;
    if (!w || !cfg) return toast(t("daily.off"), { kind: "info" });
    const found = dailyNotes(resolver.paths, cfg).filter((n) => n.ymd === ymd(day));
    if (found.length === 1) return void open(found[0].path);
    if (found.length > 1) {
      setDailyChoices(found);
      setPalette("daily");
      return;
    }
    const wsSet = workspaceSettings(s, w, uiLang);
    const path = dailyNotePath(cfg.folder, cfg.format, day, { weekStart: cfg.weekStart, lang: cfg.lang });
    const tpl = wsSet.daily.template ? await readTemplate(join(w, wsSet.daily.template)) : null;
    const body = tpl ? applyTemplate(tpl, { title: stemOf(path), date: day, weekStart: cfg.weekStart, lang: cfg.lang }) : "";
    let content = body;
    try {
      // 데일리 아이콘은 노트가 아니라 데일리 폴더에 보인다(트리 장식). 새 노트에는 넣지 않는다
      content = withDailyTags(body, day, { weekStart: cfg.weekStart, lang: cfg.lang });
    } catch (e) {
      // 템플릿의 프런트매터가 깨져 있으면 속성 없이 만든다
      toast(t("daily.propsFailed", { message: errorText(e) }), { kind: "warn" });
    }
    try {
      await api.write(path, content, null);
      vaultChanged();
      await refreshTree();
      // 데일리 노트는 덤으로 만들어지는 것 — 터치에서는 「여는 것」 으로 보고 키보드를 올리지 않는다
      if (!isTouch()) focusTitle(path);
    } catch (e) {
      // 그 사이 다른 곳에서 만들었으면 그것을 연다
      if (!(e instanceof ApiError && e.status === 409)) return toastError(e);
    }
    await open(path);
    setFocusedMode((m) => (m === "preview" ? "edit" : m));
  };
  const openDaily = (offset = 0, w?: string) => withDailyWs((x) => void openDailyOn(shiftDays(new Date(), offset), x), w);

  /** 바로 앞·뒤 데일리 노트(빠진 날은 건너뛴다). 지금 문서가 데일리 노트가 아니면 오늘 기준 */
  const dailyStep = (dir: -1 | 1) => {
    const cur = docRef.current ? dailyOfPath(docRef.current.path, daily) : null;
    const base = cur?.ymd ?? ymd(new Date());
    const step = (list: DailyNote[]) => {
      const target = dir < 0 ? [...list].reverse().find((n) => n.ymd < base) : list.find((n) => n.ymd > base);
      if (target) void open(target.path);
      else toast(dir < 0 ? t("daily.noPrev") : t("daily.noNext"), { kind: "info", duration: 2500 });
    };
    if (cur) return step(dailyNotes(resolver.paths, daily.of(workspaceOf(cur.path))));
    withDailyWs((w) => step(dailyNotes(resolver.paths, daily.of(w))));
  };

  /** 기존 데일리 노트를 지금 형식으로 옮기기(지금 워크스페이스): 계획을 보이고 확인하면 한 번에(한 커밋·한 기록, 링크 자동 갱신) */
  const [migration, setMigration] = useState<(ReturnType<typeof planDailyMigration> & { cfg: DailyConfig }) | null>(null);
  const migrateDaily = async (w = dailyWs) => {
    await flush();
    await vaultSettingsReady();
    const cfg = w ? dailyLookup(getVaultSettings(), () => wsNames, uiLang).of(w) : null;
    if (!cfg) return toast(t("daily.off"), { kind: "info" });
    setMigration({ ...planDailyMigration(resolver.paths, cfg), cfg });
  };
  const runMigration = async () => {
    if (!migration) return;
    const moves = migration.moves;
    const dirtyDoc = moves.find((m) => {
      const e = docsRef.current[m.from];
      return e && e.doc.draft !== e.doc.saved;
    });
    if (dirtyDoc) return toast(t("doc.saveFirst", { name: stemOf(dirtyDoc.from) }), { kind: "error" });
    try {
      const r = await api.moveFiles(
        moves.map((m) => [m.from, m.to]),
        vaultText(vaultLang()).commit.dailyMigrate(moves.length),
      );
      for (const m of moves) await afterMove(m.from, m.to, null, null);
      setMigration(null);
      vaultChanged();
      await refreshTree();
      toastMoved([t("daily.migrated", { count: moves.length }), r.linkCount ? t("links.fixed", { count: r.linkCount }) : ""], r.linksLeft);
    } catch (e) {
      toastError(e);
    }
  };

  /** 템플릿 폴더(지금 워크스페이스)의 문서들 */
  const templateDir = ws ? templateDirFor(shared, wsOfPath(doc?.path), uiLang) : "";
  const templatePaths = resolver.paths.filter((p) => /\.md$/i.test(p) && !!templateDir && p.startsWith(templateDir + "/"));

  const insertTemplate = async (path: string) => {
    const tpl = await readTemplate(path);
    if (tpl === null || !doc) return;
    const title = doc.path.split("/").pop()!.replace(/\.md$/i, "");
    const text = applyTemplate(tpl, { title, date: new Date(), lang: vaultLang() });
    // 막 만든 노트(앱이 적은 edited 만 있음)는 템플릿으로 채운다 — 커서 자리에 넣으면 템플릿 프런트매터가 본문 안의 둘째 블록이 된다
    const filled = fillBlankNote(doc.draft, text);
    if (filled === null) editorHandle.current?.insertText(text);
    else {
      editorHandle.current?.setContent(filled);
      editorHandle.current?.focus();
    }
  };

  /** 템플릿으로 새 노트: 템플릿이 제목을 쓰므로 제목만 묻는다(위치는 지금 노드의 형제) */
  const createFromTemplate = async (tplPath: string) => {
    const tpl = await readTemplate(tplPath);
    if (tpl === null) return;
    const name = await promptDialog(t("doc.newTitle"), "", t("common.create"));
    if (!name) return;
    const reason = invalidNameReason(name);
    if (reason) return toast(reason, { kind: "error" });
    const parent = currentParent();
    if (!parent) return toast(t("ws.needOne"), { kind: "info" });
    const path = uniquePath(parent, name.trim(), resolver.paths);
    try {
      await api.write(path, applyTemplate(tpl, { title: stemOf(path), date: new Date(), lang: vaultLang() }), null);
      vaultChanged();
      await refreshTree();
      void open(path, { newTab: true });
    } catch (e) {
      toastError(e);
    }
  };

  /** 문서 해시: 열린 문서면 저장한 뒤의 것, 아니면 읽어서 */
  const hashOf = async (path: string): Promise<string | null> => {
    if (docsRef.current[path]) {
      const shown = docRef.current?.path === path;
      if (!(await flush([path])) || docsRef.current[path].doc.draft !== docsRef.current[path].doc.saved) {
        toast(shown ? t("doc.unsavedNoMove") : t("doc.saveTabFirst", { name: stemOf(path) }), { kind: "error" });
        return null;
      }
      return docsRef.current[path].doc.hash;
    }
    return (await api.read(path, { fresh: true })).hash;
  };

  /** 이동이 끝난 뒤: 탭·열린 문서·기록의 경로를 바꾼다. content가 null이면(여러 개를 옮김) 그 문서를 다시 읽는다 */
  const afterMove = async (from: string, to: string, content: string | null, hash: string | null) => {
    // 새 자리와 이 노트에 모두 저장 안 한 글이 있으면 따라가지 않는다. 정리되면 따라간다(noteRefresh.ts)
    const blocked = () => renameClash(docsRef.current, from, to) === "blocked";
    if (blocked()) return void noteRefresh.current.refresh([from]);
    const queueMoved = !local && (await offline.rename(from, to).catch(() => false));
    if (blocked()) {
      if (queueMoved) await offline.rename(to, from).catch(() => false);
      return void noteRefresh.current.refresh([from]);
    }
    trail.add(from, to);
    moveFolds(from, to);
    readPositions().move(from, to);
    // 그 노트가 연 그림의 주인도 따라간다 — 안 하면 탭 닫기가 새 경로로 비우려 해 그림이 남는다
    renameDataFileOwner(from, to);
    // 이름을 바꾼(옮긴) 새 노트는 사람이 손댄 것이다
    createdRef.current.touched(from);
    setRecent((r) => r.map((p) => (p === from ? to : p)));
    renameViewed(from, to, false);
    updatePins((p) => movePins(p, stripMd(from), stripMd(to), false));
    nav.current.list = nav.current.list.map((p) => (p === from ? to : p));
    closedTabs.current = closedTabs.current.map((p) => (p === from ? to : p));
    // 열린 탭 메뉴도 따라간다 — 탭을 우클릭하면 제목 칸이 blur 되어 이름 바꾸기가 메뉴보다 먼저 끝난다(옛 경로로 닫기·새 창 열기를 하지 않게)
    const moved = <T extends { path: string }>(at: T | null): T | null => (at?.path === from ? { ...at, path: to } : at);
    setTabMenu(moved);
    setTabDrag(moved);
    setPendingAnchor(moved);
    setTitleFocus(moved);
    closeRevisions(from);
    closeRevisions(to);
    // 탭과 문서와 화면을 한 번에 바꾼다. 다시 그리기 전의 편집기는 옛 경로를 알고 있어 그사이 친 글과 저장이 갈 곳이 없고,
    // 새 자리를 보던 칸은 편집기가 다른 노트의 것으로 바뀐다
    flushSync(() => {
      setAllLayouts((l) => renamePath(l, from, to));
      updateDocs((s) => renameDoc(s, from, to));
    });
    // 기다리지 않는다: 다시 읽는 중에 여기로 왔을 수 있다(noteRefresh.ts 의 moved)
    if (content === null || hash === null || !noteSync.moved(to, content, hash)) void noteRefresh.current.refresh([to]);
  };

  afterMoveRef.current = afterMove;

  /** 첨부 하나 옮기기·이름 바꾸기. 이 첨부를 가리키던 링크는 서버가 같이 고친다 */
  const moveAttachment = async (from: string, to: string, opts: { undo?: boolean; base?: string | null } = {}): Promise<boolean> => {
    if (from === to) return true;
    // 알림의 「되돌리기」 는 옮기던 때의 렌더에서 부른다 — 그때의 목록에는 옛 이름이 아직 있다
    if (resolverRef.current.paths.some((p) => p.toLowerCase() === to.toLowerCase())) {
      toast(t("node.exists", { name: to }), { kind: "error" });
      return false;
    }
    try {
      const hash = opts.base ?? (await sha256Hex(await api.readBytes(from)));
      const d = await api.move(from, to, hash);
      setFileView((v) => (v === from ? d.path : v));
      vaultChanged();
      await refreshTree();
      toastMoved(
        [t("file.moved", { name: d.path.split("/").pop()! }), d.linkCount ? t("links.fixed", { count: d.linkCount }) : ""],
        d.linksLeft,
        opts.undo === false ? undefined : { label: t("common.undo"), run: () => void moveAttachment(d.path, from, { undo: false, base: hash }) },
      );
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) toast(t("doc.changedRetry"), { kind: "error" });
      else toastError(e);
      return false;
    }
  };

  /** 옮기거나 이름을 바꿀 수 있는 노드인가. 아니면 까닭을 알린다 */
  const canMove = (node: string): boolean => {
    if (!isWikiFolder(node, resolverRef.current.paths)) return true;
    toast(t("error.wiki_folder_move"), { kind: "error" });
    return false;
  };

  /**
   * 노드 옮기기·이름 바꾸기: 노드 노트(A.md)와 하위(A/ 아래 문서·첨부)를 한 번에(서버는 한 커밋, 앱은 한 기록) 옮기고 링크를 고친다.
   * 하위가 없는 노드는 문서 하나 이동과 같다.
   */
  const moveNodeTo = async (from: string, to: string, opts: { undo?: boolean; quiet?: boolean } = {}): Promise<boolean> => {
    if (from === to) return true;
    if (to.startsWith(from + "/")) {
      toast(t("node.intoSelf"), { kind: "error" });
      return false;
    }
    if (!to.includes("/")) {
      toast(t("node.rootNotAllowed"), { kind: "error" });
      return false;
    }
    if (!canMove(from)) return false;
    // resolver 가 아니라 resolverRef: 알림의 「되돌리기」 는 옮기던 때의 렌더에서 부른다(moveAttachment 와 같다)
    const paths = resolverRef.current.paths;
    if (nodeExists(to, paths) && !takesWikiFolder(to, paths) && to.toLowerCase() !== from.toLowerCase()) {
      toast(t("node.exists", { name: to }), { kind: "error" });
      return false;
    }
    await flush();
    const inside = (p: string) => p === `${from}.md` || p.startsWith(from + "/");
    const unsaved = unsavedInNode(dirtyPaths(docsRef.current), from);
    if (unsaved) {
      toast(t("doc.saveFirst", { name: stemOf(unsaved) }), { kind: "error" });
      return false;
    }
    const files = nodeFiles(from, resolverRef.current.paths);
    try {
      let linkCount = 0;
      let others = 0;
      let left: string[] | undefined;
      // 다른 부모로 옮기는 것은 잎 노드여도 노드 이동으로 — 옮긴 노트의 커스텀 순서(rank)는 노드 이동만 지운다
      if (files.length === 1 && files[0] === `${from}.md` && parentOf(from) === parentOf(to)) {
        // 잎 노드 이름 바꾸기: 문서 하나 이동
        const hash = await hashOf(files[0]);
        if (hash === null) return false;
        const d = await api.move(files[0], `${to}.md`, hash);
        await afterMove(files[0], d.path, d.content, d.hash);
        linkCount = d.linkCount ?? 0;
        others = (d.linksUpdated ?? []).filter((p) => p !== d.path).length;
        left = d.linksLeft;
      } else {
        const r = await api.moveNode(from, to);
        for (const [a, b] of r.moved) if (/\.md$/i.test(a)) await afterMove(a, b, null, null);
        linkCount = r.linkCount;
        others = r.linksUpdated.filter((p) => !r.moved.some(([, b]) => b === p)).length;
        left = r.linksLeft;
      }
      // 노트 없는 하위 노드의 고정도 따라가게 노드째로(노트의 고정은 afterMove 가 이미 옮겼다)
      updatePins((p) => movePins(p, from, to));
      setFileView((v) => (v && inside(v) ? moveNodePath(v, from, to) : v));
      vaultChanged();
      await refreshTree();
      if (!opts.quiet) {
        const renamed = parentOf(from) === parentOf(to);
        const held = hold(to);
        const undo = async () => {
          const at = await still(held);
          if (at !== null) await moveNodeTo(at, from, { undo: false });
        };
        toastMoved(
          [
            renamed ? t("node.renamed", { name: stemOf(to) }) : t("node.moved", { parent: parentOf(to) }),
            linkCount ? t("links.fixedIn", { count: linkCount, docs: others }) : "",
          ],
          left,
          opts.undo === false ? undefined : { label: t("common.undo"), run: () => void undo() },
        );
      }
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) toast(t("node.moveFailed", { message: errorText(e) }), { kind: "error" });
      else toastError(e);
      return false;
    }
  };

  /**
   * 이름 바꾸기(노드). 데일리 노트의 날짜가 바뀌면 자동 태그(있는 것만)도 같이 고친다.
   * title: 문서 머리 제목 칸에서 온 것 — 입력 때 이미 손댄 것으로 쳤고(typed), 실패한 뒤 Esc 로 되돌릴 수 있게 여기서 굳히지 않는다
   */
  const renameNode = async (node: string, name: string, opts: { title?: boolean } = {}) => {
    const path = `${node}.md`;
    // 이름을 고친 새 노트는 사람이 손댄 것이다 — 옮기기가 실패해도 지우지 않는다(discardIfBlank)
    if (!opts.title) createdRef.current.touched(path);
    const before = dailyOfPath(path, daily);
    const to = join(parentOf(node), name);
    if (!(await moveNodeTo(node, to))) return false;
    const after = dailyOfPath(`${to}.md`, daily);
    const cur = docRef.current;
    if (after && before?.ymd !== after.ymd && cur?.path === `${to}.md`) {
      try {
        const cfg = daily.of(workspaceOf(cur.path));
        const next = updateDailyTags(cur.draft, after.date, cfg?.weekStart, cfg?.lang);
        if (next) {
          editorHandle.current?.setContent(next);
          toast(t("daily.tagsUpdated", { date: after.ymd }), { kind: "info", duration: 3000 });
        }
      } catch {
        /* 프런트매터가 깨져 있으면 그대로 */
      }
    }
    return true;
  };

  /** 탭·기록·저장소에서 지운 노드의 문서를 뺀다(저장 안 한 초안도: 남기면 자동 저장이 되살린다) */
  const forget = (gone: (p: string) => boolean) => {
    createdRef.current.forget(gone);
    setAllLayouts((l) => removePaths(l, gone));
    updateDocs((s) => {
      const dead = Object.keys(s).filter(gone);
      if (!dead.length) return s;
      const out = { ...s };
      for (const p of dead) delete out[p];
      return out;
    });
    setRecent((r) => r.filter((p) => !gone(p)));
    forgetViewed(gone);
    readPositions().forget(gone);
  };

  /**
   * 비어 있는 새 노트 지우기(emptyNote.ts): 이 창에서 만든 노트가 어느 칸에도 안 남았고, 초안과 볼트의 내용이 비었고(앱 속성만),
   * 하위·첨부가 없고, 고정하지 않았으면 확인 없이 지운다. 알림은 띄우지 않는다(만들었다가 그냥 닫은 것이라 소음이다).
   * 확실하지 않으면 그대로 둔다 — 읽기·지우기 실패, 오프라인에서 읽은 내용, 저장 중, 이미 보내기 시작한 오프라인 대기분.
   * 지우지 못해도 예전처럼 빈 노트가 남을 뿐이므로 오류도 알리지 않는다
   */
  const discardIfBlank = async (path: string) => {
    // 제목 칸에 입력했으면 확정(blur·Enter) 전에도 이미 빠져 있다 — 키보드로 닫으면 blur 없이 칸이 사라지기 때문이다
    if (!createdRef.current.take(path, Object.values(layoutsRef.current))) return;
    const node = stripMd(path);
    const untouched = () => {
      const e = docsRef.current[path];
      return (
        !openAnywhere(path, Object.values(layoutsRef.current)) &&
        (!e || isBlankNote(e.doc.draft)) &&
        !noteSync.saving.has(path) &&
        !hasNodeChildren(path, resolverRef.current.paths) &&
        !pinsRef.current.includes(node)
      );
    };
    if (!untouched()) return;
    try {
      const queued = await offline.pendingFor(path).catch(() => undefined);
      if (queued) {
        // 오프라인에서 만들어 아직 서버에 없는 노트: 대기분만 걷는다(서버에 있던 문서의 대기분이거나 보내는 중이면 둔다)
        if (queued.baseHash !== null || !isBlankNote(queued.content) || flushing.current || !untouched()) return;
        await offline.done(queued);
        setOutboxCount((await offline.pending().catch(() => [])).length);
      } else {
        const d = await api.read(path, { fresh: true });
        if (d.cachedOffline || d.generated || !isBlankNote(d.content) || !untouched()) return;
        // 트리 「삭제」 와 같은 길(읽은 해시와 다르면 409 — 그 사이 다른 곳에서 고쳤으면 지우지 않는다)
        await api.deleteNode(node, [{ path, hash: d.hash }]);
        vaultChanged();
      }
    } catch {
      return;
    }
    forget((p) => p === path);
    closedTabs.current = closedTabs.current.filter((p) => p !== path);
    nav.current = dropFromNav(nav.current, path);
    await refreshTree();
  };
  discardRef.current = discardIfBlank;

  /**
   * 노드 삭제: 노드 노트와 하위 전체를 한 번에(한 커밋). 하위 개수를 보여 주고 확인받는다.
   * 지우기 전에 내용을 읽어 두어 알림의 "되돌리기"가 하위까지 되살린다. menu: 트리 메뉴가 쥐고 있던 노드
   */
  const deleteNode = async (node: string, menu?: MenuHeld) => {
    // 트리 메뉴에서 워크스페이스 행을 지울 때도 워크스페이스 삭제로(지금 워크스페이스·공통 설정·배치를 같이 걷는다)
    if (!node.includes("/")) return removeWorkspace(node);
    await withHeldFiles(node, async (held) => {
      const at = menu ? await still(menu) : node;
      if (at === null) return;
      if (at !== node) {
        toast(t("node.changedRetry"), { kind: "error" });
        return void refreshTree();
      }
      if (await unsavedBlocksDelete(node)) return;
      const n = findNode(nodeTree, node);
      const counts = n ? countNode(n) : { nodes: 0, attachments: 0 };
      const name = stemOf(node);
      const inside = [
        counts.nodes > 0 && t("trash.children", { count: counts.nodes }),
        counts.attachments > 0 && t("trash.attachments", { count: counts.attachments }),
      ].filter(Boolean);
      const message = inside.length ? t("node.deleteAskInside", { name, inside: inside.join(", ") }) : t("node.deleteAsk", { name });
      const shared = sharesUnder(node);
      const note = [shared.live && t("share.deleteLive"), shared.pinned && t("share.deletePinned")].filter(Boolean).join(" ");
      if (await confirmDialog(`${message}\n${node}${note ? `\n\n${note}` : ""}`, t("common.delete"), { ready: held.ready, danger: true }))
        await removeNode(node, held, { menu });
    });
  };

  /**
   * 지울지 묻는 동안 그 노드의 파일을 쥔다(heldNode.ts 의 holdFiles). 사람이 삭제를 누른 바로 그때 부른다 —
   * 다른 것을 기다린 뒤에 쥐면 그사이 그 자리에 온 노트를 쥔다
   */
  const withHeldFiles = async (node: string, ask: (held: HeldFiles) => Promise<void>) => {
    const held = holdPaths(
      nodeFiles(node, resolverRef.current.paths).filter((p) => !isVaultSettingsPath(p)),
      (p) => nodeFiles(node, [p]).length > 0,
    );
    try {
      await ask(held);
    } finally {
      held.release();
    }
  };

  /**
   * 확인받은 노드 삭제(워크스페이스 삭제도 이 길로). after: 지운 직후, menu: 메뉴를 열 때 쥔 노드, undone: 되돌리기로 파일을 되살린 직후(노드 노트를 열기 전).
   * 둘 다 실패해도 삭제·되살리기 자체는 끝난 것이라 알림만 띄운다. reopen: false 면 되살린 노드 노트를 열지 않는다
   */
  const removeNode = async (
    node: string,
    held: HeldFiles,
    hooks: { menu?: MenuHeld; after?: () => Promise<void>; undone?: () => Promise<void>; reopen?: boolean } = {},
  ) => {
    const name = stemOf(node);
    // 부르는 쪽(deleteNode·removeWorkspace)이 확인을 묻기 전에 이미 봤다. 묻는 동안 친 글을 위한 마지막 방어선이다
    if (await unsavedBlocksDelete(node)) return;
    const menu = hooks.menu?.note;
    try {
      await Promise.all([held.ready, menu?.file.ready]);
    } catch {
      return void toast(t("node.deleteUnknown"), { kind: "error" });
    }
    const changed = (newer?: { path: string; hash: string }, locked?: string) => {
      held.refused(newer);
      toast(locked ? t("error.locked", { path: locked }) : t("node.changedRetry"), { kind: "error" });
      // 다시 시도할 때는 지금 것을 보고 묻는다
      void refreshTree();
      void noteRefresh.current.refresh(null);
    };
    const files = held.files();
    if (!files || (menu && menu.file.hash(menu.path) !== (files.get(menu.path) ?? null))) return changed();
    try {
      const saved: { path: string; content?: string; data?: Uint8Array; hash: string }[] = [];
      for (const [p, hash] of files) {
        if (/\.md$/i.test(p)) {
          const d = await api.read(p, { fresh: true });
          // 생성 문서(위키 index·log)는 트리에 있지만 파일이 아니다: 볼트가 지우지 않고, 되돌리기로 쓰면 이력·저장소에 실제 파일로 남는다
          if (d.generated) continue;
          // 묻는 사이 잠긴 것도 글이 바뀐 것이다
          if (d.hash !== hash) return changed({ path: p, hash: d.hash }, textLocked(d.content) ? p : undefined);
          saved.push({ path: p, content: d.content, hash });
        } else {
          const data = await api.readBytes(p);
          const now = await sha256Hex(data);
          if (now !== hash) return changed({ path: p, hash: now });
          saved.push({ path: p, data, hash });
        }
      }
      // 읽는 사이에 온 알림까지 본다
      if (!held.files()) return changed();
      await api.deleteNode(node, saved);
      vaultChanged();
      await refreshTree();
      forget((p) => p === `${node}.md` || p.startsWith(node + "/"));
      await hooks.after?.().catch(toastError);
      toast(t("node.deleted", { name }), {
        kind: "info",
        action: {
          label: t("common.undo"),
          run: () =>
            void api
              .restoreFiles(saved.map(({ path, content, data }) => ({ path, content, data })))
              .then(async () => {
                vaultChanged();
                await refreshTree();
                await hooks.undone?.().catch(toastError);
                if (hooks.reopen !== false && saved.some((s) => s.path === `${node}.md`)) {
                  // 저장 안 한 글이나 충돌이 있는 탭을 갈아 끼우면 그 글을 다시 열 길이 없다
                  const cur = docsRef.current[docRef.current?.path ?? ""];
                  void openRef.current(`${node}.md`, { newTab: !!cur && (isUnsaved(cur) || !!cur.conflict) });
                }
              })
              .catch(toastError),
        },
      });
    } catch (e) {
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) changed();
      else toastError(e);
    }
  };

  /**
   * 워크스페이스 삭제(설정 → 워크스페이스): 노드 삭제와 같은 길(되돌리기 알림)로 지우고, 그 워크스페이스를 가리키던
   * 지금 워크스페이스(이 기기)·칸 배치(이 기기)·워크스페이스별 설정과 순서(공통 설정)를 걷는다. 되돌리면 공통 설정도 되살린다.
   * 첨부 수는 트리에서 숨긴 워크스페이스 첨부 폴더까지 센다.
   */
  const removeWorkspace = async (name: string) => {
    const n = wsNode(name);
    const attachments = nodeFiles(name, resolver.paths).filter((p) => !/\.md$/i.test(p) && !isVaultSettingsPath(p)).length;
    const ask = t("ws.deleteAsk", { name, notes: t("ws.notes", { count: n ? countNode(n).nodes : 0 }), files: t("trash.attachments", { count: attachments }) });
    await withHeldFiles(name, async (held) => {
      if (await unsavedBlocksDelete(name)) return;
      if (await confirmDialog(ask, t("common.delete"), { ready: held.ready, danger: true })) await removeHeldWorkspace(name, held);
    });
  };

  const removeHeldWorkspace = async (name: string, held: HeldFiles) => {
    const wasCurrent = name === ws;
    const next = workspaceAfterDelete(wsNames, ws, name);
    const saved = workspaceRefs(getVaultSettings(), name);
    let savedPins: SavedPins = [];
    await removeNode(name, held, {
      // 되살린 루트 노트는 열지 않는다(workspaceNote.ts). 지금 워크스페이스로 되돌리는 것은 undone 이 한다
      reopen: false,
      after: async () => {
        setLayouts((m) => dropWorkspaceLayout(m, name));
        if (wasCurrent) setPrefs({ workspace: next });
        updatePins((p) => {
          const r = dropWorkspacePins(p, name);
          savedPins = r.saved;
          return r.pins;
        });
        for (const [p, v] of dropWorkspaceRefs(getVaultSettings(), name)) await updateVaultSetting(p, v);
      },
      undone: async () => {
        updatePins((p) => restoreWorkspacePins(p, savedPins));
        for (const [p, v] of restoreWorkspaceRefs(getVaultSettings(), name, saved)) await updateVaultSetting(p, v);
        if (wasCurrent) setPrefs({ workspace: name });
      },
    });
  };

  /** 고정·고정 해제(이 기기). 워크스페이스 노드는 고정하지 않는다 */
  const togglePin = (node: string) => {
    if (!node.includes("/")) return;
    updatePins((p) => (p.includes(node) ? removePin(p, node) : addPin(p, node)));
  };

  /** 첨부 하나 지우기: 가리키는 노트 수·이름을 보이고 확인받는다(서버는 휴지통으로, 기기 볼트는 되돌리기 알림만) */
  const deleteAttachment = async (path: string) => {
    // 누른 때의 내용을 지운다. 그사이 다른 첨부가 그 자리에 왔으면 서버가 거절한다
    const asked = api.readBytes(path);
    asked.catch(() => undefined);
    const refs = await api.backlinks(path).catch(() => null);
    if (!(await confirmDialog(attachmentDeleteText(path.split("/").pop()!, refs, appMode.local), t("common.delete"), { danger: true }))) return;
    try {
      const data = await asked;
      await api.remove(path, await sha256Hex(data));
      vaultChanged();
      await refreshTree();
      toast(t("file.deleted", { name: path.split("/").pop()! }), {
        kind: "info",
        action: {
          label: t("common.undo"),
          run: () =>
            void api
              .restoreFiles([{ path, data }])
              .then(() => (vaultChanged(), refreshTree()))
              .catch(toastError),
        },
      });
    } catch (e) {
      toastError(e);
    }
  };

  /**
   * 첨부 내용 바꾸기: 같은 경로에 새 파일(링크 그대로). 같은 형식(확장자)만 받는다. 고르기 전에 읽은 내용 해시로 보내므로
   * 그 사이 다른 창·기기가 바꿨으면 409. 알림의 되돌리기는 옛 바이트로 다시 바꾼다
   */
  const replaceAttachment = async (path: string) => {
    const name = path.split("/").pop()!;
    let old: Uint8Array;
    try {
      old = await api.readBytes(path);
    } catch (e) {
      return toastError(e);
    }
    const base = await sha256Hex(old);
    const input = document.createElement("input");
    input.type = "file";
    if (extOf(path)) input.accept = `.${extOf(path)}`;
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) return;
      if (!sameKind(path, file.name)) return void toast(t("file.replaceExt", { ext: extOf(path) || "—", name: file.name }), { kind: "error" });
      void (async () => {
        try {
          const res = await api.replaceAttachment(path, file, base);
          vaultChanged();
          await refreshTree();
          const now = res.hash ?? (await sha256Hex(new Uint8Array(await file.arrayBuffer())));
          toast(t("file.replaced", { name }), {
            kind: "info",
            action: {
              label: t("common.undo"),
              run: () =>
                void api
                  .replaceAttachment(path, new Blob([old as Uint8Array<ArrayBuffer>]), now)
                  .then(() => (vaultChanged(), refreshTree()))
                  .catch((e) => (e instanceof ApiError && e.status === 409 ? toast(t("file.changedRetry"), { kind: "error" }) : toastError(e))),
            },
          });
        } catch (e) {
          if (e instanceof ApiError && e.status === 409) toast(t("file.changedRetry"), { kind: "error" });
          else toastError(e);
        }
      })();
    });
    input.click();
  };

  const duplicateNode = async (node: VaultNode) => {
    if (!node.note) return;
    try {
      const d = await api.read(node.note);
      const copy = uniquePath(parentOf(node.path), `${node.name} ${vaultText(vaultLang()).copySuffix}`, resolver.paths);
      await api.write(copy, setLocked(d.content, false), null);
      vaultChanged();
      await refreshTree();
      void open(copy, { newTab: true });
    } catch (e) {
      toastError(e);
    }
  };

  const outboxSteps = {
    pending: async () => (await offline.pending().catch(() => [])).map((i) => i.path),
    sending: () => flushing.current,
    send: () => flushOutbox(),
  };

  /** 저장하지 않았거나 아직 서버로 보내지 못한 노트·그림이 있으면 내보내지 않는다 — 옛 내용이 든 ZIP 을 모르고 쓰게 된다 */
  const exportZip = async (node: string) => {
    const blocked = await whileSaving(node, async () => {
      const left = await exportBlocker(node, {
        notes: savingSteps,
        drawings: { flush: () => flushDataFiles(), unsaved: unsavedDataFileOwners },
        outbox: appMode.local ? null : outboxSteps,
      });
      if (left) toast(t(left.why === "unsent" ? "export.unsent" : "doc.saveFirst", { name: stemOf(left.path) }), { kind: "error" });
      return !!left;
    });
    if (blocked) return;
    const making = appMode.local ? toast(t("export.making"), { duration: 0 }) : null;
    try {
      const r = await exportNodeZip(node);
      if (r === "saved") toast(t("export.done", { name: stemOf(node) }), { kind: "success" });
    } catch (e) {
      toastError(e);
    } finally {
      if (making !== null) dismissToast(making);
    }
  };

  /** 지금 칸의 노트(과거 판을 보는 중이면 그 판)를 인쇄한다. 편집 모드여도 미리보기를 인쇄한다 */
  const printNote = () => {
    if (!doc || doc.virtual) return;
    const source = revision ? (revision.content ?? "") : doc.draft;
    setPrintJob((j) => ({ id: (j?.id ?? 0) + 1, doc, revision, source, icon: docIcon, name: stemOf(doc.path) }));
  };
  const printed = useCallback((id: number) => setPrintJob((j) => (j?.id === id ? null : j)), []);

  /** 노드 아이콘: 노드 노트의 icon 속성. 노트가 없으면 그때 만든다 */
  const openIconPicker = (held: MenuHeld) => {
    const r = document.querySelector(".title-icon")?.getBoundingClientRect();
    setIconPick({ x: r ? r.left : Math.max(16, window.innerWidth / 2 - 160), y: r ? r.bottom + 4 : 96, held });
  };

  /** 고쳐 쓸 노트를 읽는다. 아직 없으면 null — 부르는 쪽이 새로 만든다. 다른 곳으로 옮긴 노트를 옛 자리에 다시 만들지는 않는다 */
  const readOrNew = async (path: string): Promise<Awaited<ReturnType<typeof api.read>> | null> => {
    try {
      return await api.read(path, { fresh: true });
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
      const state = await stateOf(path);
      if (state?.movedTo || state?.hash) throw new Error(t("doc.changedRetry"));
      return null;
    }
  };

  const pickIcon = (held: MenuHeld, icon: string | null) => setField(held, (text) => setFrontmatterField(text, "icon", icon));

  /**
   * 여러 노트를 한 번에(한 커밋으로) 고쳐 쓴다 — 하위 노트 정렬·순서 바꾸기. 열린 노트는 먼저 저장하고(못 하면 알리고 그만둔다),
   * 지금 내용을 읽어 make 로 쓰기 목록을 만든다. 쓴 뒤 열린 노트는 쓴 내용으로 다시 연다(남기면 다음 저장이 옛 해시로 충돌한다)
   */
  const writeNotes = async (paths: string[], make: (read: (p: string) => NoteState) => NoteWrite[]): Promise<boolean> => {
    if (!(await flush(paths))) {
      const dirtyPath = paths.find((p) => docsRef.current[p] && isDirty(docsRef.current[p]));
      toast(t("doc.saveTabFirst", { name: stemOf(dirtyPath ?? paths[0]) }), { kind: "error" });
      return false;
    }
    try {
      const read = new Map<string, NoteState>();
      for (const p of new Set(paths)) read.set(p, await readOrNew(p));
      const writes = make((p) => read.get(p) ?? null);
      if (!writes.length) return true;
      const vt = vaultText(vaultLang()).commit;
      const done = await api.writeMany(writes, writes.length === 1 ? vt.modify(writes[0].path) : vt.batch(writes.length));
      const hashes = new Map(done.map((d) => [d.path, d.hash]));
      // 읽고 쓰는 동안 친 글은 남긴다(openDocs.ts 의 serverWrote)
      for (const w of writes) patchDoc(w.path, (d) => ({ ...serverWrote(d, w.content, hashes.get(w.path) ?? d.hash), virtual: false }));
      vaultChanged();
      await refreshTree();
      return true;
    } catch (e) {
      toastError(e);
      return false;
    }
  };

  /** 하위 노트 정렬: 부모 노트의 sort(node null 이면 지금 워크스페이스). 처음 커스텀이면 보이는 순서대로 rank 도 함께 적는다 */
  const setChildSort = async (node: VaultNode | null, sort: ChildSort) => {
    const parent = node ?? wsNode(ws);
    if (!parent) return;
    const parentNote = `${parent.path}.md`;
    const descending = !!treeDecor.descending?.(parent.path);
    const shown = shownChildren(parent.children, parent.sort ?? null, descending, viewedSnapshot());
    // 자동 생성 노트(위키 index·log)에는 rank 를 적지 않는다 — 쓰면 일괄 쓰기 전체가 거부된다
    const seeds = sort === "custom" ? seedWritable(shown, treeReadOnly) : [];
    await writeNotes([parentNote, ...seeds.map((x) => x.note)], (read) => childSortWrites(parentNote, read(parentNote), sort, seeds, read, descending));
  };

  /**
   * 메뉴나 고르는 창을 열 때 본 노트의 속성 하나를 서버에서 바꿔 쓴다(잠그기·풀기, 보고 있지 않은 노트의 아이콘과 폴더로 쓰기. 노트가 없으면 만든다).
   * 그사이 바뀌었거나 옮겨졌으면 따라가지 않고 changed 로 알린다 — 다른 노트가 바뀌어도 사람은 모른다.
   * ready: 쓰기 전에 할 일(false 면 그만둔다), failed: 해시를 묻지 못했거나(asked 가 false) 쓰지 못했다.
   * withDraft: noteSync.ts 의 rewrite
   */
  const writeHeld = async (
    { note: { path, file } }: MenuHeld,
    change: (text: string) => string,
    o: { changed: () => string; withDraft?: boolean; ready: () => Promise<boolean>; failed: (e: unknown, asked: boolean) => void },
  ) => {
    if (menuFile.current === file) menuFile.current = null;
    const node = stripMd(path);
    /** 노트 없는 노드만 새로 만든다. 트리에 있던 노트가 없어졌으면 지워진 것이다 */
    const base = () => {
      const hash = file.hash(path);
      return hash === null && (findNode(nodeTree, node)?.note || !nodeExists(node, resolverRef.current.paths)) ? undefined : hash;
    };
    let asked = false;
    try {
      if (!(await o.ready())) return;
      await file.ready;
      asked = true;
      if (!(await noteSync.rewrite(path, change, base, o))) {
        file.refused();
        toast(o.changed(), { kind: "error" });
        void noteRefresh.current.refresh(null);
      }
      vaultChanged();
      await refreshTree();
    } catch (e) {
      o.failed(e, asked);
    } finally {
      file.release();
    }
  };

  /** 충돌한 화면은 서버의 노트와 다른 글이다. 어느 쪽에 적을지 사람이 먼저 정한다 */
  const conflicted = (path: string): boolean => {
    if (!docsRef.current[path]?.conflict) return false;
    toast(t("doc.saveFirst", { name: stemOf(path) }), { kind: "error" });
    return true;
  };

  /**
   * 아이콘과 「폴더로 쓰기」. 편집기에 떠 있는 노트면 초안에 적는다 — 서버에 쓰고 화면을 맞추면 실행 취소에 남지 않아 Mod+Z 가 앞서 친 글을 되돌린다.
   * 초안에 적었으면 true. 그 밖의 노트는 서버에 쓴다
   */
  const setField = async (held: MenuHeld, change: (text: string) => string): Promise<boolean> => {
    const { path, file, key } = held.note;
    /** 편집기에 떠 있는 이 노트. 과거 버전을 보는 중이면 편집기가 가려져 있다 */
    const onScreen = () => {
      const cur = docRef.current;
      return cur?.path === path && !revisionRef.current && editorHandle.current?.docKey === docKeyOf(cur) ? cur : null;
    };
    const refuse = (message: string) => {
      toast(message, { kind: "error" });
      return false;
    };
    if (onScreen()) {
      if (menuFile.current === file) menuFile.current = null;
      // 답이 늦으면 기다리지 않는다. 그사이 바뀌었으면 친 글처럼 저장할 때 가린다
      const node = await Promise.race([held.now(), new Promise<undefined>((r) => setTimeout(r, ASK_MS))]);
      const cur = onScreen();
      if (cur) {
        file.release();
        if (node !== undefined && stillHere(held, node) === null) return false;
        if (conflicted(path)) return false;
        if (lockOfRef.current(path) !== null) return refuse(t("error.locked", { path }));
        // 저장 안 한 글이 있으면 화면의 것이 사람이 본 노트다. 기다리는 사이 화면이 온 노트로 바뀐 뒤에 친 글이면 아니다
        const seen = isUnsaved(docsRef.current[path]) && docKeyOf(cur) === key;
        if (!seen && !file.shown(path)) return refuse(t("doc.changedRetry"));
        try {
          editorHandle.current!.setContent(change(cur.draft));
          return true;
        } catch (e) {
          toastError(e);
          return false;
        }
      }
    }
    await writeHeld(held, change, {
      // 저장 안 한 글이 있는 탭은 서버를 따라가지 못한다. 다시 시도해도 같으니 저장하라고 알린다
      changed: () => {
        const open = docsRef.current[path];
        return open && isUnsaved(open) ? t("doc.saveTabFirst", { name: stemOf(path) }) : t("doc.changedRetry");
      },
      withDraft: true,
      ready: async () => (await still(held)) !== null && !conflicted(path),
      failed: toastError,
    });
    return false;
  };
  const setFolder = async (held: MenuHeld, on: boolean) => {
    // 트리에 바로 나오게 저장까지 한다. 저장하지 못하면 save 가 알린다
    if (await setField(held, (text) => setFrontmatterField(text, FOLDER_FIELD, on ? true : null))) await saveRef.current(held.note.path);
  };

  /**
   * 잠그기·풀기: 노드 노트의 locked 만 바꾼다. 잠그기 전에 그 노드 안의 저장 안 한 것과 보낼 것을 먼저 저장하고, 못 하면 잠그지 않는다 —
   * 잠근 뒤에는 저장할 수 없다
   */
  const setNodeLock = (held: MenuHeld, on: boolean) => {
    const node = stripMd(held.note.path);
    /** 메뉴를 열며 시작된 저장은 끝나기를 기다린다 */
    const saved = async () =>
      !(await whileSaving(node, async () => {
        const left = await exportBlocker(node, {
          notes: savingSteps,
          // 노드 밖의 그림은 잠근 뒤에도 저장되므로 막지 않는다
          drawings: { flush: () => flushDataFiles(), unsaved: () => unsavedDataFiles().map((path) => ({ path, owners: [] })) },
          outbox: local ? null : outboxSteps,
        });
        if (left) toast(t("doc.saveFirst", { name: stemOf(left.path) }), { kind: "error" });
        return !!left;
      }));
    return writeHeld(held, (text) => setLocked(text, on), {
      changed: () => t("lock.changed"),
      ready: on ? saved : async () => true,
      failed: (e, asked) => (asked ? toastError(e) : void toast(t("lock.unknown"), { kind: "error" })),
    });
  };

  // 잠금이 풀리면(이 창이든 다른 곳이든) 잠겨서 거절된 대기분을 바로 보낸다. 저장 안 한 글은 자동 저장이 잇는다
  const knownLocks = useRef(locks);
  useEffect(() => {
    const was = knownLocks.current;
    knownLocks.current = locks;
    for (const [p, { toast: id }] of rejectedTold.current) {
      if (was.by(p) === null || locks.by(p) !== null) continue;
      // 다시 잠기면 다시 알린다
      dismissToast(id);
      rejectedTold.current.delete(p);
      void unsentAfterSending(stripMd(p), outboxSteps);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locks]);

  /** 커스텀 순서 바꾸기: 같은 부모 안에서 path 를 beforePath 앞으로(null 이면 맨 뒤). 보통은 옮긴 노트 하나의 rank 만 바뀐다 */
  const reorderNode = async (path: string, beforePath: string | null) => {
    const parent = findNode(nodeTree, parentOf(path));
    if (!parent || parent.sort !== "custom") return;
    let plan: ReturnType<typeof planWritable>;
    try {
      plan = planWritable(shownChildren(parent.children, "custom", false, viewedSnapshot()), treeReadOnly, path, beforePath);
    } catch (e) {
      return toastError(e);
    }
    if (!plan.length) return;
    await writeNotes(
      plan.map((p) => p.note ?? `${p.node}.md`),
      (read) => rankWrites(plan, read),
    );
  };

  /**
   * 「위로」·「아래로」(메뉴·단축키): 노드를 한 칸. 단축키는 트리에서 고른 노드(트리에 포커스가 없으면 지금 노트).
   * 한 칸은 rank 를 적을 수 있는 형제 사이에서 센다 — 자동 생성 노트는 늘 rank 없는 노트로 뒤에 있어 그 너머로 옮길 수 없다
   */
  const moveSibling = (dir: -1 | 1, node?: string) => {
    const path = node ?? treeRef.current?.focusedNode() ?? (docRef.current ? stripMd(docRef.current.path) : null);
    if (!path || !path.includes("/") || treeReadOnly(`${path}.md`)) return;
    const parent = findNode(nodeTree, parentOf(path));
    if (parent?.sort !== "custom") return void toast(t(reorderHintKey(parentOf(path))), { kind: "info" });
    const before = siblingTarget(writableSiblings(shownChildren(parent.children, "custom", false, viewedSnapshot()), treeReadOnly), path, dir);
    if (before !== undefined) void reorderNode(path, before);
  };

  const copyText = (text: string, what: "path" | "link") =>
    navigator.clipboard
      .writeText(text)
      .then(() => toast(t(what === "path" ? "copy.path" : "copy.link", { text }), { kind: "success", duration: 2500 }))
      .catch(() => toast(t("copy.failed"), { kind: "error" }));

  /** 옮길 곳을 고르는 첨부의 내용. 그사이 다른 첨부가 그 자리에 왔으면 서버가 거절한다 */
  const fileBase = useRef<Promise<string | null>>(Promise.resolve(null));
  const startMove = (path: string, kind: "node" | "file") => {
    if (kind === "node" && !canMove(path)) return;
    if (kind === "node") setMoveTarget({ held: hold(path), kind });
    else {
      const base = api.readBytes(path).then(sha256Hex);
      base.catch(() => undefined);
      fileBase.current = base.catch(() => null);
      setMoveTarget({ held: { at: () => path, now: async () => path, lock: () => null }, kind });
    }
    setPalette("move");
  };

  const showRevision = async (commit: CommitInfo) => {
    if (!doc) return;
    const follow = trail.follow();
    try {
      const content = await api.revision(doc.path, commit.rev);
      setRevision({ path: follow(doc.path), commit, content });
      // 좁은 화면의 서랍은 고른 버전을 덮는다
      if (narrow()) setDrawer(null);
    } catch (e) {
      toastError(e);
    }
  };

  /** 그 칸이 보고 있는 과거 판으로 되돌린다 */
  const rollback = async (pane: string) => {
    const rev = revisionOf(pane);
    const d = rev ? docsRef.current[rev.path]?.doc : undefined;
    if (!rev || !d) return;
    const follow = trail.follow();
    if (isUnsaved(docsRef.current[d.path]) && !(await confirmDialog(t("history.discardRollback"), t("history.rollback"), { danger: true }))) return;
    try {
      const at = follow(d.path);
      await api.rollback(at, rev.commit.rev, d.hash);
      vaultChanged();
      closeRevisions(at);
      // 저장 안 한 변경은 위에서 버리기로 확인받았다
      await noteSync.takeServer(at).catch(() => void noteRefresh.current.refresh([at]));
      toast(t("history.rolledBack"), { kind: "success" });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) toast(t("doc.changedReload"), { kind: "error" });
      else toastError(e);
    }
  };

  /** 위젯에서 문서를 바꿨을 때: 열린 문서면(저장 안 한 변경이 없을 때) 다시 불러온다. */
  const onWidgetChanged = (path: string) => {
    setVaultVersion((v) => v + 1);
    const d = docsRef.current[path]?.doc;
    if (d) {
      if (d.draft === d.saved) void load(path);
      else toast(t("doc.changedByWidget"), { kind: "warn", duration: 0 });
    }
  };

  const followLinkRef = useRef<(target: string, anchor: LinkAnchor | null, other: boolean, page?: string) => void>(() => undefined);
  /** 링크 대상 열기: Mod+클릭이면 다른 칸 */
  const followLink = (target: string, anchor: LinkAnchor | null, other: boolean, page?: string) => {
    if (target.toLowerCase().endsWith(".md")) {
      if (other) {
        if (anchor) setPendingAnchor({ path: target, ...anchor });
        return void openOther(target);
      }
      if (anchor && target === doc?.path) paneRefs.current.get(curLayout().focused)?.api.current?.scrollToAnchor(anchor);
      else {
        if (anchor) setPendingAnchor({ path: target, ...anchor });
        void open(target);
      }
    } else if (/\.pdf$/i.test(target)) {
      // [[x.pdf#page=3]] → 앱 안 PDF 보기의 그 쪽
      const p = /^page=(\d+)$/.exec(page ?? "")?.[1];
      setPdfView({ path: target, ...(p ? { page: Number(p) } : {}) });
    } else setFileView(target);
  };
  followLinkRef.current = followLink;

  /** 그린 블록·미리보기의 링크 하나를 따라간다(없는 문서면 만들지 묻는다: 링크를 쓴 문서의 워크스페이스에) */
  const followLinkEl = (a: HTMLAnchorElement, mod: boolean) => {
    const target = a.dataset.wikilink!;
    const anchor = anchorOf(a);
    if (a.dataset.resolved === "1") return followLinkRef.current(target, anchor, mod, a.dataset.heading);
    void confirmDialog(t("link.createAsk", { name: target }), t("common.create")).then((yes) => {
      if (!yes) return;
      const base = /\.md$/i.test(target) ? target : `${target}.md`;
      // 경로 없는 이름이면 지금 문서와 같은 워크스페이스 맨 위에(볼트 맨 위에는 일반 노트를 두지 않는다)
      const path = base.includes("/") ? base : join(wsOfPath(docRef.current?.path) || "", base);
      api
        .write(path, "", null)
        .then(refreshTree)
        .then(() => openRef.current(path))
        .catch(toastError);
    });
  };

  // ── 패널
  /** 집중 모드에서 패널을 부르면 나가서 그 패널을 연다 — 숨은 채로 열고 닫히면 아무 일도 없어 보인다. 나갔으면 true(부른 쪽은 닫지 말고 연다) */
  const leaveForPanel = () => {
    if (!focusMode.on) return false;
    focusMode.leave();
    return true;
  };
  const toggleFocusMode = () => {
    setDrawer(null);
    setTabSheet(null);
    setMoreOpen(false);
    focusMode.toggle();
  };
  const toggleLeft = () => {
    if (leaveForPanel()) return narrow() ? setDrawer("left") : setPrefs({ leftOpen: true });
    if (narrow()) return setDrawer((d) => (d === "left" ? null : "left"));
    setPrefs((p) => ({ leftOpen: !p.leftOpen }));
  };
  /** 오른쪽 패널을 그 탭으로 연다(이미 열려 있으면 탭만 바꾼다) */
  const showRight = (tab: Prefs["rightTab"]) => {
    focusMode.leave();
    setPrefs({ rightTab: tab });
    if (narrow()) setDrawer("right");
    else setPrefs({ rightOpen: true });
  };
  const toggleRight = (tab?: Prefs["rightTab"]) => {
    if (leaveForPanel()) return showRight(tab ?? prefs.rightTab);
    if (narrow()) {
      if (tab) setPrefs({ rightTab: tab });
      return setDrawer((d) => (d === "right" && (!tab || tab === rightTab) ? null : "right"));
    }
    setPrefs((p) => (tab && p.rightOpen && p.rightTab !== tab ? { rightTab: tab } : { rightOpen: !p.rightOpen, ...(tab ? { rightTab: tab } : {}) }));
  };
  const showLeft = (view: Prefs["leftView"]) => {
    const left = leaveForPanel();
    if (narrow()) {
      setPrefs({ leftView: view });
      setDrawer((d) => (d === "left" && prefs.leftView === view ? null : "left"));
    } else setPrefs((p) => (!left && p.leftOpen && p.leftView === view ? { leftOpen: false } : { leftOpen: true, leftView: view }));
    if (view === "search") setTimeout(() => searchInput.current?.focus(), 0);
  };

  const openSettings = (s: SettingsSection = "general") => {
    void flush();
    setDrawer(null);
    if (settingsFromLocation()) replaceSettingsSection(history, s);
    // 위에 뜬 것(더 보기 등)에서 열면 그 표시 항목을 설정 주소로 갈아 끼운다 — backStack.ts
    else void backStack.navigate(`${SETTINGS_HASH}/${s}`);
    setSettings(s);
  };
  /** 마켓 화면을 연다. id 를 주면 둘러보기를 그 패키지로 걸러 보인다(블록의 「찾을 수 없음」 옆 「설치」 가 이것만 부른다) */
  const openMarket = (id?: string) => {
    setMarketFocus(id ?? null);
    openSettings("marketplace");
  };
  openMarketRef.current = openMarket;
  /** restore: 지금 문서 주소로 되돌린다(아니면 곧 다른 문서를 여는 중이라 비워 둔다) */
  const closeSettings = (restore = true) => {
    setSettings(null);
    // 부팅이 동기화 화면으로 바꿔 치운 노트(settingsNav.ts)가 있으면 그 노트로 돌아간다
    const go = settingsCloseTarget({ restore, current: docRef.current?.path ?? null, back: settingsBack(history.state) });
    backStack.replace(go.hash);
    backStack.resume();
    if (go.open) void openRef.current(go.open);
    // 복원·동기화 등으로 볼트가 바뀌었을 수 있다: 트리·문서·공통 설정을 다시 읽는다
    vaultChanged();
    void refreshTree();
    void reloadVaultSettings();
    const d = docRef.current;
    if (d && d.draft === d.saved && !d.virtual) void load(d.path);
  };

  const toggleMode = () => setFocusedMode((m) => (m === "preview" ? "edit" : "preview"));

  /** 워크스페이스 만들기·이름 바꾸기·순서(설정 → 워크스페이스) */
  const workspaceOps: WorkspaceOps = {
    names: wsNames,
    current: ws,
    iconOf: (name) => iconMap.get(`${name}.md`) ?? null,
    async create(name) {
      const n = name.trim();
      const reason = invalidNameReason(n);
      if (reason) throw new Error(reason);
      if (wsNames.some((w) => w.toLowerCase() === n.toLowerCase()) || isVaultSettingsPath(`${n}.md`)) throw new Error(t("ws.exists", { name: n }));
      await api.write(`${n}.md`, "", null);
      vaultChanged();
      await refreshTree();
      await switchScope({ workspace: n, all: false });
    },
    async rename(from, to) {
      const n = to.trim();
      const reason = invalidNameReason(n);
      if (reason) throw new Error(reason);
      if (wsNames.some((w) => w.toLowerCase() === n.toLowerCase() && w !== from) || isVaultSettingsPath(`${n}.md`))
        throw new Error(t("ws.exists", { name: n }));
      await flush();
      // 옮긴 뒤 그 안의 열린 노트를 다시 읽는다 — 저장 안 한 초안이 남았으면(자동 저장 끔·충돌·저장 실패) 바꾸지 않는다
      const unsavedInside = unsavedInNode(dirtyPaths(docsRef.current), from);
      if (unsavedInside) throw new Error(t("doc.saveFirst", { name: stemOf(unsavedInside) }));
      const r = await api.moveNode(from, n);
      for (const [a, b] of r.moved) if (/\.md$/i.test(a)) await afterMove(a, b, null, null);
      updatePins((p) => movePins(p, from, n));
      // 워크스페이스별 설정과 순서도 새 이름으로
      const s = getVaultSettings();
      if (s.workspaces[from]) {
        await updateVaultSetting(["workspaces", n], s.workspaces[from]);
        await updateVaultSetting(["workspaces", from], null);
      }
      if (s.workspaceOrder.includes(from))
        await updateVaultSetting(
          ["vault", "workspaceOrder"],
          s.workspaceOrder.map((w) => (w === from ? n : w)),
        );
      // 문서 경로는 afterMove 가 바꿨다. 워크스페이스 이름으로 기억하던 배치만 새 이름으로 옮긴다
      setLayouts((m) => {
        if (!m[from]) return m;
        const next = { ...m, [n]: m[from] };
        delete next[from];
        return next;
      });
      if (ws === from) setPrefs({ workspace: n });
      vaultChanged();
      await refreshTree();
      if (r.linksLeft?.length) toastMoved([t("node.renamed", { name: n })], r.linksLeft);
    },
    async reorder(names) {
      await updateVaultSetting(["vault", "workspaceOrder"], names);
    },
    remove: removeWorkspace,
    pickIcon(name, at) {
      setIconPick({ ...at, held: holdMenu(name) });
    },
  };

  // ── 명령: 팔레트·단축키·설정의 단축키 목록이 같이 쓴다
  const g = {
    nav: t("cmd.group.nav"),
    doc: t("cmd.group.doc"),
    tab: t("cmd.group.tab"),
    view: t("cmd.group.view"),
    fold: t("cmd.group.fold"),
    tool: t("cmd.group.tool"),
    ws: t("cmd.group.ws"),
  };
  const allCommands: Command[] = [
    { id: "quick-open", group: g.nav, label: t("cmd.quickOpen"), keys: "Mod+O", run: () => setPalette("files") },
    { id: "palette", group: g.nav, label: t("cmd.palette"), keys: "Mod+P", run: () => setPalette("commands") },
    { id: "palette-2", group: g.nav, label: t("cmd.palette2"), keys: "Mod+Shift+P", run: () => setPalette("commands"), hidden: true },
    {
      id: "search",
      group: g.nav,
      label: t("cmd.search"),
      keys: "Mod+Shift+F",
      run: () => (
        focusMode.leave(),
        setPrefs({ leftOpen: true, leftView: "search" }),
        narrow() && setDrawer("left"),
        setTimeout(() => searchInput.current?.focus(), 0)
      ),
    },
    { id: "back", group: g.nav, label: t("cmd.back"), keys: "Mod+Alt+ArrowLeft", run: () => goNav(-1) },
    { id: "forward", group: g.nav, label: t("cmd.forward"), keys: "Mod+Alt+ArrowRight", run: () => goNav(1) },
    {
      id: "home",
      group: g.nav,
      label: t("cmd.home"),
      run: () =>
        void (async () => {
          await flush();
          // 탭은 그대로 두고 활성 칸에서 보던 문서만 내린다
          setLayout((l) => clearActive(l, l.focused));
          closeSettings(false);
        })(),
    },
    // 워크스페이스 N번째(전환 메뉴 순서 wsNames, 10번째부터는 키 없음)·모든 워크스페이스. macOS 는 Ctrl+숫자(Cmd+숫자는 N번째 탭),
    // Windows·Linux 는 Ctrl 이 Mod 라 N번째 탭(앱 Ctrl+숫자·웹 Alt+숫자)과 겹쳐 앱·웹 모두 Alt+Shift+숫자(docs/guides/ui.md 「단축키」)
    ...wsNames.slice(0, 9).map((w, i) => ({
      id: `ws-${i + 1}`,
      group: g.ws,
      label: t("cmd.switchWs", { name: w }),
      keys: `Alt+Shift+${i + 1}`,
      macKeys: `Ctrl+${i + 1}`,
      run: () => void switchScope({ workspace: w, all: false }),
    })),
    { id: "ws-all", group: g.ws, label: t("cmd.wsAll"), keys: "Alt+Shift+0", macKeys: "Ctrl+0", run: () => void switchScope({ all: true }) },
    ...(allWs && ws ? [{ id: "ws-one", group: g.ws, label: t("cmd.wsOnlyOne"), run: () => void switchScope({ all: false }) }] : []),
    { id: "new", group: g.doc, label: t("cmd.new"), keys: "Mod+N", webKeys: "Alt+N", run: () => void createDoc() },
    { id: "note-up", group: g.doc, label: t("cmd.noteUp"), keys: "Alt+Shift+ArrowUp", inInputs: false, run: () => moveSibling(-1) },
    { id: "note-down", group: g.doc, label: t("cmd.noteDown"), keys: "Alt+Shift+ArrowDown", inInputs: false, run: () => moveSibling(1) },
    ...(dailyOn
      ? [
          { id: "daily", group: g.doc, label: t("cmd.daily"), keys: "Mod+Shift+D", run: () => void openDaily(0) },
          { id: "daily-prev", group: g.doc, label: t("cmd.dailyPrev"), run: () => dailyStep(-1) },
          { id: "daily-next", group: g.doc, label: t("cmd.dailyNext"), run: () => dailyStep(1) },
          { id: "daily-yesterday", group: g.doc, label: t("cmd.dailyYesterday"), run: () => void openDaily(-1) },
          { id: "daily-tomorrow", group: g.doc, label: t("cmd.dailyTomorrow"), run: () => void openDaily(1) },
          { id: "daily-migrate", group: g.doc, label: t("cmd.dailyMigrate"), run: () => withDailyWs((w) => void migrateDaily(w)) },
        ]
      : []),
    { id: "tpl-new", group: g.doc, label: t("cmd.templateNew"), run: () => setPalette("new-from-template") },
    ...(doc && !doc.generated
      ? [
          { id: "tpl-insert", group: g.doc, label: t("cmd.templateInsert"), run: () => setPalette("templates") },
          { id: "widget-insert", group: g.doc, label: t("cmd.widgetInsert"), run: () => setPalette("widgets") },
          { id: "save", group: g.doc, label: t("cmd.save"), keys: "Mod+S", run: () => void saveWithDrawings() },
          { id: "rename", group: g.doc, label: t("common.rename"), keys: "F2", inInputs: false, run: () => focusTitle(doc.path) },
          { id: "icon", group: g.doc, label: docIcon ? t("title.changeIcon") : t("title.addIcon"), run: () => openIconPicker(holdMenu(stripMd(doc.path))) },
          { id: "new-child", group: g.doc, label: t("tree.newChild"), run: () => void createDoc(stripMd(doc.path)) },
          { id: "move", group: g.doc, label: t("tree.moveTo"), run: () => startMove(stripMd(doc.path), "node") },
          {
            id: "duplicate",
            group: g.doc,
            label: t("tree.duplicate"),
            run: () => {
              const n = findNode(nodeTree, stripMd(doc.path));
              if (n) void duplicateNode(n);
            },
          },
          { id: "delete", group: g.doc, label: t("tree.deleteNode"), run: () => void deleteNode(stripMd(doc.path)) },
        ]
      : []),
    ...(doc && doc.path.includes("/")
      ? [
          {
            id: "pin",
            group: g.doc,
            label: pins.includes(stripMd(doc.path)) ? t("tree.unpin") : t("tree.pin"),
            run: () => togglePin(stripMd(doc.path)),
          },
        ]
      : []),
    ...(doc
      ? [
          { id: "copy-path", group: g.doc, label: t("tree.copyPath"), run: () => void copyText(doc.path, "path") },
          { id: "copy-link", group: g.doc, label: t("tree.copyLink"), run: () => void copyText(`[[${linkTo(doc.path)}]]`, "link") },
          ...(canPrint() && !doc.virtual ? [{ id: "print", group: g.doc, label: t("cmd.print"), run: printNote }] : []),
          ...(shareNote && canShare(doc)
            ? [{ id: "share", group: g.doc, label: shareByBrowser ? t("share.menuBrowser") : t("share.menu"), run: () => shareNote(doc.path) }]
            : []),
          { id: "export-zip", group: g.doc, label: t("tree.exportZip"), run: () => void exportZip(stripMd(doc.path)) },
          {
            id: "reveal",
            group: g.nav,
            label: t("cmd.reveal"),
            run: () => (focusMode.leave(), setPrefs({ leftOpen: true, leftView: "files" }), setTimeout(() => treeRef.current?.reveal(), 0)),
          },
        ]
      : []),
    {
      id: "close-tab",
      group: g.tab,
      label: t("cmd.closeTab"),
      keys: "Mod+W",
      webKeys: "Alt+W",
      run: () => doc && void closeTab(curLayout().focused, doc.path),
    },
    ...closeWindowCommands(canCloseWindow(), { group: g.tab, label: t("cmd.closeWindow"), run: () => void closeCurrentWindow().catch(toastError) }),
    {
      id: "reopen-tab",
      group: g.tab,
      label: t("cmd.reopenTab"),
      keys: "Mod+Shift+T",
      webKeys: "Alt+Shift+T",
      run: () => closedTabs.current[0] && void open(closedTabs.current.shift()!, { newTab: true }),
    },
    { id: "next-tab", group: g.tab, label: t("cmd.nextTab"), keys: "Ctrl+Tab", webKeys: "Alt+]", run: () => cycleTab(1) },
    { id: "prev-tab", group: g.tab, label: t("cmd.prevTab"), keys: "Ctrl+Shift+Tab", webKeys: "Alt+[", run: () => cycleTab(-1) },
    ...Array.from({ length: 9 }, (_, i) => ({
      id: `tab-${i + 1}`,
      group: g.tab,
      label: t("cmd.nthTab", { n: i + 1 }),
      keys: `Mod+${i + 1}`,
      webKeys: `Alt+${i + 1}`,
      hidden: true,
      run: () => {
        const list = paneOf(curLayout(), curLayout().focused)?.tabs ?? [];
        const p = i === 8 ? list[list.length - 1] : list[i];
        if (p) void open(p);
      },
    })),
    { id: "toggle-mode", group: g.view, label: t("cmd.toggleMode"), keys: "Mod+E", run: toggleMode },
    // 접기: CodeMirror 기본 키(foldKeymap). 설정에서 바꿀 수 있다
    { id: "fold", group: g.fold, label: t("cmd.fold"), keys: "Mod+Shift+[", macKeys: "Mod+Alt+[", run: () => editorHandle.current?.fold("here") },
    { id: "unfold", group: g.fold, label: t("cmd.unfold"), keys: "Mod+Shift+]", macKeys: "Mod+Alt+]", run: () => editorHandle.current?.fold("unfold-here") },
    { id: "fold-all", group: g.fold, label: t("cmd.foldAll"), keys: "Ctrl+Alt+[", run: () => editorHandle.current?.fold("all") },
    { id: "unfold-all", group: g.fold, label: t("cmd.unfoldAll"), keys: "Ctrl+Alt+]", run: () => editorHandle.current?.fold("unfold-all") },
    { id: "fold-level", group: g.fold, label: t("cmd.foldLevel"), run: () => editorHandle.current?.fold("level") },
    { id: "mode-edit", group: g.view, label: t("cmd.modeEdit"), run: () => setFocusedMode("edit") },
    { id: "mode-split", group: g.view, label: t("cmd.modeSplit"), run: () => setFocusedMode("split") },
    { id: "mode-preview", group: g.view, label: t("cmd.modePreview"), run: () => setFocusedMode("preview") },
    // 칸 나누기·옮기기. 키는 docs/guides/ui.md 「단축키」 — Mod+K 묶음은 에디터의
    // 링크 넣기(Mod-k)와 겹치고, Mod+Alt+방향키는 뒤로·앞으로와 CodeMirror 커서 추가가 쓴다
    // 나누면 활성 탭을 새 칸에도 연다(Zed 처럼 같은 노트가 두 칸에 보인다)
    { id: "split", group: g.view, label: t("cmd.splitRight"), keys: "Mod+\\", run: () => splitFocused("right") },
    { id: "split-down", group: g.view, label: t("cmd.splitDown"), keys: "Mod+Shift+\\", run: () => splitFocused("bottom") },
    ...(["left", "right", "top", "bottom"] as const).map((side) => ({
      id: `focus-pane-${side}`,
      group: g.view,
      label: t(`cmd.focusPane.${side}`),
      keys: `Mod+Alt+Shift+${ARROW[side]}`,
      run: () => {
        const n = neighborOf(curLayout(), curLayout().focused, side);
        if (n) focusPaneEl(n);
      },
    })),
    {
      id: "focus-other-pane",
      group: g.view,
      label: t("cmd.focusOtherPane"),
      keys: "Mod+Shift+,",
      run: () => {
        const other = otherPaneOf(curLayout(), curLayout().focused);
        if (other) focusPaneEl(other);
      },
    },
    { id: "merge-panes", group: g.view, label: t("cmd.mergePanes"), run: () => setLayout(mergePanes) },
    { id: "move-tab-other", group: g.tab, label: t("cmd.moveTabOther"), keys: "Mod+Shift+.", run: () => moveActiveTabOther() },
    // Windows·Linux 는 Ctrl 이 Mod 와 같아 남는 방향키 조합이 없어 기본 키를 두지 않는다(설정에서 지정)
    ...(["left", "right", "top", "bottom"] as const).map((side) => ({
      id: `move-tab-${side}`,
      group: g.tab,
      label: t(`cmd.moveTab.${side}`),
      macKeys: `Mod+Ctrl+${ARROW[side]}`,
      run: () => moveActiveTabTo(side),
    })),
    // 패널 키는 접기 기본 키(Ctrl+Alt+[ 등, CodeMirror foldKeymap)와 겹치지 않게
    { id: "left", group: g.view, label: t("cmd.left"), keys: "Mod+Shift+E", run: toggleLeft },
    { id: "right", group: g.view, label: t("cmd.right"), keys: "Mod+Alt+B", run: () => toggleRight() },
    { id: "outline", group: g.view, label: t("panel.outline"), run: () => toggleRight("outline") },
    { id: "links", group: g.view, label: t("cmd.links"), run: () => toggleRight("links") },
    { id: "history", group: g.view, label: t("panel.history"), run: () => toggleRight("history") },
    { id: "live", group: g.view, label: live ? t("cmd.liveOff") : t("cmd.liveOn"), run: () => setPrefs({ live: !live }) },
    { id: "props", group: g.view, label: t("cmd.props"), run: () => toggleRight("props") },
    ...(focusedPane?.active
      ? [{ id: "focus-mode", group: g.view, label: focusMode.on ? t("focus.leave") : t("focus.enter"), keys: "Mod+.", run: toggleFocusMode }]
      : []),
    {
      id: "typewriter",
      group: g.view,
      label: prefs.typewriter ? t("cmd.typewriterOff") : t("cmd.typewriterOn"),
      run: () => setPrefs({ typewriter: !prefs.typewriter }),
    },
    {
      id: "paragraph-focus",
      group: g.view,
      label: prefs.paragraphFocus ? t("cmd.paragraphFocusOff") : t("cmd.paragraphFocusOn"),
      run: () => setPrefs({ paragraphFocus: !prefs.paragraphFocus }),
    },
    { id: "lines", group: g.view, label: prefs.lineNumbers ? t("cmd.linesOff") : t("cmd.linesOn"), run: () => setPrefs({ lineNumbers: !prefs.lineNumbers }) },
    {
      id: "width",
      group: g.view,
      label: prefs.readableWidth ? t("cmd.wide") : t("cmd.readable"),
      run: () => setPrefs({ readableWidth: !prefs.readableWidth }),
    },
    {
      id: "theme",
      group: g.view,
      label: t("cmd.theme"),
      // 받은 테마에서는 system 으로(system → light → dark → system)
      run: () => setPrefs((p) => ({ theme: p.theme === "system" ? "light" : p.theme === "light" ? "dark" : "system" })),
    },
    // 늘 있다 — 받은 테마로 화면을 읽을 수 없어도 명령 팔레트에서 이름으로 찾아 돌아온다(docs/guides/marketplace.md 「테마 토큰」)
    { id: "themeReset", group: g.view, label: t("cmd.themeReset"), run: () => setPrefs({ theme: "system" }) },
    { id: "graph", group: g.tool, label: t("tool.graph"), run: () => setGraphOpen(true) },
    { id: "lint", group: g.tool, label: t("tool.lint"), run: () => setLintOpen(true) },
    { id: "trash", group: g.tool, label: t("tool.trash"), run: () => setTrashOpen(true) },
    ...(local
      ? [{ id: "sync", group: g.tool, label: t("tool.device"), run: () => openSettings("device") }]
      : [
          { id: "ingest", group: g.tool, label: t("tool.ingest"), run: () => setIngestOpen(true) },
          { id: "review", group: g.tool, label: t("tool.review"), run: () => setReviewOpen({ at: null }) },
          { id: "admin", group: g.tool, label: t("cmd.admin"), run: () => openSettings("server-status") },
        ]),
    { id: "settings", group: g.tool, label: t("settings.title"), keys: "Mod+,", run: () => openSettings() },
    { id: "marketplace", group: g.tool, label: t("cmd.marketplace"), run: () => openMarket() },
    { id: "keys", group: g.tool, label: t("cmd.keys"), keys: "Mod+/", run: () => setKeysOpen(true) },
  ];
  const commands = docLock ? allCommands.filter((c) => !LOCK_BLOCKED_COMMANDS.has(c.id)) : allCommands;
  const commandsRef = useRef(commands);
  commandsRef.current = commands;
  const keyOf = (id: string) => {
    const c = commands.find((x) => x.id === id);
    return c ? commandKey(c, prefs.keys) : undefined;
  };
  /** 툴팁 글: 이름 뒤에 그 명령의 단축키(있으면) */
  const withKey = (label: string, id: string) => {
    const k = keyOf(id);
    return k ? `${label} (${formatCombo(k)})` : label;
  };

  /** 활성 칸을 side 쪽으로 나눠 활성 탭을 새 칸에도 연다 */
  function splitFocused(side: Side) {
    const l = curLayout();
    const cur = paneOf(l, l.focused)?.active;
    if (cur) splitWith(l.focused, side, cur);
  }

  function cycleTab(dir: number) {
    const list = paneOf(curLayout(), curLayout().focused)?.tabs ?? [];
    if (list.length < 2 || !docRef.current) return;
    const i = list.indexOf(docRef.current.path);
    void open(list[(i + dir + list.length) % list.length]);
  }

  // 단축키: 에디터보다 먼저 받는다(Mod+S 등은 에디터 키맵과 같은 동작)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keyCapture.active || e.defaultPrevented) return;
      // 대화상자(확인·입력·팔레트) 안에서는 Mod 조합만
      const c = matchCommand(e, commandsRef.current, prefsRef.current.keys);
      if (!c) return;
      if ((e.target as HTMLElement).closest?.('[role="dialog"]:not(.pdf-viewer), section[role="alertdialog"]') && !/^(palette|quick-open)/.test(c.id)) return;
      e.preventDefault();
      e.stopPropagation();
      // 속성 칸에 치던 값은 칸을 떠날 때 넘어간다. 명령이 다른 노트를 열거나 저장하기 전에 이 노트에 넣는다
      const at = document.activeElement;
      if (at instanceof HTMLElement && at.closest(".properties")) at.blur();
      c.run();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  // 빠른 전환: 지금 워크스페이스의 문서(최근에 연 순서, 연 적이 없으면 이름순). 1만 개를 이름으로 줄 세우는 일은 노트를 열 때마다 하지 않는다
  const notesByName = useMemo(
    () =>
      resolver.paths
        .filter((p) => /\.md$/i.test(p) && !isWorkspaceNote(p) && !isVaultSettingsPath(p) && (!scope || inWorkspace(p, scope)))
        .sort((a, b) => a.localeCompare(b, "ko")),
    [resolver, scope],
  );
  const viewedVersion = useViewedVersion();
  const fileItems = useMemo<PaletteItem[]>(() => {
    const inTab = new Set(allTabs);
    return lastOpenedFirst(notesByName, viewedSnapshot()).map((p) => {
      const d = dailyOfPath(p, daily);
      const icon = iconOf(p);
      return {
        id: p,
        // 데일리 노트는 읽기 좋은 날짜로도 찾을 수 있게
        label: d ? dailySearchLabel(stemOf(p), d, { friendly: prefs.dailyFriendly, lang }) : stemOf(p),
        display: d ? docLabel(p) : undefined,
        icon: icon ? <DocIcon icon={icon} /> : undefined,
        detail: p.includes("/") ? parentOf(p) : undefined,
        open: inTab.has(p),
        run: (alt: boolean) => void open(p, { newTab: alt }),
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notesByName, viewedVersion, allTabs.join("\n"), daily, iconMap, prefs.showIcons, prefs.dailyFriendly, lang]);

  const commandItems: PaletteItem[] = commands
    .filter((c) => !c.hidden)
    .map((c) => ({ id: c.id, label: c.label, detail: (!isTouch() && formatCombo(commandKey(c, prefs.keys))) || undefined, run: () => c.run() }));

  /** 옮길 곳: 노드(워크스페이스 안의 노드와 워크스페이스 자체). 자기 자신·하위·지금 상위는 뺀다 */
  const moveItems: PaletteItem[] = useMemo(() => {
    if (!moveTarget) return [];
    const { held, kind } = moveTarget;
    const path = held.at();
    const move = async (target: string) => {
      const from = await still(held);
      if (from === null) return;
      const to = join(target, from.split("/").pop()!);
      await (kind === "node" ? moveNodeTo(from, to) : moveAttachment(from, to, { base: await fileBase.current }));
    };
    const here = parentOf(path);
    // 옮기려는 것이 잠겼으면 잠긴 곳도 남긴다. 상위가 잠기면 모두 걸러져 까닭 없이 빈 목록이 된다. 고르면 잠겼다고 알린다
    const stuck = locks.by(kind === "node" ? `${path}.md` : path) !== null;
    const targets = flattenNodes(allWs ? orderRootNodes(nodeTree, wsNames) : wsNode(ws) ? [wsNode(ws)!] : []).map((n) => n.path);
    return targets
      .filter((f) => f !== here && !(kind === "node" && (f === path || f.startsWith(path + "/"))) && (stuck || locks.by(`${f}.md`) === null))
      .map((f) => ({
        id: f,
        label: f,
        // 앞이 모두 같은 경로로 시작해 이름을 먼저 적는다. 찾기는 전체 경로로 한다
        display: stemOf(f),
        detail: pathLabel(parentOf(f)) || undefined,
        run: () => void move(f),
      }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveTarget, nodeTree, allWs, ws, wsNames, locks]);

  /** 검색 폴더 필터로 고를 노드(지금 범위의 트리 안, 하위가 있는 것). 고르면 검색 칸으로 돌아간다 */
  const searchFolderItems: PaletteItem[] = useMemo(
    () =>
      palette === "search-folder"
        ? folderChoices(viewNodes).map((f) => ({
            id: f,
            label: scope ? f.slice(scope.length + 1) : f,
            run: () => {
              setSearchFilter((cur) => ({ ...cur, folder: f }));
              setTimeout(() => searchInput.current?.focus(), 0);
            },
          }))
        : [],
    [palette, viewNodes, scope],
  );

  /** 개요에서 접힌 제목(본문과 같은 기억) */
  const outlineFolded = useMemo(
    () => (doc && rightTab === "outline" ? resolveFolds(doc.draft.split("\n"), getFolds(doc.path)) : new Set<number>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc?.path, doc?.draft, rightTab, foldVersion],
  );
  const outline = useMemo(
    () => (doc && ((rightOpen && !isNarrow) || drawer === "right") && rightTab === "outline" ? headings(doc.draft) : []),
    [rightOpen, drawer, rightTab, doc?.draft],
  );

  // 개요의 접힘 표시: 에디터·미리보기에서 바꾸면 따라간다
  useEffect(() => onFoldsChange((path) => path === docRef.current?.path && setFoldVersion((v) => v + 1)), []);

  const treeActions: TreeActions = {
    open: (n, o) => void openNode(n, o),
    embedText: (p) => embedText(p),
    openAttachment: (p) => (/\.pdf$/i.test(p) ? setPdfView({ path: p }) : setFileView(p)),
    hold,
    still,
    newChild: (parent) => void (parent ? still(hold(parent)).then((p) => (p === null ? undefined : createDoc(p))) : createDoc(currentParent())),
    rename: (p, kind, name) => (kind === "node" ? renameNode(p, name) : moveAttachment(p, join(parentOf(p), name))),
    move: (p, kind, target) => void (kind === "node" ? moveNodeTo(p, join(target, p.split("/").pop()!)) : moveAttachment(p, join(target, p.split("/").pop()!))),
    moveTo: startMove,
    canMove,
    duplicate: (n) => void duplicateNode(n),
    remove: (p, kind, held) => void (kind === "node" ? deleteNode(p, held) : deleteAttachment(p)),
    replace: (p) => void replaceAttachment(p),
    copyPath: (p) => void copyText(p, "path"),
    copyLink: (p) => void copyText(`[[${linkTo(p)}]]`, "link"),
    exportZip: (n) => void exportZip(n),
    openOther: (p) => void openOther(p),
    pickIcon: (held, at) => setIconPick({ ...at, held }),
    pinned: (n) => pins.includes(n),
    togglePin,
    setChildSort: (n, sort) => void setChildSort(n, sort),
    setFolder: (held, on) => void setFolder(held, on),
    holdMenu,
    setLock: (held, on) => void setNodeLock(held, on),
    reorder: (p, before) => void reorderNode(p, before),
    moveSibling: (p, dir) => moveSibling(dir, p),
  };

  const treeDecor = useMemo<TreeDecor>(() => {
    // 데일리 폴더 → 그 워크스페이스의 데일리 아이콘(노트 자신의 아이콘이 있으면 그것)
    const dailyIcons = new Map(daily.all().map((d) => [d.config.folder, workspaceSettings(shared, d.workspace, uiLang).daily.icon]));
    const dirs = new Set(dailyIcons.keys());
    return {
      label: (n) => (n.note ? docLabel(n.note) : n.name),
      icon: (n) => (n.note ? iconOf(n.note) : null) ?? (prefs.showIcons ? dailyIcons.get(n.path) || null : null),
      descending: (d) => prefs.dailySortDesc && [...dirs].some((dir) => d === dir || d.startsWith(dir + "/")),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [daily, shared, uiLang, prefs.showIcons, prefs.dailySortDesc, prefs.dailyFriendly, iconMap, docIcon, doc?.path, lang]);

  const words = useMemo(() => {
    const text = doc?.draft ?? "";
    return { chars: text.replace(/\s/g, "").length, words: (text.match(/\S+/g) ?? []).length };
  }, [doc?.draft]);

  const linkCount = refs ? refs.linkedBy.length + refs.sources.length + refs.citedBy.length : 0;
  const railSide = "right" as const;
  const rl = prefs.railLabels && !isNarrow;

  // ── 화면 조각
  const wsIcon = (name: string) => (prefs.showIcons ? (iconMap.get(`${name}.md`) ?? null) : null);
  /**
   * 워크스페이스 전환기 — 트리의 루트 표시를 겸한다. 사이드바 둘째 줄에서는 남는 폭을 다 채우고,
   * 사이드바를 접으면 브레드크럼 첫 칸에 작게(compact) 놓인다(switcherSpot). 둘 다 같은 목록(wsMenuItems)을 연다.
   * spot 은 어느 전환기인지("dock" 또는 칸 id) — 칸마다 하나씩 놓여도 메뉴를 연 그 전환기만 펼친 모양(aria-expanded)이 된다
   */
  const wsName = allWs ? t("ws.all") : ws || t("ws.none");
  const wsSwitcher = (spot: string, compact: boolean) => (
    <button
      type="button"
      className={`ws-switch${compact ? " compact" : ""}`}
      aria-haspopup="menu"
      aria-expanded={wsMenu?.spot === spot}
      aria-label={t("ws.switch", { name: wsName })}
      {...tipProps({ label: wsName, side: "bottom" })}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setWsMenu({ x: r.left, y: r.bottom + 4, spot });
      }}
    >
      {allWs ? (
        <span className="ws-mark" aria-hidden>
          <Layers size={compact ? 14 : 16} strokeWidth={1.75} />
        </span>
      ) : wsIcon(ws) ? (
        <span className="ws-mark ws-emoji" aria-hidden>
          {wsIcon(ws)}
        </span>
      ) : (
        <span className="ws-mark ws-letter" aria-hidden>
          {[...(ws || "?")][0]}
        </span>
      )}
      <span className="ws-switch-name">{wsName}</span>
      <ChevronsUpDown className="ws-switch-caret" size={compact ? 12 : 14} strokeWidth={1.75} aria-hidden />
    </button>
  );
  // 워크스페이스마다 같은 폭의 앞자리(아이콘 또는 첫 글자)를 두어 이름이 왼쪽으로 맞고, 고른 것은 강조 모양으로
  const wsLead = (w: string) =>
    wsIcon(w) ? (
      <span className="ws-emoji menu-emoji" aria-hidden>
        {wsIcon(w)}
      </span>
    ) : (
      <span className="ws-letter menu-letter" aria-hidden>
        {[...w][0]}
      </span>
    );
  const wsMenuItems: MenuEntry[] = [
    ...wsNames.map((w) => ({ label: w, lead: wsLead(w), checked: !allWs && w === ws, run: () => void switchScope({ workspace: w, all: false }) })),
    "-",
    { label: t("ws.all"), icon: Layers, checked: allWs, run: () => void switchScope({ all: !allWs }) },
    { label: t("ws.manage"), icon: SettingsIcon, run: () => openSettings("workspaces") },
  ];

  /**
   * 로그아웃(서버 모드): 레일과 좁은 화면의 「더 보기」 가 같이 쓴다. 로그아웃하면 이 기기의 사본과 대기열을 지우므로,
   * 저장 안 한 노트·그림(뒤 탭 포함)이나 아직 서버로 못 보낸 오프라인 저장분이 있으면 개수를 들어 묻는다. 취소하면 아무것도 지우지 않는다
   */
  const logout = async () => {
    await flush();
    if (prefsRef.current.autosave) await flushDataFiles();
    const loss = logoutLoss({
      dirty: dirtyPaths(docsRef.current),
      files: unsavedDataFiles(),
      // 대기열을 못 읽으면 화면에 보이던 개수로
      queued: await offline.pending().then(
        (p) => p.length,
        () => outboxCount,
      ),
    });
    if (loss) {
      const { names, count, more } = unsavedSummary(loss.unsaved, stemOf);
      const lost = [
        loss.unsaved.length ? t(more ? "rail.logoutUnsavedMore" : "rail.logoutUnsaved", { names, count }) : "",
        loss.queued ? t("rail.logoutQueued", { count: loss.queued }) : "",
      ]
        .filter(Boolean)
        .join("\n");
      if (!(await confirmDialog(`${t("rail.logoutAnyway")}\n${lost}`, t("rail.logout"), { danger: true }))) return;
    }
    try {
      await onLogout();
    } catch (e) {
      // 로그아웃이 서버에 닿지 않았다: 세션이 살아 있으니 이 기기의 것도 지우지 않았다(App.tsx)
      toast(isNetworkError(e) ? t("rail.logoutOffline") : t("rail.logoutFailed", { message: errorText(e) }), { kind: "error" });
    }
  };

  const rail = (
    <nav className={`rail${rl ? " with-labels" : ""}`} aria-label={t("rail.label")}>
      <div className="rail-top">
        <IconButton
          icon={Files}
          label={t("rail.files")}
          side={railSide}
          showLabel={rl}
          active={prefs.leftOpen && prefs.leftView === "files"}
          onClick={() => showLeft("files")}
        />
        <IconButton
          icon={Search}
          label={t("rail.search")}
          side={railSide}
          showLabel={rl}
          keys={keyOf("search")}
          active={prefs.leftOpen && prefs.leftView === "search"}
          onClick={() => showLeft("search")}
        />
        <IconButton
          icon={Tag}
          label={t("rail.tags")}
          side={railSide}
          showLabel={rl}
          active={prefs.leftOpen && prefs.leftView === "tags"}
          onClick={() => showLeft("tags")}
        />
        <IconButton
          icon={Paperclip}
          label={t("rail.attachments")}
          side={railSide}
          showLabel={rl}
          active={prefs.leftOpen && prefs.leftView === "attachments"}
          onClick={() => showLeft("attachments")}
        />
        <span className="rail-sep" />
        {dailyOn && (
          <IconButton
            icon={CalendarDays}
            label={t("cmd.daily")}
            shortLabel={t("rail.daily")}
            side={railSide}
            showLabel={rl}
            keys={keyOf("daily")}
            onClick={() => void openDaily(0)}
          />
        )}
        <IconButton icon={Waypoints} label={t("tool.graph")} shortLabel={t("rail.graph")} side={railSide} showLabel={rl} onClick={() => setGraphOpen(true)} />
        {!local && (
          <IconButton icon={Inbox} label={t("tool.ingest")} shortLabel={t("rail.ingest")} side={railSide} showLabel={rl} onClick={() => setIngestOpen(true)} />
        )}
        {!local && (
          <IconButton
            icon={ListChecks}
            label={pendingCount ? t("tool.reviewWaiting", { count: pendingCount }) : t("tool.review")}
            shortLabel={t("rail.review")}
            side={railSide}
            showLabel={rl}
            badge={pendingCount}
            onClick={() => setReviewOpen({ at: null })}
          />
        )}
        <IconButton icon={BrushCleaning} label={t("tool.lint")} shortLabel={t("rail.lint")} side={railSide} showLabel={rl} onClick={() => setLintOpen(true)} />
      </div>
      <div className="rail-bottom">
        {local && (
          <IconButton
            icon={RefreshCw}
            label={syncStatus?.settings ? t("sync.with", { server: syncStatus.settings.server }) : t("tool.device")}
            shortLabel={t("rail.sync")}
            side={railSide}
            showLabel={rl}
            className={syncStatus?.running ? "sync-running" : undefined}
            failed={!!syncStatus?.lastError}
            onClick={() => openSettings("device")}
          />
        )}
        <IconButton
          icon={Keyboard}
          label={t("cmd.keys")}
          shortLabel={t("rail.keys")}
          side={railSide}
          showLabel={rl}
          keys={keyOf("keys")}
          onClick={() => setKeysOpen(true)}
        />
        <IconButton
          icon={SettingsIcon}
          label={newVersion ? `${t("settings.title")} · ${t("update.availableShort", { version: newVersion.version })}` : t("settings.title")}
          shortLabel={t("settings.title")}
          side={railSide}
          showLabel={rl}
          keys={keyOf("settings")}
          active={!!settings}
          dot={!!newVersion}
          onClick={() => (settings ? closeSettings() : openSettings())}
        />
        {!local && <IconButton icon={LogOut} label={t("rail.logout")} side={railSide} showLabel={rl} onClick={() => void logout()} />}
      </div>
    </nav>
  );

  const leftLabel = { files: t("rail.files"), search: t("rail.search"), tags: t("rail.tags"), attachments: t("rail.attachments") }[prefs.leftView];
  // 첨부 보기: 지금 워크스페이스(모든 워크스페이스면 전체)의 마크다운이 아닌 파일
  const attachmentPaths = resolver.paths.filter((p) => !/\.md$/i.test(p) && !isVaultSettingsPath(p) && (allWs || p.startsWith(`${ws}/`)));
  const canInsert = !!doc && !doc.generated && !docLock && !revision && !doc.virtual;
  // 고정: 지금 있는 노드 중 지금 워크스페이스의 것(지운 것·다른 기기에서 옮겨 간 것은 숨는다)
  const pinnedShown = shownPins(pins, (n) => pinExists(n, resolver.paths), inScope);
  /**
   * 사이드바 둘째 줄: 전환기 + 지금 보기의 단추(파일 보기면 트리 단추). 편집 칸의 문서 머리와 높이를 맞춘다(--head-h).
   * 좁은 화면에서는 첫 줄(DockTitle)이 없어 서랍의 맨 위 줄이 되므로 창을 여기서 끈다
   */
  const dockHead = (
    <div className="dock-head" {...(isNarrow ? DRAG_REGION : {})}>
      {wsSwitcher("dock", false)}
      {prefs.leftView === "files" && (
        <span className="panel-tools">
          <IconButton
            small
            size={16}
            icon={FilePlus}
            label={t("tree.newNote")}
            keys={keyOf("new")}
            disabled={!ws}
            why={t("ws.needOne")}
            onClick={() => void createDoc()}
          />
          <IconButton
            small
            size={16}
            icon={LocateFixed}
            label={t("tree.reveal")}
            disabled={!doc}
            why={t("tree.revealWhy")}
            onClick={() => treeRef.current?.reveal()}
          />
          <IconButton small size={16} icon={ChevronsDownUp} label={t("tree.collapseAll")} onClick={() => treeRef.current?.collapseAll()} />
          <TreeOptions
            prefs={prefs}
            rootSort={allWs || !wsNode(ws) ? undefined : { sort: wsNode(ws)!.sort, descending: !!treeDecor.descending?.(ws) }}
            onRootSort={(sort) => void setChildSort(null, sort)}
          />
        </span>
      )}
    </div>
  );
  const leftPanel = (
    <aside className="left-panel" aria-label={leftLabel}>
      {prefs.leftView === "files" && (
        <>
          {pinnedShown.length > 0 && (
            <div className="pins">
              <button type="button" className="pins-head" aria-expanded={prefs.pinsOpen} onClick={() => setPrefs({ pinsOpen: !prefs.pinsOpen })}>
                <ChevronRight size={14} className="pins-chevron" aria-hidden />
                {t("tree.pinned")}
                <span className="meta">{pinnedShown.length}</span>
              </button>
              {prefs.pinsOpen && (
                <ul className="pins-list">
                  {pinnedShown.map((n) => (
                    <li key={n} className={doc && stripMd(doc.path) === n ? "active" : ""}>
                      <a
                        href={`#/${encodeURIComponent(`${n}.md`)}`}
                        {...tipProps({ label: n })}
                        onClick={(e) => {
                          e.preventDefault();
                          void openNode(n, { newTab: true });
                        }}
                      >
                        {iconOf(`${n}.md`) ? <DocIcon icon={iconOf(`${n}.md`)} /> : <FileText size={15} strokeWidth={1.75} aria-hidden className="tree-icon" />}
                        <span className="pins-name">{docLabel(`${n}.md`, { plain: true })}</span>
                        {allWs && <span className="meta pins-where">{parentOf(n)}</span>}
                      </a>
                      <IconButton small size={14} icon={PinOff} label={t("tree.unpin")} className="pins-unpin" onClick={() => togglePin(n)} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <Tree
            ref={treeRef}
            nodes={viewNodes}
            root={scope}
            current={doc?.path ?? null}
            prefs={prefs}
            actions={treeActions}
            decor={treeDecor}
            rootSort={allWs ? null : (wsNode(ws)?.sort ?? null)}
            moveKeys={{ up: keyOf("note-up"), down: keyOf("note-down") }}
            storageKey={`keyring:tree-open:${scopeKey}`}
            readOnly={isGeneratedNote}
            locks={locks}
          />
        </>
      )}
      {prefs.leftView === "search" && (
        <>
          <div className="panel-head">
            <Heading level={2} size="title">
              {t("rail.search")}
            </Heading>
          </div>
          <div className="search-box">
            <SearchInput
              ref={searchInput}
              placeholder={t("search.placeholder")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              clearLabel={t("search.clear")}
              aria-label={t("search.label")}
            />
            {semanticOn && (
              <Tooltip content={t("search.semanticTip")} placement="bottom">
                <ToggleButton size="sm" isSelected={searchMode === "semantic"} onChange={(on) => setSearchMode(on ? "semantic" : "text")}>
                  {t("search.semantic")}
                </ToggleButton>
              </Tooltip>
            )}
          </div>
          {searchMode === "text" && (
            <SearchFilters
              filter={searchFilter}
              scope={scope}
              tags={filterTags}
              onChange={setSearchFilter}
              onPickFolder={() => setPalette("search-folder")}
              onFocusSearch={() => searchInput.current?.focus()}
            />
          )}
          {hits !== null && (
            <SearchResults
              hits={hits}
              offline={searchOffline}
              query={query.trim()}
              searchKey={searchKey(query, searchFilter)}
              semantic={searchMode === "semantic" && !query.trim().startsWith("#")}
              current={doc?.path ?? null}
              iconOf={iconOf}
              onGo={(path, line, text, newTab) => {
                if (path === doc?.path) return paneRefs.current.get(layout.focused)?.api.current?.goToLine(line, text);
                if (line > 1 || text) setPendingAnchor({ path, line, text });
                void open(path, { newTab });
              }}
            />
          )}
        </>
      )}
      {prefs.leftView === "attachments" && (
        <>
          <div className="panel-head">
            <Heading level={2} size="title">
              {t("attach.title", { count: attachmentPaths.length })}
            </Heading>
          </div>
          <AttachmentList
            paths={attachmentPaths}
            embedText={embedText}
            onOpen={(p) => treeActions.openAttachment(p)}
            onInsert={canInsert ? (p) => editorHandle.current?.insertText(embedText(p), { keepSelection: true, ownLine: true }) : undefined}
            onUpload={ws ? (files) => void uploadFiles(files, undefined, allWs ? wsOfPath(doc?.path) : ws) : undefined}
            actions={treeActions}
            reveal={revealFile}
          />
        </>
      )}
      {prefs.leftView === "tags" && (
        <>
          <div className="panel-head">
            <Heading level={2} size="title">
              {t("tags.title", { count: tags.length })}
            </Heading>
          </div>
          <div className="tag-cloud">
            {tags.map((tg) => (
              <Button
                key={tg.tag}
                size="sm"
                color="neutral"
                onClick={() => {
                  setQuery(`#${tg.tag}`);
                  showLeft("search");
                }}
              >
                #{tg.tag} <Text color="muted">{fmtNumber(tg.count)}</Text>
              </Button>
            ))}
            {tags.length === 0 && (
              <Text as="p" color="muted">
                {t("tags.none")}
              </Text>
            )}
          </div>
        </>
      )}
    </aside>
  );

  const rightPanel = doc && (
    <aside className="right-panel" aria-label={t("panel.label")}>
      <div className="panel-head">
        <Segmented
          label={t("panel.label")}
          value={rightTab}
          onChange={(v) => setPrefs({ rightTab: v })}
          // 보고 있는 것만 이름을 적는다. 나머지는 아이콘(+ 개수)이고 이름·설명·단축키는 툴팁으로
          options={[
            {
              value: "outline",
              label: <PanelTab icon={TableOfContents} name={t("panel.outline")} on={rightTab === "outline"} />,
              title: withKey(t("panel.outline"), "outline"),
            },
            {
              value: "links",
              label: <PanelTab icon={Link2} name={t("panel.links")} on={rightTab === "links"} count={linkCount} />,
              title: `${linkCount ? t("panel.linksCount", { count: linkCount }) : t("panel.links")} · ${t("panel.linksTip")}`,
            },
            {
              value: "props",
              label: <PanelTab icon={SlidersHorizontal} name={t("panel.props")} on={rightTab === "props"} count={propCount} />,
              title: `${propCount ? t("panel.propsCount", { count: propCount }) : t("panel.props")} · ${t("panel.propsTip")}`,
            },
            {
              value: "history",
              label: <PanelTab icon={History} name={t("panel.history")} short={t("panel.historyTab")} on={rightTab === "history"} />,
              title: withKey(t("panel.history"), "history"),
            },
          ]}
        />
        <IconButton
          size={16}
          icon={PanelRightClose}
          label={t("panel.close")}
          keys={keyOf("right")}
          onClick={() => (narrow() ? setDrawer(null) : setPrefs({ rightOpen: false }))}
        />
      </div>
      <div className="panel-body">
        {rightTab === "props" && (
          <Properties
            key={doc.id}
            content={revision ? (revision.content ?? "") : doc.draft}
            stats={propStats}
            readOnly={doc.generated || !!revision}
            locked={!!docLock}
            onChange={(next) => editorHandle.current?.setContent(next, { locked: true })}
            onPickIcon={(at) => setIconPick({ ...at, held: holdMenu(docNode) })}
          />
        )}
        {rightTab === "outline" && (
          <ol className="outline-list">
            {outline.map((h) => (
              <li key={h.line} style={{ paddingLeft: `${(h.level - 1) * 12}px` }} className={outlineFolded.has(h.line) ? "folded" : undefined}>
                {h.endLine > h.line ? (
                  <button
                    className="outline-fold"
                    aria-label={outlineFolded.has(h.line) ? t("outline.unfoldName", { name: h.text }) : t("outline.foldName", { name: h.text })}
                    {...tipProps({ label: outlineFolded.has(h.line) ? t("outline.unfold") : t("outline.fold") })}
                    onClick={() => editorHandle.current?.toggleFoldLine(h.line)}
                  >
                    {outlineFolded.has(h.line) ? "▸" : "▾"}
                  </button>
                ) : (
                  <span className="outline-fold-space" />
                )}
                <button
                  onClick={() => {
                    editorHandle.current?.gotoLine(h.line);
                    paneRefs.current.get(layout.focused)?.api.current?.scrollToAnchor({ heading: h.text.toLowerCase() });
                  }}
                >
                  <span>
                    <LinkText text={h.text} />
                  </span>
                </button>
              </li>
            ))}
            {outline.length === 0 && <li className="meta">{t("outline.none")}</li>}
          </ol>
        )}
        {rightTab === "links" && (
          <>
            {refs ? (
              <References
                refs={refs}
                onOpen={(p, anchor) => {
                  if (anchor) setPendingAnchor({ path: p, ...(anchor.startsWith("^") ? { block: anchor.slice(1) } : { heading: anchor.toLowerCase() }) });
                  void open(p);
                }}
              />
            ) : (
              !doc.virtual && (
                <Text as="p" color="muted">
                  {t("common.loading")}
                </Text>
              )
            )}
            {!doc.generated && !doc.virtual && (
              <section className="backlinks mentions-wrap">
                <UnlinkedMentions
                  path={doc.path}
                  target={mentionTarget(doc.path, resolver)}
                  version={vaultVersion}
                  onOpen={(p) => void open(p)}
                  onChanged={vaultChanged}
                />
              </section>
            )}
          </>
        )}
        {rightTab === "history" && <HistoryList commits={doc.virtual ? [] : commits} current={revision?.commit.rev} onPick={(c) => void showRevision(c)} />}
      </div>
    </aside>
  );

  const docNode = doc ? stripMd(doc.path) : "";
  const isWsDoc = !!doc && !doc.path.includes("/");
  // 노트 메뉴의 「폴더로 쓰기」 는 트리 메뉴와 같은 노드 값(트리 응답의 folder)을 보고 같은 setFolder 로 쓴다
  const docTreeNode = doc && !isWsDoc ? findNode(nodeTree, docNode) : null;
  const fixedDoc = !!doc && (doc.generated || !!docLock);
  const lockedAbove = !!docLock && docLock !== doc?.path;
  const stuckDoc = fixedDoc || isWsDoc || locks.fixed(docNode);
  const docMenuItems: MenuEntry[] = doc
    ? [
        { label: t("cmd.save"), icon: Pencil, keys: keyOf("save"), disabled: !dirty || fixedDoc, run: () => void saveWithDrawings() },
        { label: t("common.rename"), keys: keyOf("rename"), disabled: stuckDoc, run: () => focusTitle(doc.path) },
        {
          label: docIcon ? t("title.changeIcon") : t("title.addIcon"),
          icon: SmilePlus,
          disabled: fixedDoc || !!revision,
          run: () => docMenu && openIconPicker(docMenu.held),
        },
        ...(docIcon && !fixedDoc && !revision ? [{ label: t("title.removeIcon"), run: () => docMenu && void pickIcon(docMenu.held, null) }] : []),
        { label: t("tree.newChild"), icon: FilePlus, disabled: fixedDoc, run: () => void createDoc(docNode) },
        { label: t("tree.moveTo"), icon: FolderInput, disabled: stuckDoc, run: () => startMove(docNode, "node") },
        ...(isWsDoc
          ? []
          : [folderMenuItem(!!docTreeNode?.folder, fixedDoc || !!revision || !docTreeNode, (on) => docMenu && void setFolder(docMenu.held, on))]),
        // 상위가 잠갔으면 띠의 「풀기」 로 상위부터 푼다
        lockMenuItem(docLock === doc.path, doc.generated || lockedAbove, (on) => docMenu && void setNodeLock(docMenu.held, on)),
        {
          label: t("tree.duplicate"),
          icon: Copy,
          disabled: doc.virtual || lockedAbove,
          run: () => {
            const n = findNode(nodeTree, docNode);
            if (n) void duplicateNode(n);
          },
        },
        ...(isWsDoc
          ? []
          : [
              pins.includes(docNode)
                ? { label: t("tree.unpin"), icon: PinOff, run: () => togglePin(docNode) }
                : { label: t("tree.pin"), icon: Pin, run: () => togglePin(docNode) },
            ]),
        "-",
        { label: t("doc.openOther"), icon: Columns2, run: () => void openOther(doc.path) },
        { label: t("cmd.modeSplit"), run: () => setFocusedMode("split") },
        { label: t("focus.enter"), icon: Maximize2, keys: keyOf("focus-mode"), run: toggleFocusMode },
        {
          label: t("cmd.reveal"),
          icon: LocateFixed,
          run: () => (focusMode.leave(), setPrefs({ leftOpen: true, leftView: "files" }), setTimeout(() => treeRef.current?.reveal(), 0)),
        },
        "-",
        { label: t("tree.copyPath"), run: () => void copyText(doc.path, "path") },
        { label: t("tree.copyLink"), icon: Link, run: () => void copyText(`[[${linkTo(doc.path)}]]`, "link") },
        { label: t("panel.history"), icon: History, run: () => toggleRight("history") },
        ...(shareNote
          ? [{ label: shareByBrowser ? t("share.menuBrowser") : t("share.menu"), icon: Share2, disabled: !canShare(doc), run: () => shareNote(doc.path) }]
          : []),
        "-",
        ...(canPrint() ? [{ label: t("cmd.print"), icon: Printer, disabled: doc.virtual, run: printNote }] : []),
        { label: t("tree.exportZip"), icon: FileArchive, run: () => void exportZip(docNode) },
        "-",
        { label: t("tree.deleteNode"), icon: Trash2, danger: true, disabled: stuckDoc, run: () => void deleteNode(docNode, docMenu?.held) },
      ]
    : [];

  const saveLabel = (() => {
    if (!doc || doc.generated) return null;
    if (conflict || saveState.kind === "conflict") return { cls: "warn", text: t("status.conflict") };
    if (saveState.kind === "saving") return { cls: "", text: t("status.saving") };
    if (saveState.kind === "error" && dirty) return { cls: "error", text: t("status.failed") };
    if (dirty) return { cls: "dirty", text: prefs.autosave ? t("status.editing") : t("status.unsaved") };
    if (doc.virtual) return { cls: "muted", text: t("status.emptyNode") };
    if (saveState.kind === "queued" || doc.cachedOffline) return { cls: "warn", text: t("status.onDevice") };
    if (saveState.kind === "saved") return { cls: "ok", text: t("status.savedAgo", { ago: timeAgo(saveState.at, now) }) };
    return { cls: "ok", text: t("status.saved") };
  })();

  const statusBar = (
    <StatusBar
      className="statusbar"
      label={t("status.label")}
      end={
        doc && (
          <>
            <StatusBarItem {...tipProps({ label: t("status.words", { count: words.words }), side: "top" })}>
              {t("status.chars", { count: words.chars })}
            </StatusBarItem>
            {mode !== "preview" && !revision && (
              <StatusBarItem>
                {cursors[layout.focused]?.line ?? 1}:{cursors[layout.focused]?.col ?? 1}
              </StatusBarItem>
            )}
            <StatusBarButton onClick={() => setPrefs({ live: !live })} {...tipProps({ label: t("status.liveTip"), side: "top" })}>
              {live ? t("status.liveOn") : t("status.liveOff")}
            </StatusBarButton>
          </>
        )
      }
    >
      {saveLabel && (
        <StatusBarButton
          icon={<span className={`save-dot ${saveLabel.cls}`} />}
          color={saveLabel.cls === "warn" ? "warn" : saveLabel.cls === "error" ? "danger" : "default"}
          {...tipProps({
            label:
              saveState.kind === "error"
                ? t("status.errorTip", { message: saveState.message })
                : prefs.autosave
                  ? t("status.autosaveOn")
                  : t("status.autosaveOff"),
            side: "top",
          })}
          onClick={() => void save()}
        >
          {saveLabel.text}
        </StatusBarButton>
      )}
      {!local && !online && <StatusBarItem color="warn">{outboxCount ? t("status.offlineOutbox", { count: outboxCount }) : t("status.offline")}</StatusBarItem>}
      {!local && online && outboxCount > 0 && (
        <StatusBarButton color="warn" onClick={() => void flushOutbox({ manual: true })} {...tipProps({ label: t("status.sendNowTip"), side: "top" })}>
          {t("status.sendNow", { count: outboxCount })}
        </StatusBarButton>
      )}
      {local && syncStatus?.settings && (
        <StatusBarButton
          color={syncStatus.lastError ? "danger" : "default"}
          onClick={() => openSettings("device")}
          {...tipProps({ label: syncStatus.lastError ?? t("sync.with", { server: syncStatus.settings.server }), side: "top" })}
        >
          {syncStatus.running
            ? t("sync.running")
            : syncStatus.lastError
              ? t("sync.failed")
              : syncStatus.lastSync
                ? t("sync.ago", { ago: timeAgo(new Date(syncStatus.lastSync).getTime(), now) })
                : t("sync.waiting")}
        </StatusBarButton>
      )}
      {!local && pendingCount > 0 && (
        <StatusBarButton onClick={() => setReviewOpen({ at: null })}>{t("status.reviewWaiting", { count: pendingCount })}</StatusBarButton>
      )}
    </StatusBar>
  );

  /** 탭을 끌어 옮길 때 dataTransfer 에 싣는 형식(트리의 끌기와 섞이지 않게 따로) */
  const TAB_DRAG = "application/x-keyring-tab";
  /**
   * 칸 하나의 탭 바(칸이 없으면 빈 탭 바). 탭을 끌어 다른 칸(가운데·가장자리)에 놓아 옮기거나 나눈다 — 놓을 자리는 renderDropZone.
   * 맨 위 줄(top)의 탭 바는 창의 첫 줄이라 빈 자리가 창 끌기 영역이다(macOS 앱)
   */
  const renderTabBar = (pane: Pane | null, top: boolean) => (
    <nav className="tabbar" aria-label={t("tab.label")} {...(top ? DRAG_REGION : {})}>
      <div className="tab-list" role="tablist">
        {(pane?.tabs ?? []).map((tp) => {
          const cached = docs[tp]?.doc;
          const tabDirty = !!cached && cached.draft !== cached.saved;
          const on = tp === pane?.active;
          return (
            <span
              key={tp}
              className={`tab${on ? " on" : ""}`}
              {...tipProps({ label: tp })}
              role="tab"
              aria-selected={on}
              draggable
              onDragStart={(e) => {
                if (!pane) return;
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData(TAB_DRAG, JSON.stringify({ pane: pane.id, path: tp }));
                // 놓을 자리는 다음 틱에 덮는다 — dragstart 안에서 포인터 밑에 요소를 그리면 브라우저가 끌기를 바로 끝낸다
                const from = { pane: pane.id, path: tp };
                setTimeout(() => setTabDrag(from), 0);
              }}
              onDragEnd={(e) => {
                setTabDrag(null);
                setDropAt(null);
                // 데스크톱 앱에서 창 밖에 놓았으면 새 창으로 떼어 낸다(웹은 지금처럼 아무 일도 없다)
                if (pane && canTearOut()) void tearOut(e.nativeEvent, pane.id, tp);
              }}
              onContextMenu={(e) => {
                if (!pane) return;
                e.preventDefault();
                setTabMenu({ x: e.clientX, y: e.clientY, pane: pane.id, path: tp });
              }}
            >
              <button
                className="tab-name"
                onClick={() => void open(tp, { pane: pane?.id })}
                // 가운데 버튼으로 닫을 때도 포커스를 옮기지 않는다(.tab-close 와 같은 까닭 — 오래 누르면 안 닫히거나 옛 경로로 닫는다)
                onMouseDown={(e) => e.button === 1 && e.preventDefault()}
                onAuxClick={(e) => e.button === 1 && pane && void closeTab(pane.id, tp)}
              >
                <DocIcon icon={iconOf(tp)} />
                <span className="tab-label">{docLabel(tp)}</span>
              </button>
              {tabDirty ? <span className="tab-dirty" aria-label={t("status.unsaved")} /> : null}
              <button
                className="tab-close"
                aria-label={t("tab.closeName", { name: stemOf(tp) })}
                {...tipProps({ label: t("cmd.closeTab"), keys: keyOf("close-tab") })}
                // 포커스를 옮기지 않는다: 제목 칸이 blur 되어 이름 바꾸기가 누르는 동안 끝나면 탭이 새 경로로 다시 그려져 click 이 안 나거나
                // 옛 경로로 닫는다. 확정은 closeTab 이 한다(titleEdit.ts)
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pane && void closeTab(pane.id, tp)}
              >
                <X size={13} aria-hidden />
              </button>
            </span>
          );
        })}
      </div>
      <IconButton
        className="tab-new"
        icon={FilePlus}
        label={t("tree.newNote")}
        keys={keyOf("new")}
        disabled={!ws && !wsNames.length}
        why={t("ws.needOne")}
        onClick={() => void createDoc()}
        size={16}
      />
    </nav>
  );

  /** 칸마다 똑같이 넘기는 값·동작 */
  const paneCtx: PaneContext = {
    prefs,
    lang,
    local,
    narrow: isNarrow,
    allWorkspaces: allWs,
    wsSwitcher: switcherSpot(isNarrow, prefs.leftOpen) === "crumbs" ? (pane) => wsSwitcher(pane, true) : null,
    resolver,
    resolverRef,
    daily,
    linkCandidates,
    vaultVersion,
    assetVersion,
    iconOf,
    docLabel,
    keyOf,
    open,
    openNode: (node) => void openNode(node),
    load,
    save,
    onEditorBlur: (pane, path) => {
      if (!prefsRef.current.autosave) return;
      // 포커스가 어디로 갔는지는 다음 틱에 안다. 같은 문서를 연 다른 칸의 에디터면 아직 그 문서를 치는 중이라
      // 이탈 저장을 건너뛴다(자동 저장 타이머가 맡는다) — 안 그러면 칸을 옮길 때마다 쓰기가 한 건씩 더 나간다
      // 창 닫기 물음이 포커스를 가져가서 빠진 것이면 저장하지 않는다(「저장하지 않고 닫기」를 고를 수 있다)
      setTimeout(() => {
        if (savesHeld(closeHold.current)) return;
        const elsewhere = panesOf(curLayout()).some((p) => p.id !== pane && p.active === path && paneRefs.current.get(p.id)?.handle.current?.hasFocus());
        if (elsewhere) return;
        void saveRef.current(path, { auto: true });
      }, 0);
    },
    onDraft: (path, draft, key) => updateDocs((s) => setDraft(s, path, draft, key)),
    onChanges: (pane, path, changes, key) => {
      // 같은 문서를 같은 판으로 보고 있는 다른 칸의 에디터에 같은 변경을 넣는다(원본은 저장소 하나, 에디터는 칸마다).
      // 배치(layoutsRef)는 즉시 바뀌고 에디터는 다시 그린 뒤에 바뀌므로, 칸이 아니라 그 칸의 에디터가 어느 문서의 것인지로 고른다
      const ps = panesOf(curLayout());
      const editorKeys = Object.fromEntries(ps.map((p) => [p.id, paneRefs.current.get(p.id)?.handle.current?.docKey ?? null]));
      for (const j of mirrorTargets(pane, path, key, ps, editorKeys))
        paneRefs.current.get(j)?.handle.current?.applyChanges(changes, docsRef.current[path]?.doc.draft ?? "");
    },
    uploadFiles,
    renameNode: (node, name) => renameNode(node, name, { title: true }),
    typedNote: (path) => createdRef.current.typed(path),
    untypedNote: (path) => createdRef.current.untyped(path),
    pickIcon: (node, at) => setIconPick({ ...at, held: holdMenu(node) }),
    follow: () => trail.follow(),
    followLinkEl,
    onWidgetChanged,
    showRight,
    toggleRight,
    propsShown,
    rightOpen,
    setRevision: setPaneRevision,
    saveConflictCopy,
    compareConflict: setComparing,
    lockOf,
    lockFixed: locks.fixed,
    setNodeLock: (node, on) => setNodeLock(holdMenu(node), on),
    takeServer,
    rollback,
    setMode: (pane, m) => setLayout((l) => setPaneMode(l, pane, m)),
    setCursor: (pane, c) => setCursors((cs) => (cs[pane]?.line === c.line && cs[pane]?.col === c.col ? cs : { ...cs, [pane]: c })),
    share: shareByBrowser ? null : shareNote,
    setDocMenu: (at) => setDocMenu(docRef.current && { ...at, held: holdMenu(stripMd(docRef.current.path)) }),
    dailyStep,
    openDaily: (offset, w) => void openDaily(offset, w),
    clearTitleFocus: () => setTitleFocus(null),
    setPendingAnchor,
    proposalsOf: (path) => proposals.filter((p) => p.files.some((f) => f.path === path)),
    openReview: (id) => setReviewOpen({ at: id }),
  };

  const home = (
    <Home
      workspace={allWs ? null : ws}
      wsIcon={allWs ? null : wsIcon(ws)}
      recent={recent.filter((p) => resolver.paths.includes(p) && inScope(p) && !isWorkspaceNote(p))}
      pinned={pinnedShown}
      onOpenNode={(n) => void openNode(n)}
      tabs={allTabs}
      onOpen={(p) => void open(p)}
      onNew={() => void createDoc()}
      onQuick={() => setPalette("files")}
      onManage={() => openSettings("workspaces")}
      hasWorkspace={wsNames.length > 0}
      pendingCount={pendingCount}
      onReview={() => setReviewOpen({ at: null })}
      onTrash={() => setTrashOpen(true)}
      local={local}
      keyOf={keyOf}
      dragWindow={isNarrow}
    />
  );

  const multi = panes.length > 1 && !isNarrow;
  /**
   * 탭을 끄는 동안 칸 위에 덮는 놓을 자리. 가장자리 네 곳(그쪽에 새 칸)과 가운데(탭 바 포함, 그 칸의 탭으로).
   * 나누면 절반이 최소보다 작아지는 가장자리와, 끌고 있는 탭이 그 칸의 유일한 탭일 때 그 칸의 가장자리는 가운데로 친다
   */
  const renderDropZone = (p: Pane) => {
    if (!tabDrag) return null;
    const zoneAt = (e: ReactDragEvent<HTMLDivElement>): DropZone => {
      const box = e.currentTarget.getBoundingClientRect();
      const bar = (e.currentTarget.parentElement?.querySelector(".tabbar") as HTMLElement | null)?.offsetHeight ?? 0;
      const y = e.clientY - box.top;
      if (y < bar) return "center";
      const lone = tabDrag.pane === p.id && p.tabs.length < 2;
      return dropZone(e.clientX - box.left, y - bar, box.width, box.height - bar, (side) => !lone && canSplitRect(box.width, box.height, side, isNarrow));
    };
    const zone = dropAt?.pane === p.id ? dropAt.zone : null;
    return (
      <div
        className="split-drop"
        aria-hidden
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(TAB_DRAG)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          const z = zoneAt(e);
          if (zone !== z) setDropAt({ pane: p.id, zone: z });
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropAt((d) => (d?.pane === p.id ? null : d))}
        onDrop={(e) => {
          const raw = e.dataTransfer.getData(TAB_DRAG);
          const z = zoneAt(e);
          setDropAt(null);
          setTabDrag(null);
          if (!raw) return;
          e.preventDefault();
          const { pane: from, path } = JSON.parse(raw) as { pane: string; path: string };
          setLayout((l) => dropTab(l, from, path, p.id, z));
        }}
      >
        {zone && <div className={`split-drop-hint ${zone}`} />}
      </div>
    );
  };
  const renderPane = (p: Pane, place: CSSProperties | undefined, edges: string, n: number) => {
    const e = p.active ? docs[p.active] : undefined;
    const focused = p.id === layout.focused;
    const r = refsOf(p.id);
    return (
      <section
        key={p.id}
        ref={r.el as RefObject<HTMLElement>}
        tabIndex={-1}
        className={`split-pane${focused ? " focused" : ""}${edges}`}
        aria-label={multi ? t("pane.label", { n }) : undefined}
        style={place}
        onFocusCapture={() => !focused && setLayout((l) => focusPane(l, p.id))}
        onMouseDownCapture={() => !focused && setLayout((l) => focusPane(l, p.id))}
      >
        {/* 좁은 화면에는 위쪽 탭 줄이 없다 — 탭·새 노트·서랍은 하단 바가 맡는다 */}
        {!isNarrow && renderTabBar(p, !edges.includes("edge-t"))}
        {e ? (
          <DocPane
            pane={p.id}
            entry={e}
            mode={p.mode}
            focused={focused}
            revision={revisionOf(p.id)}
            handle={r.handle}
            paneApi={r.api}
            titleFocus={focused && titleFocus?.path === e.doc.path ? titleFocus.n : 0}
            pendingAnchor={focused ? pendingAnchor : null}
            ctx={paneCtx}
          />
        ) : (
          home
        )}
        {!isNarrow && renderDropZone(p)}
      </section>
    );
  };
  /**
   * 칸들은 트리 모양대로 감싸지 않고 한 층에 나란히 두고 비율로 자리만 잡는다(left·top·width·height %).
   * 감싸면 나누거나 닫을 때 칸의 부모 요소가 바뀌어 에디터가 새로 만들어지고 실행 취소 기록·스크롤·커서를 잃는다
   */
  const rects = rectsOf(layout);
  const center = layout.root ? (
    <div className={`split-root${multi ? " multi" : ""}`}>
      {isNarrow
        ? focusedPane && renderPane(focusedPane, undefined, "", 1)
        : panes.map((p, i) => {
            const q = rects[p.id];
            const place = multi ? { left: pct(q.x), top: pct(q.y), width: pct(q.w), height: pct(q.h) } : undefined;
            return renderPane(p, place, `${q.x > 1e-6 ? " edge-l" : ""}${q.y > 1e-6 ? " edge-t" : ""}`, i + 1);
          })}
      {multi &&
        handlesOf(layout).map((h) => (
          <SplitHandleBar
            key={`${h.at.join(".")}:${h.i}`}
            handle={h}
            node={nodeAt(layout.root!, h.at)}
            size={centerSize}
            label={t("pane.resize")}
            onSizes={(sizes) => setLayout((l) => setSizes(l, h.at, sizes))}
          />
        ))}
    </div>
  ) : (
    <>
      {!isNarrow && renderTabBar(null, true)}
      {home}
    </>
  );

  // 다 붙이면 가운데가 너무 좁아지면(창이 800~1000px 쯤이고 양쪽 패널이 다 열림) 오른쪽 패널을 가운데 위에 띄운다
  const rightFloat =
    !isNarrow &&
    rightOpen &&
    !!doc &&
    rightPanelFloats(viewportWidth, { rail: rl ? 64 : 44, left: prefs.leftOpen ? prefs.leftWidth : 0, right: prefs.rightWidth });
  // ── 좁은 화면 하단 바와 「더 보기」: 상태 표시줄·레일이 없으므로 알아야 할 상태와 레일 항목을 여기에 모은다
  const moreInput: MoreInput = {
    local,
    online,
    outboxCount,
    pendingCount,
    save: saveAttention({
      hasDoc: !!doc && !doc.generated,
      conflict: !!conflict || saveState.kind === "conflict",
      saving: saveState.kind === "saving",
      failed: saveState.kind === "error",
      dirty,
      autosave: prefs.autosave,
    }),
    syncError: !!syncStatus?.lastError,
    syncServer: syncStatus?.settings?.server ?? null,
    dailyOn,
    update: !!newVersion,
  };
  // 누르면 할 일과 아이콘은 id 로 꽂는다(줄·항목의 조건과 글은 moreMenu.ts)
  const statusRun: Partial<Record<MoreStatusId, () => void>> = {
    save: () => void saveWithDrawings(),
    outbox: () => void flushOutbox({ manual: true }),
    sync: () => openSettings("device"),
    "review-waiting": () => setReviewOpen({ at: null }),
  };
  const moreStatus: MoreStatusLine[] = moreStatusLines(moreInput).map((l) => ({ ...l, run: statusRun[l.id] }));
  /** newTab: 이미 열린 칸이나 탭으로 가고, 지금 탭의 노트를 갈아 끼우지 않는다. 누른 단추는 사라지므로 포커스를 그 노트로 옮긴다 */
  const goToIssue = async (path: string) => {
    await open(path, { newTab: true });
    if (!isTouch()) focusPaneEl(curLayout().focused);
  };
  const otherIssue = focusMode.on ? otherSaveIssue(docs, doc?.path ?? null) : null;
  const entryRun: Record<MoreEntryId, () => void> = {
    daily: () => void openDaily(0),
    tags: () => showLeft("tags"),
    attachments: () => showLeft("attachments"),
    graph: () => setGraphOpen(true),
    ingest: () => setIngestOpen(true),
    review: () => setReviewOpen({ at: null }),
    lint: () => setLintOpen(true),
    sync: () => openSettings("device"),
    settings: () => openSettings(),
    logout: () => void logout(),
  };
  const moreEntries: MoreEntry[] = moreEntrySpecs(moreInput).map((e) => ({ ...e, icon: MORE_ICONS[e.id], run: entryRun[e.id] }));
  const leftDrawerView = drawer === "left" && (prefs.leftView === "files" || prefs.leftView === "search") ? prefs.leftView : null;
  const bottomBar = (
    <BottomBar
      active={leftDrawerView}
      tabCount={focusedPane?.tabs.length ?? 0}
      canNew={!!ws || wsNames.length > 0}
      badge={moreBadge(moreStatusOf(moreInput))}
      onFiles={() => showLeft("files")}
      onSearch={() => showLeft("search")}
      onNew={() => void createDoc()}
      onNewHold={dailyOn ? () => void openDaily(0) : null}
      onTabs={() => {
        setDrawer(null);
        if (focusedPane) setTabSheet(focusedPane.id);
      }}
      onMore={() => {
        setDrawer(null);
        setMoreOpen(true);
      }}
    />
  );
  const sheetPane = isNarrow && tabSheet !== null ? paneOf(layout, tabSheet) : undefined;
  const leftShown = (prefs.leftOpen && !isNarrow) || drawer === "left";

  return (
    <IconLookup.Provider value={iconOf}>
      <div
        className={`shell${prefs.leftOpen ? " left-open" : " left-closed"}${rightOpen && doc && !isNarrow ? " right-open" : ""}${rightFloat ? " right-float" : ""}${drawer ? ` drawer-${drawer}` : ""}${rl ? " rail-labels" : ""}${isNarrow && kbUp ? " kb-up" : ""}${focusMode.on ? " focus-mode" : ""}`}
        style={{
          ["--left-w" as string]: `${prefs.leftWidth}px`,
          ["--right-w" as string]: `${prefs.rightWidth}px`,
          ["--title-over" as string]: `${isNarrow ? 0 : titleOver}px`,
        }}
      >
        {drawer && <div className="nav-backdrop" onClick={() => setDrawer(null)} />}
        {rightFloat && <div className="panel-backdrop" onClick={() => setPrefs({ rightOpen: false })} />}
        {sheetPane && (
          <TabSwitcher
            tabs={sheetPane.tabs}
            active={sheetPane.active}
            isDirty={(tp) => !!docs[tp] && docs[tp].doc.draft !== docs[tp].doc.saved}
            label={(tp) => docLabel(tp)}
            icon={iconOf}
            onPick={(tp) => (setTabSheet(null), void open(tp, { pane: tabSheet! }))}
            onCloseTab={(tp) => void closeTab(tabSheet!, tp)}
            onNew={() => (setTabSheet(null), void createDoc())}
            canNew={!!ws || wsNames.length > 0}
            onClose={() => setTabSheet(null)}
          />
        )}
        {focusMode.on && (
          <FocusBar
            status={focusStatus(moreStatus)}
            other={otherIssue}
            otherName={otherIssue && docLabel(otherIssue.path)}
            onOther={() => otherIssue && void goToIssue(otherIssue.path)}
            keys={keyOf("focus-mode")}
            onLeave={focusMode.leave}
          />
        )}
        <div className="left-dock">
          {!isNarrow && <DockTitle open={prefs.leftOpen} label={t("cmd.left")} keys={keyOf("left")} onToggle={toggleLeft} onOverhang={setTitleOver} />}
          {leftShown && dockHead}
          <div className="dock-body">
            {/* 좁은 화면의 서랍에는 패널만 — 레일 항목은 하단 바와 「더 보기」 가 맡는다 */}
            {!isNarrow && rail}
            {leftShown && leftPanel}
          </div>
        </div>
        {prefs.leftOpen && !isNarrow && (
          <ResizeHandle
            className="dock-resize dock-resize-left"
            label={t("panel.leftWidth")}
            value={prefs.leftWidth}
            minValue={180}
            maxValue={520}
            defaultValue={DEFAULT_PREFS.leftWidth}
            formatValue={(w) => `${w}px`}
            onChange={(w) => setPrefs({ leftWidth: w })}
          />
        )}
        <main className="center" ref={centerRef}>
          {center}
        </main>
        {doc && ((rightOpen && !isNarrow) || drawer === "right") && (
          <>
            {rightOpen && !isNarrow && !rightFloat && (
              <ResizeHandle
                className="dock-resize dock-resize-right"
                panel="end"
                label={t("panel.rightWidth")}
                value={prefs.rightWidth}
                minValue={200}
                maxValue={560}
                defaultValue={DEFAULT_PREFS.rightWidth}
                formatValue={(w) => `${w}px`}
                onChange={(w) => setPrefs({ rightWidth: w })}
              />
            )}
            {rightPanel}
          </>
        )}
        {!isNarrow && statusBar}
        {isNarrow && bottomBar}
        {isNarrow && moreOpen && <MoreSheet status={moreStatus} entries={moreEntries} onClose={() => setMoreOpen(false)} />}

        {printJob && <PrintStage key={printJob.id} job={printJob} ctx={paneCtx} onDone={printed} />}
        {docMenu && <Menu at={docMenu} items={docMenuItems} onClose={() => setDocMenu(null)} />}
        {tabMenu && (
          <Menu
            at={tabMenu}
            label={t("tab.menu")}
            items={[
              { label: t("cmd.closeTab"), icon: X, keys: keyOf("close-tab"), run: () => void closeTab(tabMenu.pane, tabMenu.path) },
              // 나누기: 그 탭을 새 칸에도 연다(원래 칸에도 남는다). 나눈 절반이 최소보다 작아지면 숨긴다
              ...(["right", "bottom"] as const)
                .filter((side) => canSplitPane(tabMenu.pane, side))
                .map((side) => ({
                  label: t(side === "right" ? "cmd.splitRight" : "cmd.splitDown"),
                  icon: side === "right" ? Columns2 : Rows2,
                  run: () => setLayout((l) => splitPane(l, tabMenu.pane, side, tabMenu.path)),
                })),
              // 다른 칸으로: 칸이 하나면 오른쪽으로 나눠 옮긴다(탭이 둘 이상이고 나눌 자리가 있을 때)
              ...(otherPaneOf(layout, tabMenu.pane) || ((paneOf(layout, tabMenu.pane)?.tabs.length ?? 0) > 1 && canSplitPane(tabMenu.pane, "right"))
                ? [
                    {
                      label: t("tab.moveOther"),
                      icon: ArrowRightLeft,
                      keys: tabMenu.pane === layout.focused ? keyOf("move-tab-other") : undefined,
                      run: () =>
                        setLayout((l) => {
                          const other = otherPaneOf(l, tabMenu.pane);
                          return other ? moveTab(l, tabMenu.pane, other, tabMenu.path) : dropTab(l, tabMenu.pane, tabMenu.path, tabMenu.pane, "right");
                        }),
                    },
                  ]
                : []),
              ...(canOpenSolo()
                ? [
                    {
                      label: t("tab.newWindow"),
                      icon: ExternalLink,
                      run: () => void openInNewWindow(tabMenu.path).catch(toastError),
                    },
                  ]
                : []),
            ]}
            onClose={() => setTabMenu(null)}
          />
        )}
        {wsMenu && <Menu at={wsMenu} items={wsMenuItems} onClose={() => setWsMenu(null)} />}

        {comparing && (
          <ConflictDialog
            path={comparing}
            local={local}
            load={() => noteSync.compare(comparing)}
            isKept={(server) => inHistory(comparing, server)}
            onResolve={async (text, seen) => {
              const r = await noteSync.resolve(comparing, text, seen);
              if (r === "saved") {
                vaultChanged();
                void refreshTree();
              }
              return r;
            }}
            onCopy={() => {
              setComparing(null);
              void saveConflictCopy(comparing);
            }}
            onClose={() => setComparing(null)}
          />
        )}
        {reviewOpen && (
          <ReviewPanel
            at={reviewOpen.at}
            version={vaultVersion}
            onClose={() => setReviewOpen(null)}
            onChanged={() => {
              vaultChanged();
              void refreshTree();
              if (doc && doc.draft === doc.saved && !doc.virtual) void load(doc.path);
            }}
            onOpen={(p) => {
              setReviewOpen(null);
              void open(p);
            }}
          />
        )}
        {graphOpen && (
          <GraphView
            current={doc?.path ?? null}
            folders={flattenNodes(nodeTree).map((n) => n.path)}
            initialFolder={scope}
            onClose={() => setGraphOpen(false)}
            onOpen={(p) => {
              setGraphOpen(false);
              void open(p);
            }}
          />
        )}
        {trashOpen && (
          <TrashPanel
            folder={scope || undefined}
            resolver={resolver}
            onClose={() => setTrashOpen(false)}
            onChanged={() => {
              vaultChanged();
              void refreshTree();
            }}
            onOpen={(p) => {
              setTrashOpen(false);
              void open(p);
            }}
          />
        )}
        {lintOpen && (
          <LintPanel
            folders={flattenNodes(nodeTree).map((n) => n.path)}
            initialFolder={scope}
            unsaved={() => dirtyPaths(docsRef.current).map((p) => docsRef.current[p].doc.draft)}
            onClose={() => setLintOpen(false)}
            onChanged={() => {
              vaultChanged();
              void refreshTree();
            }}
            onOpen={(p) => {
              setLintOpen(false);
              void open(p);
            }}
          />
        )}

        {shareFor && <ShareDialog path={shareFor} title={stemOf(shareFor)} app={localContext?.shares ?? null} onClose={() => setShareFor(null)} />}
        {settings && (
          <SettingsModal
            section={settings}
            onSection={(sec) => {
              replaceSettingsSection(history, sec);
              setSettings(sec);
            }}
            onClose={() => closeSettings()}
            commands={commands}
            local={local}
            folders={flattenNodes(nodeTree).map((n) => n.path)}
            workspaces={workspaceOps}
            dailyWorkspace={dailyWs}
            onOpen={(p) => {
              closeSettings(false);
              void open(p);
            }}
            onMigrateDaily={(w) => void migrateDaily(w)}
          />
        )}

        {ingestOpen && (
          <IngestDialog
            workspace={wsOfPath(doc?.path)}
            onClose={() => setIngestOpen(false)}
            onDone={(_results, openPath) => {
              vaultChanged();
              void refreshTree();
              if (openPath) {
                setIngestOpen(false);
                void open(openPath);
              }
            }}
          />
        )}

        {pdfView && (
          <PdfViewer
            key={pdfView.path}
            path={pdfView.path}
            page={pdfView.page}
            from={doc && !doc.generated && !docLock && !revision && !doc.virtual ? { path: doc.path, draft: doc.draft } : null}
            resolver={resolver}
            onClose={() => setPdfView(null)}
            onEditOpenDoc={(next) => editorHandle.current?.setContent(next)}
            onSaved={() => {
              vaultChanged();
              void refreshTree();
            }}
            onOpenDoc={(p, block) => {
              setPdfView(null);
              if (block) setPendingAnchor({ path: p, block });
              void open(p);
            }}
          />
        )}
        <ImageLayer
          embedText={embedText}
          copyText={copyText}
          canReveal={(p) => attachmentPaths.includes(p)}
          reveal={(p) => {
            leaveForPanel();
            setPrefs(narrow() ? { leftView: "attachments" } : { leftOpen: true, leftView: "attachments" });
            if (narrow()) setDrawer("left");
            setRevealFile({ path: p });
          }}
        />
        {fileView && <FileViewer path={fileView} onClose={() => setFileView(null)} />}
        {iconPick && (
          <IconPicker
            at={iconPick}
            title={t("icon.of", { name: stemOf(iconPick.held.at()) })}
            value={iconPick.held.at() === docNode ? docIcon : iconMap.get(`${iconPick.held.at()}.md`)}
            onClose={() => setIconPick(null)}
            onPick={(icon) => void pickIcon(iconPick.held, icon)}
          />
        )}
        {migration && (
          <Modal
            title={t("daily.migrateTitle")}
            size="md"
            onClose={() => setMigration(null)}
            footer={
              <>
                <Button color="neutral" onClick={() => setMigration(null)}>
                  {t("common.close")}
                </Button>
                {migration.moves.length > 0 && (
                  <Button
                    onClick={() => void runMigration()}
                    disabled={migration.moves.length > 500}
                    disabledMode="aria"
                    {...(migration.moves.length > 500 ? tipProps({ label: t("daily.migrateLimit") }) : {})}
                  >
                    {t("daily.migrateRun", { count: migration.moves.length })}
                  </Button>
                )}
              </>
            }
          >
            <Text as="p" color="muted">
              {t("daily.migrateHint", {
                example: dailyNotePath(migration.cfg.folder, migration.cfg.format, new Date(), {
                  weekStart: migration.cfg.weekStart,
                  lang: migration.cfg.lang,
                }),
              })}
            </Text>
            {migration.moves.length === 0 ? (
              <Alert color="success">{t("daily.migrateNone")}</Alert>
            ) : (
              <ul className="migration-list">
                {migration.moves.slice(0, 300).map((m) => (
                  <li key={m.from}>
                    <Code size="sm">{m.from}</Code> → <Code size="sm">{m.to}</Code>
                  </li>
                ))}
                {migration.moves.length > 300 && <li className="meta">{t("daily.migrateMore", { count: migration.moves.length - 300 })}</li>}
              </ul>
            )}
            {migration.skipped.length > 0 && (
              <details>
                <summary className="meta">{t("daily.migrateSkipped", { count: migration.skipped.length })}</summary>
                <ul className="migration-list">
                  {migration.skipped.map((x) => (
                    <li key={x.path}>
                      <Code size="sm">{x.path}</Code>{" "}
                      <span className="meta">{x.reason === "noDate" ? t("daily.skipNoDate") : t("daily.skipTaken", { path: x.to ?? "" })}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </Modal>
        )}
        {palette && (
          <Palette
            key={palette}
            placeholder={
              palette === "files"
                ? t("palette.files")
                : palette === "commands"
                  ? t("palette.commands")
                  : palette === "move"
                    ? t("palette.move", { name: moveTarget ? moveTarget.held.at().split("/").pop()! : "" })
                    : palette === "search-folder"
                      ? t("search.folderPick")
                      : palette === "daily"
                        ? t("palette.daily")
                        : palette === "daily-ws"
                          ? t("palette.dailyWs")
                          : palette === "widgets"
                            ? t("palette.widgets")
                            : t("palette.templates", { folder: templateDir || "-" })
            }
            items={
              palette === "files"
                ? fileItems
                : palette === "commands"
                  ? commandItems
                  : palette === "move"
                    ? moveItems
                    : palette === "search-folder"
                      ? searchFolderItems
                      : palette === "daily"
                        ? dailyChoices.map((n) => ({
                            id: n.path,
                            label: stemOf(n.path),
                            display: docLabel(n.path),
                            detail: parentOf(n.path),
                            run: (alt: boolean) => void open(n.path, { newTab: alt }),
                          }))
                        : palette === "daily-ws"
                          ? (dailyWsPick?.workspaces ?? []).map((w) => ({
                              id: w,
                              label: w,
                              // 글자 아바타(ws-letter)는 메뉴에서만 꾸며진다 — 여기서는 아이콘이 있을 때만
                              icon: wsIcon(w) ? wsLead(w) : undefined,
                              run: () => dailyWsPick?.run(w),
                            }))
                          : palette === "widgets"
                            ? // insertText(…, { ownLine }) 는 커서를 닫는 펜스 줄 끝에 두어 막 넣은 블록이 원문으로 보이므로 쓰지 않는다
                              widgetPaletteItems(
                                language(),
                                (text) => editorHandle.current?.insertWidget(text),
                                (def) => void insertDataFileWidget(def),
                              )
                            : templatePaths.map((p) => ({
                                id: p,
                                label: stemOf(p),
                                detail: p,
                                run: () => void (palette === "templates" ? insertTemplate(p) : createFromTemplate(p)),
                              }))
            }
            hint={palette === "files" ? t("palette.filesHint") : palette === "daily-ws" ? t("palette.dailyWsHint") : t("palette.hint")}
            numbered={palette === "daily-ws"}
            onClose={() => setPalette(null)}
          />
        )}
        {keysOpen && <KeysDialog commands={commands} onClose={() => setKeysOpen(false)} onEdit={() => (setKeysOpen(false), openSettings("keys"))} />}
      </div>
    </IconLookup.Provider>
  );
}

function KeysDialog({ commands, onClose, onEdit }: { commands: Command[]; onClose: () => void; onEdit: () => void }) {
  return (
    <Modal
      title={t("keys.title")}
      size="md"
      onClose={onClose}
      className="keys-dialog"
      footer={
        <Button color="neutral" onClick={onEdit}>
          {t("keys.edit")}
        </Button>
      }
    >
      <KeySettings commands={commands} query="" readOnly />
      <Text as="p" color="muted">
        {t("keys.editor", {
          bold: formatCombo("Mod+B"),
          italic: formatCombo("Mod+I"),
          link: formatCombo("Mod+K"),
          mark: formatCombo("Mod+Shift+H"),
          task: formatCombo("Mod+Enter"),
          find: formatCombo("Mod+F"),
          next: formatCombo("Mod+G"),
          prev: formatCombo("Mod+Shift+G"),
          replace: formatCombo("Mod+Alt+F"),
        })}
        <br />
        {t("keys.tree")}
        <br />
        {t("keys.other", { mod: formatCombo("Mod") })}
      </Text>
    </Modal>
  );
}

/**
 * 파일 보기 「더 보기」 메뉴. rootSort: 워크스페이스 하나를 볼 때 그 바로 아래 노트들의 정렬(모든 워크스페이스 보기면 없음).
 * 「노트 정렬」 은 트리 행의 「하위 노트 정렬」 처럼 같은 자리에 둘째 메뉴로 네 가지를 띄운다
 */
function TreeOptions({
  prefs,
  rootSort,
  onRootSort,
}: {
  prefs: Prefs;
  rootSort?: { sort: ChildSort | undefined; descending: boolean };
  onRootSort: (sort: ChildSort) => void;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [sortAt, setSortAt] = useState<{ x: number; y: number } | null>(null);
  const items: MenuEntry[] = [
    { label: t("tree.showAttachments"), icon: prefs.treeAttachments === "show" ? Check : undefined, run: () => setPrefs({ treeAttachments: "show" }) },
    { label: t("tree.hideAttachments"), icon: prefs.treeAttachments === "hide" ? Check : undefined, run: () => setPrefs({ treeAttachments: "hide" }) },
    ...(rootSort ? (["-", { label: t("tree.childSortRoot"), run: () => setSortAt(at) }] satisfies MenuEntry[]) : []),
  ];
  return (
    <>
      <IconButton
        small
        size={16}
        icon={Ellipsis}
        label={t("tree.options")}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.left, y: r.bottom + 4 });
        }}
      />
      {at && <Menu at={at} items={items} onClose={() => setAt(null)} />}
      {sortAt && rootSort && (
        <Menu
          at={sortAt}
          label={t("tree.childSortRoot")}
          items={childSortItems(rootSort.sort, rootSort.descending, onRootSort)}
          onClose={() => setSortAt(null)}
        />
      )}
    </>
  );
}

/**
 * 이웃한 두 칸(또는 가지) 사이의 경계 손잡이. 끌거나(포인터), 방향키(Shift 면 크게)로 옮기고, 두 번 누르면 두 쪽을 반반으로.
 * 두 쪽이 각자 가진 최소 크기(minExtent — 안에 나뉜 칸이 있으면 그 합)를 지킨다
 */
function SplitHandleBar({
  handle,
  node,
  size,
  label,
  onSizes,
}: {
  handle: SplitHandle;
  node: LayoutNode;
  size: { w: number; h: number };
  label: string;
  onSizes: (sizes: number[]) => void;
}) {
  const start = useRef<{ at: number; sizes: number[] } | null>(null);
  if (!isSplit(node)) return null;
  const { i, dir } = handle;
  const row = dir === "row";
  /** 그 가지의 px 크기(손잡이가 옮기는 축) */
  const extent = row ? handle.rect.w * size.w : handle.rect.h * size.h;
  const move = (from: number[], px: number) => {
    if (extent <= 0) return;
    const next = dragSizes(from, i, px / extent, minExtent(node.children[i], dir) / extent, minExtent(node.children[i + 1], dir) / extent);
    if (next !== from) onSizes(next);
  };
  const style: CSSProperties = row
    ? { left: `calc(${pct(handle.pos)} - 3px)`, top: pct(handle.rect.y), height: pct(handle.rect.h) }
    : { top: `calc(${pct(handle.pos)} - 3px)`, left: pct(handle.rect.x), width: pct(handle.rect.w) };
  const end = () => {
    start.current = null;
    document.body.classList.remove("resizing", "resizing-row");
  };
  return (
    <div
      className={`split-handle ${dir}`}
      role="separator"
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={Math.round(node.sizes[i] * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
      style={style}
      onDoubleClick={() => move(node.sizes, ((node.sizes[i + 1] - node.sizes[i]) / 2) * extent)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        if (e.key === (row ? "ArrowRight" : "ArrowDown")) move(node.sizes, step);
        else if (e.key === (row ? "ArrowLeft" : "ArrowUp")) move(node.sizes, -step);
        else return;
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { at: row ? e.clientX : e.clientY, sizes: node.sizes };
        document.body.classList.add(row ? "resizing" : "resizing-row");
      }}
      onPointerMove={(e) => {
        const st = start.current;
        if (st) move(st.sizes, (row ? e.clientX : e.clientY) - st.at);
      }}
      onPointerUp={end}
      onPointerCancel={end}
    />
  );
}

/** 오른쪽 패널의 탭. 고른 것은 이름을 글로 적고, 나머지는 아이콘이 이름을 갖는다. short: 긴 이름 대신 적을 글 */
function PanelTab({ icon: Icon, name, short = name, on, count = 0 }: { icon: LucideIcon; name: string; short?: string; on: boolean; count?: number }) {
  return (
    <>
      <Icon size={15} aria-label={name} />
      {on && (
        <span className="seg-name" aria-hidden>
          {short}
        </span>
      )}
      {count > 0 && <span className="seg-count">{count}</span>}
    </>
  );
}

export function Home({
  workspace,
  wsIcon,
  recent,
  pinned,
  onOpenNode,
  tabs,
  onOpen,
  onNew,
  onQuick,
  onManage,
  hasWorkspace,
  pendingCount,
  onReview,
  onTrash,
  local,
  keyOf,
  dragWindow,
}: {
  workspace: string | null;
  wsIcon: string | null;
  recent: string[];
  /** 고정한 노드(노트 경로가 아니라 노드 경로) */
  pinned: string[];
  onOpenNode: (node: string) => void;
  tabs: string[];
  onOpen: (p: string) => void;
  onNew: () => void;
  onQuick: () => void;
  onManage: () => void;
  hasWorkspace: boolean;
  pendingCount: number;
  onReview: () => void;
  onTrash: () => void;
  local: boolean;
  keyOf: (id: string) => string | undefined;
  /** 좁은 화면에서는 탭 줄도 문서 머리도 없어 창을 끌 곳이 없다 — 홈의 빈 바탕을 끌게 한다 */
  dragWindow: boolean;
}) {
  const k = (id: string) => (keyOf(id) && !isTouch() ? <Kbd size="sm">{formatCombo(keyOf(id))}</Kbd> : undefined);
  return (
    <div className="home" {...(dragWindow ? DRAG_SELF : {})}>
      <div className="home-inner">
        <Heading level={1} size="sm">
          {workspace ? (
            <>
              {wsIcon ? (
                <span className="doc-icon" aria-hidden>
                  {wsIcon}
                </span>
              ) : (
                <House size={22} aria-hidden />
              )}{" "}
              {workspace}
            </>
          ) : (
            <>
              <LogoMark size={24} /> Keyring Notes
            </>
          )}
        </Heading>
        {!hasWorkspace && (
          <Alert
            color="info"
            className="home-empty"
            action={
              <Button size="sm" onClick={onManage}>
                {t("ws.create")}
              </Button>
            }
          >
            {t("ws.firstHint")}
          </Alert>
        )}
        {hasWorkspace && (
          <div className="home-actions">
            <Button endIcon={k("new")} onClick={onNew}>
              {t("tree.newNote")}
            </Button>
            <Button color="neutral" endIcon={k("quick-open")} onClick={onQuick}>
              {t("home.quick")}
            </Button>
          </div>
        )}
        {!local && pendingCount > 0 && (
          <Alert
            color="info"
            icon={<Glyph of={ListChecks} />}
            action={
              <Button size="sm" color="neutral" onClick={onReview}>
                {t("common.open")}
              </Button>
            }
          >
            {t("home.review", { count: pendingCount })}
          </Alert>
        )}
        {pinned.length > 0 && (
          <section>
            <Heading level={2} size="title">
              {t("home.pinned")}
            </Heading>
            <List flush>
              {pinned.map((n) => (
                <ListItem
                  key={n}
                  title={
                    <>
                      {stemOf(n)}
                      {tabs.includes(`${n}.md`) && <OpenMark />}
                    </>
                  }
                  onClick={() => onOpenNode(n)}
                >
                  {parentOf(n)}
                </ListItem>
              ))}
            </List>
          </section>
        )}
        {recent.length > 0 && (
          <section>
            <Heading level={2} size="title">
              {t("home.recent")}
            </Heading>
            <List flush>
              {recent.slice(0, 12).map((p) => (
                <ListItem
                  key={p}
                  title={
                    <>
                      {stemOf(p)}
                      {tabs.includes(p) && <OpenMark />}
                    </>
                  }
                  onClick={() => onOpen(p)}
                >
                  {parentOf(p)}
                </ListItem>
              ))}
            </List>
          </section>
        )}
        {hasWorkspace && (
          <Button color="neutral" buttonStyle="plain" className="home-trash" startIcon={<Glyph of={Trash2} />} onClick={onTrash}>
            {t("tool.trash")}
          </Button>
        )}
        {local && (
          <Text as="p" color="muted">
            {t("home.localHint")}
          </Text>
        )}
      </div>
    </div>
  );
}

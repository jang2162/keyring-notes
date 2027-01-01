import { autocompletion, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { codeFolding, foldCode, foldedRanges, foldGutter, foldNodeProp, syntaxHighlighting, syntaxTree, unfoldCode, unfoldEffect } from "@codemirror/language";
import { classHighlighter } from "@lezer/highlight";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorSelection, EditorState, type ChangeSet, type StateEffect, type TransactionSpec } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, keymap, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { headingSizes, headingStyle, insertLink, wikilinkSource, wrapSelection } from "./editorCommands";
import { findLanguage } from "@keyring-notes/markdown/code";
import { activeCell, isComposing } from "./cellEditor";
import { movedAnchor, syncSpec, type Moved } from "./contentSync";
import { findBar, findKeymap } from "./findBar";
import { bidiLinks } from "./bidiLinks";
import { bodyStart, codeFont, frontmatterFold, livePreview } from "./livePreview";
import type { LiveRenderContext } from "./liveBlocks";
import { LiveQueries, type QueryActions } from "./widgets/LiveQueries";
import { QueryHosts, queryHosts, rewriteQuery } from "./widgets/liveQuery";
import { drawnRanges, overlaps } from "./drawnBlocks";
import { paragraphFocus } from "./paragraphFocus";
import { typewriter } from "./typewriter";
import { inDrawnTable, type TableOptions } from "./tableWidget";
import { headingGutterClass } from "./foldGutterClass";
import { foldAllParsed, foldedLineNumbers, foldLevel, foldMemory, parseView } from "./editorFolds";
import { CODE_FOLD_MIN_LINES, onFoldsChange } from "./folds";
import { t } from "./i18n";
import { lineNumberGutter } from "./lineSelect";
import { linkRedraw } from "./liveLinks";
import { notePathChanged } from "./notePath";
import { diffChange, mirrorSpec, outgoingChanges } from "./mirror";
import {
  endWidgetEdit,
  insertWidgetBlock,
  setWidgetDraft,
  setWidgetFocus,
  startWidgetEdit as startWidgetEditEffect,
  widgetBlockAtLine,
  widgetEditField,
  widgetGoneNow,
  type WidgetDraftChange,
} from "./widgets/blockEdit";
import { editorSide, restPosition, restsInView, type AnchorSide, type ScrollAnchor } from "./scrollAnchor";
import { previewTaskToggle, previewWidgetWrite } from "./previewSource";
import { toast } from "./toast";

/** 수정 중이던 위젯 블록이 바깥 변경(다른 칸·동기화)으로 사라지면 한 번 알리고 수정 상태를 걷는다 */
const widgetGoneNotice = ViewPlugin.define((view) => ({
  update(u: ViewUpdate) {
    if (!u.transactions.some(widgetGoneNow)) return;
    toast(t("kw.blockGone"), { kind: "warn" });
    // 업데이트 안에서는 dispatch 할 수 없다
    queueMicrotask(() => {
      if (view.state.field(widgetEditField, false)?.gone) view.dispatch({ effects: endWidgetEdit.of(null) });
    });
  },
}));

export interface LinkCandidate {
  /** [[ ]] 안에 넣을 이름 */
  label: string;
  /** 폴더 등 보조 정보 */
  detail?: string;
  /** 마크다운 문서가 아니면(첨부) true */
  attachment?: boolean;
}

export interface EditorHandle {
  /** 이 에디터를 만든 문서(docKey). 칸의 배치가 바뀌어도 다시 만들기 전까지는 옛 문서의 것이다 */
  readonly docKey: string;
  /** 줄(1부터)의 할 일 체크 상태를 바꾼다. 에디터 실행 취소 기록에 남는다. drawn(미리보기가 그린 때의 줄 글)과 지금 줄이 다르면 쓰지 않고 false */
  toggleTask(line: number, done: boolean, drawn?: string): boolean;
  /** 그 줄(1부터)로 커서를 옮기고 보이게 한다. text가 그 줄(또는 가까운 줄)에 있으면 그 글을 고른다 */
  gotoLine(line: number, text?: string): void;
  /** 커서 자리에 글을 넣는다(템플릿 넣기). keepSelection이면 고른 글을 지우지 않고 그 뒤에 넣는다(첨부 넣기) */
  insertText(text: string, opts?: { keepSelection?: boolean; ownLine?: boolean }): void;
  /**
   * 내용을 바꾼다(속성 입력 화면). 달라진 부분만 바꿔 커서·실행 취소 기록을 지킨다. 읽기 전용이면 바꾸지 않는다.
   * locked: 잠기기 전에 치던 값이면 잠긴 뒤에도 초안에 받는다(Properties.tsx). 저장은 풀린 뒤에 된다
   * ownStep: 방금 친 글과 묶지 않고 따로 되돌린다
   */
  setContent(next: string, opts?: { locked?: boolean; ownStep?: boolean }): void;
  /** 같은 문서를 연 다른 칸의 변경을 받는다. 이 칸의 실행 취소 기록에는 남기지 않는다. 길이가 어긋나면 fallback 내용으로 맞춘다 */
  applyChanges(changes: ChangeSet, fallback: string): void;
  /** 다른 곳에서 바뀐 내용으로 바뀐 줄만 갈아 끼운다(contentSync.ts). 커서·실행 취소 기록·보던 자리를 지킨다 */
  syncContent(content: string): void;
  /** 밖에서 내용을 바꾸면 안 되는 중인가: 한글 조합(본문·표 칸), 아직 글로 쓰지 않은 위젯 초안 */
  busy(): boolean;
  focus(): void;
  /** 본문 바깥을 눌렀을 때: 본문 위쪽이면 아무것도 안 하고 false. 본문 아래면 끝에, 옆이면 그 줄에 커서를 두고 포커스 */
  focusAt(x: number, y: number): boolean;
  hasFocus(): boolean;
  /** 스크롤 자리 재기·되돌리기(scrollAnchor.ts). scroller: 이 에디터를 담은 스크롤 칸 */
  anchorSide(scroller: HTMLElement): AnchorSide;
  /** 여는 동안 파싱해 둔 것을 화면에 싣는다. 늦게 실리면 표·그림이 그때 그려져 자리가 밀린다 */
  drawParsed(): void;
  /** 막 연 노트(사람이 커서를 옮기거나 고친 적 없음)면 커서를 화면에 보이는 글 줄에 둔다(scrollAnchor.ts restPosition). scrollTop: 화면이 갈 자리 */
  restCursor(scroller: HTMLElement, scrollTop: number): void;
  /** 접기: 지금 위치 접기·펴기, 모두 접기·펴기, 이 수준 제목만 보기, 그 줄(1부터) 접기 바꾸기 */
  fold(what: "here" | "unfold-here" | "all" | "unfold-all" | "level"): void;
  toggleFoldLine(line: number): void;
  /** 접힌 블록의 첫 줄 번호들 */
  foldedLines(): number[];
  /**
   * 미리보기 위젯(PreviewKeyringWidget): 그 줄(1부터, 여는 펜스)의 위젯 블록을 트랜잭션 하나로 다시 쓴다.
   * 블록이 없거나 drawn(그린 때의 본문)과 다른 위젯(id·데이터 파일)이면 false
   */
  writeWidget(line: number, state: unknown, version: number, drawn?: string): boolean;
  /** 위젯 넣기: 블록 글(펜스 포함)을 자기 줄로 넣고 커서를 블록 다음 줄에 둔다(Live Preview 가 곧바로 위젯으로 그리게) */
  insertWidget(text: string): void;
  /** 노트를 모아 보이는 블록(```widget) 하나의 글을 바꾼다. drawn 은 고치기 시작할 때의 글이고, 그사이 바뀌었으면 바꾸지 않고 false */
  rewriteQuery(line: number, drawn: string, next: string): boolean;
  startWidgetEdit(line: number, draft: unknown, stateFrom: number, entryKey: string): void;
  setWidgetDraft(change: WidgetDraftChange): void;
  endWidgetEdit(): void;
  setWidgetFocus(index: number | null): void;
  /** 수정 중인 위젯(사라지지 않은 것). 미리보기를 다시 그린 뒤 초안·포커스를 이어받는다 */
  widgetEdit(): { line: number; draft: unknown; base: unknown; owner: string; focus: number | null; stateFrom: number; entryKey: string } | null;
}

/** 할 일: 줄이 - [ ]이면 체크를 바꾸고, 목록이면 - [ ]를 붙이고, 아니면 - [ ]로 시작하게 */
function toggleTaskLine(view: EditorView): boolean {
  const changes = [];
  const seen = new Set<number>();
  for (const r of view.state.selection.ranges) {
    const line = view.state.doc.lineAt(r.head);
    if (seen.has(line.number)) continue;
    seen.add(line.number);
    const task = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/.exec(line.text);
    const list = /^(\s*(?:[-*+]|\d+[.)])\s+)/.exec(line.text);
    if (task) {
      const at = line.from + task[1].length + 1;
      changes.push({ from: at, to: at + 1, insert: task[2] === " " ? "x" : " " });
    } else if (list) changes.push({ from: line.from + list[1].length, insert: "[ ] " });
    else {
      const indent = /^\s*/.exec(line.text)![0].length;
      changes.push({ from: line.from + indent, insert: "- [ ] " });
    }
  }
  view.dispatch({ changes, userEvent: "input" });
  return true;
}

interface Props {
  /** 문서가 바뀔 때마다 달라지는 키. 같은 키 동안에는 에디터 내용을 밖에서 덮어쓰지 않는다. */
  docKey: string;
  initial: string;
  /** 이 칸에서 친 뒤의 내용과 그 뷰의 docKey. 받는 쪽은 docKey 가 지금 판일 때만 초안으로 받는다 */
  onChange: (value: string, docKey: string) => void;
  /** 이 칸에서 생긴 변경(다른 칸에서 받은 것은 빼고). 같은 문서를 연 다른 칸에 전달한다 */
  onChanges?: (changes: ChangeSet, docKey: string) => void;
  /** 밖에서 온 변경을 넣는 동안 보던 자리를 지킨다. sync 는 변경을 넣고, 자리를 옮기는 법을 돌려준다(useReadPosition.ts 의 keepWhile) */
  keepPlace?: (sync: () => Moved) => void;
  onSave: () => void;
  /** 위키링크 자동완성 후보. 호출 시점의 최신 목록을 돌려준다. */
  linkCandidates: () => LinkCandidate[];
  handle?: MutableRefObject<EditorHandle | null>;
  readOnly?: boolean;
  /** 붙여넣거나 끌어 놓은 파일을 첨부로 올리고, 그 자리에 넣을 마크다운(링크)을 돌려준다 */
  onFiles?: (files: File[]) => Promise<string[]>;
  /** 편집 중 렌더링: 커서 없는 줄의 마크업 기호를 숨긴다 */
  live?: boolean;
  lineNumbers?: boolean;
  /** 타자기 모드(typewriter.ts) */
  typewriter?: boolean;
  /** 문단 집중(paragraphFocus.ts) */
  paragraphFocus?: boolean;
  /** 커서 위치(줄·열, 1부터)가 바뀔 때. rested: 사람이 옮긴 것이 아니라 restCursor 가 둔 것 */
  onCursor?: (line: number, col: number, rested: boolean) => void;
  /** 에디터에서 포커스가 빠질 때(자동 저장) */
  onBlur?: () => void;
  /** 프런트매터를 한 줄로 접는다("속성 N개 — 오른쪽 패널에서 보기") */
  foldFrontmatter?: boolean;
  /** 접힌 프런트매터 줄을 누르면: 오른쪽 패널 속성 탭 열기 */
  onShowProps?: () => void;
  /** 접힌 상태를 기억할 문서 경로(이 기기). 없으면 기억하지 않는다 */
  foldKey?: string;
  /** Live Preview가 블록(콜아웃·수식·임베드…)을 그릴 때 쓸 링크 해석 */
  renderContext?: () => LiveRenderContext | null;
  /** 만들어질 때 포커스를 가져갈지(기본 true). 두 칸이면 활성 칸의 것만 — 아니면 나중에 만든 칸이 활성 칸을 빼앗는다 */
  autoFocus?: boolean;
  /** 노트를 모아 보이는 블록(```widget)을 그려 보일 때. 없으면 글로 보인다. shown: 편집기가 보이는 동안만 그린다 */
  queries?: { shown: boolean; open: (path: string) => void; changed: (path: string) => void; edit: (source: string, line: number) => void };
}

/** 그 위치를 덮는 접힌 범위를 편다(검색 결과·제목 링크로 갈 때) */
function revealPos(view: EditorView, pos: number) {
  const effects: StateEffect<unknown>[] = [];
  foldedRanges(view.state).between(pos, pos, (from, to) => {
    if (from <= pos && pos <= to) effects.push(unfoldEffect.of({ from, to }));
  });
  if (effects.length) view.dispatch({ effects });
}

/** 코드 블록은 길 때만 접는다(짧은 블록은 단추도 없다) */
const codeFoldProp = foldNodeProp.add({
  FencedCode: (node, state) => {
    const a = state.doc.lineAt(node.from);
    const b = state.doc.lineAt(node.to);
    return b.number - a.number + 1 >= CODE_FOLD_MIN_LINES ? { from: a.to, to: node.to } : null;
  },
});

/** ▸/▾ 접기 단추(제목·목록·콜아웃·긴 코드·표 왼쪽) */
const foldMarkers = foldGutter({
  markerDOM: (open) => {
    const el = document.createElement("span");
    el.className = `cm-fold-marker ${open ? "open" : "closed"}`;
    el.textContent = open ? "▾" : "▸";
    el.title = open ? t("fold.fold") : t("fold.unfold");
    return el;
  },
});

export function Editor({
  docKey,
  initial,
  onChange,
  onChanges,
  keepPlace,
  onSave,
  linkCandidates,
  handle,
  readOnly = false,
  onFiles,
  live = false,
  lineNumbers: showLines = false,
  typewriter: centerCaret = false,
  paragraphFocus: dimOthers = false,
  onCursor,
  onBlur,
  foldFrontmatter = false,
  onShowProps,
  foldKey,
  renderContext,
  queries,
  autoFocus = true,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const liveSlot = useRef(new Compartment());
  const linesSlot = useRef(new Compartment());
  const readOnlySlot = useRef(new Compartment());
  const foldSlot = useRef(new Compartment());
  const foldRef = useRef(foldFrontmatter);
  foldRef.current = foldFrontmatter;
  const linesRef = useRef(showLines);
  linesRef.current = showLines;
  const writingSlot = useRef(new Compartment());
  const writing = () => [centerCaret ? typewriter() : [], dimOthers ? paragraphFocus() : []];
  const writingRef = useRef(writing);
  writingRef.current = writing;
  const liveRef = useRef(live);
  liveRef.current = live;
  const ctxRef = useRef(renderContext);
  ctxRef.current = renderContext;
  const getCtx = () => ctxRef.current?.() ?? null;
  const [hosts] = useState(() => new QueryHosts());
  const queriesRef = useRef(queries);
  queriesRef.current = queries;
  const [queryActions] = useState<QueryActions>(() => ({
    open: (path) => queriesRef.current?.open(path),
    changed: (path) => queriesRef.current?.changed(path),
    edit: (source, el) => {
      const view = viewRef.current;
      if (view) queriesRef.current?.edit(source, view.state.doc.lineAt(view.posAtDOM(el)).number);
    },
  }));
  const foldKeyRef = useRef(foldKey);
  foldKeyRef.current = foldKey;
  const autoFocusRef = useRef(autoFocus);
  autoFocusRef.current = autoFocus;
  const callbacks = useRef({ onChange, onChanges, keepPlace, onSave, linkCandidates, onFiles, onCursor, onBlur, onShowProps });
  const docKeyRef = useRef(docKey);
  /** 앞 문서의 콜백. 새 문서로 그린 뒤 앞 문서의 뷰를 치우기 전에 친 글을 앞 문서로 보낸다 */
  const before = useRef(callbacks.current);
  if (docKeyRef.current !== docKey) before.current = callbacks.current;
  docKeyRef.current = docKey;
  callbacks.current = { onChange, onChanges, keepPlace, onSave, linkCandidates, onFiles, onCursor, onBlur, onShowProps };
  const showProps = () => callbacks.current.onShowProps?.();
  /** 표 편집기의 칸 편집기가 본문과 같은 자동완성·첨부 올리기를 쓴다(늘 최신 콜백으로) */
  const tableOpts: TableOptions = {
    linkCandidates: () => callbacks.current.linkCandidates(),
    onFiles: (files) => (callbacks.current.onFiles ? callbacks.current.onFiles(files) : Promise.resolve([])),
    onSave: () => callbacks.current.onSave(),
  };

  /** 올리는 동안 자리 표시를 넣었다가 링크로 바꾼다(실패하면 지운다) */
  const insertFiles = async (view: EditorView, files: File[], from: number, to: number) => {
    const placeholder = `<!-- ${t("editor.uploading")} -->`;
    view.dispatch({ changes: { from, to, insert: placeholder } });
    let text = "";
    try {
      text = (await callbacks.current.onFiles!(files)).join("\n");
    } finally {
      const at = view.state.doc.toString().indexOf(placeholder);
      if (at >= 0) view.dispatch({ changes: { from: at, to: at + placeholder.length, insert: text }, selection: { anchor: at + text.length } });
    }
  };

  useEffect(() => {
    /** 이 뷰를 만든 문서. 다시 그려 docKey 가 바뀌면 이 뷰는 곧 없어질 낡은 뷰다 */
    const createdKey = docKey;
    const folds = foldMemory(() => foldKeyRef.current);
    /** 커서를 옮겼거나 내용이 바뀌었다(restCursor 가 둔 것은 빼고) */
    let touched = false;
    let resting = false;
    /** 파싱이 닿지 않은 줄에 임시로 둔 커서. 닿으면 그려질 블록 안인지 보고 다시 정한다 */
    let unsettled: HTMLElement | null = null;
    const rest = (scroller: HTMLElement, scrollTop: number) => {
      const at = restPosition(view, scroller, scrollTop);
      if (at === null) return;
      unsettled = drawnRanges(view.state) && syntaxTree(view.state).length < view.state.doc.lineAt(at).to ? scroller : null;
      if (at === view.state.selection.main.head) return;
      resting = true;
      view.dispatch({ selection: { anchor: at } });
      // Chromium 은 빈 줄의 DOM 이 새 커서 줄로 다시 쓰일 때 실제 선택을 글 맨 앞으로 옮기고, CodeMirror 는 그것을 사람이 옮긴 것으로 읽는다
      if (view.hasFocus) {
        const d = view.domAtPos(view.state.selection.main.head);
        view.dom.ownerDocument.getSelection()?.collapse(d.node, d.offset);
      }
      resting = false;
    };
    /** 임시로 둔 자리가 그려질 블록 안이면 그 자리에서 가까운 줄로 옮긴다. 안 옮기면 블록이 원문으로 펴진 채 남는다 */
    const settle = (scroller: HTMLElement) => {
      const { head } = view.state.selection.main;
      if (viewRef.current !== view || touched || !overlaps(drawnRanges(view.state) ?? [], head, head)) return;
      const block = view.lineBlockAt(head);
      const top = view.documentTop - scroller.getBoundingClientRect().top + scroller.scrollTop;
      rest(scroller, top + (block.top + block.bottom - scroller.clientHeight) / 2);
    };
    const measured = new Set<() => void>();
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: initial,
        extensions: [
          linesSlot.current.of(linesRef.current ? lineNumberGutter() : []),
          history(),
          drawSelection(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          findBar(),
          syntaxHighlighting(headingStyle),
          // 코드 블록 언어별 색은 미리보기와 같은 tok-* 클래스로(색은 styles.css 의 테마 토큰)
          syntaxHighlighting(classHighlighter),
          foldSlot.current.of(foldRef.current ? frontmatterFold(showProps) : []),
          markdown({ base: markdownLanguage, codeLanguages: findLanguage, extensions: [{ props: [codeFoldProp] }] }),
          codeFolding({ placeholderText: "…" }),
          foldMarkers,
          headingGutterClass,
          autocompletion({
            // 그린 표 안은 칸 편집기가 자기 자동완성을 띄운다(본문에는 칸에서 친 글이 들어올 뿐이다)
            override: [(c) => (inDrawnTable(c.state, c.pos) ? null : wikilinkSource(() => callbacks.current.linkCandidates())(c))],
            icons: false,
          }),
          EditorView.lineWrapping,
          codeFont(),
          bidiLinks,
          liveSlot.current.of(liveRef.current ? livePreview(getCtx, tableOpts) : syntaxHighlighting(headingSizes)),
          queriesRef.current ? queryHosts.of(hosts) : [],
          writingSlot.current.of(writingRef.current()),
          // liveSlot 밖: Live Preview 를 끈 칸·미리보기만 보는 칸에서도 미리보기 위젯이 이 필드로 수정 중 초안을 둔다
          widgetEditField,
          widgetGoneNotice,
          readOnlySlot.current.of(EditorState.readOnly.of(readOnly)),
          keymap.of([
            { key: "Mod-s", preventDefault: true, run: () => (callbacks.current.onSave(), true) },
            { key: "Mod-b", preventDefault: true, run: (v) => !v.state.readOnly && wrapSelection(v, "**") },
            { key: "Mod-i", preventDefault: true, run: (v) => !v.state.readOnly && wrapSelection(v, "*") },
            { key: "Mod-k", preventDefault: true, run: (v) => !v.state.readOnly && insertLink(v) },
            { key: "Mod-Shift-h", preventDefault: true, run: (v) => !v.state.readOnly && wrapSelection(v, "==") },
            { key: "Mod-Enter", preventDefault: true, run: (v) => !v.state.readOnly && toggleTaskLine(v) },
            ...completionKeymap,
            indentWithTab,
            ...defaultKeymap,
            ...historyKeymap,
            ...findKeymap,
            ...searchKeymap,
          ]),
          // 파일 붙여넣기·끌어놓기: 첨부로 올린 뒤 그 자리(놓은 곳)에 링크를 넣는다
          EditorView.domEventHandlers({
            paste(e, view) {
              const files = [...(e.clipboardData?.files ?? [])];
              if (!files.length || !callbacks.current.onFiles || view.state.readOnly) return false;
              e.preventDefault();
              void insertFiles(view, files, view.state.selection.main.from, view.state.selection.main.to);
              return true;
            },
            drop(e, view) {
              const files = [...(e.dataTransfer?.files ?? [])];
              if (!files.length || !callbacks.current.onFiles || view.state.readOnly) return false;
              e.preventDefault();
              const at = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
              void insertFiles(view, files, at, at);
              return true;
            },
          }),
          EditorView.updateListener.of((u) => {
            // 이 칸에서 친 변경만 내보낸다(판정은 mirror.ts outgoingChanges)
            const own = outgoingChanges(u.transactions, createdKey, docKeyRef.current);
            if (own.length) {
              // 초안을 먼저 고친다: 다른 칸이 변경을 못 맞추면 이 최신 초안으로 맞춘다
              const to = createdKey === docKeyRef.current ? callbacks.current : before.current;
              to.onChange(u.state.doc.toString(), createdKey);
              for (const changes of own) to.onChanges?.(changes, createdKey);
            }
            // 접은 것을 이 기기에 기억한다(내용이 바뀌어 줄이 밀리면 새 줄로)
            folds.update(u);
            if (u.geometryChanged) measured.forEach((fn) => fn());
            if (u.selectionSet || u.docChanged) {
              if (!resting) touched = true;
              const head = u.state.selection.main.head;
              const line = u.state.doc.lineAt(head);
              callbacks.current.onCursor?.(line.number, head - line.from + 1, resting);
            }
            if (unsettled && !touched && syntaxTree(u.state).length >= u.state.doc.lineAt(u.state.selection.main.head).to) {
              const scroller = unsettled;
              unsettled = null;
              // 업데이트 안에서는 dispatch 하지 않는다. 마이크로태스크는 그리기 전에 돈다
              queueMicrotask(() => settle(scroller));
            }
            if (u.focusChanged && !u.view.hasFocus) callbacks.current.onBlur?.();
          }),
        ],
      }),
    });
    /** 밖에서 온 변경 */
    const receive = (spec: TransactionSpec | null) => {
      if (!spec) return;
      const sync = () => {
        const before = view.state.doc;
        const tr = view.state.update(spec);
        view.dispatch(tr);
        return { to: (a: ScrollAnchor) => movedAnchor(a, before, tr.newDoc, tr.changes), text: tr.newDoc };
      };
      if (callbacks.current.keepPlace) callbacks.current.keepPlace(sync);
      else sync();
    };
    if (handle) {
      handle.current = {
        docKey: createdKey,
        insertWidget(text) {
          if (view.state.readOnly) return;
          const r = view.state.selection.main;
          // 커서가 맨 앞(막 연 문서)이면 프런트매터 뒤에 넣는다 — insertText 와 같다
          const body = r.empty && r.head === 0 ? bodyStart(view.state) : null;
          if (body) {
            if (body.prefix) view.dispatch({ changes: { from: body.at, insert: body.prefix } });
            view.dispatch({ selection: { anchor: body.at + body.prefix.length } });
          }
          const spec = insertWidgetBlock(view.state, text);
          if (spec) view.dispatch(spec);
          view.focus();
        },
        rewriteQuery(lineNo, drawn, next) {
          const spec = rewriteQuery(view.state, lineNo, drawn, next);
          if (!spec) return false;
          view.dispatch(spec);
          view.focus();
          return true;
        },
        writeWidget(lineNo, state, version, drawn) {
          const spec = previewWidgetWrite(view.state, lineNo, state, version, drawn);
          if (!spec) return false;
          view.dispatch(spec);
          return true;
        },
        startWidgetEdit(lineNo, draft, stateFrom, entryKey) {
          const b = widgetBlockAtLine(view.state, lineNo);
          if (b) view.dispatch({ effects: startWidgetEditEffect.of({ from: b.from, draft, owner: "preview", stateFrom, entryKey }) });
        },
        setWidgetDraft(change) {
          view.dispatch({ effects: setWidgetDraft.of(change) });
        },
        endWidgetEdit() {
          if (view.state.field(widgetEditField, false)) view.dispatch({ effects: endWidgetEdit.of(null) });
        },
        setWidgetFocus(index) {
          view.dispatch({ effects: setWidgetFocus.of(index) });
        },
        widgetEdit() {
          const e = view.state.field(widgetEditField, false);
          return e && !e.gone
            ? {
                line: view.state.doc.lineAt(e.from).number,
                draft: e.draft,
                base: e.base,
                owner: e.owner,
                focus: e.focus,
                stateFrom: e.stateFrom,
                entryKey: e.entryKey,
              }
            : null;
        },
        toggleTask(lineNo, done, drawn) {
          const spec = view.state.readOnly ? null : previewTaskToggle(view.state, lineNo, done, drawn);
          if (!spec) return false;
          view.dispatch(spec);
          return true;
        },
        insertText(text, opts) {
          if (view.state.readOnly) return;
          // 표 칸을 고치는 중이면: 한 줄 글은 그 칸의 커서 자리에(ownLine 없이 — 표 칸 안 ![[이미지]] 도 GFM 에서 성립한다),
          // 여러 줄 글은 칸 편집기를 닫고 표 뒤에 빈 줄을 두고 넣는다(빈 줄 없이 붙이면 GFM 이 그 줄을 표의 행으로 읽는다)
          const cell = activeCell(view);
          if (cell && !text.includes("\n")) return cell.insert(text);
          if (cell) {
            const end = cell.exitAfterTable();
            const insert = "\n\n" + text + (end < view.state.doc.length ? "" : "\n");
            view.dispatch({ changes: { from: end, insert }, selection: { anchor: end + 2 + text.length }, scrollIntoView: true });
            view.focus();
            return;
          }
          let r = view.state.selection.main;
          // 커서가 맨 앞(막 연 문서)이면 프런트매터 뒤에 넣는다 — `---` 앞에 넣으면 프런트매터가 깨진다
          const body = r.empty && r.head === 0 ? bodyStart(view.state) : null;
          if (body) {
            if (body.prefix) view.dispatch({ changes: { from: body.at, insert: body.prefix } });
            view.dispatch({ selection: { anchor: body.at + body.prefix.length } });
            r = view.state.selection.main;
          }
          const from = opts?.keepSelection ? r.to : r.from;
          // ownLine: 앞뒤 글과 붙지 않게 자기 줄에(그림 embed는 줄 하나를 차지해야 그려진다)
          const before = from > 0 && view.state.sliceDoc(from - 1, from) !== "\n" ? "\n" : "";
          const after = r.to < view.state.doc.length && view.state.sliceDoc(r.to, r.to + 1) !== "\n" ? "\n" : "";
          const insert = opts?.ownLine ? before + text + after : text;
          view.dispatch({
            changes: { from, to: r.to, insert },
            selection: { anchor: from + (opts?.ownLine ? before.length + text.length : text.length) },
            scrollIntoView: true,
          });
          view.focus();
        },
        setContent(next, opts) {
          if (view.state.readOnly && !opts?.locked) return;
          const changes = diffChange(view.state.doc.toString(), next);
          if (changes) view.dispatch({ changes, annotations: opts?.ownStep ? isolateHistory.of("full") : [] });
        },
        applyChanges(changes, fallback) {
          receive(mirrorSpec(view.state, changes, fallback));
        },
        syncContent(content) {
          receive(syncSpec(view.state, content));
        },
        busy() {
          return isComposing(view) || !!activeCell(view)?.composing() || !!view.state.field(widgetEditField, false);
        },
        focus() {
          view.focus();
        },
        focusAt(x, y) {
          const r = view.contentDOM.getBoundingClientRect();
          if (y < r.top) return false;
          const anchor =
            y >= r.bottom
              ? view.state.doc.length
              : (view.posAtCoords({ x: Math.min(Math.max(x, r.left + 1), r.right - 1), y }, false) ?? view.state.doc.length);
          view.dispatch({ selection: { anchor }, scrollIntoView: true });
          view.focus();
          return true;
        },
        hasFocus() {
          return view.hasFocus;
        },
        anchorSide(scroller) {
          return editorSide(view, scroller, (fn) => {
            measured.add(fn);
            return () => void measured.delete(fn);
          });
        },
        drawParsed() {
          parseView(view, 100);
        },
        restCursor(scroller, scrollTop) {
          if (touched || (!unsettled && restsInView(view, scroller))) return;
          rest(scroller, scrollTop);
        },
        fold(what) {
          if (what === "here") foldCode(view);
          else if (what === "unfold-here") unfoldCode(view);
          else if (what === "all") foldAllParsed(view);
          else if (what === "unfold-all") folds.unfoldAll(view);
          else foldLevel(view);
        },
        toggleFoldLine(lineNo) {
          folds.toggleLine(view, lineNo);
        },
        foldedLines() {
          return foldedLineNumbers(view.state);
        },
        gotoLine(lineNo, text) {
          const n = Math.min(Math.max(lineNo, 1), view.state.doc.lines);
          const line = view.state.doc.line(n);
          let sel = EditorSelection.single(line.from);
          if (text) {
            // 검색 결과 줄 번호가 조금 어긋나도(프런트매터 등) 가까운 줄에서 찾는다
            const q = text.toLowerCase();
            for (const d of [0, 1, -1, 2, -2, 3, -3]) {
              const k = n + d;
              if (k < 1 || k > view.state.doc.lines) continue;
              const l = view.state.doc.line(k);
              const at = l.text.toLowerCase().indexOf(q);
              if (at >= 0) {
                sel = EditorSelection.single(l.from + at, l.from + at + q.length);
                break;
              }
            }
          }
          revealPos(view, sel.main.from);
          view.dispatch({ selection: sel, effects: EditorView.scrollIntoView(sel.main.from, { y: "center" }) });
          view.focus();
        },
      };
    }
    // 이 문서에서 접어 두었던 곳을 다시 접는다. 미리보기·개요에서 바꾸면 따라간다
    folds.restore(view);
    const offFolds = onFoldsChange((path, source) => {
      if (source !== view && path === foldKeyRef.current) folds.restore(view);
    });
    viewRef.current = view;
    if (!readOnly && autoFocusRef.current) view.focus();
    return () => {
      offFolds();
      folds.dispose();
      viewRef.current = null;
      if (handle) handle.current = null;
      view.destroy();
    };
    // initial은 docKey가 바뀔 때만 반영한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey]);

  // 다른 곳에서 잠그고 푸는 것은 쓰는 도중에 온다. 에디터를 다시 만들면 커서와 실행 취소 기록이 사라진다
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => {
      const view = viewRef.current;
      if (!view || view.state.readOnly === readOnly) return;
      // 조합 중인 글자와 아직 글로 쓰지 않은 위젯 초안은 초안에 들어간 뒤에 막는다
      if (readOnly && handle?.current?.busy()) return void (timer = setTimeout(apply, 100));
      const effects: StateEffect<unknown>[] = [readOnlySlot.current.reconfigure(EditorState.readOnly.of(readOnly))];
      // 표의 손잡이와 위젯은 그릴 때 읽기 전용인지 본다
      if (liveRef.current) effects.push(liveSlot.current.reconfigure(livePreview(getCtx, tableOpts)));
      view.dispatch({ effects });
    };
    apply();
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, docKey]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: linesSlot.current.reconfigure(showLines ? lineNumberGutter() : []) });
  }, [showLines]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: writingSlot.current.reconfigure(writingRef.current()) });
  }, [centerCaret, dimOthers]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: foldSlot.current.reconfigure(foldFrontmatter ? frontmatterFold(showProps) : []) });
  }, [foldFrontmatter]);

  // 옮겨진 노트: 에디터는 그대로 두고 자리를 기준으로 푸는 것(상대 링크·그림)만 다시 그린다
  const notePath = renderContext?.()?.docPath;
  useEffect(() => {
    viewRef.current?.dispatch({ effects: notePathChanged.of(null) });
  }, [notePath]);

  // 새 파일 목록: 이미지·임베드·링크의 답이 달라진 것만 다시 그린다. 노트가 목록보다 먼저 열리면 이미지가 링크로 그려져 있다
  const files = renderContext?.()?.resolver;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => {
      const view = viewRef.current;
      if (!view || !files) return;
      const redraw = linkRedraw(view, files);
      if (!redraw) return;
      // 조합 중인 글자 옆의 DOM 을 바꾸면 글자가 끊긴다
      if (isComposing(view) || activeCell(view)?.composing()) return void (timer = setTimeout(apply, 100));
      const { keepPlace } = callbacks.current;
      if (keepPlace) keepPlace(() => (redraw(), { to: (a) => a, text: view.state.doc }));
      else redraw();
    };
    apply();
    return () => clearTimeout(timer);
  }, [files]);

  // 편집 중 렌더링 켜고 끄기(에디터를 다시 만들지 않는다)
  useEffect(() => {
    viewRef.current?.dispatch({ effects: liveSlot.current.reconfigure(live ? livePreview(getCtx, tableOpts) : syntaxHighlighting(headingSizes)) });
  }, [live]);

  return (
    <>
      <div className={`editor${live ? " live" : ""}${showLines ? " lines" : ""}`} ref={host} />
      {queries?.shown && <LiveQueries hosts={hosts} actions={queryActions} />}
    </>
  );
}

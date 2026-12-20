import { ChangeSet, Text } from "@codemirror/state";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { EditorHandle } from "./Editor";
import type { ViewMode } from "./panes";
import { readPositions } from "./readPositions";
import { fromBodyAnchor, lineChanges, movedAnchor, toBodyAnchor, type Moved } from "./contentSync";
import { holdAnchor, previewSide, TOP, type AnchorHold, type AnchorSide, type ScrollAnchor } from "./scrollAnchor";

type Side = "edit" | "preview";

interface Options {
  pane: string;
  path: string;
  /** 에디터를 만든 문서 판(docKeyOf). 바뀌면 기억한 자리로 간다 */
  docKey: string;
  mode: ViewMode;
  /** 과거 판을 보는 중: 자리를 재지도 맞추지도 않는다(줄이 지금 노트의 것이 아니다) */
  paused: boolean;
  editor: RefObject<EditorHandle | null>;
  editScroller: RefObject<HTMLElement | null>;
  previewScroller: RefObject<HTMLElement | null>;
  previewBody: RefObject<HTMLElement | null>;
  /** 미리보기가 그린 본문 */
  drawn: { readonly current: string };
}

export interface ReadPosition {
  /** 그 줄로 보내기 전에 부른다: 맞추기를 그만두고, 스크롤이 일어나기 전에 폭이 바뀌어도 옛 자리로 돌아가지 않게 갈 곳을 적는다 */
  leaveFor(line: number | null): void;
  /** 편집기의 커서나 내용이 바뀌었다 */
  editorMoved(): void;
  /** 편집기에 밖에서 온 변경을 넣는 동안 보던 줄을 지킨다(Editor 의 keepPlace) */
  keepWhile(sync: () => Moved): void;
  /** 미리보기를 그 줄로 보내고, 늦게 그려지는 것 때문에 밀려도 맞춘다 */
  showPreviewLine(line: number): void;
}

/** 노트의 내용이 밖에서 before 에서 after 로 바뀌었다: 보이지 않는 칸과 다시 열 때의 자리까지 같은 글로 옮긴다 */
export function remapPosition(path: string, before: string, after: string): void {
  if (before === after) return;
  const changes = ChangeSet.of(lineChanges(before, after), before.length);
  const [from, to] = [before, after].map((s) => Text.of(s.split("\n")));
  readPositions().remap(path, (a) => {
    const full = fromBodyAnchor(a, before);
    return toBodyAnchor(movedAnchor(full, from, to, changes) ?? full, after);
  });
}

/** 칸 하나의 읽던 자리: 노트·보기 모드가 바뀌면 기억한 자리로 맞추고, 사람이 스크롤하면 기억한다 */
export function useReadPosition(o: Options): ReadPosition {
  const { pane, docKey, mode, paused } = o;
  const latest = useRef(o);
  latest.current = o;
  const st = useRef({
    /** 지금 문서의 화면이 준비됐다. 문서를 갈아 끼우는 사이의 스크롤(내용이 짧아져 잘린 것)을 새 노트의 자리로 적지 않게 */
    ready: false,
    /** 나란히 보기에서 사람이 마지막으로 만진 쪽. 다른 쪽이 다시 그려지며 밀린 것은 적지 않는다 */
    input: "edit" as Side,
    holds: {} as Partial<Record<Side, AnchorHold>>,
    placingCursor: false,
    /** 미리보기에 그려져 있는 본문과 그 판 */
    drawn: null as { key: string; text: string } | null,
    /** 다시 그리기 직전의 미리보기 자리 */
    before: null as ScrollAnchor | null,
  }).current;

  const sideOf = (which: Side): AnchorSide | null => {
    const { editor, editScroller, previewScroller, previewBody, drawn } = latest.current;
    if (which === "edit") return (editScroller.current && editor.current?.anchorSide(editScroller.current)) || null;
    if (!previewScroller.current || !previewBody.current) return null;
    return previewSide(previewBody.current, previewScroller.current, drawn.current.split("\n").length);
  };
  const remember = (anchor: ScrollAnchor, text: string | Text = latest.current.drawn.current) => {
    const { pane, path } = latest.current;
    readPositions().set(pane, path, toBodyAnchor(anchor, text));
  };
  const remembered = (): ScrollAnchor | null => {
    const { pane, path, drawn } = latest.current;
    const a = readPositions().get(pane, path);
    return a && fromBodyAnchor(a, drawn.current);
  };
  const record = (which: Side) => {
    const cur = latest.current;
    if (!st.ready || cur.paused || st.holds[which]?.live || (cur.mode === "split" && st.input !== which)) return;
    const anchor = sideOf(which)?.measure();
    if (anchor) remember(anchor);
  };
  const release = (which?: Side) => {
    if (which !== "preview") st.holds.edit?.release();
    if (which !== "edit") st.holds.preview?.release();
  };
  const hold = (which: Side, anchor: ScrollAnchor, settled?: () => void) => {
    const side = sideOf(which);
    if (!side) return;
    st.holds[which]?.release();
    st.holds[which] = holdAnchor(side, anchor, {
      settled,
      scrolled: () => {
        st.input = which;
        record(which);
      },
    });
  };
  const spot = () => remembered() ?? TOP;
  /** 내용이 바뀌기 전의 자리. 맞추는 중이면 맞추던 자리다(스크롤이 아직 거기 닿지 않았을 수 있다) */
  const placeOf = (which: Side): ScrollAnchor | null => {
    const cur = latest.current;
    if (!st.ready || cur.paused) return null;
    const held = st.holds[which];
    return held?.live ? held.anchor : (sideOf(which)?.measure() ?? null);
  };
  /** 내용이 바뀐 뒤 같은 글로 */
  const follow = (which: Side, anchor: ScrollAnchor, text?: Text) => {
    hold(which, anchor);
    if (latest.current.mode !== "split" || st.input === which) remember(anchor, text);
  };
  /**
   * 사람이 커서를 건드린 적 없으면 보이는 글 줄에 둔다. 문서 맨 앞에 남으면 열자마자 친 글이 안 보이는 곳에 들어가고, 방향키가
   * 읽던 자리를 버린다. 자리를 맞추자마자 바로 두고, 자리가 잡히면 실제 높이로 다시 본다
   */
  const rest = () => {
    const { editor, editScroller } = latest.current;
    const top = spot().line < 1 ? null : sideOf("edit")?.offset(spot());
    if (top == null || !editScroller.current) return;
    st.placingCursor = true;
    editor.current?.restCursor(editScroller.current, top);
    st.placingCursor = false;
  };

  /**
   * 칸의 폭이 바뀌면(집중 모드, 패널, 칸 나누기) 글이 다시 감겨 같은 scrollTop 이 다른 줄을 가리킨다. 마지막에 본 줄로 다시 맞춘다.
   * 나란히 보기에서는 사람이 만지던 쪽만 — 기억한 자리가 그쪽 것이다. 높이만 바뀐 것(화면 키보드)은 맨 위 줄이 그대로라 손대지 않는다
   */
  const keepOnResize = () => {
    if (typeof ResizeObserver === "undefined") return () => undefined;
    const widths = new Map<Element, number>();
    const seen = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const before = widths.get(target);
        const now = target.clientWidth;
        widths.set(target, now);
        const which: Side = target === latest.current.editScroller.current ? "edit" : "preview";
        if (!before || !now || before === now) continue;
        const cur = latest.current;
        if (!st.ready || cur.paused || st.holds[which]?.live || (cur.mode === "split" && st.input !== which)) continue;
        const anchor = remembered();
        if (anchor) hold(which, anchor, which === "edit" ? rest : undefined);
      }
    });
    for (const el of [o.editScroller.current, o.previewScroller.current]) if (el) seen.observe(el);
    return () => seen.disconnect();
  };

  // 미리보기는 내용이 바뀌면 통째로 다시 그려진다. 옛 DOM 이 남아 있는 렌더 중에 자리를 재고, 그린 직후에 같은 글로 옮긴다
  const text = o.drawn.current;
  const drawnKey = `${docKey}\0${paused}`;
  if (mode !== "edit" && st.drawn?.key === drawnKey && st.drawn.text !== text) st.before = placeOf("preview");
  useLayoutEffect(() => {
    const was = st.drawn;
    const anchor = st.before;
    st.drawn = { key: drawnKey, text };
    st.before = null;
    if (!was || was.key !== drawnKey || !anchor) return;
    const changes = ChangeSet.of(lineChanges(was.text, text), was.text.length);
    const moved = movedAnchor(anchor, Text.of(was.text.split("\n")), Text.of(text.split("\n")), changes);
    if (moved) follow("preview", moved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawnKey, text]);

  // 미리보기는 그린 직후(칠하기 전)에, 편집기는 Editor 의 effect 가 뷰를 만든 뒤에 맞춘다
  useLayoutEffect(() => {
    st.ready = false;
    release();
    if (!paused && mode !== "edit") hold("preview", spot());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane, docKey, mode, paused]);
  useEffect(() => {
    if (!paused && mode !== "preview") {
      const anchor = spot();
      if (anchor.line >= 1) latest.current.editor.current?.drawParsed();
      hold("edit", anchor, rest);
      rest();
    }
    st.input = mode === "preview" ? "preview" : "edit";
    st.ready = true;
    return () => release();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane, docKey, mode, paused]);

  useEffect(() => {
    const off: (() => void)[] = [];
    for (const which of ["edit", "preview"] as const) {
      const el = (which === "edit" ? o.editScroller : o.previewScroller).current;
      if (!el) continue;
      const touched = () => void (st.input = which);
      const scrolled = () => record(which);
      el.addEventListener("scroll", scrolled, { passive: true });
      for (const type of ["wheel", "pointerdown", "focusin"]) el.addEventListener(type, touched, { passive: true });
      off.push(() => {
        el.removeEventListener("scroll", scrolled);
        for (const type of ["wheel", "pointerdown", "focusin"]) el.removeEventListener(type, touched);
      });
    }
    off.push(keepOnResize());
    return () => off.forEach((fn) => fn());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    leaveFor: (line) => {
      release();
      if (line === null || latest.current.paused) return;
      remember({ line, ratio: 0 });
      // 이미 보이는 줄이라 스크롤이 일어나지 않았으면 실제 자리로 되돌린다(편집기는 다음 프레임에 스크롤한다)
      requestAnimationFrame(() => requestAnimationFrame(() => record(st.input)));
    },
    editorMoved: () => {
      if (!st.placingCursor) release("edit");
    },
    keepWhile: (sync) => {
      const anchor = placeOf("edit");
      const moved = sync();
      const next = anchor && moved.to(anchor);
      if (next) follow("edit", next, moved.text);
    },
    showPreviewLine: (line) => {
      st.input = latest.current.mode === "preview" ? "preview" : st.input;
      hold("preview", { line, ratio: 0 });
      remember({ line, ratio: 0 });
    },
  };
}

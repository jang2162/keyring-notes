import type { Extension, Transaction } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

/**
 * 타자기 모드: 글을 치거나 키보드로 커서를 옮기면 커서가 있는 줄을 편집 칸 가운데에 둔다.
 * 마우스로 누르거나 끌어 고를 때는 움직이지 않는다 — 누른 글이 손 밑에서 달아난다.
 *
 * - 스크롤하는 것은 CodeMirror 의 scrollDOM 이 아니라 그것을 담은 칸(.edit-pane)이다.
 * - 표의 칸을 고치는 동안 본문 커서의 좌표는 표 위젯의 가장자리다. 칸 편집기의 커서로 잰다.
 * - 스크롤만 바꾸고 문서·선택·DOM 은 건드리지 않아 한글 조합이 끊기지 않는다.
 */

/** 이 거래 뒤에 커서 줄을 가운데로 옮길 것인가. inCell: 표의 칸 편집기에 포커스가 있다 */
export function followsCaret(tr: Transaction, inCell: boolean): boolean {
  if (!tr.selection && !tr.docChanged) return false;
  if (["select.pointer", "input.drop", "move.drop"].some((e) => tr.isUserEvent(e))) return false;
  if (!["input", "delete", "move", "undo", "redo", "select"].some((e) => tr.isUserEvent(e))) return false;
  // 커서를 보이게 하라는 표시가 없는 거래는 커서가 움직인 것이 아니다(할 일 체크 누르기, 모두 선택).
  // 칸 편집기에서 옮겨 온 거래에는 이 표시가 없다(cellTransactionToMain)
  return tr.scrollIntoView || inCell;
}

/** 포커스가 있는 칸 편집기(cellEditor.ts) */
function focusedCell(view: EditorView): EditorView | null {
  const td = view.contentDOM.querySelector<HTMLElement>(".cm-lp-cell-editing");
  const cell = td && EditorView.findFromDOM(td);
  return cell && cell !== view && cell.hasFocus ? cell : null;
}

function scrollBoxOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return null;
}

/** 커서 줄이 가운데에서 벗어난 만큼(px). 화면 키보드가 가린 부분은 빼고 보이는 칸의 가운데로 친다 */
function offCenter(view: EditorView, box: HTMLElement): number {
  const v = focusedCell(view) ?? view;
  const { head, assoc } = v.state.selection.main;
  const caret = v.coordsAtPos(head, assoc < 0 ? -1 : 1);
  if (!caret) return 0;
  const r = box.getBoundingClientRect();
  const vv = window.visualViewport;
  const bottom = vv ? Math.min(r.bottom, vv.offsetTop + vv.height) : r.bottom;
  return (caret.top + caret.bottom) / 2 - (r.top + bottom) / 2;
}

const follow = ViewPlugin.fromClass(
  class {
    /** 커서를 따라 옮기는 중(이번 그리기가 끝날 때까지) */
    pending = false;

    constructor(readonly view: EditorView) {}

    update(u: ViewUpdate) {
      if (!u.transactions.length) return;
      const inCell = !!focusedCell(this.view);
      if (u.transactions.some((tr) => followsCaret(tr, inCell))) this.center(3);
    }

    /** 멀리 건너뛰면 그 사이 줄의 높이가 어림값이라, 그린 뒤 벗어난 만큼을 다시 맞춘다(passes 번까지) */
    center(passes: number) {
      this.pending = true;
      this.view.requestMeasure({
        key: this,
        read: (view) => {
          const box = scrollBoxOf(view.dom);
          return box && { box, by: offCenter(view, box) };
        },
        write: (m) => {
          const before = m?.box.scrollTop;
          if (m && Math.abs(m.by) >= 1) m.box.scrollTop += m.by;
          if (m && m.box.scrollTop !== before && passes > 1) this.center(passes - 1);
          else this.pending = false;
        },
      });
    }
  },
  {
    provide: (plugin) =>
      // 칸을 고치는 동안의 기본 스크롤은 표 위젯의 가장자리를 보이려 해 화면이 튄다
      EditorView.scrollHandler.of((view) => !!view.plugin(plugin) && !!focusedCell(view)),
  },
);

/** 문서 끝에서도 가운데에 올 수 있게 아래를 더 비운다(.page 의 아래 여백 30vh 에 더해). 칸 편집기에 닿지 않게 자식만 짚는다 */
const theme = EditorView.theme({ "& > .cm-scroller > .cm-content": { paddingBottom: "25vh" } });

export const typewriter = (): Extension => [follow, theme];

/**
 * 열린 노트의 내용이 사람 손 밖에서(다른 창·에이전트·합치기) 바뀌었을 때 바뀐 줄만 갈아 끼운다.
 * 에디터를 새로 만들면 커서·실행 취소 기록·접기가 사라지고, 한 구간으로 뭉뚱그려 바꾸면 그 안의 커서와 보던 줄이 밀린다.
 */
import { Transaction, type ChangeDesc, type EditorState, type Text, type TransactionSpec } from "@codemirror/state";
import { diffLines } from "diff";
import { diffChange, mirrored } from "./mirror";
import type { ScrollAnchor } from "./scrollAnchor";

export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/** 견주는 데 쓸 시간(ms). 거의 다 다른 글은 줄 수의 제곱으로 느려진다 — 넘으면 한 구간으로 바꾼다 */
const DIFF_BUDGET = 150;

/** before 를 after 로 만드는 변경들(앞에서부터, before 의 자리). 바뀐 줄 안에서는 앞뒤 같은 글자를 뺀다 */
export function lineChanges(before: string, after: string, budget = DIFF_BUDGET): TextChange[] {
  if (before === after) return [];
  const parts = diffLines(before, after, { timeout: budget });
  if (!parts) return [diffChange(before, after)!];
  const out: TextChange[] = [];
  let at = 0;
  let removed = "";
  let added = "";
  const close = () => {
    const d = diffChange(removed, added);
    if (d) out.push({ from: at + d.from, to: at + d.to, insert: d.insert });
    at += removed.length;
    removed = added = "";
  };
  for (const p of parts) {
    if (p.removed) removed += p.value;
    else if (p.added) added += p.value;
    else {
      close();
      at += p.value.length;
    }
  }
  close();
  return out;
}

/** 에디터는 줄바꿈을 \n 하나로 센다 */
export const editorText = (content: string): string => content.replace(/\r\n?/g, "\n");

/** 에디터의 글을 content 로 맞추는 트랜잭션(같으면 null). 다른 칸에서 온 것처럼 되돌아 나가지 않고 실행 취소 기록에 남지 않는다 */
export function syncSpec(state: EditorState, content: string): TransactionSpec | null {
  const changes = lineChanges(state.doc.toString(), editorText(content));
  return changes.length ? { changes, annotations: [mirrored.of(true), Transaction.addToHistory.of(false)] } : null;
}

/** 변경 뒤에 같은 글을 가리키는 자리. 그 줄보다 아래만 바뀌었으면 null(옮길 것이 없다) */
export function movedAnchor(a: ScrollAnchor, before: Text, after: Text, changes: ChangeDesc): ScrollAnchor | null {
  const line = before.line(Math.min(Math.max(a.line, 1), before.lines));
  let first = Infinity;
  changes.iterChangedRanges((from) => void (first = Math.min(first, from)));
  if (first > line.to) return null;
  if (a.line < 1) return a;
  const gone = line.length > 0 && changes.touchesRange(line.from, line.to) === "cover";
  return { line: after.lineAt(changes.mapPos(line.from, 1)).number, ratio: gone ? 0 : a.ratio };
}

const MAX_FRONTMATTER = 50_000;

/** 에디터에 변경을 넣은 결과: 옛 자리를 같은 글로 옮기는 법(movedAnchor)과 바뀐 뒤의 글 */
export interface Moved {
  to: (a: ScrollAnchor) => ScrollAnchor | null;
  text: Text;
}

/** 앞머리(프런트매터)의 줄 수. 없으면 0 */
export function frontmatterLines(text: string | Text): number {
  const head = typeof text === "string" ? text : text.sliceString(0, Math.min(text.length, MAX_FRONTMATTER));
  if (!/^\uFEFF?---\r?\n/.test(head)) return 0;
  const lines = head.split("\n", 300);
  for (let i = 1; i < lines.length; i++) if (/^(?:---|\.\.\.)[ \t\r]*$/.test(lines[i])) return i + 1;
  return 0;
}

/**
 * 기억하는 자리는 본문의 줄로 센다: 서버가 저장하며 앞머리에 줄을 넣거나(edited) 다른 창이 속성을 더해도 읽던 줄이 밀리지 않는다.
 * 앞머리 안은 본문 바로 앞(제목 자리의 끝)으로 친다
 */
export const toBodyAnchor = (a: ScrollAnchor, text: string | Text): ScrollAnchor => {
  if (a.line < 1) return a;
  const line = a.line - frontmatterLines(text);
  return line < 1 ? { line: 0, ratio: 1 } : { line, ratio: a.ratio };
};
export const fromBodyAnchor = (a: ScrollAnchor, text: string): ScrollAnchor => (a.line < 1 ? a : { line: a.line + frontmatterLines(text), ratio: a.ratio });

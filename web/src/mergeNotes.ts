import { alignEdited, merge3, sameExceptEdited, setLocked, textLocked } from "@keyring-notes/core";
import { editsKept, otherNote } from "./sameNote";

/**
 * base 에서 mine 과 theirs 로 갈라진 노트를 합친다. 같은 곳을 다르게 고쳤으면 null.
 * 앞머리의 끝에는 앱이 적는 줄(수정 시각 edited, 잠금 locked)이 온다. 세 글의 그 줄을 맞춰 놓고 합쳐야, 바로 위의 속성을 고친 것이 겹친 것으로 보이지 않는다.
 * 그 자리에 다른 노트가 왔을 수 있다. 앞머리나 노트 끝에 더한 글은 어느 노트와도 겹치지 않아 남의 노트에 들어가므로, 다른 노트로 보이면
 * 고친 본문 자리가 온 글에도 있을 때만 합친다 — 거의 다 다시 쓰였어도 치던 줄이 남았으면 같은 노트다
 */
export function mergeNotes(base: string, mine: string, theirs: string): string | null {
  if (theirs === base) return mine;
  if (!sameExceptEdited(base, mine) && otherNote(base, theirs) && !editsKept(base, mine, theirs)) return null;
  const [was, here, there] = [base, mine, theirs].map(textLocked);
  if (was === here && here === there) return merge(base, mine, theirs);
  // 이쪽에서 바꾼 잠금이 아니면 저쪽을 따른다
  const on = here === was ? there : here;
  const open = setLocked(theirs, false);
  const text = merge(setLocked(base, false), setLocked(mine, false), open);
  if (text === null) return null;
  return text === open && on === there ? theirs : setLocked(text, on);
}

function merge(base: string, mine: string, theirs: string): string | null {
  const m = merge3(...alignEdited(base, mine, theirs));
  if (!m.ok) return null;
  // 시각만 다른 것은 사람이 고친 것이 아니다
  return sameExceptEdited(m.text, theirs) ? theirs : m.text;
}

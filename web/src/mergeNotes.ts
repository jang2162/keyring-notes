import { alignEdited, merge3, sameExceptEdited } from "@keyring-notes/core";

/**
 * base 에서 mine 과 theirs 로 갈라진 노트를 합친다. 같은 곳을 다르게 고쳤으면 null.
 * 서버는 저장할 때마다 앞머리의 끝에 수정 시각(edited)을 적는다. 세 글의 시각을 맞춰 놓고 합쳐야, 그 바로 위의 속성을 고친 것이 겹친 것으로 보이지 않는다
 */
export function mergeNotes(base: string, mine: string, theirs: string): string | null {
  if (mine === base) return theirs;
  if (theirs === base) return mine;
  const m = merge3(...alignEdited(base, mine, theirs));
  if (!m.ok) return null;
  // 시각만 다른 것은 사람이 고친 것이 아니다
  return sameExceptEdited(m.text, theirs) ? theirs : m.text;
}

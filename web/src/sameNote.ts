/**
 * 열린 노트의 자리에 온 글이 그 노트의 새 글인가, 다른 노트의 글인가. 다른 노트면 에디터를 새로 만든다 —
 * 이어 쓰면 되돌리기가 앞 노트의 글을 새 노트에 넣는다. 이름을 바꿨다 되돌리거나 지웠다 되살린 노트도 같은 노트이므로 이력이 아니라 글로 가린다
 */
import { diffArrays } from "diff";
import { frontmatterLines } from "./contentSync";

/**
 * 짧은 쪽의 글자 가운데 이만큼도 남지 않았으면 다른 노트다. 이 저장소의 문서끼리 견주면(말투와 낱말이 같아 가장 비슷한 다른 노트다)
 * 거의 모두 0.14 아래고 가운데는 0.03 아래, 낱말의 절반을 바꾼 같은 노트는 0.3~0.5 다. 같은 노트를 다르다고 하는 쪽이 더 나빠 낮게 잡는다
 */
const KEPT = 0.1;

/** 견줄 조각의 글자 수. 글이 길수록 흔한 낱말이 우연히 겹치므로 길게 본다 */
const pieceFor = (length: number): number => (length < 4 ? 1 : length < 12 ? 2 : length < 60 ? 3 : length < 300 ? 4 : length < 2000 ? 6 : 8);

/** 앞머리를 뺀 글 */
export const bodyOf = (text: string): string => text.split("\n").slice(frontmatterLines(text)).join("\n");

/** 앞머리와 문장 부호를 뺀 글자. 앞머리는 앱이 고치고(edited), 부호는 어느 노트에나 있다 */
const letters = (text: string): string => {
  const body = bodyOf(text);
  return body.replace(/[^\p{L}\p{N}]+/gu, "") || body.replace(/\s+/g, "");
};

/** 조각들을 담아 두는 칸 수(2의 거듭제곱). 긴 글도 글자 수만큼의 시간에 끝난다 */
const SLOTS = 1 << 22;

/** 글의 n 글자 조각마다 번호를 매긴다(굴리는 해시) */
function eachPiece(text: string, n: number, visit: (slot: number, at: number) => void): void {
  let top = 1;
  for (let i = 1; i < n; i++) top = Math.imul(top, 31);
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    if (i >= n) hash = (hash - Math.imul(text.charCodeAt(i - n), top)) | 0;
    hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
    if (i >= n - 1) visit((Math.imul(hash, 0x9e3779b1) >>> 10) & (SLOTS - 1), i - n + 1);
  }
}

/** 짧은 쪽의 글자 가운데 다른 쪽에도 있는 비율(0~1). 줄의 순서가 바뀌어도 남은 글로 센다 */
export function keptText(before: string, after: string): number {
  const [short, long] = [letters(before), letters(after)].sort((a, b) => a.length - b.length);
  if (!short.length) return long.length ? 0 : 1;
  const n = Math.min(pieceFor(long.length), Math.max(pieceFor(short.length), Math.ceil(short.length / 2)));
  const seen = new Uint8Array(SLOTS >> 3);
  eachPiece(long, n, (s) => void (seen[s >> 3] |= 1 << (s & 7)));
  let kept = 0;
  let end = 0;
  eachPiece(short, n, (s, at) => {
    if (!(seen[s >> 3] & (1 << (s & 7)))) return;
    kept += at + n - Math.max(at, end);
    end = at + n;
  });
  return kept / short.length;
}

export const sameNote = (before: string, after: string): boolean => before === after || keptText(before, after) >= KEPT;

/** 합치면 안 되는 다른 노트인가. 빈 노트를 채웠거나 노트를 비운 것은 같은 노트로 본다 */
export const otherNote = (before: string, after: string): boolean => !!letters(before) && !!letters(after) && !sameNote(before, after);

const HEADING = /^ {0,3}#{1,6}(\s|$)/;
const hasLetters = (line: string): boolean => /[\p{L}\p{N}]/u.test(line);

/**
 * base 의 본문을 mine 으로 고친 자리가 모두 theirs 에도 있는가: 고친 줄이나 바로 이웃한 글줄(빈 줄은 건너뛴다) 하나가 그대로 남았다.
 * 제목 줄은 틀이 같은 노트에도 있으므로 세지 않고, 건너뛰어 그 너머를 보지도 않는다. 본문을 고치지 않았으면 false
 */
export function editsKept(base: string, mine: string, theirs: string): boolean {
  const before = bodyOf(base).split("\n");
  const there = new Set(bodyOf(theirs).split("\n"));
  const kept = (line: string | undefined) => line !== undefined && hasLetters(line) && !HEADING.test(line) && there.has(line);
  const held = (start: number, end: number) =>
    before.slice(start, end).some(kept) || kept(before.slice(0, start).filter(hasLetters).at(-1)) || kept(before.slice(end).find(hasLetters));
  let at = 0;
  let edits = 0;
  let start: number | null = null;
  const close = () => {
    const ok = start === null || held(start, at);
    if (start !== null) edits++;
    start = null;
    return ok;
  };
  for (const c of diffArrays(before, bodyOf(mine).split("\n"))) {
    if (c.added || c.removed) start ??= at;
    else if (!close()) return false;
    if (!c.added) at += c.value.length;
  }
  return close() && edits > 0;
}

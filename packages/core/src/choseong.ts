/**
 * 초성 검색: 제목으로 거르는 자리(빠른 열기·옮길 곳·`[[` 제안 등)에서 `ㅎㅇㄹ` 이 「회의록」 과 맞는지 본다.
 *
 * - 자음 하나는 그 자리 글자의 초성(또는 같은 낱자)과 맞고, 완성된 글자와 그 밖의 글자는 그대로 맞아야 한다.
 * - 낱말의 글자들은 제목에서 이어져 있어야 한다. 띄어쓰기는 건너뛴다(`ㅈㄱㅎㅇ` → 「주간 회의」).
 * - 글자 그대로 맞는 결과를 앞에 두는 것은 부르는 쪽이 한다(여기는 초성으로 맞는지만 안다).
 */

const INITIALS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";

/**
 * 초성이 될 수 없는 겹받침 낱자. 입력기에 따라 `ㄱㅅ` 을 치면 `ㄳ` 한 글자가 되므로 두 초성으로 푼다.
 * ㄲ·ㅆ 등 된소리는 그 자체가 초성이라 나누지 않는다
 */
const CLUSTERS: Record<string, string> = {
  ㄳ: "ㄱㅅ",
  ㄵ: "ㄴㅈ",
  ㄶ: "ㄴㅎ",
  ㄺ: "ㄹㄱ",
  ㄻ: "ㄹㅁ",
  ㄼ: "ㄹㅂ",
  ㄽ: "ㄹㅅ",
  ㄾ: "ㄹㅌ",
  ㄿ: "ㄹㅍ",
  ㅀ: "ㄹㅎ",
  ㅄ: "ㅂㅅ",
};

/** 종성(받침) 순서표. 0 은 받침 없음 */
const FINALS = " ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ";

const SYLLABLE_FIRST = 0xac00;
const SYLLABLE_LAST = 0xd7a3;
/** 초성 하나에 딸린 음절 수(중성 21 × 종성 28) */
const PER_INITIAL = 588;

const isSyllable = (c: number) => c >= SYLLABLE_FIRST && c <= SYLLABLE_LAST;

/** 이름을 견줄 꼴로: macOS 가 준 이름(NFD)도 검색어와 같은 글자가 되게 모으고 소문자로 */
export const foldTitle = (s: string) => s.normalize("NFC").toLowerCase();

/** 글자마다의 초성. 한글 음절이 아니면 그 글자 그대로 */
function initialsOf(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out += isSyllable(c) ? INITIALS[Math.floor((c - SYLLABLE_FIRST) / PER_INITIAL)] : text[i];
  }
  return out;
}

/** 제목 하나를 여러 번 견주려고 미리 만들어 두는 것. 두 글은 길이가 같고 자리도 같다 */
export interface ChoseongTitle {
  text: string;
  initials: string;
}

export function choseongTitle(title: string): ChoseongTitle {
  const text = foldTitle(title).replace(/\s+/g, "");
  return { text, initials: initialsOf(text) };
}

/** 검색어의 낱말들. 초성으로 쓸 자음이 하나도 없으면 null — 초성 검색이 아니다 */
export function choseongWords(query: string): string[] | null {
  const q = foldTitle(query).replace(/[ㄳㄵㄶㄺㄻㄼㄽㄾㄿㅀㅄ]/g, (c) => CLUSTERS[c]);
  return /[ㄱ-ㅎ]/.test(q) ? q.split(/\s+/).filter(Boolean) : null;
}

/**
 * 받침이 사실은 다음 글자의 초성이었다고 본 읽기: 횡 → 회 + ㅇ. 겹받침은 뒤 자음만 넘긴다(값 → 갑 + ㅅ).
 * 두벌식으로 `회ㅇㄹ` 을 이어 치면 입력기가 ㅇ 을 받침으로 붙여 `횡ㄹ` 이 되기 때문이다. 받침이 없으면 null
 */
function splitFinal(ch: string): [string, string] | null {
  const c = ch.charCodeAt(0);
  if (!isSyllable(c)) return null;
  const final = (c - SYLLABLE_FIRST) % 28;
  if (final === 0) return null;
  const [keep, moved] = CLUSTERS[FINALS[final]] ?? ["", FINALS[final]];
  return [String.fromCharCode(c - final + (keep ? FINALS.indexOf(keep) : 0)), moved];
}

function matchesAt(word: string, i: number, title: ChoseongTitle, at: number, split: boolean): boolean {
  if (i === word.length) return true;
  if (at >= title.text.length) return false;
  const ch = word[i];
  if ((title.text[at] === ch || (INITIALS.includes(ch) && title.initials[at] === ch)) && matchesAt(word, i + 1, title, at + 1, split)) return true;
  const parts = split ? splitFinal(ch) : null;
  return !!parts && title.text[at] === parts[0] && title.initials[at + 1] === parts[1] && matchesAt(word, i + 1, title, at + 2, split);
}

/**
 * 낱말(choseongWords 가 준 것)이 제목에서 처음 맞는 자리. 없으면 null.
 * split: 그대로는 맞지 않아 받침을 다음 글자의 초성으로 넘겨 읽은 것 — 부르는 쪽이 초성 결과의 맨 뒤에 둔다
 */
export function choseongMatch(word: string, title: ChoseongTitle): { at: number; split: boolean } | null {
  for (const split of [false, true]) for (let at = 0; at < title.text.length; at++) if (matchesAt(word, 0, title, at, split)) return { at, split };
  return null;
}

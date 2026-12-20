import { choseongMatch, choseongTitle, choseongWords, foldTitle, type ChoseongTitle } from "@keyring-notes/core";

/**
 * 제목으로 거르는 목록(팔레트·`[[` 제안·첨부 거르기)의 판정과 순서.
 * 글자 그대로 맞는 것이 먼저, 그다음 초성으로 맞는 것, 받침을 초성으로 넘겨 읽은 것이 맨 뒤다.
 * 본문 검색은 이것을 쓰지 않는다.
 */

/**
 * 순서를 지키는 부분 일치(띄어 쓴 단어는 각각) 점수. 낮을수록 좋다. 맞지 않으면 null.
 * 앞쪽·연속으로 맞을수록 높게 친다. 둘 다 foldTitle 을 거친 글이어야 한다
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.trim();
  if (!q) return 0;
  let total = 0;
  for (const word of q.split(/\s+/)) {
    const direct = text.indexOf(word);
    if (direct >= 0) {
      total += direct;
      continue;
    }
    let pos = -1;
    let gaps = 0;
    for (const ch of word) {
      const next = text.indexOf(ch, pos + 1);
      if (next < 0) return null;
      if (pos >= 0) gaps += next - pos - 1;
      pos = next;
    }
    total += 50 + gaps * 3;
  }
  return total;
}

/** 어떻게 맞았는가: 0 글자 그대로, 1 초성, 2 받침을 초성으로 넘겨 읽음 */
export type MatchTier = 0 | 1 | 2;

interface Entry<T> {
  item: T;
  label: string;
  /** 이름과 보조 설명(폴더 등) */
  full: string;
  initials: ChoseongTitle | null;
}

/** 초성 검색은 이름(label)에서만 맞춘다. 함께 적은 보통 낱말(`업무 ㅎㅇㄹ`)은 폴더에서 맞아도 된다 */
function choseongScore(words: string[], e: Entry<unknown>): { score: number; tier: MatchTier } | null {
  e.initials ??= choseongTitle(e.label);
  let score = 0;
  let tier: MatchTier = 1;
  for (const w of words) {
    const m = choseongMatch(w, e.initials);
    if (m) {
      score += m.at;
      if (m.split) tier = 2;
    } else if (e.full.includes(w)) score += 100;
    else return null;
  }
  return { score, tier };
}

/** 목록을 한 번 준비해 두고 검색어마다 거른다 — 글자마다 1만 개의 이름을 다시 접지 않게 */
export class TitleMatcher<T extends { label: string; detail?: string }> {
  private readonly entries: Entry<T>[];

  constructor(items: readonly T[]) {
    this.entries = items.map((item) => {
      const label = foldTitle(item.label);
      return { item, label, full: item.detail ? `${label} ${foldTitle(item.detail)}` : label, initials: null };
    });
  }

  rank(query: string): { item: T; tier: MatchTier }[] {
    const q = foldTitle(query);
    const words = choseongWords(query);
    const found: { e: Entry<T>; tier: MatchTier; name: number; score: number }[] = [];
    for (const e of this.entries) {
      const score = fuzzyScore(q, e.full);
      if (score !== null) {
        found.push({ e, tier: 0, name: fuzzyScore(q, e.label) ?? 999, score });
        continue;
      }
      const c = words && choseongScore(words, e);
      if (c) found.push({ e, tier: c.tier, name: 0, score: c.score });
    }
    return found
      .sort((a, b) => a.tier - b.tier || a.name - b.name || a.score - b.score || a.e.label.length - b.e.label.length)
      .map((x) => ({ item: x.e.item, tier: x.tier }));
  }
}

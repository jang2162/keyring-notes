import type { JournalEntry } from "./local.js";

export interface TrailStart {
  path: string;
  /** 이 기록 바로 뒤에 path 에 있던 노트를 따라간다. 모르면 null 이나 undefined */
  after: string | null | undefined;
  /** 그때의 내용. 뒤이어 받아 만든 것이면 이 내용으로 만들어진다 */
  hash: string;
}

/** 노트가 지금 있는 자리. 지웠으면 null */
export type Trail = { at: string | null };

/**
 * 노트를 변경 기록으로 따라간다. 자리(경로)가 같다고 같은 노트가 아니다 — 옮기거나 지운 뒤 같은 이름으로 새로 만들 수 있다.
 * 어디서부터인지 모르면 답하지 않는다(결과에 없다).
 *
 * 앱이 꺼지면 쓰던 기록 하나가 빠진다. **하나가 빠진 것은 괜찮다.** 떠난 것(이동, 지움)이 빠졌으면 그 자리에 놓인 것의 기록(만들기,
 * 옮겨 옴)이 드러내고, 다시 열 때 볼트가 없어진 노트를 적는다(vanished). 떠난 것과 놓인 것이 함께 빠지면 알 수 없다(gap). 그때는 떠난 것으로 본다
 * — 모르는 것으로 두면 그 자리의 다른 노트가 고친 것으로 나간다.
 */
export function followNotes(entries: readonly JournalEntry[], starts: readonly TrailStart[], until: string | null): Map<string, Trail> {
  const out = new Map<string, Trail>();
  const index = new Map(entries.map((e, i) => [e.id, i]));
  const end = until === null ? undefined : index.get(until);
  if (end === undefined) return out;
  /** 기록의 자리 → 그 뒤부터 따라갈 것 */
  const begin = new Map<number, TrailStart[]>();
  for (const s of starts) {
    const i = s.after == null ? undefined : index.get(s.after);
    if (i === undefined || i > end) continue;
    begin.set(i, [...(begin.get(i) ?? []), s]);
  }
  if (begin.size === 0) return out;
  /** 지금 자리 → 거기 있는 것 */
  const here = new Map<string, TrailStart[]>();
  const put = (at: string, list: TrailStart[]) => {
    here.set(at, [...(here.get(at) ?? []), ...list]);
    for (const s of list) out.set(s.path, { at });
  };
  const lose = (list: TrailStart[]) => {
    for (const s of list) out.set(s.path, { at: null });
  };
  for (let i = Math.min(...begin.keys()); i <= end; i++) {
    const { files, baseline, gap, vanished = [] } = entries[i]!;
    if (gap) {
      for (const list of here.values()) lose(list);
      here.clear();
    }
    for (const p of vanished) {
      lose(here.get(p) ?? []);
      here.delete(p);
    }
    // 한 기록의 이동은 함께 일어난다. 떠나는 것을 모두 들어낸 뒤에 놓는다
    const arriving: [string, TrailStart[]][] = [];
    for (const f of files) {
      const list = f.from === undefined ? undefined : here.get(f.from);
      if (!list) continue;
      here.delete(f.from!);
      arriving.push([f.path, list]);
    }
    for (const f of files) {
      const list = here.get(f.path);
      if (!list || f.status === "M" || baseline) continue;
      // 지웠거나, 그 자리에 다른 것이 놓였다
      const stay = f.status === "A" ? list.filter((s) => s.hash === f.hash) : [];
      lose(list.filter((s) => !stay.includes(s)));
      here.delete(f.path);
      if (stay.length > 0) here.set(f.path, stay);
    }
    for (const [at, list] of arriving) put(at, list);
    for (const s of begin.get(i) ?? []) put(s.path, [s]);
  }
  return out;
}

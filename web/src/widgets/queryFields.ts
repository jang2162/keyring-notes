import { BUILTIN_FIELDS } from "@keyring-notes/core";
import type { WidgetRow } from "../api";

export interface QueryField {
  key: string;
  /** 나온 차례의 서로 다른 값. 칸반의 칸 이름과 같은 글이다 */
  values: string[];
  /** 이 속성을 적은 노트의 수 */
  notes: number;
}

/** 앱이 노트에 적는 속성. 사람이 나누거나 보일 것이 아니다 */
const OURS = new Set(["edited", "icon", "rank", "sort", "folder", "locked", "summary", "sources", "aliases"]);
export const askable = (key: string): boolean => !BUILTIN_FIELDS.has(key) && !OURS.has(key);

/** label: 값을 칸 이름으로 적는 법(Widget.tsx 의 groupKey). 빈 값이면 빈 글 */
export function fieldsIn(rows: Pick<WidgetRow, "values">[], label: (v: unknown) => string = (v) => (v == null ? "" : String(v))): QueryField[] {
  const seen = new Map<string, { values: Set<string>; notes: number }>();
  for (const r of rows)
    for (const [key, v] of Object.entries(r.values)) {
      const text = askable(key) ? label(v) : "";
      if (!text) continue;
      const f = seen.get(key) ?? { values: new Set(), notes: 0 };
      f.values.add(text);
      f.notes++;
      seen.set(key, f);
    }
  return [...seen].map(([key, f]) => ({ key, values: [...f.values], notes: f.notes })).sort((a, b) => b.notes - a.notes);
}

const STATUS = /^(status|state|stage|상태|단계|진행 ?상태)$/i;

/** 처음에 칸을 나눌 속성 */
export function defaultGroup(fields: QueryField[], notes: number): string {
  const named = fields.find((f) => STATUS.test(f.key));
  if (named) return named.key;
  const common = fields.filter((f) => f.notes * 2 >= notes && f.values.length > 1);
  return ([...(common.length ? common : fields)].sort((a, b) => a.values.length - b.values.length)[0] ?? { key: "" }).key;
}

const FIRST = /^(할 ?일|예정|대기|시작 전|to ?do|backlog|open|new|planned|not started)$/i;
const MIDDLE = /^(진행|진행 ?중|하는 중|검토|검토 ?중|doing|in ?progress|active|review|in review)$/i;
const LAST = /^(완료|끝|종료|done|closed|finished|complete|completed)$/i;
const step = (v: string) => (FIRST.test(v) ? 0 : MIDDLE.test(v) ? 1 : LAST.test(v) ? 3 : 2);

export const laneOrder = (values: string[]): string[] =>
  values
    .map((v, i) => ({ v, i }))
    .sort((a, b) => step(a.v) - step(b.v) || a.i - b.i)
    .map((x) => x.v);

import { alignEdited, frontmatterBlock, parseFrontmatter, setLocked, textLocked } from "@keyring-notes/core";
import { diffArrays } from "diff";

export type Side = "server" | "mine" | "both";
export type Part =
  | { kind: "same"; text: string; /** 속성이다. 자리를 알아보는 데 쓰지 않는다 */ field?: true }
  | {
      kind: "pick";
      server: string;
      mine: string;
      /** 한쪽만 고친 자리면 고친 쪽. 미리 골라 둔다 */
      auto?: "server" | "mine";
      /** 속성의 이름. 빈 글이면 프런트매터 전체, 없으면 본문이다 */
      field?: string;
      /** 둘 다 남길 수 있다. 속성은 같은 이름이 둘이면 노트가 깨져 하나만 고른다 */
      both: boolean;
    };
type Pick = Extract<Part, { kind: "pick" }>;

/** 견주는 데 쓸 시간(ms). 넘으면 본문을 통째로 고르게 한다 */
const BUDGET = 500;

const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const endsLine = (text: string) => text.endsWith("\n");
/** 글의 줄바꿈을 서버의 글에 맞춘다. 편집기는 `\n` 으로 적어, 서버가 `\r\n` 이면 눈에 같은 줄이 모두 다른 줄이 된다. 섞인 글이면 그대로 둔다 */
function likeBreaks(server: string, text: string): string {
  const crlf = server.match(/\r\n/g)?.length ?? 0;
  const all = server.match(/\n/g)?.length ?? 0;
  if (all === 0 || (crlf !== 0 && crlf !== all)) return text;
  const unix = text.replaceAll("\r\n", "\n");
  return crlf ? unix.replaceAll("\n", "\r\n") : unix;
}
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * 충돌한 서버의 글과 내 글을 자리마다 나눈다. base: 둘이 갈라진 글(모르면 null).
 * 모두 서버로 고르면 서버의 글이, 모두 내 것으로 고르면 내 글이 나온다. 앱이 적는 줄(수정 시각, 잠금)은 묻지 않는다.
 */
export function conflictParts(server: string, mine: string, base: string | null): { parts: Part[]; compose: (picks: Record<number, Side>) => string } {
  const locked = textLocked(server);
  const [b, m, s] = alignEdited(likeBreaks(server, base ?? server), likeBreaks(server, mine), server).map((x) => setLocked(x, false)) as [
    string,
    string,
    string,
  ];
  const [from, here, there] = [split(b), split(m), split(s)];
  const was = base === null ? null : from;
  const fields = fieldParts(was && was.yaml, there.yaml, here.yaml);
  const parts = [...fields, ...bodyParts(was && was.body, there.body, here.body)];
  const eol = server.includes("\r\n") ? "\r\n" : "\n";
  const add = (to: string, text: string) => (text === "" ? to : to !== "" && !endsLine(to) ? to + eol + text : to + text);
  const chosen = (part: Part, side: Side | undefined, to: string) => {
    if (part.kind === "same") return add(to, part.text);
    const pick = side ?? part.auto ?? "server";
    const first = pick === "mine" ? "" : part.server;
    return add(add(to, first), pick === "server" ? "" : part.mine);
  };
  return {
    parts,
    compose(picks) {
      let yaml = "";
      let body = "";
      parts.forEach((p, i) => {
        if (i < fields.length) yaml = chosen(p, picks[i], yaml);
        else body = chosen(p, picks[i], body);
      });
      const fence = there.fence ?? here.fence;
      // 속성을 하나도 남기지 않았으면 블록도 두지 않는다. 비어 있던 블록은 그대로다
      const head = fence && (yaml || fields.length === 0) ? fence[0] + (yaml && !endsLine(yaml) ? yaml + eol : yaml) + fence[1] : "";
      const text = there.bom + add(head, body);
      return locked ? setLocked(text, true) : text;
    },
  };
}

/** 프런트매터의 글과 본문. fence: 여는 줄과 닫는 줄 */
function split(text: string): { bom: string; fence: [string, string] | null; yaml: string | null; body: string } {
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const rest = text.slice(bom.length);
  const block = frontmatterBlock(rest);
  if (!block) return { bom, fence: null, yaml: null, body: rest };
  const lines = linesOf(rest.slice(0, block.end));
  return { bom, fence: [lines[0]!, lines.at(-1)!], yaml: lines.slice(1, -1).join(""), body: rest.slice(block.end) };
}

const KEY = /^(?:"(?<dq>[^"\\]*)"|'(?<sq>[^']*)'|(?<plain>[^\s#'"[\]{}&*!|>%@`,-][^#]*?|-[^\s#][^#]*?))[ \t]*:(?=\s|$)/;

/** 맨 위 속성마다 나눈 글. 나눌 수 없으면(깨졌거나 이름이 겹치거나 목록이면) null. 앞의 주석은 이름이 빈 글인 조각이다 */
function fieldsOf(yaml: string | null): Map<string, string> | null {
  const out = new Map<string, string>();
  if (!yaml) return out;
  const { data, error } = parseFrontmatter(`---\n${yaml}${endsLine(yaml) ? "" : "\n"}---\n`);
  if (error || !data) return null;
  let at = "";
  for (const line of linesOf(yaml)) {
    const g = KEY.exec(line)?.groups;
    const key = g && (g.dq ?? g.sq ?? g.plain);
    if (key !== undefined) {
      if (out.has(key)) return null;
      at = key;
    }
    out.set(at, (out.get(at) ?? "") + line);
  }
  const keys = [...out.keys()].filter((k) => k !== "");
  return keys.length === Object.keys(data).length && keys.every((k) => k in data) ? out : null;
}

function fieldParts(base: string | null, server: string | null, mine: string | null): Part[] {
  if (server === mine) return server ? [{ kind: "same", text: server, field: true }] : [];
  const choose = (field: string, s: string, m: string, was: string | null): Part => {
    if (s === m) return { kind: "same", text: s, field: true };
    const auto = was === null ? undefined : s === was ? "mine" : m === was ? "server" : undefined;
    return { kind: "pick", server: s, mine: m, ...(auto ? { auto } : {}), field, both: false };
  };
  const [there, here, from] = [fieldsOf(server), fieldsOf(mine), fieldsOf(base)];
  if (!there || !here) return [choose("", server ?? "", mine ?? "", base)];
  const known = base !== null && from !== null;
  return [...new Set([...there.keys(), ...here.keys()])].map((k) => choose(k, there.get(k) ?? "", here.get(k) ?? "", known ? (from.get(k) ?? "") : null));
}

interface Hunk {
  side: "server" | "mine";
  /** 기준 글의 [start, end) 줄을 lines 로 바꿨다 */
  start: number;
  end: number;
  lines: string[];
}

function hunks(base: string[], to: string[], side: Hunk["side"]): Hunk[] | null {
  const diff = diffArrays(base, to, { timeout: BUDGET });
  if (!diff) return null;
  const out: Hunk[] = [];
  let at = 0;
  let open: Hunk | null = null;
  for (const c of diff) {
    if (!c.added && !c.removed) {
      at += c.value.length;
      open = null;
      continue;
    }
    if (!open) out.push((open = { side, start: at, end: at, lines: [] }));
    if (c.added) open.lines.push(...c.value);
    else open.end = at += c.value.length;
  }
  return out;
}

function bodyParts(base: string | null, server: string, mine: string): Part[] {
  // 맨 끝의 줄바꿈 하나는 편집기마다 다르다. 서버의 끝에 맞춘다
  const end = server.endsWith("\r\n") ? "\r\n" : "\n";
  const like = (text: string) => (!text || !server || endsLine(text) === endsLine(server) ? text : endsLine(text) ? text.replace(/\r?\n$/, "") : text + end);
  const s = linesOf(server);
  const m = linesOf(like(mine));
  // 기준을 모르면 서버의 글에서 내가 바꾼 것으로 본다. 누가 고쳤는지는 모르므로 미리 고르지 않는다
  const b = base === null ? s : linesOf(like(base));
  const [there, here] = [base === null ? [] : hunks(b, s, "server"), hunks(b, m, "mine")];
  if (!there || !here) return [{ kind: "pick", server, mine: m.join(""), both: true }];
  const all = [...there, ...here].sort((x, y) => x.start - y.start || x.end - y.end);

  const out: Part[] = [];
  const keep = (lines: string[]) => {
    if (!lines.length) return;
    const last = out.at(-1);
    if (last?.kind === "same") last.text += lines.join("");
    else out.push({ kind: "same", text: lines.join("") });
  };
  let at = 0;
  for (let i = 0; i < all.length;) {
    // 겹치거나 맞닿은 것끼리 한 자리다
    const group = [all[i++]!];
    let end = group[0]!.end;
    while (i < all.length && all[i]!.start <= end) {
      end = Math.max(end, all[i]!.end);
      group.push(all[i++]!);
    }
    const start = group[0]!.start;
    keep(b.slice(at, start));
    at = end;
    const side = (which: Hunk["side"]) => {
      const lines: string[] = [];
      let n = start;
      for (const h of group.filter((x) => x.side === which)) {
        lines.push(...b.slice(n, h.start), ...h.lines);
        n = h.end;
      }
      return [...lines, ...b.slice(n, end)];
    };
    const [sv, mn] = [side("server"), side("mine")];
    if (same(sv, mn)) {
      keep(sv);
      continue;
    }
    // 둘 다 똑같이 고친 앞뒤 줄은 고를 것이 아니다
    let head = 0;
    while (head < sv.length && head < mn.length && sv[head] === mn[head]) head++;
    let tail = 0;
    while (tail < sv.length - head && tail < mn.length - head && sv.at(-1 - tail) === mn.at(-1 - tail)) tail++;
    keep(sv.slice(0, head));
    const only = base === null ? undefined : group.every((h) => h.side === "server") ? "server" : group.every((h) => h.side === "mine") ? "mine" : undefined;
    const part: Pick = {
      kind: "pick",
      server: sv.slice(head, sv.length - tail).join(""),
      mine: mn.slice(head, mn.length - tail).join(""),
      ...(only ? { auto: only } : {}),
      both: true,
    };
    out.push(part);
    keep(sv.slice(sv.length - tail));
  }
  keep(b.slice(at));
  return out;
}

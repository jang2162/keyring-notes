import { parse } from "yaml";
import { chainMoves, LinkIndex, stripComments, type LinkRewriteContext } from "../src/index.js";

/**
 * 링크 자동 갱신의 무작위 시험 재료와 판정. 판정은 구현(links.ts·linkEdits.ts·linkScan.ts)을 쓰지 않고 여기 적은 정규식과 YAML 로 한다.
 * 미리보기 판정은 렌더러가 있는 web/src/linkRewritePreview.test.ts 가 한다.
 */
export interface FuzzCase {
  content: string;
  ctx: LinkRewriteContext;
}

/** 시드를 고정한 난수(mulberry32) — 실패한 입력을 다시 만들 수 있게 */
export function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SPECIAL = [..."[]|#^<>()\"'`%$*_~=:{},&!-  "];
/** 앞에서 열린 문법을 닫거나 새로 여는 토막 */
const TRICKS = [
  "]]",
  "[[",
  "%%",
  "`",
  "$",
  "$$",
  "**",
  "~~",
  "==",
  "](",
  "<b>",
  "-->",
  "<!--",
  '"',
  "'",
  ": ",
  " #",
  "> ",
  "{x",
  "%5D%5D",
  "&#93;",
  "!!",
  "__",
  "b x",
  "script x",
  "<style x>",
  ")",
  ' "t")',
  ".md",
];
export const LABELS = ["별칭", "글", "그림"];
/** 링크 둘레의 글. 짝이 없는 기호를 일부러 둔다 */
const AROUND = [
  " 가 ",
  "\n",
  "\n\n",
  "\n- ",
  "\n> ",
  "\n# 제목 ",
  "\n| a | b |\n| --- | --- |\n| ",
  " | ",
  " ` ",
  " `코드` ",
  "`",
  " $",
  "$ ",
  " $$ ",
  "\n$$\n",
  "**",
  " *",
  "* ",
  "~~",
  "==",
  "_",
  " __",
  " %% 비밀 %% ",
  " %%",
  "%% ",
  "\n%%\n",
  "<b>",
  "</b>",
  ' <span title="',
  '">',
  "\n<div>\n",
  "\n</div>\n",
  "<!-- ",
  " -->",
  ' [x](y "',
  '") ',
  "[",
  "]",
  "(",
  ")",
  "\n[r]: ",
  "\n[^1]: ",
  "\\",
  "&",
  "\n```\n",
  "\n    ",
  " 끝. ",
  "중요한 글",
];
const OLD = ["W/참고.md", "W/하위/메모.md", "W/그림.png"];

/** 유니코드 전체에서 글자 하나(짝 없는 대리 문자와 경로에 못 쓰는 제어 글자는 빼고) */
function anyChar(next: () => number): string {
  for (;;) {
    // 절반은 기호와 보이지 않는 글자가 모인 앞쪽에서
    const r = next();
    const code = Math.floor(next() * (r < 0.3 ? 0x250 : r < 0.5 ? 0x3100 : r < 0.6 ? 0x10000 : 0x110000));
    if (code >= 0xa0 ? code < 0xd800 || code > 0xdfff : code >= 0x20 && code < 0x7f) return String.fromCodePoint(code);
  }
}

/** 잠긴 노트에 쓰는 재료: 유니코드 전체의 글자, 문법 토막, 허용한 글자를 섞은 이름 */
export function lockedFuzzCase(next: () => number): FuzzCase {
  const allowed = ["가", "b", "1", " ", "새 이름", "(1차)", "_", "-", ",", ".", "é", "👍🏽", "שלום", "한"];
  return fuzzCase(next, () => {
    const r = next();
    return r < 0.25 ? anyChar(next) : r < 0.35 ? TRICKS[Math.floor(next() * TRICKS.length)] : allowed[Math.floor(next() * allowed.length)];
  });
}

/** part: 이름의 토막 하나(주지 않으면 특수 글자와 문법 토막을 섞는다) */
export function fuzzCase(next: () => number, part?: () => string): FuzzCase {
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)];
  const name = () => {
    let s = "";
    for (let n = 1 + Math.floor(next() * 5); n > 0; n--)
      s += part ? part() : next() < 0.45 ? pick(SPECIAL) : next() < 0.5 ? pick(TRICKS) : pick(["가", "b", "새 이름", "1"]);
    return s.replace(/\//g, "").replace(/^[.\s]+|[.\s]+$/g, "") || "새";
  };
  const moves: [string, string][] = [];
  const taken = new Set(OLD.map((p) => p.toLowerCase()));
  const move = (from: string) => {
    const ext = /\.\w+$/.exec(from)![0];
    const to = `${pick(["W/", "W/", "W/하위/", `W/${name()}/`, ""])}${name()}${ext}`;
    if (taken.has(to.toLowerCase())) return;
    taken.add(to.toLowerCase());
    moves.push([from, to]);
  };
  move(pick(OLD));
  if (next() < 0.4) for (const p of OLD) if (!moves.some(([f]) => f === p)) move(p);
  const link = () => {
    const p = pick(OLD);
    const file = p.split("/").pop()!;
    const wiki = p.replace(/\.md$/, "");
    return pick([
      `[[${wiki}]]`,
      `[[${file.replace(/\.md$/, "")}]]`,
      `[[${wiki}|별칭]]`,
      `[[${wiki}#제목]]`,
      `![[${p}]]`,
      `[글](${p.slice(2)})`,
      `[글](<${p.slice(2)}>)`,
      `[글](${p.slice(2)} "t")`,
      `[글](${encodeURI(p.slice(2))})`,
      `![그림](${p.slice(2)})`,
    ]);
  };
  let body = "";
  for (let n = 1 + Math.floor(next() * 4); n > 0; n--) {
    for (let k = Math.floor(next() * 3); k > 0; k--) body += pick(AROUND);
    body += link();
  }
  for (let k = Math.floor(next() * 3); k > 0; k--) body += pick(AROUND);
  const src = pick(["W/참고.md", "W/참고", '"W/참고.md"', "'[[W/참고]]'", '"[[참고#제목]]"', "[[W/참고]]"]);
  const lock = pick(["locked: true", "locked: !!bool true", "locked: &l true", "title: 글 # 주석"]);
  const front = pick([
    `sources: ${src}\n${lock}`,
    `${lock}\nsources:\n  - ${src}\n  - W/하위/메모.md`,
    `sources: [${src}, 다른]\n${lock}`,
    `title: "a"\nsource: ${src} # 주석\n${lock}`,
  ]);
  const content = (next() < 0.3 ? `---\n${front}\n---\n` : "") + body + "\n";
  const before = ["W/노트.md", "W/다른.md", ...OLD];
  const map = chainMoves(moves);
  return { content, ctx: { moves: map, before, after: before.map((p) => map.get(p) ?? p), fullPaths: next() < 0.3 } };
}

export const NOTE = "W/노트.md";

/** 미리보기처럼 처음 나오는 `]]` 까지. 이름에 `]` 하나가 들어도 링크다 */
const WIKI = /(!?)\[\[((?:(?!\[\[|\]\])[^\n|#])*)((?:#(?:(?!\[\[|\]\])[^\n|])*)?)((?:\|(?:(?!\[\[|\]\])[^\n])*)?)\]\]/g;
const MD = /(!?\[(?:[^\]\\\n]|\\.)*\]\()(<[^>\n]*>|[^)\s]+)((?:\s+(?:"[^"\n]*"|'[^'\n]*'))?)\)/g;
const FRONT = /^---\n([\s\S]*?)\n---\n/;

/** 링크의 대상만 지운 글. 마크다운 링크의 제목 안에도 링크가 있을 수 있어 위키링크를 먼저 지우고 제목 안을 다시 본다 */
export const masked = (s: string): string => maskMd(s.replace(WIKI, "$1[[•$3$4]]"));
const maskMd = (s: string): string => s.replace(MD, (_, open, url, title) => `${open}${String(url).replace(/^(<?)[^#>]*/, "$1•")}${maskMd(title)})`);

const mdTargets = (s: string): { md: boolean; t: string }[] =>
  [...s.matchAll(MD)].flatMap((m) => [{ md: true, t: m[2].replace(/^<|>$/g, "").split("#")[0] }, ...mdTargets(m[3])]);
const targets = (s: string) => [...[...s.matchAll(WIKI)].map((m) => ({ md: false, t: m[2] })), ...mdTargets(s.replace(WIKI, (w) => "•".repeat(w.length)))];

/** 링크의 대상 말고 달라진 것이 있으면 그 까닭 */
export function damage({ content, ctx }: FuzzCase, after: string): string | null {
  const split = (s: string) => {
    const m = FRONT.exec(s);
    return { yaml: m?.[1] ?? null, body: m ? s.slice(m[0].length) : s };
  };
  const a = split(content);
  const b = split(after);
  if (masked(a.body) !== masked(b.body)) return "본문";
  if (masked(stripComments(a.body)) !== masked(stripComments(b.body))) return "주석";
  const index = new LinkIndex(ctx.after);
  const old = new LinkIndex(ctx.before);
  const decode = (s: string) => decodeURIComponent(s);
  const then = targets(a.body);
  const now = targets(b.body);
  for (const [i, n] of now.entries()) {
    // 주소 안에 다른 링크가 있는 꼴은 위의 정규식이 앱과 다르게 묶는다. 글이 그대로인 것은 위에서 봤다
    if (n.t === then[i].t || then[i].t.includes("](")) continue;
    const from = then[i].md ? `W/${decode(then[i].t)}` : old.resolve(then[i].t.trim(), { from: NOTE });
    const to = n.md ? new URL(n.t, "http://x/W/").pathname.slice(1).split("/").map(decode).join("/") : index.resolve(n.t.trim(), { from: NOTE });
    if (!from || to !== (ctx.moves.get(from) ?? from)) return `대상 ${then[i].t} → ${n.t} (${to})`;
  }
  if (a.yaml === null || a.yaml === b.yaml) return a.yaml === b.yaml ? null : "프런트매터가 생김";
  const { sources: _a, source: _b, ...was } = parse(a.yaml) as Record<string, unknown>;
  try {
    const { sources: _c, source: _d, ...is } = parse(b.yaml!) as Record<string, unknown>;
    if (JSON.stringify(was) !== JSON.stringify(is)) return "속성";
  } catch {
    return "깨진 YAML";
  }
  return null;
}

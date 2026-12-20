import { isMap, isScalar, isSeq, parse as parseYaml, parseDocument, type Scalar } from "yaml";
import { dailyOfPath, type DailyLookup } from "./daily.js";
import { KEYRING_WIDGET_LANG, parseWidgetBlock, rewriteWidgetFileRefs, widgetDataPath } from "./keyringWidget.js";
import { applyEdits, codeParts, contextual, lockSafe, verified, type LinkEdit } from "./linkEdits.js";
import { mdlinkMatches, wikilinkMatches } from "./linkScan.js";
import { frontmatterBlock, LinkIndex, parseFrontmatter } from "./markdown.js";

/**
 * 이름 바꾸기·이동 때 다른 문서의 링크를 고친다(서버 Vault.batch와 앱 LocalVault가 같이 쓴다).
 *
 * 링크마다 이동 전 경로 목록으로 해석한 대상 R0와 이동 후 목록으로 해석한 대상 R1을 구해
 * (같은 워크스페이스 먼저: 이동 전은 링크를 쓴 문서의 원래 위치, 이동 후는 새 위치 기준),
 * 기대 대상(moves.get(R0) ?? R0)과 R1이 다를 때만 고친다. 그래서
 *   - 이동한 문서를 가리키던 링크는 새 위치로,
 *   - 이동한 문서가 더 얕은 같은 이름이 되어 다른 문서의 링크를 가로채는 경우는 원래 대상으로
 * 둘 다 고쳐진다. R0가 없거나(원래 깨진 링크) 기대 대상이 이동 후에 없으면(같은 일괄 쓰기에서 삭제) 그대로 둔다.
 *
 * 고치는 곳: 본문 위키링크 `[[…]]`·`![[…]]`, 프런트매터 sources/source의 `[[…]]`와 경로 값,
 * 상대 경로 마크다운 링크·이미지 `[x](../a.md)`, ```keyring-widget 블록의 state.file(데이터 파일 — 볼트 기준 경로).
 * 그 밖의 펜스 코드 블록과 인라인 코드 안은 건드리지 않는다.
 *
 * 바뀌는 것은 링크의 대상뿐이다. 마크다운 링크는 퍼센트 인코딩으로, YAML 은 따옴표로 안전하게 적고, 그래도 링크 밖의 글이나 다른 속성이
 * 달라지면(linkEdits.ts, 프런트매터는 sourceEdits) 그 링크만 고치지 않고 둔다. 잠긴 노트에는 허용한 글자만 적는다(lockSafe).
 */
export interface LinkRewriteContext {
  /** 이동: 원래 경로 → 새 경로(같은 일괄 쓰기 안의 연쇄 이동은 합쳐서) */
  moves: Map<string, string>;
  /** 이동 전 경로 목록(링크를 해석할 수 있는 파일 전체, 첨부 포함) */
  before: string[];
  /** 이동 후 경로 목록 */
  after: string[];
  /** 늘 전체 경로로 쓴다(에이전트: 짧은 이름이 되는지로 숨김 문서가 드러나지 않게) */
  fullPaths?: boolean;
  /** 워크스페이스별 데일리 설정(`[[2026-10-07]]` → 그날 노트 해석을 같이 쓴다) */
  daily?: DailyLookup | null;
}

export interface LinkRewriteResult {
  content: string;
  /** 고친 링크 수 */
  count: number;
  /** 새 이름을 안전하게 적을 수 없어 옛 이름으로 둔 링크가 있다 */
  left: boolean;
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;

function dirname(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

/** 볼트 상대 경로 정규화(.·.. 처리). 볼트 밖으로 나가면 null. */
function normalizeRel(p: string): string | null {
  const out: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.join("/");
}

/** from 폴더에서 to 파일로 가는 상대 경로 */
function relativePath(fromDir: string, to: string): string {
  const a = fromDir ? fromDir.split("/") : [];
  const b = to.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
}

interface Prepared {
  before: LinkIndex;
  after: LinkIndex;
  beforeSet: Set<string>;
  afterSet: Set<string>;
  /** 빠른 거르기에 쓰는 이름(소문자): 이동한 이름(원래·새 파일 이름)과 그 데일리 날짜 */
  names: string[];
}

/** 같은 ctx 로 노트 수만큼 불리므로 경로 색인은 한 번만 만든다 */
const preparedFor = new WeakMap<LinkRewriteContext, Prepared>();
function prepared(ctx: LinkRewriteContext): Prepared {
  let p = preparedFor.get(ctx);
  if (!p) {
    const names = new Set<string>();
    for (const path of [...ctx.moves].flat()) {
      names.add(path.split("/").pop()!.toLowerCase().replace(/\.md$/, ""));
      // [[2026-10-07]]처럼 날짜만으로 데일리 노트를 가리키는 링크
      const daily = dailyOfPath(path, ctx.daily);
      if (daily) names.add(daily.datePart.toLowerCase());
    }
    names.delete("");
    p = { before: new LinkIndex(ctx.before), after: new LinkIndex(ctx.after), beforeSet: new Set(ctx.before), afterSet: new Set(ctx.after), names: [...names] };
    preparedFor.set(ctx, p);
  }
  return p;
}

/** 퍼센트 인코딩을 이어진 덩어리마다 푼다. 풀 수 없는 것은 그대로 */
const percentDecoded = (s: string) =>
  s.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });

/** 이동한 이름이 글에 나오는가. 위젯 블록의 state.file 은 JSON 이스케이프로 쓸 수 있어 이름으로 거르지 못한다 */
function mayLink(content: string, names: string[]): boolean {
  const lower = content.toLowerCase();
  if (lower.includes(KEYRING_WIDGET_LANG) || names.some((n) => lower.includes(n))) return true;
  if (!lower.includes("%")) return false;
  const decoded = percentDecoded(content).toLowerCase();
  return names.some((n) => decoded.includes(n));
}

/**
 * 마크다운 링크의 주소에 넣을 경로 한 칸. 문법이 되는 글자(괄호·꺾쇠·따옴표·백틱·`$`·`%`·`#` 등)와 공백을 퍼센트 인코딩한다.
 * angle: `<…>` 안이라 빈칸과 괄호는 그대로, all: 원래 링크가 한글 등을 인코딩해 적었으면 같은 꼴로
 */
function encodeSegment(seg: string, angle: boolean, all: boolean): string {
  const hex = (s: string) => [...new TextEncoder().encode(s)].map((b) => `%${b.toString(16).toUpperCase().padStart(2, "0")}`).join("");
  return seg.replace(
    all
      ? /[^A-Za-z0-9._-]/gu
      : angle
        ? /[^\p{L}\p{N}\p{M}\p{S}\p{P} ]|[!"#$%&'*:;<=>?@[\\\]^`{|}~]/gu
        : /[^\p{L}\p{N}\p{M}\p{S}\p{P}]|[!"#$%&'()*:;<=>?@[\\\]^`{|}~]/gu,
    hex,
  );
}

/**
 * `<주소>` 가 새로 HTML 태그로 읽힐 수 있는가. HTML 블록처럼 링크로 읽지 않는 자리에서 `<script x.md>` 는 뒤의 글을 모두 숨기고,
 * 미리보기의 정화(DOMPurify)는 `<` 바로 뒤에 글자·숫자가 온 글을 태그로 의심해 블록째 지우기도 한다. 앞에 `./` 를 붙이면 그렇게
 * 읽지 않는다. 원래와 같은 낱말로 시작하면 달라지는 것이 없다
 */
function opensTag(before: string, after: string): boolean {
  if (!/^\w/.test(after)) return false;
  if (!/^\w/.test(before)) return true;
  const tag = (s: string) => /^[A-Za-z][^\s/]*(?=[\s/])/.exec(s)?.[0].toLowerCase();
  return tag(after) !== undefined && tag(after) !== tag(before);
}

class Rewriter {
  private p: Prepared;
  /** 고쳐야 하는데 적을 길이 없는 링크를 만났다 */
  stuck = false;

  constructor(
    private ctx: LinkRewriteContext,
    /** 링크를 쓴 문서의 이동 전·후 위치(같은 워크스페이스 먼저 해석) */
    private oldPath: string,
    private newPath: string,
  ) {
    this.p = prepared(ctx);
  }

  private resolvesTo(target: string): string | null {
    return this.p.after.resolve(target, { daily: this.ctx.daily, from: this.newPath });
  }

  /** 위키링크식 대상(전역 최단 경로 해석)을 고쳐야 하면 새 대상(앞뒤 빈칸은 그대로), 아니면 null */
  wikiTarget(target: string): string | null {
    const t = target.trim();
    if (!t) return null;
    const r0 = this.p.before.resolve(t, { daily: this.ctx.daily, from: this.oldPath });
    if (!r0) return null;
    const expected = this.ctx.moves.get(r0) ?? r0;
    if (!this.p.afterSet.has(expected)) return null;
    if (this.resolvesTo(t) === expected) return null;
    const next = this.format(expected, t);
    const lead = target.length - target.trimStart().length;
    if (next === null) this.stuck = true;
    return next === null ? null : target.slice(0, lead) + next + target.slice(lead + t.length);
  }

  /**
   * 고친 대상의 모양: 원래 /가 있었거나 fullPaths면 전체 경로, 아니면 해석이 맞는 가장 짧은 이름. .md는 원래대로 두되, 떼면 풀리지 않는
   * 이름(`v1.5.md` — 마침표 뒤를 확장자로 읽는다)에는 붙인다. 링크의 대상으로 읽히지 않는 이름이면 null
   */
  private format(expected: string, original: string): string | null {
    const stripped = /\.md$/i.test(original) ? expected : expected.replace(/\.md$/i, "");
    for (const full of new Set([stripped, expected])) {
      const segs = full.split("/");
      for (let k = this.ctx.fullPaths || original.includes("/") ? segs.length : 1; k <= segs.length; k++) {
        const cand = segs.slice(segs.length - k).join("/");
        if (cand === cand.trim() && !/[|#\n\r]|\[\[|\]\]/.test(cand) && this.resolvesTo(cand) === expected) return cand;
      }
    }
    return null;
  }

  /**
   * 글 조각의 위키링크마다 바꿀 대상 자리. 본문의 `[[계획 [초안]]]` 은 링크가 `]` 하나 앞에서 닫혀 적을 수 없다. 출처는 양 끝의 괄호만
   * 떼고 읽으므로(sourceRefs) 적을 수 있다
   */
  wikilinks(text: string, source = false): { from: number; start: number; end: number; text: string }[] {
    if (!text.includes("[[")) return [];
    return wikilinkMatches(text).flatMap((m) => {
      const next = this.wikiTarget(m.target);
      const start = m.start + m.bang.length + 2;
      if (next === null) return [];
      if (!source && (next + m.heading + m.alias).endsWith("]")) {
        this.stuck = true;
        return [];
      }
      return [{ from: m.start, start, end: start + m.target.length, text: next }];
    });
  }

  /** 상대 경로 마크다운 링크: oldPath(문서의 원래 위치) 기준으로 해석해 실제 파일일 때만, newPath 기준으로 다시 쓴다 */
  mdlinks(text: string): { from: number; start: number; end: number; text: string }[] {
    if (!text.includes("](")) return [];
    return mdlinkMatches(text).flatMap((m) => {
      const angle = m.url.startsWith("<") && m.url.endsWith(">");
      const raw = angle ? m.url.slice(1, -1) : m.url;
      if (!raw || raw.startsWith("#") || raw.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return [];
      const pathPart = raw.split("#", 1)[0];
      const next = this.mdPath(pathPart, angle);
      const start = m.end - 1 - m.title.length - m.url.length + (angle ? 1 : 0);
      return next === null ? [] : [{ from: m.start, start, end: start + pathPart.length, text: next }];
    });
  }

  private mdPath(pathPart: string, angle: boolean): string | null {
    const decode = (s: string) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    };
    const decoded = decode(pathPart);
    const r0 = normalizeRel(`${dirname(this.oldPath)}/${decoded}`);
    if (!r0 || !this.p.beforeSet.has(r0)) return null;
    const expected = this.ctx.moves.get(r0) ?? r0;
    if (!this.p.afterSet.has(expected)) return null;
    const dir = dirname(this.newPath);
    if (normalizeRel(`${dir}/${decoded}`) === expected) return null;
    const segs = relativePath(dir, expected).split("/");
    const all = /%[89a-f][0-9a-f]/i.test(pathPart);
    const encoded = segs.map((s) => (s === ".." ? s : encodeSegment(s, angle, all)));
    // 파일 이름이 그대로면 적혀 있던 글자를 그대로 쓴다
    const last = pathPart.split("/").pop()!;
    const asWritten = decode(last) === segs[segs.length - 1] ? [...encoded.slice(0, -1), last].join("/") : null;
    for (const path of [asWritten, encoded.join("/")]) {
      if (path === null) continue;
      const cand = angle && opensTag(pathPart, path) ? `./${path}` : path;
      if (!/^[a-z][a-z0-9+.-]*:/i.test(cand) && normalizeRel(`${dir}/${decode(cand)}`) === expected) return cand;
    }
    this.stuck = true;
    return null;
  }

  /** 출처 값 하나(따옴표를 푼 글): [[…]]가 있으면 위키링크로, 아니면 경로 값으로 */
  sourceValue(v: string): string {
    if (v.includes("[[")) return applyEdits(v, this.wikilinks(v, true));
    if (/^\s*[a-z][a-z0-9+.-]*:\/\//i.test(v)) return v;
    const target = v.split("|", 1)[0].split("#", 1)[0];
    const next = this.wikiTarget(target);
    return next === null ? v : next + v.slice(target.length);
  }
}

const SOURCE_KEYS = ["sources", "source"];
/** 모르는 태그(`!x.md`)를 콘솔에 경고하지 않는다 */
const quiet = { logLevel: "error" } as const;

/** 값을 YAML 로. 원래 적힌 꼴(따옴표)을 지키고, 그대로 적으면 다른 값이 되는 글(`a: {b`, `x # y`)은 큰따옴표로 감싼다 */
function yamlScalar(v: string, type: string | undefined, flow: boolean): string {
  if (type === "QUOTE_SINGLE") return `'${v.replace(/'/g, "''")}'`;
  if (type === "PLAIN") {
    try {
      const read = flow
        ? (parseYaml(`[${v}]`, quiet) as unknown[])
        : [...(parseYaml(`- ${v}`, quiet) as unknown[]), (parseYaml(`k: ${v}`, quiet) as { k: unknown }).k];
      if (read.every((x) => x === v) && read.length === (flow ? 1 : 2)) return v;
    } catch {
      /* 따옴표가 필요하다 */
    }
  }
  return JSON.stringify(v);
}

/**
 * 프런트매터 sources/source 의 편집. 값만 갈아 끼운 뒤 YAML 로 다시 읽어, 고친 값이 기대한 글이고 나머지 속성이 모두 그대로일 때만 준다.
 * YAML 이 깨진 프런트매터는 다시 읽어 견줄 수 없으므로 건드리지 않는다
 */
function sourceEdits(content: string, lines: number, data: Record<string, unknown> | null, rw: Rewriter): LinkEdit[] {
  const renamed = (v: unknown): unknown => {
    if (typeof v === "string") return rw.sourceValue(v);
    if (Array.isArray(v) && v.length === 1 && Array.isArray(v[0]) && v[0].length === 1 && typeof v[0][0] === "string")
      return [[rw.sourceValue(`[[${v[0][0]}]]`).slice(2, -2)]];
    return Array.isArray(v) ? v.map(renamed) : v;
  };
  if (!data || !SOURCE_KEYS.some((k) => data[k] && JSON.stringify(renamed(data[k])) !== JSON.stringify(data[k]))) return [];
  const giveUp = (): LinkEdit[] => {
    rw.stuck = true;
    return [];
  };
  const bom = content.startsWith("\uFEFF") ? 1 : 0;
  const block = frontmatterBlock(content.slice(bom))!;
  const base = bom + content.slice(bom).indexOf("\n") + 1;
  const doc = parseDocument(block.yaml);
  if (doc.errors.length || !isMap(doc.contents)) return giveUp();
  const out: LinkEdit[] = [];
  let line = 1;
  let counted = 0;
  const put = (node: Scalar, value: string, text: string) => {
    const [start, end] = node.range!;
    const old = block.yaml.slice(start, end);
    // 앵커가 붙은 값은 다른 속성이 함께 쓸 수 있다. 여러 줄에 걸친 값은 줄 수가 달라질 수 있다
    if (value === node.value || node.anchor || /[\r\n]/.test(old)) return;
    line += block.yaml.slice(counted, start).split("\n").length - 1;
    counted = start;
    out.push({ start: base + start, end: base + end, from: base + start, text, line, kind: "yaml" });
  };
  const visit = (node: unknown, flow: boolean) => {
    if (isScalar(node) && typeof node.value === "string" && node.range) {
      const v = rw.sourceValue(node.value);
      put(node, v, yamlScalar(v, node.type, flow));
      return;
    }
    // 따옴표 없이 쓴 [[이름]] 은 YAML 로는 목록 속 목록이다
    const inner = isSeq(node) && node.items.length === 1 && isSeq(node.items[0]) && node.items[0].items.length === 1 ? node.items[0].items[0] : null;
    if (!isScalar(inner) || typeof inner.value !== "string" || inner.type !== "PLAIN" || !inner.range) return;
    const v = rw.sourceValue(`[[${inner.value}]]`).slice(2, -2);
    if (yamlScalar(v, "PLAIN", true) === v) put(inner, v, v);
  };
  for (const pair of doc.contents.items) {
    if (!isScalar(pair.key) || !SOURCE_KEYS.includes(String(pair.key.value))) continue;
    const { value } = pair;
    if (isSeq(value) && !(value.flow && value.items.length === 1 && isSeq(value.items[0]))) for (const item of value.items) visit(item, value.flow === true);
    else visit(value, false);
  }
  if (!out.length) return giveUp();
  const read = parseFrontmatter(applyEdits(content.slice(0, bom + block.end), out));
  /** 출처는 원래 값이거나 기대한 값, 나머지는 원래 값 */
  const same = (was: unknown, now: unknown, source: boolean): boolean =>
    Array.isArray(was) && Array.isArray(now) && source && was.length === now.length
      ? was.every((x, i) => same(x, now[i], true)) || JSON.stringify(now) === JSON.stringify(renamed(was))
      : JSON.stringify(now) === JSON.stringify(was) || (source && JSON.stringify(now) === JSON.stringify(renamed(was)));
  const keys = Object.keys(data);
  if (read.error || read.lines !== lines || !read.data || JSON.stringify(Object.keys(read.data)) !== JSON.stringify(keys)) return giveUp();
  if (!keys.every((k) => same(data[k], read.data![k], SOURCE_KEYS.includes(k)))) return giveUp();
  // 앵커·별칭이 붙은 값처럼 옛 이름으로 둔 출처가 있다
  if (SOURCE_KEYS.some((k) => JSON.stringify(read.data![k]) !== JSON.stringify(renamed(data[k])))) rw.stuck = true;
  return out;
}

/** 고쳐야 할 링크의 편집 전부(안전한지는 아직 보지 않았다). 자리 순서. stuck: 적을 길이 없어 편집도 만들지 못한 링크가 있다 */
function findEdits(
  content: string,
  lines: string[],
  oldPath: string,
  newPath: string,
  ctx: LinkRewriteContext,
): { edits: LinkEdit[]; bodyLine: number; stuck: boolean } {
  const rw = new Rewriter(ctx, oldPath, newPath);
  const fm = parseFrontmatter(content);
  const edits = sourceEdits(content, fm.lines, fm.data, rw);
  // 본문: 펜스 코드 블록 밖, 인라인 코드 밖. keyring-widget 펜스는 닫힐 때 state.file 만 본다
  let fence: string | null = null;
  let widget: { start: number; at: number; indent: number } | null = null;
  let at = 0;
  for (let i = 0; i < fm.lines; i++) at += lines[i].length + 1;
  for (let i = fm.lines; i < lines.length; at += lines[i].length + 1, i++) {
    const line = lines[i];
    const f = FENCE_RE.exec(line);
    if (f) {
      if (fence === null) {
        fence = f[1][0].repeat(f[1].length);
        const info = line.slice(f[0].length).trim().split(/\s+/)[0];
        widget = info === KEYRING_WIDGET_LANG ? { start: i + 1, at: at + line.length + 1, indent: f[0].length - f[1].length } : null;
      } else if (f[1].startsWith(fence)) {
        if (widget) for (const e of widgetEdits(lines, widget, i, ctx)) edits.push(e);
        fence = null;
        widget = null;
      }
      continue;
    }
    if (fence !== null || (!line.includes("[[") && !line.includes("]("))) continue;
    for (const part of codeParts(line)) {
      if (part.code) continue;
      const base = at + part.at;
      const found = [
        ...rw.wikilinks(part.text).map((e) => ({ ...e, kind: "wiki" as const })),
        ...rw.mdlinks(part.text).map((e) => ({ ...e, kind: "md" as const })),
      ].sort((a, b) => a.start - b.start);
      let end = -1;
      for (const e of found) {
        if (e.start < end) continue;
        end = e.end;
        edits.push({ ...e, from: base + e.from, start: base + e.start, end: base + e.end, line: i });
      }
    }
  }
  return { edits, bodyLine: fm.lines, stuck: rw.stuck };
}

/**
 * 문서 하나의 링크를 고친다. oldPath는 이동 전 위치(이동하지 않은 문서는 newPath와 같다).
 * 고칠 링크가 없으면 null. 고칠 것을 모두 두었으면 count 가 0 이고 글은 그대로다. locked: 이 노트가 잠겼다(상위가 잠근 것 포함)
 */
export function rewriteLinks(content: string, oldPath: string, newPath: string, ctx: LinkRewriteContext, locked = false): LinkRewriteResult | null {
  // 빠른 거르기: 이동한 이름이 본문에 없고 자기 위치도 그대로면 건너뛴다
  if (oldPath === newPath && !mayLink(content, prepared(ctx).names)) return null;
  const lines = content.split("\n");
  const { edits, bodyLine, stuck } = findEdits(content, lines, oldPath, newPath, ctx);
  if (!edits.length) return stuck ? { content, count: 0, left: true } : null;
  const allowed = locked ? edits.filter((e) => lockSafe(content, e)) : edits;
  const safe = verified(content, lines, bodyLine, contextual(content, bodyLine, allowed));
  return { content: applyEdits(content, safe), count: countLinks(safe), left: stuck || safe.length < edits.length };
}

/** 위젯 블록은 여러 줄을 고쳐도 하나로 센다 */
const countLinks = (edits: LinkEdit[]) => new Set(edits.map((e) => (e.kind === "widget" ? `w${e.from}` : e.start))).size;

/**
 * lines[w.start, end) 가 keyring-widget 펜스 본문(글 전체의 w.at 부터). state.file 이 이동 전에 있던 파일이고 기대 대상이 다르며 이동
 * 후에 있으면 그 문자열만 고친다(rewriteWidgetFileRefs — 본문을 다시 직렬화하지 않는다). 경로는 볼트 기준이라 문서 위치와 무관하다.
 * 여는 펜스의 들여쓰기만큼 줄 앞 공백을 걷고 읽는다. 고친 블록은 그 문자열 말고는 같은 값이어야 한다
 */
function widgetEdits(lines: string[], w: { start: number; at: number; indent: number }, end: number, ctx: LinkRewriteContext): LinkEdit[] {
  const strip = new RegExp(`^ {0,${w.indent}}`);
  const raw = lines.slice(w.start, end);
  const body = raw.map((l) => l.replace(strip, ""));
  const text = body.join("\n");
  const parsed = parseWidgetBlock(text);
  if (!parsed.ok) return [];
  const { beforeSet, afterSet } = prepared(ctx);
  const r0 = widgetDataPath(parsed.block.state);
  if (r0 === null || !beforeSet.has(r0)) return [];
  const expected = ctx.moves.get(r0) ?? r0;
  if (expected === r0 || !afterSet.has(expected)) return [];
  const next = rewriteWidgetFileRefs(text, r0, expected);
  if (!next) return [];
  const value = (s: string, swap: boolean) => JSON.stringify(JSON.parse(s, (k, v: unknown) => (swap && k === "file" && v === r0 ? expected : v)));
  if (value(text, true) !== value(next.body, false)) return [];
  const out: LinkEdit[] = [];
  let at = w.at;
  next.body.split("\n").forEach((now, k) => {
    const was = body[k];
    if (now !== was) {
      let a = 0;
      while (a < was.length && a < now.length && was[a] === now[a]) a++;
      let z = 0;
      while (z < was.length - a && z < now.length - a && was[was.length - 1 - z] === now[now.length - 1 - z]) z++;
      const start = at + raw[k].length - was.length + a;
      out.push({ start, end: at + raw[k].length - z, from: w.at, text: now.slice(a, now.length - z), line: w.start + k, kind: "widget" });
    }
    at += raw[k].length + 1;
  });
  return out;
}

/**
 * 연쇄 이동을 합친다: [[A,B],[B,C]] → A→C. 이미 이동한 경로를 다시 옮기면 원래 경로 기준으로 고친다.
 */
export function chainMoves(moves: [string, string][]): Map<string, string> {
  const out = new Map<string, string>();
  for (const [from, to] of moves) {
    const origin = [...out.entries()].find(([, cur]) => cur === from)?.[0];
    if (origin !== undefined) out.set(origin, to);
    else out.set(from, to);
  }
  for (const [k, v] of out) if (k === v) out.delete(k);
  return out;
}

/**
 * target(첨부 등 아무 파일)을 가리키는 문서들: 본문 위키링크·임베드, 상대 경로 마크다운 링크·이미지, 프런트매터 출처.
 * 백링크 색인은 마크다운만 해석하고 마크다운 링크를 담지 않으므로, 이동할 때 링크를 고치는 규칙(rewriteLinks)에
 * target 을 가짜 자리로 옮겨 보아 고칠 링크가 있는 문서를 센다 — 해석 규칙이 이동과 늘 같다. 안전하게 고칠 수 있는지는 보지 않는다.
 * paths: 해석에 쓸 파일 전체(첨부 포함)
 */
export function linkingDocs(
  docs: Iterable<{ path: string; content: string }>,
  target: string,
  paths: string[],
  daily?: DailyLookup | null,
): { path: string; count: number }[] {
  // 이름에 특수 글자가 있어도 셀 수 있게 target 의 이름을 쓰지 않는다
  let probe = "keyring-probe/x.keyring-probe";
  while (paths.includes(probe)) probe = `x${probe}`;
  const ctx: LinkRewriteContext = {
    moves: new Map([[target, probe]]),
    before: paths,
    after: [...paths.filter((p) => p !== target), probe],
    fullPaths: true,
    daily,
  };
  const out: { path: string; count: number }[] = [];
  for (const d of docs) {
    if (d.path === target || !mayLink(d.content, prepared(ctx).names)) continue;
    const { edits } = findEdits(d.content, d.content.split("\n"), d.path, d.path, ctx);
    if (edits.length) out.push({ path: d.path, count: countLinks(edits) });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

import { widgetFileRefs } from "./keyringWidget.js";
import { wikilinkMatches } from "./linkScan.js";
import { LinkIndex, parseFrontmatter, sourceRefs, stripComments } from "./markdown.js";
import { isMarkdown, normalizeVaultPath } from "./paths.js";
import { pdfCompanionPath } from "./pdfnotes.js";
import { trashKey } from "./trash.js";
import type { WikiTopics } from "./analysis.js";

/**
 * 안 쓰는 첨부의 판정(서버와 기기 볼트가 함께 쓴다). 가장 나쁜 실패는 쓰는 파일을 안 쓰는 것으로 보이는 것이라, 링크를 풀지 않고
 * 「파일 이름이 글 어디에든 나오는가」로 본다. 링크 해석(LinkIndex)이 첨부로 푸는 링크에는 늘 그 첨부의 이름이 들어 있으므로
 * 이 판정은 링크 해석이 찾는 것을 모두 품고, 코드 블록·주석·HTML·설정값처럼 링크로 치지 않는 자리도 품는다
 * (`packages/core/test/unusedAttachments.test.ts` 가 linkingDocs 와 견준다).
 */

/** 최근에 더하거나 바꾼 첨부를 빼는 시간: 다른 기기의 저장하지 않은 글이 쓰고 있을 수 있다 */
export const UNUSED_MIN_AGE_MS = 24 * 60 * 60 * 1000;

export interface AttachmentStat {
  path: string;
  size: number;
  /** 더하거나 바꾼 시각(ms). 모르면 음수 */
  mtime: number;
}

export interface UnusedAttachment extends AttachmentStat {
  /** 지운 뒤 휴지통에서 되살릴 수 있는지(지금 내용이 이력에 있는지) */
  restorable: boolean;
}

export interface UnusedReport {
  checkedAt: string;
  folder: string | null;
  /** 큰 것부터 */
  items: UnusedAttachment[];
  /** 읽지 못한 파일. 하나라도 있으면 무엇을 쓰는지 알 수 없으므로 items 는 비어 있다 */
  unreadable: string[];
}

export interface UnusedDeleteResult {
  deleted: string[];
  /** 그사이 쓰이게 됐거나 바뀌어 남긴 것 */
  kept: string[];
}

/** 다른 파일을 가리킬 수 있는 글 형식의 첨부(그림판 데이터, 캔버스, 저장한 웹페이지, SVG 등) */
export function isTextAttachment(path: string): boolean {
  return /\.(json|jsonl|canvas|base|html?|xhtml|mhtml|svg|xml|css|js|mjs|ts|txt|text|csv|tsv|ya?ml|toml|ini|tex|bib|ipynb|opml|org|rst|adoc|markdown|mdx|mdown|log|rtf|srt|vtt)$/i.test(
    path,
  );
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** 이스케이프(마크다운·JSON·YAML의 `\`), HTML 엔티티, 퍼센트 인코딩을 푼 글. 풀 것이 없으면 그대로 */
function unescaped(s: string): string {
  if (s.includes("\\"))
    s = s.replace(
      /\\(?:u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|([nrt])|([!-/:-@[-`{-~]))/g,
      (_, u: string | undefined, x: string | undefined, space: string | undefined, punct: string | undefined) =>
        u || x ? String.fromCharCode(parseInt((u ?? x)!, 16)) : space ? " " : punct!,
    );
  if (s.includes("&"))
    s = s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos|nbsp));/gi, (all, hex: string, dec: string, name: string) => {
      if (name) return ENTITIES[name.toLowerCase()];
      const code = parseInt(hex ?? dec, hex ? 16 : 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    });
  if (s.includes("%"))
    s = s.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
  return s;
}

/** 견줄 글: 대소문자·NFC/NFD(trashKey)와 공백의 종류·개수를 가리지 않는다(macOS 화면 캡처 이름의 U+202F, YAML 줄 접기) */
const fold = (s: string) => trashKey(s).replace(/\s{2,}|[^\S ]/g, " ");

const baseOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const folderOf = (p: string) => baseOf(p.slice(0, Math.max(p.lastIndexOf("/"), 0)));

const LETTER_RE = /[\p{L}\p{N}]/u;
const isWord = (c: number) => (c < 128 ? (c >= 48 && c <= 57) || (c >= 97 && c <= 122) || (c >= 65 && c <= 90) : LETTER_RE.test(String.fromCharCode(c)));

interface Candidate {
  path: string;
  /** 바로 위 폴더 이름(접은 것). 볼트 맨 위면 빈 글 */
  folder: string;
}
interface Node {
  next: Map<number, Node>;
  /** 이 이름의 첨부들 */
  hits?: Candidate[];
}

/** 글들을 훑어 어느 첨부가 쓰이는지 모은다. 글마다 이름 수와 상관없이 한 번만 훑는다(이름을 트라이에 둔다) */
export class AttachmentUse {
  private readonly root: Node = { next: new Map() };
  /** 이름의 첫 글자(UTF-16 단위) — 글의 대부분을 여기서 거른다 */
  private readonly first = new Uint8Array(0x10000);
  /** 확장자를 뺀 이름 → 첨부. 그 이름의 노트나 파일이 없을 때만 본다(`[[그림]]`) */
  private readonly stems = new Map<string, string[]>();
  private readonly names = new Set<string>();
  private readonly used = new Set<string>();

  /** files: 볼트의 모든 파일. 첨부만 판정하고 노트는 이름을 가리는 데 쓴다 */
  constructor(files: Iterable<string>) {
    const all = [...files];
    const notes = new Set(all.filter(isMarkdown).map(trashKey));
    for (const path of all) {
      const name = fold(baseOf(path));
      this.names.add(name);
      if (isMarkdown(path)) continue;
      let node = this.root;
      for (let i = 0; i < name.length; i++) {
        const c = name.charCodeAt(i);
        let next = node.next.get(c);
        if (!next) node.next.set(c, (next = { next: new Map() }));
        node = next;
      }
      (node.hits ??= []).push({ path, folder: fold(folderOf(path)) });
      this.first[name.charCodeAt(0)] = 1;
      const dot = name.lastIndexOf(".");
      if (dot > 0) this.stems.set(name.slice(0, dot), [...(this.stems.get(name.slice(0, dot)) ?? []), path]);
      // PDF 의 짝 노트는 본문에 PDF 이름이 없어도 그 PDF 의 주석이 쌓이는 자리다
      if (/\.pdf$/i.test(path) && notes.has(trashKey(pdfCompanionPath(path)))) this.used.add(path);
    }
  }

  has(path: string): boolean {
    return this.used.has(path);
  }

  /** 휴지통에 있는 노트: 짝 노트였으면 그 PDF 도 쓰는 것이다 */
  addNotePath(note: string) {
    const key = trashKey(note);
    const stem = fold(baseOf(note)).replace(/\.md$/, "");
    for (const p of this.stems.get(stem) ?? []) if (/\.pdf$/i.test(p) && trashKey(pdfCompanionPath(p)) === key) this.used.add(p);
  }

  /** 글 하나. self: 이 글을 담은 파일 — 자기 이름을 적은 것은 쓰는 것이 아니다 */
  add(text: string, self?: string) {
    this.scan(fold(text), self);
    const plain = unescaped(text);
    if (plain !== text) this.scan(fold(plain), self);
    for (const m of wikilinkMatches(text)) {
      const target = fold(baseOf(m.target.replace(/\\$/, "").trim()));
      if (!target || this.names.has(target) || this.names.has(`${target}.md`)) continue;
      for (const p of this.stems.get(target) ?? []) if (p !== self) this.used.add(p);
    }
  }

  /** 바이트로 읽은 파일: UTF-8 이 아니면 흔한 인코딩마다 풀어 모두 본다 */
  addBytes(data: Uint8Array, self?: string) {
    for (const text of decodings(data)) this.add(text, self);
  }

  private scan(s: string, self?: string) {
    for (let i = 0; i < s.length; i++) {
      if (this.first[s.charCodeAt(i)] === 0) continue;
      // 글자·숫자 바로 뒤에서 시작하면 더 긴 다른 이름의 일부다(`a1.png` 안의 `1.png`)
      if (i > 0 && isWord(s.charCodeAt(i - 1))) continue;
      let node: Node | undefined = this.root;
      for (let k = i; k < s.length && (node = node.next.get(s.charCodeAt(k))); k++) if (node.hits) this.mark(node.hits, s, i, self);
    }
  }

  /** 앞에 적힌 폴더와 같은 폴더의 것만, 그런 것이 없으면(이름만 적었거나 `../`) 같은 이름 모두 */
  private mark(hits: Candidate[], s: string, at: number, self?: string) {
    const near =
      hits.length > 1
        ? hits.filter((h) => h.folder && at > h.folder.length && s.startsWith(h.folder, at - h.folder.length - 1) && /[\\/]/.test(s[at - 1] ?? ""))
        : hits;
    for (const h of near.length ? near : hits) if (h.path !== self) this.used.add(h.path);
  }
}

function decodings(data: Uint8Array): string[] {
  const read = (label: string, fatal = false) => {
    try {
      return new TextDecoder(label, { fatal }).decode(data);
    } catch {
      return null;
    }
  };
  const utf8 = read("utf-8", true);
  if (utf8 !== null && !utf8.includes("\0")) return [utf8];
  return ["utf-8", "utf-16le", "utf-16be", "euc-kr", "shift_jis", "gb18030", "big5", "windows-1252"].flatMap((l) => read(l) ?? []);
}

/** 위키 토픽의 원본 폴더(raw/) 아래인지 */
function isRaw(path: string, wiki?: WikiTopics): boolean {
  const t = wiki?.topicOf(path);
  return !!t && path.startsWith(`${t}/raw/`);
}

/** 정리 대상이 될 수 있는 첨부인지(쓰이는지는 보지 않는다): 범위 안, 위키 원본이 아님, 최근 것이 아님 */
export function isCleanupCandidate(f: AttachmentStat, opts: { folder: string; now: number; wiki?: WikiTopics }): boolean {
  if (isMarkdown(f.path) || isRaw(f.path, opts.wiki)) return false;
  if (opts.folder && !f.path.startsWith(opts.folder + "/")) return false;
  // 시각을 모르거나 앞선 시각(시계가 어긋남)이면 최근 것으로 본다
  if (!(f.mtime >= 0) || opts.now - f.mtime < UNUSED_MIN_AGE_MS) return false;
  try {
    // 볼트 경로로 쓸 수 없는 이름은 지울 수 없다
    return normalizeVaultPath(f.path) === f.path;
  } catch {
    return false;
  }
}

/** 큰 것부터, 같으면 경로 순 */
export function sortUnused(items: UnusedAttachment[]): UnusedAttachment[] {
  return items.sort((a, b) => b.size - a.size || (a.path < b.path ? -1 : 1));
}

/** 프런트매터의 글 값 전부(목록·하위 값 포함) */
function* strings(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (v && typeof v === "object") for (const x of Object.values(v)) yield* strings(x);
}

/**
 * 노트 하나의 원문이 가리키는 첨부의 볼트 경로(경로 순, 중복 없음). 정리 판정(AttachmentUse)과 달리 링크를 실제로 풀어, 이름만 스친
 * 파일은 넣지 않는다 — 노트와 함께 내보낼 파일을 고르는 데 쓴다. 위키링크·임베드, 마크다운 링크·이미지(참조 정의 포함),
 * HTML 의 src·href, 프런트매터 값, keyring-widget 의 데이터 파일을 본다. 코드와 `%%` 주석 안은 보지 않는다.
 * files: 볼트의 모든 파일. 여러 노트를 볼 때는 LinkIndex 를 한 번 만들어 넘긴다
 */
export function attachmentsOf(note: { path: string; content: string }, files: string[] | LinkIndex): string[] {
  const index = files instanceof LinkIndex ? files : new LinkIndex(files);
  const out = new Set<string>();
  const take = (p: string | null) => {
    if (p && !isMarkdown(p)) out.add(p);
  };
  const named = (target: string) => take(index.resolve(target, { from: note.path }));
  const dir = note.path.split("/").slice(0, -1);
  const relative = (url: string) => {
    const raw = unescaped(url.replace(/^<|>$/g, "").split(/[?#]/)[0]);
    if (!raw || /^[a-z][a-z0-9+.-]*:|^\/\//i.test(url.replace(/^</, ""))) return;
    const segs = raw.startsWith("/") ? [] : [...dir];
    for (const seg of raw.split("/")) {
      if (seg === "..") segs.pop();
      else if (seg && seg !== ".") segs.push(seg);
    }
    named(segs.join("/"));
  };

  const fm = parseFrontmatter(note.content);
  for (const r of sourceRefs(fm.data)) named(r.target);
  for (const v of strings(fm.data)) {
    const links = wikilinkMatches(v);
    if (links.length) for (const m of links) named(m.target);
    else if (v.length < 1024 && /\.[^./\s]+$/.test(v.split("#")[0].trim())) {
      relative(v.trim());
      if (!/^[a-z][a-z0-9+.-]*:/i.test(v.trim())) named(v.split("#")[0]);
    }
  }
  for (const p of widgetFileRefs(note.content)) take(index.get(p));

  let fence: string | null = null;
  const lines = stripComments(note.content).split("\n").slice(fm.lines);
  const body = lines
    .map((line) => {
      const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (f && fence === null) fence = f[1];
      else if (f && f[1].startsWith(fence!)) fence = null;
      return f || fence !== null ? "" : line.replace(/(`+)[^`]*\1/g, "");
    })
    .join("\n");
  for (const m of wikilinkMatches(body)) named(m.target.replace(/\\$/, ""));
  // mdlinkMatches 는 주소 안의 괄호(`a(1).png`)에서 끊긴다. 미리보기처럼 한 겹 괄호와 이스케이프를 받는다
  for (const m of body.matchAll(/\]\([ \t]*(<[^>\n]*>|(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))+)/g)) relative(m[1]);
  for (const m of body.matchAll(/^ {0,3}\[[^\]\n]+\]:[ \t]*(<[^>\n]+>|\S+)/gm)) relative(m[1]);
  for (const m of body.matchAll(/\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) relative(m[1] ?? m[2] ?? m[3]);
  return [...out].sort();
}

/** 화면에 보인 것과 같은 파일인지(그사이 바뀌지 않았는지) */
export function sameAttachment(a: AttachmentStat, b: AttachmentStat): boolean {
  return a.path === b.path && a.size === b.size && a.mtime === b.mtime;
}

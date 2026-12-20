import { decodeHTMLStrict } from "entities";
import { frontmatterBlock, parseFrontmatter } from "./markdown.js";
import { isMarkdown, normalizeVaultPath } from "./paths.js";
import { pdfCompanionPath } from "./pdfnotes.js";
import { trashKey } from "./trash.js";
import type { WikiTopics } from "./analysis.js";

/**
 * 안 쓰는 첨부의 판정(서버와 기기 볼트가 함께 쓴다). 가장 나쁜 실패는 쓰는 파일을 안 쓰는 것으로 보이는 것이라, 링크를 풀지 않고
 * 「파일 이름이 글 어디에든 나오는가」로 본다. 링크 해석(LinkIndex)이 첨부로 푸는 링크에는 늘 그 첨부의 이름이 들어 있으므로
 * 이 판정은 링크 해석이 찾는 것을 모두 품고, 코드 블록·주석·HTML·설정값처럼 링크로 치지 않는 자리도 품는다
 * (`packages/core/test/unusedAttachments.test.ts` 가 linkingDocs 와 견준다). 프런트매터만은 YAML 을 풀어야 이름이 되는 꼴이 있어
 * 푼 값도 본다.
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
  unreadable: UnreadableFile[];
}

export interface UnreadableFile {
  path: string;
  /** permission: 읽을 권한이 없음, trash: 휴지통에 있는 파일의 내용을 저장소에서 받지 못함, failed: 그 밖 */
  reason: "permission" | "trash" | "failed";
  /** 시스템 오류 이름(EIO 등). 알 때만 */
  code?: string;
}

export interface UnusedDeleteResult {
  deleted: string[];
  /** 그사이 쓰이게 됐거나 바뀌었거나 잠겨서 남긴 것 */
  kept: string[];
}

const TEXT_EXTENSIONS = new Set(
  [
    "json jsonl ndjson json5 jsonc geojson ipynb yaml yml toml ini conf cfg properties env xml xsl xslt xsd rss atom plist",
    "txt text log csv tsv rtf srt vtt ass lrc org rst adoc asciidoc textile markdown mdx mdown mkd rmd qmd tex ltx sty cls bib typ",
    "html htm xhtml shtml mhtml mht svg css scss sass less styl js mjs cjs jsx ts mts cts tsx vue svelte astro php py rb sh bat ps1 sql",
    "canvas base excalidraw drawio dio puml plantuml mmd dot gv opml ncx opf smil enex eml ics vcf url webloc desktop",
    "gltf obj mtl dae x3d wrl usda urdf tmx fodt fods fodp fodg m3u m3u8 pls cue xspf mpd kml gpx",
  ].flatMap((line) => line.split(" ")),
);

/** 다른 파일을 가리킬 수 있는 글 형식의 첨부(그림판 데이터, 캔버스, 저장한 웹페이지, SVG, 3D 모형, 재생 목록 등) */
export function isTextAttachment(path: string): boolean {
  return TEXT_EXTENSIONS.has(path.slice(path.lastIndexOf(".") + 1).toLowerCase());
}

const codePoint = (n: number, all: string) => (n <= 0x10ffff ? String.fromCodePoint(n) : all);

/** 주소에서 뜻이 있는 글자의 인코딩(decodeURI 가 풀지 않는 것) */
const RESERVED = /%(?:2[346bcf]|3[abdf]|40)/i;

/** HTML 엔티티(markdown-it 과 같은 표, 닫는 `;` 이 있는 것만)와 퍼센트 인코딩을 푼다. literal: RESERVED 는 글자 그대로 둔다 */
function decoded(s: string, literal = false): string {
  if (s.includes("&"))
    s = s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|[a-z][a-z0-9]{1,31});/gi, (all, hex?: string, dec?: string) =>
      hex || dec ? codePoint(parseInt((hex ?? dec)!, hex ? 16 : 10), all) : decodeHTMLStrict(all),
    );
  if (s.includes("%"))
    // 글자 하나씩 푼다 — 이어진 것을 통째로 풀면 조각 경계에서 잘린 글자나 UTF-8 이 아닌 바이트 하나 때문에 나머지도 못 푼다
    s = s.replace(/%[0-7][0-9a-f]|%[cd][0-9a-f]%[89ab][0-9a-f]|%e[0-9a-f](?:%[89ab][0-9a-f]){2}|%f[0-7](?:%[89ab][0-9a-f]){3}/gi, (all) => {
      try {
        return literal && RESERVED.test(all) ? all : decodeURIComponent(all);
      } catch {
        return all;
      }
    });
  return s;
}

/** 마크다운·JSON 의 `\` 이스케이프까지 푼 글. 풀 것이 없으면 그대로 */
function unescaped(s: string, literal = false): string {
  if (s.includes("\\"))
    s = s.replace(
      /\\(?:u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|([nrt])|([!-/:-@[-`{-~]))/g,
      (_, u: string | undefined, x: string | undefined, space: string | undefined, punct: string | undefined) =>
        u || x ? String.fromCharCode(parseInt((u ?? x)!, 16)) : space ? " " : punct!,
    );
  return decoded(s, literal);
}

/** YAML 따옴표 안의 `''` 와 `\` 이스케이프(줄 잇기 포함)까지 푼 글. 마크다운과 뜻이 다른 것(`\_` 는 공백)이 있어 따로 푼다 */
function yamlUnescaped(s: string): string {
  if (s.includes("\\") || s.includes("''"))
    s = s.replace(
      /''|\\(?:U([0-9a-fA-F]{8})|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r?\n)|([abtnvfreNLP_ 0])|(["/\\]))/g,
      (all, u8?: string, u4?: string, x?: string, join?: string, space?: string, same?: string) => {
        if (all === "''") return "'";
        if (u8) return codePoint(parseInt(u8, 16), all);
        if (u4 || x) return String.fromCharCode(parseInt((u4 ?? x)!, 16));
        return join ? "" : space ? " " : same!;
      },
    );
  return decoded(s);
}

/** 값의 글자열 전부(키·목록·하위 값 포함) */
function* strings(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (Array.isArray(v)) for (const x of v) yield* strings(x);
  else if (v && typeof v === "object")
    for (const [k, x] of Object.entries(v)) {
      yield k;
      yield* strings(x);
    }
}

/** 이어진 공백을 한 글자로(줄바꿈이 들었으면 줄바꿈). 공백이 아무리 길어도 조각의 겹침 안에 이름이 들게 한다 */
const squeeze = (s: string) => s.replace(/\s{2,}/g, (run) => (run.includes("\n") ? "\n" : " "));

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

/** 한 번에 풀어 훑는 바이트. 이만큼마다 쉰다 */
const PIECE = 64 * 1024;
/** 접은 이름의 한 글자가 원문에서 차지할 수 있는 가장 긴 길이: 자모로 나뉜 글자(4) × 글자마다 `\U0001F600`·`&#x00301;` 꼴(10) */
const SPREAD = 40;
/** 조각의 앞머리에서 믿지 않는 글자 수(접은 글): 잘린 이름과 이스케이프·엔티티(33자까지)의 남은 토막 */
const LEAD = 64;
/** 조각의 꼬리에서 믿지 않는 글자 수: 다음 조각에 오는 결합 문자가 이름의 끝 글자를 바꿀 수 있다 */
const TAIL = 12;
/** 프런트매터를 YAML 로 푸는 한도(글자). 넘으면 이스케이프만 풀어 본다 */
const HEAD_LIMIT = 1024 * 1024;
/** UTF-8 이 아닌 파일을 풀어 보는 인코딩. utf-8 은 깨진 바이트만 섞인 파일을 위한 것이다 */
const FALLBACKS = ["utf-8", "utf-16le", "utf-16be", "euc-kr", "shift_jis", "gb18030", "big5", "windows-1252"];

/** 글들을 훑어 어느 첨부가 쓰이는지 모은다. 글마다 이름 수와 상관없이 한 번만 훑는다(이름을 트라이에 둔다) */
export class AttachmentUse {
  private readonly root: Node = { next: new Map() };
  /** 이름의 첫 글자(UTF-16 단위) — 글의 대부분을 여기서 거른다 */
  private readonly first = new Uint8Array(0x10000);
  /** 확장자를 뺀 이름 → 첨부. 그 이름의 노트나 파일이 없을 때만 본다(`[[그림]]`) */
  private readonly stems = new Map<string, string[]>();
  private readonly names = new Set<string>();
  private readonly used = new Set<string>();
  /** 조각의 앞에서 새로 찾은 것으로 치지 않을 글자 수(접은 글) — 앞 조각이 이미 본 자리다 */
  private lead = LEAD;
  /** 조각끼리 겹치는 원문 글자 수. 폴더와 이름이 가장 길게 늘어난 꼴도 어느 한 조각에는 통째로 든다 */
  private overlap = 0;

  /** files: 볼트의 모든 파일. 첨부만 판정하고 노트는 이름을 가리는 데 쓴다 */
  constructor(files: Iterable<string>) {
    const all = [...files];
    const notes = new Set(all.filter(isMarkdown).map(trashKey));
    let longName = 0;
    let longFolder = 0;
    let longPath = 0;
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
      const folder = fold(folderOf(path));
      (node.hits ??= []).push({ path, folder });
      longName = Math.max(longName, name.length);
      longFolder = Math.max(longFolder, folder.length);
      longPath = Math.max(longPath, path.length);
      this.first[name.charCodeAt(0)] = 1;
      const dot = name.lastIndexOf(".");
      if (dot > 0) this.stems.set(name.slice(0, dot), [...(this.stems.get(name.slice(0, dot)) ?? []), path]);
      // PDF 의 짝 노트는 본문에 PDF 이름이 없어도 그 PDF 의 주석이 쌓이는 자리다
      if (/\.pdf$/i.test(path) && notes.has(trashKey(pdfCompanionPath(path)))) this.used.add(path);
    }
    this.lead = LEAD + longFolder + 1;
    this.overlap = SPREAD * (this.lead + longName + TAIL + 2) + longPath;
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
    this.reader(self)(text, true);
  }

  /**
   * 파일 하나를 조각으로 읽어 훑는다(메모리는 파일 크기와 상관없다). UTF-8 이 아니면 처음부터 다시 읽어 흔한 인코딩마다 푼다.
   * open: 바이트를 처음부터 주는 함수(두 번 부를 수 있다. 준 조각은 다음 조각을 달라고 할 때까지만 쓴다).
   * pause: 조각마다 부르는 쉼. 읽거나 풀지 못하면 던진다
   */
  async addStream(open: () => Iterable<Uint8Array> | AsyncIterable<Uint8Array>, self: string | undefined, pause: () => Promise<void>): Promise<void> {
    if (!(await this.readAs(["utf-8"], true, open, self, pause))) await this.readAs(FALLBACKS, false, open, self, pause);
  }

  /** strict: 글이 그 인코딩이 아니면(깨진 바이트, NUL) false */
  private async readAs(
    labels: string[],
    strict: boolean,
    open: () => Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
    self: string | undefined,
    pause: () => Promise<void>,
  ): Promise<boolean> {
    const readers = labels.map((label) => ({ decoder: new TextDecoder(label, { fatal: strict }), push: this.reader(self) }));
    const feed = async (piece?: Uint8Array): Promise<boolean> => {
      for (const { decoder, push } of readers) {
        let text: string;
        try {
          text = decoder.decode(piece, { stream: piece !== undefined });
        } catch (e) {
          if (strict) return false;
          throw e;
        }
        if (strict && text.includes("\0")) return false;
        push(text, piece === undefined);
        await pause();
      }
      return true;
    };
    for await (const chunk of open()) for (let i = 0; i < chunk.length; i += PIECE) if (!(await feed(chunk.subarray(i, i + PIECE)))) return false;
    return feed();
  }

  /** 이어지는 글 조각을 받는 함수. 조각이 어디서 잘려도 통째로 본 것과 같게, 앞 조각의 꼬리를 겹쳐 훑는다 */
  private reader(self?: string): (text: string, last: boolean) => void {
    const note = self === undefined || isMarkdown(self);
    const yaml = note || /\.ya?ml$/i.test(self!);
    let rest = "";
    let lead = 0;
    let head: string | null = note ? "" : null;
    return (text, last) => {
      if (head !== null) head = this.frontmatter(head + text, last, self);
      rest = squeeze(rest + text);
      if (!last && rest.length < this.overlap * 2) return;
      this.window(rest, lead, last, yaml, self);
      lead = this.lead;
      rest = last ? "" : rest.slice(-this.overlap);
    };
  }

  /** 노트의 앞머리를 모아 프런트매터가 닫히면 YAML 로 푼 값을 본다. 더 모아야 하면 모은 글, 끝났으면 null */
  private frontmatter(head: string, last: boolean, self?: string): string | null {
    const text = head.replace(/^\uFEFF/, "");
    if (!last && text.length < 5) return head;
    if (!/^---\r?\n/.test(text)) return null;
    const block = frontmatterBlock(last ? text : text.slice(0, text.lastIndexOf("\n") + 1));
    if (!block) return last || text.length > HEAD_LIMIT ? null : head;
    // 따옴표 이스케이프가 없으면 푼 값의 글자는 원문에 그대로 있다
    if (block.yaml.includes("\\") || block.yaml.includes("''")) {
      const values = [...strings(parseFrontmatter(text.slice(0, block.end)).data)].join("\0");
      if (values) this.window(squeeze(values), 0, true, false, self);
    }
    return null;
  }

  /** 글 한 조각. lead: 앞에서 건너뛸 글자 수, last: 뒤에 글이 더 없는지 */
  private window(text: string, lead: number, last: boolean, yaml: boolean, self?: string) {
    const plain = unescaped(text);
    // 이름에 `%23` 이 글자 그대로 든 이미지도 미리보기에서 열린다(web/src/safeDecode.ts 의 decodedPaths)
    const seen = new Set([text, plain, ...(RESERVED.test(text) ? [unescaped(text, true)] : []), ...(yaml ? [yamlUnescaped(text)] : [])]);
    for (const s of seen) {
      const folded = fold(s);
      this.scan(folded, lead, last ? folded.length : folded.length - TAIL, self);
      this.scanStems(s, self);
    }
  }

  /** 이름이 [from, to) 안에 통째로 드는 자리를 찾는다 */
  private scan(s: string, from: number, to: number, self?: string) {
    for (let i = from; i < to; i++) {
      if (this.first[s.charCodeAt(i)] === 0) continue;
      // 글자·숫자 바로 뒤에서 시작하면 더 긴 다른 이름의 일부다(`a1.png` 안의 `1.png`)
      if (i > 0 && isWord(s.charCodeAt(i - 1))) continue;
      let node: Node | undefined = this.root;
      for (let k = i; k < to && (node = node.next.get(s.charCodeAt(k))); k++) if (node.hits) this.mark(node.hits, s, i, self);
    }
  }

  /** 확장자를 뺀 위키링크(`[[그림]]`). 별칭·제목이 시작되면 닫히지 않았어도 링크로 본다 — 닫는 괄호가 다음 조각에 있을 수 있다 */
  private scanStems(s: string, self?: string) {
    const stop = /[\]|#\n]/g;
    for (let p = s.indexOf("[["); p >= 0; p = s.indexOf("[[", stop.lastIndex)) {
      stop.lastIndex = p + 2;
      const end = stop.exec(s);
      if (!end) return;
      if (end[0] === "\n" || (end[0] === "]" && s[end.index + 1] !== "]")) continue;
      const target = fold(
        baseOf(
          s
            .slice(p + 2, end.index)
            .replace(/\\$/, "")
            .trim(),
        ),
      );
      if (!target || this.names.has(target) || this.names.has(`${target}.md`)) continue;
      for (const path of this.stems.get(target) ?? []) if (path !== self) this.used.add(path);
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

/** 화면에 보인 것과 같은 파일인지(그사이 바뀌지 않았는지) */
export function sameAttachment(a: AttachmentStat, b: AttachmentStat): boolean {
  return a.path === b.path && a.size === b.size && a.mtime === b.mtime;
}

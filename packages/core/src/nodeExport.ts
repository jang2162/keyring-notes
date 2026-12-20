import { looseUrls, previewWikilinks, wikilinkMatches } from "./linkScan.js";
import { LinkIndex, parseFrontmatter, sourceTargets } from "./markdown.js";
import { nodeFiles } from "./nodes.js";
import { isMarkdown, normalizeVaultPath } from "./paths.js";
import { isVaultSettingsPath } from "./settings.js";

/** 노드를 ZIP 으로 내보낼 때 담을 파일 고르기(서버와 기기 볼트가 함께 쓴다) */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** HTML 엔티티를 푼다. 엔티티의 `#` 이 주소의 꼬리로 읽히지 않게 꼬리를 떼기 전에 부른다 */
function decodeEntities(s: string): string {
  return s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos|nbsp));/gi, (all, hex?: string, dec?: string, name?: string) => {
    if (name) return ENTITIES[name.toLowerCase()]!;
    const code = parseInt((hex ?? dec)!, hex ? 16 : 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
}

/** 주소의 이스케이프(`\\(`)와 퍼센트 인코딩을 푼다. 깨진 퍼센트 인코딩은 글자 그대로 */
function unescapeUrl(url: string, decode: (run: string) => string): string {
  return url.replace(/\\([!-/:-@[-`{-~])/g, "$1").replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decode(run);
    } catch {
      return run;
    }
  });
}

/** 볼트 안의 경로가 될 수 없는 길이의 주소는 풀지 않는다(경로 4096바이트를 모두 퍼센트 인코딩해도 이보다 짧다) */
const MAX_URL = 16_384;

/**
 * 문서 위치 기준 상대 주소가 가리킬 수 있는 볼트 경로 전부. 주소에 스킴이 있으면 없다.
 * 미리보기는 그림과 링크를 다르게 푼다: 그림은 `#`·`?` 를 자르지 않고 `%23` 같은 것을 풀지 않으며, `/` 로 시작해도 노트의 폴더에서
 * 찾는다. 어느 쪽이 맞는지 가리지 않고 다 준다 — 볼트 위로 넘친 `..` 는 무시하므로 경로는 늘 볼트 안이고, 있는 파일인지는 색인이 정한다
 */
function relativeTargets(docPath: string, url: string): Set<string> {
  const out = new Set<string>();
  if (url.length > MAX_URL) return out;
  const raw = decodeEntities(url.replace(/^<|>$/g, ""));
  if (/^[a-z]+:/i.test(raw) || raw.startsWith("//")) return out;
  const folder = docPath.split("/").slice(0, -1);
  // 주소가 수십만 개인 노트도 있으므로, 달라질 것이 없는 풀이는 하지 않는다
  const parts = /[?#]/.test(raw) ? new Set([raw, raw.split("#", 1)[0]!, raw.split(/[?#]/, 1)[0]!]) : [raw];
  for (const part of parts) {
    if (!part) continue;
    for (const path of part.includes("%") ? new Set([unescapeUrl(part, decodeURIComponent), unescapeUrl(part, decodeURI)]) : [unescapeUrl(part, decodeURI)])
      for (const base of path.startsWith("/") ? [folder, []] : [folder]) {
        const at = [...base];
        for (const seg of path.split("/")) {
          if (seg === "..") at.pop();
          else if (seg && seg !== ".") at.push(seg);
        }
        out.add(at.join("/"));
      }
  }
  return out;
}

/** 같은 글이 되풀이되면 한 번만 부른다 */
function once(fn: (s: string) => void): (s: string) => void {
  const seen = new Set<string>();
  return (s) => {
    if (seen.has(s)) return;
    seen.add(s);
    fn(s);
  };
}

/** 프런트매터의 글 값 전부(목록·하위 값 포함) */
function* strings(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (v && typeof v === "object") for (const x of Object.values(v)) yield* strings(x);
}

/**
 * 위키링크 대상. 색인(wikilinkMatches)과 미리보기(previewWikilinks)의 읽기를 모두 준다. 코드에 적은 `[[` 가 뒤의 링크까지
 * 한 링크로 묶어도 뒤의 것을 놓치지 않는다
 */
function* wikiTargets(text: string): Generator<string> {
  // 표 안에서는 세로줄을 `\\|` 로 적는다
  for (const m of wikilinkMatches(text)) yield m.target.replace(/\\$/, "");
  for (const inner of previewWikilinks(text)) yield inner.split("|", 1)[0]!.split("#", 1)[0]!.replace(/\\$/, "");
}

const composedKey = (s: string) => s.normalize("NFC").toLowerCase();
/** 파일 이름을 견주는 꼴. 앞뒤 빈칸은 색인(LinkIndex.resolve)이 떼기도 하므로 치지 않는다 */
const nameKey = (p: string) => composedKey(p.slice(p.lastIndexOf("/") + 1)).trim();

interface Composed {
  /** NFC 로 맞춘 경로(소문자) → 실제 경로 */
  paths: Map<string, string>;
  /** 첨부의 파일 이름(nameKey). 여기 없는 이름으로 끝나는 주소는 풀어 볼 것도 없다 */
  names: Set<string>;
}

/** 색인마다 처음 쓸 때 한 번 만든다 */
const composedOf = new WeakMap<LinkIndex, Composed>();
function composed(index: LinkIndex): Composed {
  let c = composedOf.get(index);
  if (!c) {
    c = { paths: new Map(), names: new Set() };
    for (const p of index.paths) {
      if (isMarkdown(p)) continue;
      const key = composedKey(p);
      if (!c.paths.has(key)) c.paths.set(key, p);
      c.names.add(nameKey(p));
    }
    composedOf.set(index, c);
  }
  return c;
}

/**
 * 노트가 임베드하거나 링크한 첨부의 볼트 경로: 위키링크·임베드, 마크다운 링크·이미지(참조 정의 포함), HTML 의 src·href,
 * 프런트매터의 출처와 파일 이름을 적은 값(`cover: 그림.png`), keyring-widget 의 데이터 파일.
 *
 * 코드와 `%%` 주석 안도 본다. 범위를 잘못 읽으면(목록 안의 펜스, 코드 속 `%%`) 그 뒤의 첨부가 말없이 빠지는데, 예시로 적은
 * 첨부가 하나 더 담기는 쪽이 낫다. 줄 하나가 길어도 선형이어야 하는 것은 linkScan.ts 와 같다.
 * 해석은 링크와 같은 LinkIndex 로 한다 — 권한이 있는 볼트면 보이는 경로만 담은 색인을 준다
 */
export function linkedAttachments(note: { path: string; content: string }, index: LinkIndex): string[] {
  const out = new Set<string>();
  const take = (p: string | null) => {
    if (p && !isMarkdown(p)) out.add(p);
  };
  const named = once((target) => take(index.resolve(target, { from: note.path })));
  /** 볼트 경로로 적은 것. 화면은 풀지 못한 경로를 그대로 서버에 물어, 정규화만 다른 이름도 연다 */
  const exact = once((path) => take(index.get(path) ?? composed(index).paths.get(composedKey(path)) ?? null));
  const relative = once((url) => {
    for (const p of relativeTargets(note.path, url)) {
      if (!composed(index).names.has(nameKey(p))) continue;
      named(p);
      exact(p);
    }
  });
  const fm = parseFrontmatter(note.content);
  for (const t of sourceTargets(fm.data)) named(t);
  for (const v of strings(fm.data)) {
    for (const t of wikiTargets(v)) named(t);
    const value = v.trim();
    if (value.length > 1024 || !/\.[^./\s]+$/.test(value) || /^[a-z][a-z0-9+.-]*:/i.test(value)) continue;
    named(value);
    relative(value);
  }
  for (const t of wikiTargets(note.content)) named(t);
  for (const url of looseUrls(note.content)) relative(url);
  // 값은 앞보기로만 읽는다 — 닫지 않은 따옴표가 다음 태그의 src 까지 삼켜도 그 src 를 다시 찾는다
  for (const m of note.content.matchAll(/\s(?:src|href)\s*=\s*(?="([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) relative((m[1] ?? m[2] ?? m[3])!);
  // 위젯의 데이터 파일(state.file). 블록을 읽지 않고 JSON 의 그 칸만 찾는다 — 펜스의 짝을 잘못 맞춰도 놓치지 않게.
  // 길이를 묶지 않으면 수 MB 짜리 값에서 정규식의 스택이 넘쳐 던진다. 값은 올바른 JSON 글만 받는다 — 틀린 값이 되풀이되면 던지고
  // 잡는 일만으로 수 초가 걸린다
  const file = once((json) => exact(JSON.parse(json) as string));
  for (const m of note.content.matchAll(/"file"\s*:\s*("(?:[ !#-[\]-\uffff]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})){1,4096}")/g)) file(m[1]!);
  return [...out];
}

/** 볼트 경로로 읽을 수 있는 이름인지(Linux 의 `\` 가 든 이름처럼 다른 파일을 가리키게 되는 것은 뺀다) */
function readable(path: string): boolean {
  try {
    return normalizeVaultPath(path) === path;
  } catch {
    return false;
  }
}

/**
 * 노드의 노트·하위·첨부와, 그 노트들이 가리키는 노드 밖 첨부의 경로(경로 순). 없는 노드면 빈 목록.
 * files: 읽을 수 있는 파일만 — 여기 없는 것은 담기지도, 빠졌다고 알려지지도 않는다. read: 노트 내용(그사이 사라졌으면 null)
 */
export async function nodeExportPaths(node: string, files: Iterable<string>, read: (path: string) => Promise<string | null>): Promise<string[]> {
  const all = [...files].filter((p) => readable(p) && !isVaultSettingsPath(p));
  const out = new Set(nodeFiles(node, all));
  const index = new LinkIndex(all);
  for (const path of [...out].filter(isMarkdown)) {
    const content = await read(path);
    if (content !== null) for (const p of linkedAttachments({ path, content }, index)) out.add(p);
  }
  return [...out].sort();
}

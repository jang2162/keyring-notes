import { looseUrls, wikilinkMatches } from "./linkScan.js";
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
function unescapeUrl(url: string): string {
  return url.replace(/\\([!-/:-@[-`{-~])/g, "$1").replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/** 문서 위치 기준 상대 주소 → 볼트 경로. 주소에 스킴이 있거나 볼트 밖이면 null */
function relativeTarget(docPath: string, url: string): string | null {
  const raw = decodeEntities(url.replace(/^<|>$/g, "")).split(/[?#]/)[0]!;
  if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("//")) return null;
  const path = unescapeUrl(raw);
  const out = path.startsWith("/") ? [] : docPath.split("/").slice(0, -1);
  for (const seg of path.split("/")) {
    if (seg === "..") {
      if (!out.length) return null;
      out.pop();
    } else if (seg && seg !== ".") out.push(seg);
  }
  return out.join("/");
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

/** JSON 문자열(따옴표 포함)의 값. 틀린 이스케이프면 빈 글 */
function jsonString(quoted: string): string {
  try {
    return JSON.parse(quoted) as string;
  } catch {
    return "";
  }
}

/** 프런트매터의 글 값 전부(목록·하위 값 포함) */
function* strings(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (v && typeof v === "object") for (const x of Object.values(v)) yield* strings(x);
}

/** 위키링크 대상. 코드에 적은 `[[` 가 뒤의 링크까지 한 링크로 묶을 수 있어, 묶인 글 안의 마지막 `[[` 뒤도 대상으로 친다 */
function* wikiTargets(text: string): Generator<string> {
  for (const m of wikilinkMatches(text)) {
    // 표 안에서는 세로줄을 `\\|` 로 적는다
    yield m.target.replace(/\\$/, "");
    const whole = m.target + m.heading + m.alias;
    const inner = whole.lastIndexOf("[[");
    if (inner >= 0)
      yield whole
        .slice(inner + 2)
        .split(/[#|]/)[0]!
        .replace(/\\$/, "");
  }
}

/** NFC 로 맞춘 경로(소문자) → 실제 경로. 색인마다 처음 쓸 때 한 번 만든다 */
const composed = new WeakMap<LinkIndex, Map<string, string>>();
function composedPath(index: LinkIndex, path: string): string | null {
  let map = composed.get(index);
  if (!map) {
    map = new Map();
    for (const p of index.paths) {
      const key = p.normalize("NFC").toLowerCase();
      if (!map.has(key)) map.set(key, p);
    }
    composed.set(index, map);
  }
  return map.get(path.normalize("NFC").toLowerCase()) ?? null;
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
  const exact = once((path) => take(index.get(path) ?? composedPath(index, path)));
  const relative = once((url) => {
    const p = relativeTarget(note.path, url);
    if (!p) return;
    named(p);
    exact(p);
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
  // 길이를 묶지 않으면 수 MB 짜리 값에서 정규식의 스택이 넘쳐 던진다
  for (const m of note.content.matchAll(/"file"\s*:\s*("(?:[^"\\\n]|\\.){1,4096}")/g)) exact(jsonString(m[1]!));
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

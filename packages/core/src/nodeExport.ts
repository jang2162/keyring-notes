import { widgetFileRefs } from "./keyringWidget.js";
import { wikilinkMatches } from "./linkScan.js";
import { LinkIndex, parseFrontmatter, sourceTargets, stripComments, type ResolveOptions } from "./markdown.js";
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

/** 프런트매터의 글 값 전부(목록·하위 값 포함) */
function* strings(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (v && typeof v === "object") for (const x of Object.values(v)) yield* strings(x);
}

/** 본문에서 코드(블록·줄 안)를 뺀 글 */
function withoutCode(lines: string[]): string {
  let fence: string | null = null;
  return lines
    .map((line) => {
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (mark && fence === null) fence = mark;
      else if (mark && mark.startsWith(fence!)) fence = null;
      return mark || fence !== null ? "" : line.replace(/(`+)[^`]*\1/g, "");
    })
    .join("\n");
}

/**
 * 노트가 임베드하거나 링크한 첨부의 볼트 경로: 위키링크·임베드, 마크다운 링크·이미지(참조 정의 포함), HTML 의 src·href,
 * 프런트매터의 출처와 파일 이름을 적은 값(`cover: 그림.png`), keyring-widget 의 데이터 파일. 코드와 `%%` 주석 안은 보지 않는다.
 * 해석은 링크와 같은 LinkIndex 로 한다 — 권한이 있는 볼트면 보이는 경로만 담은 색인을 준다
 */
export function linkedAttachments(note: { path: string; content: string }, index: LinkIndex, daily?: ResolveOptions["daily"]): string[] {
  const out = new Set<string>();
  const take = (p: string | null) => {
    if (p && !isMarkdown(p)) out.add(p);
  };
  const named = (target: string) => take(index.resolve(target, { from: note.path, daily }));
  const relative = (url: string) => {
    const p = relativeTarget(note.path, url);
    if (p) named(p);
  };
  for (const p of widgetFileRefs(note.content)) take(index.get(p));
  const fm = parseFrontmatter(note.content);
  for (const t of sourceTargets(fm.data)) named(t);
  for (const v of strings(fm.data)) {
    for (const m of wikilinkMatches(v)) named(m.target);
    const value = v.trim();
    if (value.length > 1024 || !/\.[^./\s]+$/.test(value) || /^[a-z][a-z0-9+.-]*:/i.test(value)) continue;
    named(value);
    relative(value);
  }
  const body = withoutCode(stripComments(note.content).split("\n").slice(fm.lines));
  // 표 안에서는 세로줄을 `\\|` 로 적는다
  for (const m of wikilinkMatches(body)) named(m.target.replace(/\\$/, ""));
  // mdlinkMatches(linkScan.ts)는 주소 안의 괄호(`a(1).png`)에서 끊긴다. 미리보기처럼 한 겹 괄호와 이스케이프를 받는다
  for (const m of body.matchAll(/\]\([ \t]*(<[^>\n]*>|(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))+)/g)) relative(m[1]!);
  for (const m of body.matchAll(/^ {0,3}\[[^\]\n]+\]:[ \t]*(<[^>\n]+>|\S+)/gm)) relative(m[1]!);
  for (const m of body.matchAll(/\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) relative((m[1] ?? m[2] ?? m[3])!);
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
export async function nodeExportPaths(
  node: string,
  files: Iterable<string>,
  read: (path: string) => Promise<string | null>,
  daily?: ResolveOptions["daily"],
): Promise<string[]> {
  const all = [...files].filter((p) => readable(p) && !isVaultSettingsPath(p));
  const out = new Set(nodeFiles(node, all));
  const index = new LinkIndex(all);
  for (const path of [...out].filter(isMarkdown)) {
    const content = await read(path);
    if (content !== null) for (const p of linkedAttachments({ path, content }, index, daily)) out.add(p);
  }
  return [...out].sort();
}

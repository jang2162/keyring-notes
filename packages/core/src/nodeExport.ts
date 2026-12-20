import { widgetFileRefs } from "./keyringWidget.js";
import { mdlinkMatches } from "./linkScan.js";
import { LinkIndex, parseFrontmatter, sourceTargets, stripComments, wikilinkTargets, type ResolveOptions } from "./markdown.js";
import { nodeFiles } from "./nodes.js";
import { isMarkdown, normalizeVaultPath } from "./paths.js";
import { isVaultSettingsPath } from "./settings.js";

/** 노드를 ZIP 으로 내보낼 때 담을 파일 고르기(서버와 기기 볼트가 함께 쓴다) */

/** 문서 위치 기준 상대 주소 → 볼트 경로. 주소에 스킴이 있거나 볼트 밖이면 null */
function relativeTarget(docPath: string, url: string): string | null {
  const raw = url.replace(/^<|>$/g, "").split(/[?#]/)[0]!;
  if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("//")) return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    /* 깨진 퍼센트 인코딩은 글자 그대로 */
  }
  const out = raw.startsWith("/") ? [] : docPath.split("/").slice(0, -1);
  for (const seg of decoded.split("/")) {
    if (seg === "..") {
      if (!out.length) return null;
      out.pop();
    } else if (seg && seg !== ".") out.push(seg);
  }
  return out.join("/");
}

/**
 * 노트가 임베드하거나 링크한 첨부의 볼트 경로: 위키링크·임베드, 상대 경로 마크다운 링크·이미지, 프런트매터 출처,
 * keyring-widget 의 데이터 파일. 해석은 링크와 같은 LinkIndex 로 한다 — 권한이 있는 볼트면 보이는 경로만 담은 색인을 준다
 */
export function linkedAttachments(note: { path: string; content: string }, index: LinkIndex, daily?: ResolveOptions["daily"]): string[] {
  const out = new Set<string>();
  const take = (p: string | null) => {
    if (p && !isMarkdown(p)) out.add(p);
  };
  const named = (target: string) => take(index.resolve(target, { from: note.path, daily }));
  for (const t of wikilinkTargets(note.content)) named(t);
  const fm = parseFrontmatter(note.content);
  for (const t of sourceTargets(fm.data)) named(t);
  for (const p of widgetFileRefs(note.content)) take(index.get(p));
  let fence = false;
  for (const line of stripComments(note.content).split("\n").slice(fm.lines)) {
    if (/^ {0,3}(`{3,}|~{3,})/.test(line)) fence = !fence;
    else if (!fence) {
      for (const m of mdlinkMatches(line.replace(/`[^`]*`/g, ""))) {
        const p = relativeTarget(note.path, m.url);
        if (p) named(p);
      }
    }
  }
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

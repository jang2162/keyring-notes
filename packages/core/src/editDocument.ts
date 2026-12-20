import { isEditableBlock } from "./editableBlock.js";
import { PathError } from "./errors.js";
import { blockIdLines, blockRange, frontmatterLineCount, headingMatcher, headings, type Heading } from "./markdown.js";

/** 문서 일부만 고치는 편집(MCP `edit_document`, REST `/api/edit`, 일괄 쓰기의 `edit` 연산)을 계산하는 순수 함수 */

export const SECTION_ACTIONS = ["replace", "append", "insert_before", "insert_after", "delete"] as const;
export type SectionAction = (typeof SECTION_ACTIONS)[number];

/**
 * - 글 바꾸기: oldText 는 문서에 정확히 한 번 나와야 한다.
 * - 섹션 고치기: heading 은 section() 과 같은 꼴(`상위 > 하위` 경로, `^블록ID`)이고 정확히 한 곳에 맞아야 한다.
 */
export type DocEdit = { oldText: string; newText: string } | { heading: string; action: SectionAction; content?: string };

/** 1부터 시작하는 줄 범위(양 끝 포함) */
export interface LineRange {
  startLine: number;
  endLine: number;
}

/** 오류에 나열할 자리 수의 상한 */
const MAX_LISTED = 20;

const listed = (places: string[]) => (places.length > MAX_LISTED ? [...places.slice(0, MAX_LISTED), "…"] : places).join(", ");

/** 바깥에서 온 값(JSON)을 편집 목록으로. 모양이 틀리면 PathError */
export function parseDocEdits(value: unknown): DocEdit[] {
  if (!Array.isArray(value) || value.length === 0) throw new PathError("field_required", { field: "edits" });
  return value.map((e: Record<string, unknown> | null, i): DocEdit => {
    const n = i + 1;
    const text = typeof e?.oldText === "string" && typeof e.newText === "string";
    const part = typeof e?.heading === "string" && typeof e.action === "string";
    // 두 종류를 섞은 편집은 어느 쪽을 뜻했는지 알 수 없어 거부한다
    if (!e || text === part || (text && (e.heading !== undefined || e.action !== undefined)) || (part && (e.oldText !== undefined || e.newText !== undefined)))
      throw new PathError("edit_invalid", { n });
    if (text) return { oldText: e.oldText as string, newText: e.newText as string };
    const action = e.action as SectionAction;
    if (!SECTION_ACTIONS.includes(action)) throw new PathError("edit_action_unknown", { n, action });
    if (e.content !== undefined && typeof e.content !== "string") throw new PathError("edit_invalid", { n });
    return { heading: e.heading as string, action, ...(e.content === undefined ? {} : { content: e.content as string }) };
  });
}

/** 한 편집이 바꿀 자리: content 의 [from, to) 를 text 로 */
interface Change {
  from: number;
  to: number;
  text: string;
  /** text 앞머리에서 앞줄을 끝내는 줄바꿈의 길이. 바뀐 줄 범위에 앞줄을 넣지 않는다 */
  lead?: number;
}

/**
 * 받은 글의 줄바꿈을 LF 로. read_section 은 CRLF 문서의 마지막 줄을 CR 까지만 돌려주므로(줄바꿈의 LF 는 범위 밖이다) 그 글을
 * 그대로 되받았을 때를 위해 끝에 홀로 남은 CR 도 뗀다
 */
const toLf = (s: string) => s.replace(/\r\n/g, "\n").replace(/\r$/, "");

function replaceText(content: string, edit: { oldText: string; newText: string }, eol: string, path: string, n: number): Change {
  const old = toLf(edit.oldText);
  if (!old) throw new PathError("edit_text_empty", { path, n });
  // CRLF 문서는 LF 로 바꾼 글에서 찾는다. crs: 뗀 CR 마다 그 자리에 남은 LF 의 새 위치
  const crs: number[] = [];
  const text = content.replace(/\r\n/g, (_, at: number) => {
    crs.push(at - crs.length);
    return "\n";
  });
  const hits: number[] = [];
  // 겹쳐 나온 것도 센다("aa" 는 "aaa" 에 두 번) — 어느 쪽을 뜻했는지 알 수 없는 것은 같다
  for (let at = text.indexOf(old); at >= 0 && hits.length <= MAX_LISTED; at = text.indexOf(old, at + 1)) hits.push(at);
  if (hits.length === 0) throw new PathError("edit_text_missing", { path, n });
  if (hits.length > 1) {
    const lines = hits.map((at) => String(text.slice(0, at).split("\n").length));
    throw new PathError("edit_text_multiple", { path, n, lines: listed(lines) });
  }
  // 뗀 CR 을 되돌린 원문의 위치. CRLF 의 LF 를 가리키면 그 CR 앞이 된다(줄바꿈이 반으로 갈리지 않는다)
  const original = (at: number) => {
    let removed = 0;
    while (removed < crs.length && crs[removed] < at) removed++;
    return at + removed;
  };
  return { from: original(hits[0]), to: original(hits[0] + old.length), text: toLf(edit.newText).replace(/\n/g, eol) };
}

/** 제목의 `상위 > 하위` 경로(오류에 후보를 알릴 때) */
function headingPath(hs: Heading[], idx: number): string {
  const out = [hs[idx].text];
  let level = hs[idx].level;
  for (let j = idx - 1; j >= 0 && level > 1; j--) {
    if (hs[j].level >= level) continue;
    out.unshift(hs[j].text);
    level = hs[j].level;
  }
  return out.join(" > ");
}

/**
 * 고칠 섹션의 줄 범위. section() 과 같은 범위지만 여러 곳에 맞으면 첫 번째를 고르지 않고 거부한다.
 * 블록 ID 는 그 범위가 블록 하나인 것이 확실할 때만 받는다(editableBlock.ts).
 * marker: 블록 ID 가 블록 아래에 따로 있는 줄(`^id`)이면 그 번호
 */
function sectionRange(content: string, heading: string, path: string, n: number): LineRange & { marker?: number } {
  const name = heading.trim();
  if (name.startsWith("^")) {
    const lines = blockIdLines(content, name);
    if (lines.length > 1) throw new PathError("edit_target_multiple", { path, n, heading: name, places: listed(lines.map(String)) });
    const r = blockRange(content, name);
    if (!r) throw new PathError("edit_target_missing", { path, n, heading: name });
    if (!isEditableBlock(content, r, lines[0]))
      throw new PathError("edit_block_unclear", { path, n, heading: name, lines: r.start === r.end ? String(r.start) : `${r.start}-${r.end}` });
    return { startLine: r.start, endLine: r.end, ...(lines[0] > r.end ? { marker: lines[0] } : {}) };
  }
  const hs = headings(content);
  const matches = headingMatcher(hs, name);
  const found: number[] = [];
  for (let i = 0; i < hs.length && found.length <= MAX_LISTED; i++) if (matches(i)) found.push(i);
  if (found.length === 0) throw new PathError("edit_target_missing", { path, n, heading: name });
  if (found.length > 1) {
    throw new PathError("edit_target_multiple", { path, n, heading: name, places: listed(found.map((i) => `${hs[i].line} (${headingPath(hs, i)})`)) });
  }
  return { startLine: hs[found[0]].line, endLine: hs[found[0]].endLine };
}

function editSection(content: string, edit: { heading: string; action: SectionAction; content?: string }, eol: string, path: string, n: number): Change {
  const given = toLf(edit.content ?? "");
  if (edit.action !== "delete" && !given) throw new PathError("edit_content_required", { path, n, action: edit.action });
  const { startLine, endLine, marker } = sectionRange(content, edit.heading, path, n);
  const lines = content.split("\n");
  /** 줄(1부터)이 시작하는 자리. 마지막 줄 다음은 문서 끝 */
  const startOf = (line: number) =>
    Math.min(
      content.length,
      lines.slice(0, line - 1).reduce((sum, l) => sum + l.length + 1, 0),
    );
  /** 줄의 글이 끝나는 자리(줄바꿈 앞) */
  const endOf = (line: number) => startOf(line) + lines[line - 1].replace(/\r$/, "").length;
  // 끼워 넣는 글은 늘 온전한 줄이다: 끝 줄바꿈 하나는 있든 없든 같게 본다
  const body = given.replace(/\n$/, "").replace(/\n/g, eol);
  let last = endLine;
  while (last > startLine && !lines[last - 1].trim()) last--;

  switch (edit.action) {
    case "replace":
      // 줄바꿈으로 끝나는 글은 섹션(뒤의 빈 줄까지)을 그대로 대신한다 — read_section 이 준 글을 고쳐 되돌려주면 정확히 맞는다.
      // 끝 줄바꿈이 없으면 섹션 뒤의 빈 줄은 남긴다. 다음 제목이나 문서 끝에 바로 붙지 않게
      return { from: startOf(startLine), to: endOf(given.endsWith("\n") ? endLine : last), text: given.replace(/\n/g, eol) };
    case "append": {
      // 코드 블록을 가리키는 `^id` 줄 앞에 넣으면 그 ID 가 넣은 글의 것이 된다
      if (marker && /^\s*(?:`{3,}|~{3,})/.test(lines[last - 1])) return editSection(content, { ...edit, action: "insert_after" }, eol, path, n);
      const at = endOf(last);
      return { from: at, to: at, text: eol + body, lead: eol.length };
    }
    case "insert_before": {
      const at = startOf(startLine);
      return { from: at, to: at, text: body + eol };
    }
    case "insert_after": {
      // 따로 있는 블록 ID 줄 앞에 넣으면 그 ID 가 넣은 글의 것이 된다
      const at = startOf((marker ?? endLine) + 1);
      return content.slice(0, at).endsWith("\n") ? { from: at, to: at, text: body + eol } : { from: at, to: at, text: eol + body, lead: eol.length };
    }
    case "delete":
      // 블록 ID 줄을 남기면 그 ID 가 앞 블록의 것이 되어 걸린 링크가 엉뚱한 곳을 가리킨다
      return { from: startOf(startLine), to: startOf((marker ?? endLine) + 1), text: "" };
  }
}

/** [from, to) 자리들을 줄 범위로. 겹치는 범위는 합친다. 빈 자리(지운 곳)는 지금 그 자리에 있는 줄이다 */
function toLineRanges(content: string, spans: { from: number; to: number }[]): LineRange[] {
  const starts = [0];
  for (let at = content.indexOf("\n"); at >= 0; at = content.indexOf("\n", at + 1)) starts.push(at + 1);
  const lineAt = (offset: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const out: LineRange[] = [];
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const r = { startLine: lineAt(s.from), endLine: lineAt(Math.max(s.from, s.to - 1)) };
    const prev = out[out.length - 1];
    if (prev && r.startLine <= prev.endLine) prev.endLine = Math.max(prev.endLine, r.endLine);
    else out.push(r);
  }
  return out;
}

/**
 * 편집을 앞 편집의 결과 위에 차례로 적용한다. 하나라도 안 되면 던진다(부분 결과를 돌려주지 않는다).
 * 넣는 글은 문서의 줄바꿈(첫 줄 끝의 것)을 따르고, 손대지 않은 줄은 글자 그대로 둔다.
 * prior: 같은 문서에 앞서 적용한 편집의 줄 범위. 돌려주는 changed 에 이번 편집만큼 옮겨 합친다.
 */
export function applyDocEdits(content: string, edits: DocEdit[], opts: { path: string; prior?: LineRange[] }): { content: string; changed: LineRange[] } {
  const eol = /^[^\n]*\r\n/.test(content) ? "\r\n" : "\n";
  const lines = content.split("\n");
  const lineStart = (line: number) => lines.slice(0, line - 1).reduce((sum, l) => sum + l.length + 1, 0);
  let spans = (opts.prior ?? []).map((r) => ({ from: lineStart(r.startLine), to: lineStart(r.endLine) + lines[r.endLine - 1].length }));
  edits.forEach((edit, i) => {
    const c = "oldText" in edit ? replaceText(content, edit, eol, opts.path, i + 1) : editSection(content, edit, eol, opts.path, i + 1);
    const delta = c.text.length - (c.to - c.from);
    // 줄 중간을 줄바꿈으로 끝나는 글로 바꾸면 그 줄의 나머지가 새 줄로 밀려난다. 그 줄도 바뀐 줄이다
    const splits = c.text.endsWith("\n") && c.to < content.length && c.to > 0 && content[c.to - 1] !== "\n";
    const now = { from: c.from + (c.lead ?? 0), to: c.from + c.text.length + (splits ? 1 : 0) };
    spans = spans.flatMap((s) => {
      if (s.to < c.from) return [s];
      if (s.from > c.to) return [{ from: s.from + delta, to: s.to + delta }];
      now.from = Math.min(now.from, s.from);
      now.to = Math.max(now.to, s.to + delta);
      return [];
    });
    spans.push(now);
    content = content.slice(0, c.from) + c.text + content.slice(c.to);
  });
  return { content, changed: toLineRanges(content, spans) };
}

/** 수정 시각을 적어(stampEdited) 프런트매터 줄 수가 달라진 만큼 줄 범위를 옮긴다 */
export function shiftForStamp(ranges: LineRange[], before: string, after: string): LineRange[] {
  const delta = after.split("\n").length - before.split("\n").length;
  if (delta === 0) return ranges;
  // 시각 줄은 프런트매터의 닫는 줄 바로 앞에 들어간다. 프런트매터가 없었으면(0줄) 모든 줄이 밀린다
  const close = frontmatterLineCount(before);
  const shift = (line: number) => (line >= close ? line + delta : line);
  return ranges.map((r) => ({ startLine: shift(r.startLine), endLine: shift(r.endLine) }));
}

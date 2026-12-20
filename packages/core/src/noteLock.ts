import { withoutEdited } from "./edited.js";
import { ForbiddenError } from "./errors.js";
import { setFrontmatterField } from "./frontmatter.js";
import { frontmatterBlock, parseFrontmatter } from "./markdown.js";
import { foldPath, isMarkdown } from "./paths.js";
import { isVaultSettingsPath } from "./settings.js";

/**
 * 노트·폴더 잠금: 노드 노트의 프런트매터 `locked: true` 면 그 노트와 그 아래 전부(하위 노트·첨부)를 고칠 수 없다.
 * 판정은 서버(Vault.batch)와 기기 볼트(LocalVault)가 이 파일의 assertUnlocked 하나로 한다.
 */
export const LOCKED_FIELD = "locked";

const ON = new Set(["true", "yes", "on", "y", "1"]);

/**
 * 프런트매터 locked 값 → 잠겼는지. 사람이 「켬」으로 적을 만한 값(true·yes·on·y·1, 따옴표·대소문자 무관)은 모두 잠긴 것이다 —
 * YAML 1.2 에서 `yes` 와 `"true"` 는 불이 아니라 글자라서, true 만 보면 잠갔다고 믿는 노트를 에이전트가 고친다.
 * 그 밖의 값(빈 값, 치다 만 `tr`, 날짜)은 잠기지 않은 것이다. 모두 잠그면 값을 치는 도중의 자동 저장이 노트를 잠근다
 */
export function parseLocked(v: unknown): boolean {
  return v === true || v === 1 || (typeof v === "string" && ON.has(v.trim().toLowerCase()));
}

interface LockField {
  on: boolean;
  /** 필드의 지금 값을 나타내는 글(필드가 없으면 null). 에이전트의 쓰기가 필드를 건드렸는지 견준다 */
  mark: string | null;
}

const NONE: LockField = { on: false, mark: null };
const BOM = "\uFEFF";
const LOCKED_LINE = /^[ \t]*(["']?)locked\1[ \t]*:(?:[ \t]+(.*)|)$/;
const solid = (line: string) => line.trim() !== "" && !/^[ \t]*#/.test(line);
const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].length;

/** 프런트매터를 줄(줄 끝 포함)로 나눈 것. 프런트매터가 없으면 null */
function blockLines(content: string) {
  const bom = content.startsWith(BOM) ? BOM : "";
  const text = content.slice(bom.length);
  const block = frontmatterBlock(text);
  if (!block) return null;
  const lines = text.split(/(?<=\n)/);
  return { bom, open: lines[0], yaml: lines.slice(1, block.closeLine), close: lines[block.closeLine], body: text.slice(block.end) };
}

/** YAML 로 읽지 않고 글자로 찾은 맨 위 수준의 locked 줄들 [from, to)(딸린 들여쓴 줄 포함)과 그 값 */
function lockedLines(yaml: string[]): { from: number; to: number; value: string }[] {
  const top = yaml.reduce((n, l) => (solid(l) ? Math.min(n, indentOf(l)) : n), Infinity);
  const out: { from: number; to: number; value: string }[] = [];
  for (let i = 0; i < yaml.length; i++) {
    const m = indentOf(yaml[i]) === top ? LOCKED_LINE.exec(yaml[i].replace(/\r?\n$/, "")) : null;
    if (!m) continue;
    let to = i + 1;
    while (to < yaml.length && solid(yaml[to]) && indentOf(yaml[to]) > top) to++;
    const value = [m[2] ?? "", ...yaml.slice(i + 1, to)].map((l) => l.replace(/(^|[ \t])#.*/, "").trim()).join(" ");
    // 태그(`!!bool`)와 앵커(`&a`)는 값이 아니다
    const bare = value.trim().replace(/^(?:[!&]\S*\s+)+/, "");
    out.push({ from: i, to, value: bare.replace(/^["']|["']$/g, "") });
  }
  return out;
}

/** YAML 이 깨진 프런트매터(중복 키 포함)는 locked 줄을 글자로 찾는다. 하나라도 켬이면 잠긴 것이다 — 깨졌다고 잠금이 풀리면 안 된다 */
function lockField(content: string): LockField {
  const b = blockLines(content);
  // 큰따옴표 키는 이스케이프로 적을 수 있어("\u006cocked") 역슬래시가 있으면 YAML 로 본다
  if (!b || !b.yaml.some((l) => l.includes(LOCKED_FIELD) || l.includes("\\"))) return NONE;
  const fm = parseFrontmatter(content);
  if (!fm.error) {
    if (!fm.data || !(LOCKED_FIELD in fm.data)) return NONE;
    return { on: parseLocked(fm.data[LOCKED_FIELD]), mark: JSON.stringify(fm.data[LOCKED_FIELD]) };
  }
  const found = lockedLines(b.yaml);
  return found.length ? { on: found.some((l) => parseLocked(l.value)), mark: JSON.stringify(found.map((l) => l.value)) } : NONE;
}

/** 이 글이 잠금을 담고 있는지(경로는 보지 않는다) */
export const textLocked = (content: string): boolean => lockField(content).on;

/** 이 노트가 스스로 잠겼는지(상위의 잠금은 보지 않는다). 공통 설정 파일은 트리에 없어 풀 자리가 없으므로 잠기지 않는다 */
export function noteLocked(path: string, content: string): boolean {
  return isMarkdown(path) && !isVaultSettingsPath(path) && textLocked(content);
}

/** 두 내용의 locked 필드가 같은지. 사람이나 에이전트가 쓴 글이 아닌 갱신(링크 고쳐 쓰기)은 다르면 버린다 */
export function sameLock(before: string, after: string): boolean {
  const a = lockField(before);
  const b = lockField(after);
  return a.on === b.on && a.mark === b.mark;
}

/** locked 를 뺀 나머지 속성(순서 그대로의 글) */
function otherFields(content: string, also: string[] = []): string | null {
  const fm = parseFrontmatter(content);
  if (fm.error) return null;
  return JSON.stringify(Object.entries(fm.data ?? {}).filter(([k]) => k !== LOCKED_FIELD && !also.includes(k)));
}

/**
 * 잠그거나 푼 내용. 줄만 넣고 빼서 나머지 YAML 의 모양을 그대로 두고, 줄로 안 되는 드문 모양(`{locked: true}` 등)만 YAML 로 다시 쓴다.
 * YAML 이 깨져 있어도 된다 — 풀 수 없는 노트가 생기면 안 된다
 */
export function setLocked(content: string, on: boolean): string {
  const b = blockLines(content);
  if (!b) {
    if (!on) return content;
    const bom = content.startsWith(BOM) ? BOM : "";
    const eol = /^[^\n]*\r\n/.test(content) ? "\r\n" : "\n";
    return `${bom}---${eol}${LOCKED_FIELD}: true${eol}---${eol}${content.slice(bom.length)}`;
  }
  const eol = b.open.endsWith("\r\n") ? "\r\n" : "\n";
  const drop = lockedLines(b.yaml);
  const yaml = b.yaml.filter((_, i) => !drop.some((d) => i >= d.from && i < d.to));
  if (on) {
    const first = yaml.filter(solid).sort((x, y) => indentOf(x) - indentOf(y))[0] ?? "";
    yaml.push(`${first.slice(0, indentOf(first))}${LOCKED_FIELD}: true${eol}`);
  }
  const empty = yaml.every((l) => l.trim() === "");
  const out = b.bom + (empty ? "" : b.open + yaml.join("") + b.close) + b.body;
  const rest = otherFields(content);
  const now = lockField(out);
  // 깨진 YAML: 줄을 걷어 낸 뒤 더 들여쓴 locked 가 맨 위 수준이 될 수 있어 풀릴 때까지 걷는다(걷을 줄이 있을 때만 켬이라 끝난다)
  if (rest === null) return !on && now.on ? setLocked(out, false) : out;
  if (now.on === on && (on || now.mark === null) && otherFields(out) === rest) return out;
  return setFrontmatterField(content, LOCKED_FIELD, on ? true : null);
}

/** 두 내용이 locked(와 앱이 저장마다 적는 edited)만 다른지. 사람이 잠긴 노트에 할 수 있는 쓰기는 이것뿐이다 */
export function onlyLockChanged(before: string, after: string): boolean {
  const strip = (c: string) => withoutEdited(setLocked(c, false));
  if (strip(before) === strip(after)) return true;
  // YAML 을 다시 쓰며 모양만 달라진 것(따옴표·들여쓰기). 주석은 속성으로 견줄 수 없어 글자로 남아 있는지 본다
  const a = otherFields(before, ["edited"]);
  const comments = (c: string) => (blockLines(c)?.yaml ?? []).flatMap((l) => /(?:^|[ \t])#.*/.exec(l.trimEnd())?.[0].trim() ?? []).join("\n");
  const body = (c: string) => blockLines(c)?.body ?? c.replace(BOM, "");
  return a !== null && a === otherFields(after, ["edited"]) && body(before) === body(after) && comments(before) === comments(after);
}

/**
 * 경로를 덮는 잠긴 노트. above: 상위 노드의 노트(맨 위부터), own: 그 노트 자신. lockedNotes 는 noteLocked 인 노트 경로들이다.
 * 대소문자·정규화를 접어서 견준다 — 제한은 철자가 달라도 적용된다(서버 AccessPolicy 와 같은 이유)
 */
export function coveringLocks(path: string, lockedNotes: Iterable<string>): { above: string[]; own: string[] } {
  const rel = foldPath(path);
  const above: string[] = [];
  const own: string[] = [];
  for (const note of lockedNotes) {
    const folded = foldPath(note);
    if (folded === rel) own.push(note);
    else if (rel.startsWith(folded.slice(0, -3) + "/")) above.push(note);
  }
  return { above: above.sort((a, b) => a.length - b.length), own };
}

/** 이 경로를 잠근 노트 가운데 맨 위 것(화면이 「어느 노드가 잠갔는지」 보이고 그것부터 풀게). 안 잠겼으면 null */
export function lockedBy(path: string, lockedNotes: Iterable<string>): string | null {
  const { above, own } = coveringLocks(path, lockedNotes);
  return above[0] ?? own[0] ?? null;
}

/** 노드 아래(자신은 빼고)에 잠긴 노트가 있는지 */
export function holdsLock(node: string, lockedNotes: Iterable<string>): boolean {
  const prefix = foldPath(node) + "/";
  for (const note of lockedNotes) if (foldPath(note).startsWith(prefix)) return true;
  return false;
}

/** 쓰는 이. agent: 에이전트(검토 승인 포함), person: 사람, device: 기기 동기화 — 기기 볼트가 이미 판정했고 막으면 동기화가 멈춘다 */
export type LockRole = "agent" | "person" | "device";

export interface LockStep {
  path: string;
  /** 지우거나 다른 곳으로 옮기는가 */
  leaves?: boolean;
  /** 노트의 글을 쓰는 것일 때. original: 이 쓰기 묶음이 시작되기 전 내용, before: 바로 앞 연산까지의 내용 */
  text?: { original: string | null; before: string | null; after: string };
}

/**
 * 잠긴 것을 바꾸는 쓰기면 거부한다. lockedNotes 는 **이 쓰기 묶음이 시작되기 전** 상태의 잠긴 노트다 — 앞 연산의 결과로 판정하면 한 묶음
 * 안에서 풀고 고칠 수 있다. 오류에는 요청한 경로만 싣는다: 잠근 상위 노드는 그 에이전트에게 숨긴 것일 수 있다
 */
export function assertUnlocked(step: LockStep, lockedNotes: Iterable<string>, role: LockRole): void {
  if (role === "device") return;
  const { path, text } = step;
  const locked = [...lockedNotes];
  const { above, own } = coveringLocks(path, locked);
  const unlocking = role === "person" && text !== undefined && text.original !== null && onlyLockChanged(text.original, text.after);
  if (above.length || (own.length && !unlocking)) throw new ForbiddenError("locked", { path });
  if (step.leaves && isMarkdown(path) && holdsLock(path.slice(0, -3), locked)) throw new ForbiddenError("locked", { path });
  if (role === "agent" && text && lockField(text.before ?? "").mark !== lockField(text.after).mark) throw new ForbiddenError("lock_person_only", { path });
}

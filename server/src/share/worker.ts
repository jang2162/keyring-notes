import { dailyLookup, LinkIndex, type DailyLookup, type VaultSettings } from "@keyring-notes/core";
import { createHmac } from "node:crypto";
import { parentPort } from "node:worker_threads";
import { errorLine } from "../logText.js";
import { renderShared, type ShareReport, type Target } from "./render.js";

/**
 * 공유할 노트를 그리는 스레드. 그리기와 정화는 노트가 크면 수 초가 걸리고, 서버는 프로세스 하나라 주 스레드에서 하면 그동안 모두가
 * 기다린다. 볼트의 경로 목록을 여기서 갖고, 노트의 글은 부르는 쪽(renderer.ts)에 물어 받는다.
 */
export interface DailySource {
  settings: VaultSettings;
  roots: string[];
  lang?: string;
}
/** 링크 하나를 푼 결과. to 는 볼트 경로(공유 밖의 것도). 볼트의 파일이 늘거나 줄었을 때 결과가 달라졌는지 견준다 */
export interface Ref {
  target: string;
  from: string;
  exact: boolean;
  to: string | null;
}
/** 노트 → 적은 대상 → 볼트 경로. 고정한 공유는 고정한 때의 이것으로만 푼다 */
export type LinkTable = Record<string, Record<string, string>>;
export const tableKey = (target: string, exact: boolean) => (exact ? `=${target}` : target);

export interface RenderJob {
  path: string;
  /** 공유에 든 노트: 경로 → 주소의 끝. 맨 위 노트는 빈 글이다 */
  members: [string, string][];
  /** 공유의 주소(/s/<비밀>) */
  base: string;
  /** 첨부와 제목의 이름을 만드는 비밀. 공유마다 다르다 */
  secret: string;
  /** 첨부 주소의 끝에 붙일 것(비밀번호가 있는 공유의 서명 자리) */
  suffix: string;
  links?: LinkTable;
}
export interface Rendered {
  /** 그릴 수 없으면 null(너무 깊이 겹쳤다) */
  html: string | null;
  /** 주소의 이름 → 첨부 경로 */
  files: [string, string][];
  /** 끼워 넣은 노트. 그 노트가 바뀌면 이 노트도 다시 그린다 */
  embeds: string[];
  refs: Ref[];
  report: ShareReport[];
}

export type Request =
  | { id: number; type: "paths"; reset: boolean; add: string[]; remove: string[]; daily: DailySource }
  | { id: number; type: "render"; job: RenderJob }
  | { id: number; type: "check"; notes: [string, Ref[]][] };
export type Reply = { id: number; ok: unknown } | { id: number; error: string } | { need: number; path: string; job: number };

/** 첨부의 주소 이름. 경로를 알려 주지 않고, 같은 공유의 같은 첨부면 늘 같다 */
export const fileKey = (secret: string, path: string) => createHmac("sha256", secret).update(`file\0${path}`).digest("base64url").slice(0, 16);

const paths = new Set<string>();
let index: LinkIndex | null = null;
let daily: DailyLookup | null = null;

function resolvePath(target: string, from: string, exact: boolean): string | null {
  index ??= new LinkIndex(paths);
  return exact ? index.get(target) : index.resolve(target, { from, daily });
}

const asked = new Map<number, (text: string | null) => void>();
let questions = 0;
function ask(job: number, path: string): Promise<string | null> {
  const need = ++questions;
  parentPort!.postMessage({ need, path, job } satisfies Reply);
  return new Promise((resolve) => asked.set(need, resolve));
}

async function render(id: number, { path, members, base, secret, suffix, links }: RenderJob): Promise<Rendered> {
  const member = new Map(members);
  const files = new Map<string, string>();
  const embeds = new Set<string>();
  const refs = new Map<string, Ref>();
  const report: ShareReport[] = [];
  const resolve = (target: string, from: string, exact: boolean): Target => {
    const to = links ? (links[from]?.[tableKey(target, exact)] ?? null) : resolvePath(target, from, exact);
    if (!links) refs.set(`${from}\0${exact}\0${target}`, { target, from, exact, to });
    if (to === null) return null;
    if (/\.md$/i.test(to)) {
      const end = member.get(to);
      return end === undefined ? null : { kind: "note", path: to, href: end === "" ? base : `${base}/${end}` };
    }
    const key = fileKey(secret, to);
    files.set(key, to);
    return { kind: "file", path: to, href: `${base}/f/${key}${suffix}` };
  };
  const content = async (p: string) => {
    if (!member.has(p)) return null;
    if (p !== path) embeds.add(p);
    return ask(id, p);
  };
  const text = await content(path);
  const html = text === null ? null : await renderShared(text, { docPath: path, resolve, content, secret, report: (r) => report.push(r) });
  // 링크를 풀기만 하고 그리지 않은 첨부(이미지가 아닌 것을 이미지로 적은 것 등)는 나가는 것이 아니다
  const out = new Set(report.flatMap((r) => (r.kind === "file" ? [r.path] : [])));
  return { html, files: [...files].filter(([, p]) => out.has(p)), embeds: [...embeds], refs: [...refs.values()], report };
}

async function handle(m: Request): Promise<unknown> {
  if (m.type === "render") return render(m.id, m.job);
  if (m.type === "check") return m.notes.filter(([, refs]) => refs.some((r) => resolvePath(r.target, r.from, r.exact) !== r.to)).map(([note]) => note);
  if (m.reset) paths.clear();
  for (const p of m.remove) paths.delete(p);
  for (const p of m.add) paths.add(p);
  index = null;
  daily = dailyLookup(m.daily.settings, () => m.daily.roots, m.daily.lang);
  return null;
}

parentPort?.on("message", (m: Request | { answer: number; text: string | null }) => {
  if ("answer" in m) {
    asked.get(m.answer)?.(m.text);
    asked.delete(m.answer);
    return;
  }
  handle(m).then(
    (ok) => parentPort!.postMessage({ id: m.id, ok } satisfies Reply),
    (e) => parentPort!.postMessage({ id: m.id, error: errorLine(e) } satisfies Reply),
  );
});

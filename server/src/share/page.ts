import { APP_VERSION, translate } from "@keyring-notes/core";
import { escapeHtml } from "@keyring-notes/markdown";
import { TEXT_SLOT } from "./render.js";
import { titleOf, type OpenPage } from "./service.js";
import type { Item } from "./store.js";

/** 바깥 화면의 HTML. 읽는 사람의 언어로 낸다 */
export type Lang = "en" | "ko";
const text = (lang: Lang, key: string, params?: Record<string, string | number>) => escapeHtml(translate(lang, `sharePage.${key}`, params));

/** 그린 HTML 에 남은 글의 자리(render.ts textSlot). 콜아웃의 이름은 앱과 같은 키를 쓴다 */
const fill = (html: string, lang: Lang) =>
  html.replace(TEXT_SLOT, (_, key: string) => (key.startsWith("callout.") ? escapeHtml(translate(lang, key)) : text(lang, key)));

const asset = (name: string) => `/s/_/${name}?v=${APP_VERSION}`;

function shell(lang: Lang, title: string, body: string, scripts = ""): string {
  return (
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer"><title>${title}</title>` +
    `<link rel="icon" href="data:,"><link rel="stylesheet" href="${asset("reader.css")}"></head><body>${body}${scripts}</body></html>`
  );
}

/** 닫힌 링크. 없는 주소, 중지, 만료, 멈춤, 뺀 노트, 꺼진 서버가 모두 이것이다 */
export const goneHtml = (lang: Lang): string =>
  shell(lang, text(lang, "gone"), `<div class="single"><main><h1>${text(lang, "gone")}</h1><p>${text(lang, "goneHint")}</p></main></div>`);

/** 비밀번호 입력. 노트의 제목은 입력하기 전에 보이지 않는다 */
export function passwordHtml(lang: Lang, action: string, error?: { key: "wrong" | "wait"; minutes?: number }): string {
  const wrong = error ? `<p class="error" id="e" role="alert">${text(lang, error.key, { count: error.minutes ?? 0 })}</p>` : "";
  return shell(
    lang,
    text(lang, "ask"),
    `<div class="single"><main><h1>${text(lang, "ask")}</h1><form method="post" action="${action}"><label for="p">${text(lang, "password")}</label>` +
      `<input id="p" name="password" type="password" autocomplete="off" required autofocus${error ? ' aria-invalid="true" aria-describedby="e"' : ""}>` +
      `${wrong}<button>${text(lang, "open")}</button></form></main></div>`,
  );
}

/** 공유한 노트의 목록. 공유하지 않은 중간 노트는 이름을 넣지 않고, 그 하위를 가장 가까운 공유한 상위 아래에 둔다 */
function tree(notes: Item[], current: Item, href: (i: Item) => string): string {
  const byPath = new Map(notes.map((n) => [n.path.replace(/\.md$/i, ""), n]));
  const kids = new Map<Item, Item[]>();
  for (const n of notes.slice(1)) {
    let up = n.path.replace(/\.md$/i, "");
    do up = up.slice(0, Math.max(0, up.lastIndexOf("/")));
    while (up && !byPath.has(up));
    const parent = byPath.get(up) ?? notes[0]!;
    kids.set(parent, [...(kids.get(parent) ?? []), n]);
  }
  const list = (ns: Item[]): string =>
    `<ul>${ns
      .map(
        (n) =>
          `<li><a href="${href(n)}"${n === current ? ' aria-current="page"' : ""}>${escapeHtml(titleOf(n.path))}</a>${kids.has(n) ? list(kids.get(n)!) : ""}</li>`,
      )
      .join("")}</ul>`;
  return list([notes[0]!]);
}

export function noteHtml(lang: Lang, address: string, nonce: string, { share, item, notes, html }: OpenPage): string {
  const href = (i: Item) => (i === notes[0] ? address : `${address}/${i.key}`);
  let nav = "";
  let steps = "";
  if (notes.length > 1) {
    const inner = `<nav aria-label="${text(lang, "notes")}">${tree(notes, item, href)}</nav>`;
    nav = `<details class="side-m"><summary>${text(lang, "notes")}</summary>${inner}</details><aside class="side">${inner}</aside>`;
    const at = notes.indexOf(item);
    const step = (n: Item | undefined, key: string) =>
      n ? `<a class="${key}" href="${href(n)}"><span>${text(lang, key)}</span>${escapeHtml(titleOf(n.path))}</a>` : "";
    steps = `<div class="steps">${step(notes[at - 1], "prev")}${step(notes[at + 1], "next")}</div>`;
  }
  const date =
    share.pinned && share.pinnedAt
      ? `<p>${text(lang, "version", { date: new Intl.DateTimeFormat(lang, { dateStyle: "long" }).format(share.pinnedAt) })}</p>`
      : "";
  const article = html === null ? `<p class="omitted">${text(lang, "broken")}</p>` : fill(html, lang);
  const title = escapeHtml(titleOf(item.path));
  const words = ["close", "copy", "copied", "zoom"].map((k) => ` data-${k}="${text(lang, k)}"`).join("");
  return shell(
    lang,
    title,
    `<div class="layout${nav ? " tree" : ""}">${nav}<main><header><h1 dir="auto">${title}</h1>${date}</header><article dir="auto">${article}</article>${steps}</main></div>`,
    `${article.includes('class="diagram"') ? `<script nonce="${nonce}" src="${asset("mermaid.js")}"></script>` : ""}` +
      `<script nonce="${nonce}" src="${asset("reader.js")}"${words}></script>`,
  );
}

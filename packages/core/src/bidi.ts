import { previewWikilinkSpans } from "./linkScan.js";

/** 오른쪽에서 왼쪽으로 쓰는 글자의 범위(정규식 글자 모음 안에 넣는다) */
export const RTL_RANGE = "\\u0590-\\u08FF\\uFB1D-\\uFDFF\\uFE70-\\uFEFF\\u{10800}-\\u{10FFF}\\u{1E800}-\\u{1EFFF}";
const RTL = new RegExp(`[${RTL_RANGE}]`, "u");

/** 오른쪽에서 왼쪽으로 쓰는 글자가 들었는가 */
export const hasRtl = (s: string): boolean => RTL.test(s);

/** 글의 한 조각. link: 위키링크라 방향을 격리해 그릴 것 */
export interface LinkPart {
  text: string;
  link?: true;
}

/**
 * 원문을 위키링크와 나머지로 나눈다(줄마다 본다). 조각을 이으면 원문 그대로다. 히브리어·아랍어 이름은 옆의 숫자 순서를 바꿔 보이게 하고,
 * 링크의 이름은 다른 노트의 이동을 따라 바뀌므로, 화면은 link 조각을 격리해 그린다(web 의 LinkText). 링크 안에 그런 글자가 없어도 줄에 있으면
 * 나눈다. 앞이 잘려 `[[` 없이 `]]` 로 시작하는 글(검색 결과)은 그 앞부분을 링크로 본다.
 * 여기서 격리 문자를 넣지 않는다 — 복사하거나 에이전트가 옮겨 적으면 보이지 않는 글자가 볼트에 남는다
 */
export function linkParts(s: string): LinkPart[] {
  if (!s) return [];
  if (!hasRtl(s)) return [{ text: s }];
  const out: LinkPart[] = [];
  const add = (text: string, link = false) => {
    const last = out.at(-1);
    if (!text) return;
    if (link) out.push({ text, link: true });
    else if (last && !last.link) last.text += text;
    else out.push({ text });
  };
  s.split("\n").forEach((line, i) => {
    if (i) add("\n");
    if (!hasRtl(line)) return add(line);
    const open = line.indexOf("[[");
    const close = line.indexOf("]]");
    let last = close >= 0 && (open < 0 || close < open) ? close + 2 : 0;
    add(line.slice(0, last), true);
    for (const [from, to] of previewWikilinkSpans(line)) {
      if (from < last) continue;
      add(line.slice(last, from));
      add(line.slice(from, to), true);
      last = to;
    }
    add(line.slice(last));
  });
  return out;
}

/** links(글 안의 자리 [처음, 다음], 앞에서부터)로 나눈다. 요약처럼 링크의 문법을 이미 걷은 글에 쓴다 */
export function partsAt(s: string, links: readonly (readonly [number, number])[] = []): LinkPart[] {
  const out: LinkPart[] = [];
  let last = 0;
  for (const [from, to] of links) {
    if (from > last) out.push({ text: s.slice(last, from) });
    out.push({ text: s.slice(from, to), link: true });
    last = to;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

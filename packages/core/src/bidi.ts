import { previewWikilinkSpans } from "./linkScan.js";

/** 오른쪽에서 왼쪽으로 쓰는 글자의 범위(정규식 글자 모음 안에 넣는다) */
export const RTL_RANGE = "\\u0590-\\u08FF\\uFB1D-\\uFDFF\\uFE70-\\uFEFF\\u{10800}-\\u{10FFF}\\u{1E800}-\\u{1EFFF}";
const RTL = new RegExp(`[${RTL_RANGE}]`, "u");

/** 오른쪽에서 왼쪽으로 쓰는 글자가 들었는가 */
export const hasRtl = (s: string): boolean => RTL.test(s);

/**
 * 글 한 조각을 방향 격리 문자로 두른다(CSS 의 unicode-bidi: isolate 와 같다). 히브리어·아랍어 이름은 옆의 숫자 순서를 바꿔 보이게 한다.
 * 화면에 보일 글에만 쓴다 — 볼트에 적거나 이름을 견주는 글에 쓰면 보이지 않는 글자가 남는다
 */
export const isolate = (s: string): string => (hasRtl(s) ? `\u2066${s}\u2069` : s);

/** 격리 문자를 걷는다. 화면에 보일 글(analyze 의 요약)을 볼트에 적을 때 */
export const withoutIsolates = (s: string): string => s.replace(/[\u2066\u2069]/g, "");

/**
 * 원문에서 위키링크마다 방향을 격리한다(줄마다 본다). 링크의 이름은 다른 노트의 이동을 따라 바뀌므로 링크 밖의 순서에 영향을 주면 안 된다.
 * 그래서 링크 안에 그런 글자가 없어도 줄에 있으면 두른다. 앞이 잘려 `[[` 없이 `]]` 로 시작하는 글(검색 결과)은 그 앞부분을 링크로 본다
 */
export function isolateLinks(s: string): string {
  if (!hasRtl(s)) return s;
  if (s.includes("\n")) return s.split("\n").map(isolateLinks).join("\n");
  const open = s.indexOf("[[");
  const close = s.indexOf("]]");
  let last = close >= 0 && (open < 0 || close < open) ? close + 2 : 0;
  let out = last ? `\u2066${s.slice(0, last)}\u2069` : "";
  for (const [from, to] of previewWikilinkSpans(s)) {
    if (from < last) continue;
    out += `${s.slice(last, from)}\u2066${s.slice(from, to)}\u2069`;
    last = to;
  }
  return out + s.slice(last);
}

import { classHighlighter, highlightCode } from "@lezer/highlight";
import { findLanguage } from "./codeLanguages.js";

export { CODE_ALIASES, findLanguage } from "./codeLanguages.js";

/**
 * 코드 블록을 편집 화면과 같은 lezer 파서·같은 tok-* 클래스로 칠한다(색은 styles.css 의 tok-* 규칙).
 * 언어 파서는 편집기와 같은 지연 로딩 청크(@codemirror/language-data)라 미리보기를 위해 따로 받는 것이 없다.
 */
export interface Piece {
  text: string;
  cls: string;
}

/** 코드 글을 lezer 파서로 나눈 조각. 언어를 모르면 null, 파서 청크를 불러오지 못하면(오프라인 등) 실패로 끝난다 — 실패는 다시 시도할 수 있어야 해서 null 과 가른다 */
export async function highlightPieces(code: string, lang: string): Promise<Piece[] | null> {
  const desc = findLanguage(lang);
  if (!desc) return null;
  const support = await desc.load();
  const out: Piece[] = [];
  const tree = support.language.parser.parse(code);
  highlightCode(
    code,
    tree,
    classHighlighter,
    (text, cls) => out.push({ text, cls }),
    () => out.push({ text: "\n", cls: "" }),
  );
  return out;
}

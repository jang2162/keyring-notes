import { Fragment } from "react";
import { linkParts, type LinkPart } from "@keyring-notes/core";

/**
 * 원문 한 덩어리를 일반 글로 보일 때: 위키링크마다 글의 방향을 격리한다(docs/guides/ui.md 「잠긴 노트」).
 * 격리 문자(U+2066·U+2069)를 넣지 않고 요소로 나눈다 — 문자는 화면에서 복사하면 따라가 파일에 남는다.
 * dir 은 편집기의 bidiIsolate 와 같은 방향이다(없으면 bdi 는 첫 글자를 보고 방향을 정해 링크의 별칭과 경로가 뒤바뀐다).
 * 세로 flex 상자에 바로 넣지 않는다 — 조각마다 줄이 갈린다
 */
export function LinkText({ text, parts = linkParts(text) }: { text: string; parts?: LinkPart[] }) {
  return parts.map((p, i) => (p.link ? <Isolated key={i}>{p.text}</Isolated> : <Fragment key={i}>{p.text}</Fragment>));
}

/** 노트 이름처럼 통째로 격리할 글 */
export const Isolated = ({ children }: { children: React.ReactNode }) => <bdi dir="ltr">{children}</bdi>;

import { parentOf, stemOf } from "./Tree";

/** 사람에게 보일 경로: `업무 › 회의 › 1월`. 노트의 `.md` 는 뺀다 */
export const pathLabel = (path: string): string => path.replace(/\.md$/i, "").split("/").join(" › ");
/** 그 노트가 든 폴더. 맨 위면 빈 글 */
export const placeLabel = (path: string): string => pathLabel(parentOf(path));
/** 여러 노트의 이름을 한 줄로: 셋까지 적고 나머지는 수로 */
export function namesLabel(paths: string[], more: (count: number) => string): string {
  const names = paths.slice(0, 3).map(stemOf).join(", ");
  return paths.length > 3 ? `${names} ${more(paths.length - 3)}` : names;
}

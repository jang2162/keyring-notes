import { generatedPaths, topicCandidate } from "@keyring-notes/core";

/** node 가 위키 토픽(SCHEMA.md 가 있는 폴더)의 wiki 폴더인가. 서버와 앱은 이 폴더를 옮기지 않는다(code wiki_folder_move) */
export function isWikiFolder(node: string, paths: string[]): boolean {
  const topic = topicCandidate(node);
  return topic !== null && node === `${topic}/wiki` && paths.includes(`${topic}/SCHEMA.md`);
}

/**
 * 토픽의 wiki 자리에 저절로 만든 index·log 만 있는가. 전에 토픽 밖으로 옮겨 버린 wiki 폴더를 도로 들일 수 있게,
 * 이때는 이름이 겹친 것으로 치지 않는다
 */
export function takesWikiFolder(node: string, paths: string[]): boolean {
  if (!isWikiFolder(node, paths)) return false;
  const generated = generatedPaths(topicCandidate(node)!);
  return paths.every((p) => (p !== `${node}.md` && !p.startsWith(`${node}/`)) || generated.includes(p));
}

import { isTauri } from "@tauri-apps/api/core";
import { api } from "./api";
import { clickLink, gathered, saveBlob, writeWithDialog } from "./saveFile";

/**
 * 노드를 ZIP 으로 저장한다. 서버 볼트는 브라우저의 내려받기로 흘려 받고, 기기 볼트는 여기서 만든다.
 * 돌려주는 것: started(브라우저가 받는 중)·saved·canceled(저장할 자리를 고르지 않음)
 */
export async function exportNodeZip(node: string): Promise<"started" | "saved" | "canceled"> {
  const made = await api.nodeZip(node);
  const name = `${node.split("/").pop()}.zip`;
  if (typeof made === "string") {
    clickLink(made, name);
    return "started";
  }
  if (isTauri()) return (await writeWithDialog(made, name, { name: "ZIP", extensions: ["zip"] })) ? "saved" : "canceled";
  // Blob 으로 넘긴 조각은 브라우저가 디스크로 내릴 수 있다
  const blobs: Blob[] = [];
  for await (const c of gathered(made)) blobs.push(new Blob([c]));
  saveBlob(new Blob(blobs, { type: "application/zip" }), name);
  return "saved";
}

import { isTauri } from "@tauri-apps/api/core";
import { api } from "./api";

/** 앱에서 파일에 한 번에 쓰는 크기. ZIP 조각은 수십 바이트짜리도 있어 조각마다 쓰면 느리다 */
const WRITE_SIZE = 4 * 1024 * 1024;

/** 조각을 size 이상으로 모은다(마지막은 남은 만큼) */
export async function* gathered(chunks: AsyncIterable<Uint8Array>, size = WRITE_SIZE): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  let parts: Uint8Array[] = [];
  let length = 0;
  const join = () => {
    const out = new Uint8Array(length);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    parts = [];
    length = 0;
    return out;
  };
  for await (const c of chunks) {
    parts.push(c);
    length += c.length;
    if (length >= size) yield join();
  }
  if (length) yield join();
}

function clickLink(href: string, name: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
}

/** 앱: 고른 자리에 이어 쓴다. 도중에 실패하면 반쪽 파일을 지운다 */
async function writeWithDialog(chunks: AsyncIterable<Uint8Array>, name: string): Promise<boolean> {
  const [{ save }, { remove, writeFile }] = await Promise.all([import("@tauri-apps/plugin-dialog"), import("@tauri-apps/plugin-fs")]);
  const path = await save({ defaultPath: name, filters: [{ name: "ZIP", extensions: ["zip"] }] });
  if (!path) return false;
  let first = true;
  try {
    for await (const c of gathered(chunks)) {
      await writeFile(path, c, { append: !first });
      first = false;
    }
  } catch (e) {
    if (!first) await remove(path).catch(() => undefined);
    throw e;
  }
  return true;
}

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
  if (isTauri()) return (await writeWithDialog(made, name)) ? "saved" : "canceled";
  // Blob 으로 넘긴 조각은 브라우저가 디스크로 내릴 수 있다
  const blobs: Blob[] = [];
  for await (const c of gathered(made)) blobs.push(new Blob([c]));
  const url = URL.createObjectURL(new Blob(blobs, { type: "application/zip" }));
  clickLink(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return "saved";
}

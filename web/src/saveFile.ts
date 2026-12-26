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

export function clickLink(href: string, name: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
}

/** 브라우저의 내려받기로 넘긴다 */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  clickLink(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** 앱: 고른 자리에 이어 쓴다. 도중에 실패하면 반쪽 파일을 지운다 */
export async function writeWithDialog(chunks: AsyncIterable<Uint8Array>, name: string, filter: { name: string; extensions: string[] }): Promise<boolean> {
  const [{ save }, { remove, writeFile }] = await Promise.all([import("@tauri-apps/plugin-dialog"), import("@tauri-apps/plugin-fs")]);
  const path = await save({ defaultPath: name, filters: [filter] });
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

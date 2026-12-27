import { MemoryStore } from "../src/index.js";
import { foldPath } from "../src/paths.js";

/** 대소문자와 자모 정규화를 가리지 않는 디스크(macOS, Windows). 있는 파일에 다른 철자로 쓰면 이름은 그대로고 내용만 바뀐다 */
export class FoldingStore extends MemoryStore {
  private key = (p: string) => [...this.files.keys()].find((k) => foldPath(k) === foldPath(p)) ?? p;
  override read = (p: string) => super.read(this.key(p));
  override write = async (p: string, d: Uint8Array) => ({ ...(await super.write(this.key(p), d)), path: p });
  override remove = (p: string) => super.remove(this.key(p));
}

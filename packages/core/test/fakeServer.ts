import { ConflictError, NotFoundError, sha256Hex, type RemoteFile, type RemoteVault } from "../src/index.js";

/** 서버와 같은 규칙(baseHash가 맞아야 씀)의 메모리 서버. */
export class FakeServer implements RemoteVault {
  readonly id = "https://notes.example";
  files = new Map<string, { content: string | Uint8Array; hash: string }>();
  offline = false;

  async put(path: string, content: string | Uint8Array) {
    this.files.set(path, { content, hash: await sha256Hex(content) });
  }
  text(path: string) {
    return this.files.get(path)?.content as string | undefined;
  }
  private check() {
    if (this.offline) throw new TypeError("fetch failed");
  }
  async manifest(): Promise<RemoteFile[]> {
    this.check();
    return [...this.files].map(([path, f]) => ({ path, hash: f.hash, size: f.content.length }));
  }
  async read(path: string) {
    this.check();
    const f = this.files.get(path);
    if (!f) throw new NotFoundError(path);
    return { content: f.content as string, hash: f.hash };
  }
  async readRaw(path: string) {
    this.check();
    const f = this.files.get(path);
    if (!f) throw new NotFoundError(path);
    return typeof f.content === "string" ? new TextEncoder().encode(f.content) : f.content;
  }
  async write(path: string, content: string, baseHash: string | null) {
    this.check();
    const cur = this.files.get(path)?.hash ?? null;
    if (cur !== baseHash) throw new ConflictError(cur);
    await this.put(path, content);
    return { hash: this.files.get(path)!.hash };
  }
  async putRaw(path: string, data: Uint8Array) {
    this.check();
    if (this.files.has(path)) throw new ConflictError(this.files.get(path)!.hash);
    await this.put(path, data);
    return { hash: this.files.get(path)!.hash };
  }
  async replaceRaw(path: string, data: Uint8Array, baseHash: string) {
    this.check();
    const cur = this.files.get(path)?.hash ?? null;
    if (cur === null) throw new NotFoundError(path);
    if (cur !== baseHash) throw new ConflictError(cur);
    await this.put(path, data);
    return { hash: this.files.get(path)!.hash };
  }
  async removeRaw(path: string, baseHash: string) {
    return this.remove(path, baseHash);
  }
  async remove(path: string, baseHash: string) {
    this.check();
    const cur = this.files.get(path)?.hash ?? null;
    if (cur !== baseHash) throw new ConflictError(cur);
    this.files.delete(path);
  }
  /** 받은 이동. 서버의 일괄 쓰기처럼 하나라도 어긋나면 아무것도 옮기지 않는다 */
  moved: [string, string][] = [];
  async move(moves: { from: string; to: string; baseHash: string }[]) {
    this.check();
    for (const m of moves) {
      const cur = this.files.get(m.from)?.hash ?? null;
      if (cur !== m.baseHash) throw new ConflictError(cur);
      if (this.files.has(m.to)) throw new ConflictError(this.files.get(m.to)!.hash);
    }
    for (const { from, to } of moves) {
      this.files.set(to, this.files.get(from)!);
      this.files.delete(from);
      this.moved.push([from, to]);
    }
  }
}

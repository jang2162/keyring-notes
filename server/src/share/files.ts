import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { ZipSource } from "@keyring-notes/core";

/** 쓰지 않는 blobs 를 치울 때 이보다 새것은 남긴다 */
const FRESH_MS = 3600_000;

/**
 * 공유가 조직 폴더(shares/)에 두는 것. 노트 백업에는 넣지 않는다.
 *
 * - `key`: 주소와 서명을 만드는 키. DB 만 얻은 쪽은 주소를 알 수 없고, 이 파일만 얻은 쪽은 어떤 공유가 있는지 모른다
 * - `closed`: 닫은 주소의 해시. 더하기만 한다. **DB 를 옛 덤프로 되돌려도 닫은 링크가 다시 열리지 않게 하는 것이 이 파일이다**
 * - `seen`: 공유가 마지막으로 본 볼트의 커밋. 켤 때 그 뒤의 일을 살핀다(ShareService 의 catchUp)
 * - `blobs/`: 고정한 글과 첨부. 이름이 내용의 sha256 이다
 */
export class ShareFiles {
  readonly closed = new Set<string>();
  private keyValue: Buffer | null = null;

  constructor(private dir: string) {}

  private at = (...names: string[]) => path.join(this.dir, ...names);
  private read = (name: string) =>
    readFile(this.at(name)).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });

  async load(): Promise<void> {
    this.keyValue = await this.read("key");
    for (const line of ((await this.read("closed"))?.toString("utf8") ?? "").split("\n")) if (line) this.closed.add(line);
  }

  /** 첫 공유를 만들 때 생긴다 */
  async makeKey(): Promise<Buffer> {
    if (this.keyValue) return this.keyValue;
    const key = randomBytes(32);
    await this.write("key", key);
    return (this.keyValue = key);
  }
  get key(): Buffer {
    if (!this.keyValue) throw new Error("the share key is missing");
    return this.keyValue;
  }

  async addClosed(hash: string): Promise<void> {
    if (this.closed.has(hash)) return;
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const f = await open(this.at("closed"), "a", 0o600);
    try {
      await f.write(`${hash}\n`);
      await f.sync();
    } finally {
      await f.close();
    }
    this.closed.add(hash);
  }

  seen = async (): Promise<string | null> => (await this.read("seen"))?.toString("utf8").trim() || null;
  setSeen = (rev: string): Promise<void> => this.write("seen", `${rev}\n`);

  private async write(name: string, data: string | Uint8Array): Promise<void> {
    await mkdir(path.dirname(this.at(name)), { recursive: true, mode: 0o700 });
    const tmp = `${this.at(name)}.tmp-${randomBytes(6).toString("hex")}`;
    try {
      const f = await open(tmp, "wx", 0o600);
      try {
        await f.writeFile(data);
        await f.sync();
      } finally {
        await f.close();
      }
      await rename(tmp, this.at(name));
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
  }

  /** 내용을 담고 그 이름을 돌려준다. 큰 첨부는 통째로 올리지 않는다 */
  async store(data: Uint8Array | ZipSource): Promise<string> {
    if (data instanceof Uint8Array) {
      const name = createHash("sha256").update(data).digest("hex");
      if ((await this.size(name)) !== data.byteLength) await this.write(path.join("blobs", name), data);
      return name;
    }
    await mkdir(this.at("blobs"), { recursive: true, mode: 0o700 });
    const tmp = this.at("blobs", `tmp-${randomBytes(6).toString("hex")}`);
    try {
      const hash = createHash("sha256");
      const f = await open(tmp, "wx", 0o600);
      try {
        for await (const chunk of data.read()) {
          hash.update(chunk);
          await f.write(chunk);
        }
        await f.sync();
      } finally {
        await f.close();
      }
      const name = hash.digest("hex");
      await rename(tmp, this.at("blobs", name));
      return name;
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
  }

  private size = (blob: string): Promise<number | null> =>
    stat(this.at("blobs", blob)).then(
      (s) => s.size,
      () => null,
    );
  text = (blob: string): Promise<string | null> => this.read(path.join("blobs", blob)).then((b) => b?.toString("utf8") ?? null);
  async source(blob: string): Promise<ZipSource | null> {
    const size = await this.size(blob);
    return size === null ? null : { size, read: () => createReadStream(this.at("blobs", blob)) };
  }

  /** used 에 없는 것을 지운다. 지운 수를 돌려준다 */
  async sweep(used: ReadonlySet<string>, now = Date.now()): Promise<number> {
    let removed = 0;
    for (const name of await readdir(this.at("blobs")).catch(() => [] as string[])) {
      if (used.has(name)) continue;
      const st = await stat(this.at("blobs", name)).catch(() => null);
      if (!st || now - st.mtimeMs < FRESH_MS) continue;
      await rm(this.at("blobs", name), { force: true });
      removed++;
    }
    return removed;
  }
}

import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";

const server = path.resolve(import.meta.dirname, "..");

export interface Result {
  code: number | null;
  out: string;
}

/** 실제 프로세스로 돌린다. 시험하는 쪽의 KEYRING_* 와 DB 주소는 물려주지 않는다 */
export function start(
  entry: "cli.ts" | "index.ts",
  args: string[],
  env: Record<string, string>,
): { child: ChildProcess; out: () => string; done: Promise<Result> } {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(KEYRING_|DATABASE_|PG)/.test(k)));
  const child = spawn(process.execPath, ["--conditions=keyring-source", "--import", "tsx", path.join(server, "src", entry), ...args], {
    cwd: server,
    env: { ...inherited, KEYRING_LANG: "en", KEYRING_UPDATE_URL: "", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  for (const s of [child.stdout!, child.stderr!]) s.on("data", (d) => (out += d));
  return { child, out: () => out, done: new Promise((resolve) => child.once("close", (code) => resolve({ code, out }))) };
}

export const cli = (args: string[], env: Record<string, string>): Promise<Result> => start("cli.ts", args, env).done;

export async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address() as net.AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

/** 폴더 아래 모든 파일의 해시 */
export async function hashes(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const file = path.join(e.parentPath, e.name);
    if (e.isFile())
      out[path.relative(dir, file)] = createHash("sha256")
        .update(await readFile(file))
        .digest("hex");
  }
  return out;
}

/** DB 앞에 두는 중계기. 끊으면 서버에게는 DB 가 죽은 것과 같다 */
export async function relay(target: URL) {
  const sockets = new Set<net.Socket>();
  const make = () =>
    net.createServer((a) => {
      const b = net.connect(Number(target.port), target.hostname);
      for (const s of [a, b]) {
        sockets.add(s);
        s.on("error", () => undefined).on("close", () => {
          sockets.delete(s);
          a.destroy();
          b.destroy();
        });
      }
      a.pipe(b).pipe(a);
    });
  let srv = make();
  const listen = (port: number) => new Promise<void>((r) => srv.listen(port, "127.0.0.1", r));
  await listen(0);
  const { port } = srv.address() as net.AddressInfo;
  const url = new URL(target);
  url.hostname = "127.0.0.1";
  url.port = String(port);
  const cut = async () => {
    const closed = new Promise((r) => srv.close(r));
    for (const s of sockets) s.destroy();
    await closed;
  };
  return {
    url: url.href,
    cut,
    restore: () => {
      srv = make();
      return listen(port);
    },
  };
}

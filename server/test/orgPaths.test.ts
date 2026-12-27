import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_ORG_ID } from "@sillplate/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PathEnv } from "../src/env.js";
import { loadEnv } from "../src/env.js";
import { openOrg } from "../src/org.js";
import { lockVault } from "../src/orgLock.js";
import { orgPaths, orgS3 } from "../src/orgPaths.js";
import { relocate } from "../src/relocate.js";
import { StartError } from "../src/startError.js";
import { tempDir } from "./helpers.js";

const OTHER = "00000000-0000-7000-8000-00000000000b";
let data: string;
let cleanup: () => Promise<void>;
beforeEach(async () => {
  const t = await tempDir("keyring-paths-");
  cleanup = t.cleanup;
  data = path.join(t.dir, "data");
  await mkdir(data);
});
afterEach(() => cleanup());

const own = () => path.join(data, "orgs", DEFAULT_ORG_ID);
const make = (...dirs: string[]) => Promise.all(dirs.map((d) => mkdir(path.join(data, d), { recursive: true })));

describe("기본 조직의 자리", () => {
  it("새로 설치하면 orgs/<조직>/ 이다", async () => {
    // 운영자가 넣는 것은 데이터로 보지 않는다
    await make("plugins", "lost+found");
    await writeFile(path.join(data, "s3.key"), "k");
    expect(orgPaths(DEFAULT_ORG_ID, { data })).toEqual({
      vault: path.join(own(), "vault"),
      config: path.join(own(), "config/keyring.json"),
      backups: path.join(own(), "backups"),
      index: path.join(own(), "vault/.keyring/index.db"),
      packages: path.join(own(), "packages"),
      shares: path.join(own(), "shares"),
    });
  });

  it.each(["vault", "config", "backups", "packages"])("옛 자리에 %s 하나만 있어도, 비어 있어도 옛 자리를 쓴다", async (folder) => {
    await make(folder);
    expect(orgPaths(DEFAULT_ORG_ID, { data })).toEqual({
      vault: path.join(data, "vault"),
      config: path.join(data, "config/keyring.json"),
      backups: path.join(data, "backups"),
      index: path.join(data, "vault/.keyring/index.db"),
      packages: path.join(data, "packages"),
      shares: path.join(data, "shares"),
    });
  });

  it("두 자리에 다 있으면 고르지 않고 멈춘다", async () => {
    await make("vault", `orgs/${DEFAULT_ORG_ID}/config`);
    expect(() => orgPaths(DEFAULT_ORG_ID, { data })).toThrow(StartError);
  });

  it("직접 정한 자리가 먼저고, 그것은 자리를 고르는 데 넣지 않는다", async () => {
    await make("vault", `orgs/${DEFAULT_ORG_ID}/config`);
    const vault = path.join(data, "vault");
    expect(orgPaths(DEFAULT_ORG_ID, { data, vault })).toMatchObject({
      vault,
      index: path.join(vault, ".keyring/index.db"),
      config: path.join(own(), "config/keyring.json"),
    });
  });

  it("KEYRING_DATA 가 없으면 지금처럼 저장소 폴더다", () => {
    const repo = path.resolve(import.meta.dirname, "../..");
    expect(orgPaths(DEFAULT_ORG_ID, {})).toMatchObject({ vault: path.join(repo, "vault"), packages: path.join(repo, "market-cache") });
  });
});

describe("다른 조직의 자리", () => {
  it("늘 자기 폴더 아래이고 기본 조직의 자리를 직접 정하는 변수를 따르지 않는다", async () => {
    await make("vault");
    const p = orgPaths(OTHER, { data, vault: "/elsewhere", config: "/elsewhere.json", backups: "/b", index: "/i", packages: "/p" });
    for (const v of Object.values(p)) expect(v.startsWith(path.join(data, "orgs", OTHER) + path.sep)).toBe(true);
  });

  it("UUID 가 아니면 거부한다", () => {
    for (const id of ["", "..", "../x", `${OTHER}/..`, "default", OTHER.toUpperCase(), `${OTHER}\n`]) {
      expect(() => orgPaths(id, { data })).toThrow(/not an org id/);
      expect(() => orgS3(null, id)).toThrow(/not an org id/);
    }
  });

  it("S3: 기본 조직은 지금 접두사 그대로, 다른 조직은 그 아래다", () => {
    const { s3 } = loadEnv({
      DATABASE_URL: "postgres://unused",
      KEYRING_S3_BUCKET: "b",
      KEYRING_S3_ACCESS_KEY_ID: "a",
      KEYRING_S3_SECRET_ACCESS_KEY: "s",
      KEYRING_S3_PREFIX: "notes",
    });
    expect(orgS3(s3, DEFAULT_ORG_ID)).toEqual(s3);
    expect(orgS3(s3, OTHER)).toEqual({ ...s3, prefix: `notes/orgs/${OTHER}/` });
    expect(orgS3(s3, DEFAULT_ORG_ID, true)).toEqual({ ...s3, prefix: `notes/orgs/${DEFAULT_ORG_ID}/` });
  });
});

describe("볼트 잠금", () => {
  it("한 번에 하나만 잡고, 풀면 다시 잡힌다", async () => {
    const unlock = await lockVault(data, 0);
    await expect(lockVault(data, 0)).rejects.toThrow(StartError);
    unlock();
    (await lockVault(data, 0))();
  });

  it("앞 버전이 쓰던 파일을 잠근다", async () => {
    const unlock = await lockVault(data, 0);
    const held = new DatabaseSync(path.join(data, ".keyring/server.lock"));
    expect(() => held.exec("BEGIN EXCLUSIVE")).toThrow(/locked/);
    unlock();
    held.exec("BEGIN EXCLUSIVE");
    held.close();
  });

  it("잠금 파일을 쓸 수 없는 곳에서는 알리고 그대로 뜬다", async () => {
    await make(".keyring/server.lock");
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    (await lockVault(data, 0))();
    expect(warned).toHaveBeenCalledOnce();
    warned.mockRestore();
  });

  it("다른 프로세스가 쥐고 있으면 못 잡고, 그 프로세스가 강제로 죽으면 풀린다", async () => {
    await make(".keyring");
    const code = `const {DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(process.argv[1]);d.exec("BEGIN EXCLUSIVE");console.log("ok");setInterval(()=>{},1e3)`;
    const child = spawn(process.execPath, ["-e", code, path.join(data, ".keyring/server.lock")], { stdio: ["ignore", "pipe", "ignore"] });
    await new Promise((r) => child.stdout.once("data", r));
    await expect(lockVault(data, 0)).rejects.toThrow(StartError);
    const gone = new Promise((r) => child.once("exit", r));
    child.kill("SIGKILL");
    await gone;
    (await lockVault(data, 1000))();
  });
});

/** 폴더 아래 모든 파일의 해시. 잠금 파일은 뺀다 */
async function hashes(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const file = path.join(e.parentPath, e.name);
    if (!e.isFile() || e.name.startsWith("server.lock")) continue;
    out[path.relative(dir, file)] = createHash("sha256")
      .update(await readFile(file))
      .digest("hex");
  }
  return out;
}

describe("data relocate", () => {
  const env = (): PathEnv => ({ data });
  const open = () =>
    openOrg({
      id: DEFAULT_ORG_ID,
      paths: orgPaths(DEFAULT_ORG_ID, env()),
      s3: null,
      env: loadEnv({ DATABASE_URL: "postgres://unused", KEYRING_SCHEDULER: "0", KEYRING_BACKUP_SCHEDULER: "0" }),
      log: () => undefined,
    });
  /** 노트와 이력, 비밀번호, 백업이 있는 옛 자리의 서버 */
  async function seed() {
    await make("vault");
    const org = await open();
    org.config.setPassword("correct horse");
    await org.vault.batch([{ op: "write", path: "W/a.md", content: "# A\n", baseHash: null }], { name: "me", email: "me@t" });
    await org.backups.create("manual");
    await org.close();
  }

  it("옮겨도 노트·이력·비밀번호·백업이 그대로 열리고, 되돌리면 모든 파일이 처음과 같다", async () => {
    await seed();
    const before = await hashes(data);
    const head = () =>
      execFileSync("git", ["--git-dir", path.join(orgPaths(DEFAULT_ORG_ID, env()).vault, ".history"), "rev-parse", "HEAD"], { encoding: "utf8" });
    const rev = head();
    expect((await relocate(env())).map((m) => path.relative(data, m.to))).toEqual(
      ["vault", "config", "backups", "packages"].map((f) => `orgs/${DEFAULT_ORG_ID}/${f}`),
    );
    expect(await hashes(own())).toEqual(before);
    expect(head()).toBe(rev);
    await relocate(env(), { undo: true });
    expect(await hashes(data)).toEqual(before);
    expect(await readdir(data)).not.toContain("orgs");

    await relocate(env());
    const org = await open();
    expect(org.paths.vault).toBe(path.join(own(), "vault"));
    expect((await org.vault.read("W/a.md")).content).toContain("# A");
    expect(await org.config.checkPassword("correct horse")).toBe(true);
    expect(await org.backups.list()).toHaveLength(1);
    await org.close();
  });

  it("--dry-run 은 아무것도 옮기지 않는다", async () => {
    await seed();
    const before = await hashes(data);
    expect(await relocate(env(), { dryRun: true })).toHaveLength(4);
    expect(await hashes(data)).toEqual(before);
  });

  it("서버가 켜져 있거나 옮길 자리에 무엇이 있으면 옮기지 않는다", async () => {
    await seed();
    const unlock = await lockVault(path.join(data, "vault"));
    await expect(relocate(env(), { waitMs: 0 })).rejects.toThrow(StartError);
    unlock();
    await make(`orgs/${DEFAULT_ORG_ID}/backups`);
    const before = await hashes(data);
    await expect(relocate(env())).rejects.toThrow(StartError);
    expect(await hashes(data)).toEqual(before);
  });

  it("직접 정한 자리는 두고 나머지만 옮긴다", async () => {
    await seed();
    const vault = path.join(data, "vault");
    const moves = await relocate({ data, vault });
    expect(moves.map((m) => path.basename(m.from))).toEqual(["config", "backups", "packages"]);
    expect(orgPaths(DEFAULT_ORG_ID, { data, vault })).toMatchObject({ vault, config: path.join(own(), "config/keyring.json") });
  });

  it("옮길 것이 없으면 아무것도 하지 않고, KEYRING_DATA 가 없으면 거부한다", async () => {
    expect(await relocate(env())).toEqual([]);
    expect(await readdir(data)).toEqual([]);
    await expect(relocate({})).rejects.toThrow(StartError);
    await rm(data, { recursive: true, force: true });
  });
});

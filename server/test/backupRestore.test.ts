import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { withoutEdited } from "@keyring-notes/core";
import * as tar from "tar";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BackupService } from "../src/backup.js";
import { BLOB_INDEX, BlobStore } from "../src/blobs.js";
import { ConfigStore } from "../src/config.js";
import { gitEnv } from "../src/git.js";
import { S3Client } from "../src/s3.js";
import { ScopedVault } from "../src/scoped.js";
import { hashContent } from "../src/vault.js";
import { startFakeS3 } from "./fakeS3.js";
import { openVault, ownerPrincipal, tempDir } from "./helpers.js";

// 백업은 바깥에서 온 파일이다(docs/guides/development.md 「구조」). 복원이 볼트의 노트와 첨부 말고 다른 것을 바꾸지 않는지 본다.

let root: string;
let cleanup: () => Promise<void>;
let server: Awaited<ReturnType<typeof openServer>>;

async function openServer(name: string, s3?: S3Client) {
  const v = await openVault(path.join(root, name, "vault"), { init: false });
  const config = new ConfigStore(path.join(root, name, "config", "keyring.json"));
  const blobs = s3 ? new BlobStore(v.vault, s3, 10) : null;
  await v.wiki.prepare();
  if (blobs) await blobs.attach();
  await v.vault.init();
  await v.wiki.init();
  const backups = new BackupService(v.vault, config, path.join(root, name, "backups"), () => v.wiki.resync());
  backups.blobs = blobs;
  return { ...v, config, blobs, backups, owner: new ScopedVault(v.vault, ownerPrincipal, v.index, v.wiki) };
}

beforeEach(async () => {
  const t = await tempDir("keyring-restore-test-");
  root = t.dir;
  cleanup = t.cleanup;
  server = await openServer("a");
  server.config.setPassword("correct horse");
  await server.owner.write("노트/a.md", "# A\n원래 내용\n", null);
});
afterEach(async () => {
  server.index.close();
  await cleanup();
});

const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };

interface Entry {
  path: string;
  content?: string;
  /** 기본 100644. 링크는 120000, 하위 저장소는 160000 */
  mode?: string;
}

/** 서버를 거치지 않고 만든 백업 파일. 받는 쪽 서버의 백업 폴더 밖에 둔다 */
async function craft(entries: Entry[], opts: { manifest?: Record<string, unknown>; config?: unknown; configLink?: string } = {}): Promise<string> {
  const dir = await mkdtemp(path.join(root, "craft-"));
  const git = (args: string[], input?: string) => execFileSync("git", args, { cwd: dir, env: ENV, input, encoding: "utf8" }).trim();
  git(["init", "-q", "-b", "main"]);
  for (const e of [{ path: "노트/백업.md", content: "# 백업\n" }, ...entries]) {
    const oid = e.mode === "160000" ? "1".repeat(40) : git(["hash-object", "-w", "--stdin"], e.content ?? "x");
    git(["update-index", "--add", "--cacheinfo", `${e.mode ?? "100644"},${oid},${e.path}`]);
  }
  const head = git(["commit-tree", git(["write-tree"]), "-m", "x"]);
  git(["update-ref", "refs/heads/main", head]);
  git(["bundle", "create", "-q", "vault.bundle", "--all"]);
  const manifest = {
    format: "keyring-backup",
    version: 1,
    appVersion: "0.15.0",
    kind: "manual",
    createdAt: "2026-12-01T00:00:00.000Z",
    head,
    commits: 1,
    includesConfig: opts.config !== undefined || opts.configLink !== undefined,
    ...opts.manifest,
  };
  await writeFile(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  const files = ["manifest.json", "vault.bundle"];
  if (opts.configLink) await symlink(opts.configLink, path.join(dir, "config.json"));
  else if (opts.config !== undefined) await writeFile(path.join(dir, "config.json"), JSON.stringify(opts.config));
  if (manifest.includesConfig) files.push("config.json");
  const file = path.join(dir, "backup.tar.gz");
  await tar.create({ gzip: true, file, cwd: dir, portable: true }, files);
  return file;
}

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false,
  );

/** 올리고 복원한다. 거부되고, 볼트·이력·백업 목록·설정이 그대로여야 한다 */
async function refused(s: typeof server, file: string, code: string, opts: { restoreConfig?: boolean } = {}) {
  const gitDir = path.join(s.vault.root, ".history");
  const before = {
    head: await s.vault.git.head(),
    gitConfig: await readFile(path.join(gitDir, "config"), "utf8"),
    config: JSON.stringify(s.config.get()),
  };
  const imported = await s.backups.importFile(file);
  await expect(s.backups.restore(imported.name, opts)).rejects.toMatchObject({ code });
  expect(await s.vault.git.head()).toBe(before.head);
  expect(await readFile(path.join(gitDir, "config"), "utf8")).toBe(before.gitConfig);
  expect(JSON.stringify(s.config.get())).toBe(before.config);
  expect(withoutEdited((await s.owner.read("노트/a.md")).content)).toBe("# A\n원래 내용\n");
  expect(await exists(path.join(s.vault.root, "노트/백업.md"))).toBe(false);
  expect((await s.backups.list()).map((b) => b.name)).toEqual([imported.name]);
  // 거부한 백업의 이력을 가리키는 ref 가 남으면 다음 백업에 섞여 나간다
  expect((await s.vault.git.raw(["for-each-ref", "refs/keyring/"])).stdout).toBe("");
}

describe("조작한 백업의 복원", () => {
  it("보통 백업은 복원된다(아래 시험의 틀이 맞는지)", async () => {
    const b = await server.backups.importFile(await craft([]));
    await server.backups.restore(b.name);
    expect((await server.owner.read("노트/백업.md")).content).toBe("# 백업\n");
  });

  it.each([".history/config", ".history", ".HISTORY/config", ".Histo\u200cry/config", ".keyring/index.db", ".trash/a.md"])(
    "서버가 쓰는 폴더(%s)가 든 백업을 거부한다",
    async (p) => {
      await refused(server, await craft([{ path: p, content: "바뀌면 안 된다" }]), "backup_unsafe_path");
    },
  );

  it.each(["keyring-settings.md", "노트/링크.md"])("심볼릭 링크(%s)가 든 백업을 거부한다", async (p) => {
    const secret = path.join(root, "secret.md");
    await writeFile(secret, "볼트 밖");
    await refused(server, await craft([{ path: p, content: secret, mode: "120000" }]), "backup_unsafe_link");
  });

  it("하위 저장소가 든 백업을 거부한다", async () => {
    await refused(server, await craft([{ path: "노트/저장소", mode: "160000" }]), "backup_unsafe_link");
  });

  /** S3 에 첨부 하나를 둔 서버. 볼트 밖에 쓰는지 볼 파일의 자리를 함께 준다 */
  async function withBlob(run: (s: Awaited<ReturnType<typeof openServer>>, blob: { sha256: string; size: number }, outside: string) => Promise<void>) {
    const fake = await startFakeS3();
    try {
      const s3 = new S3Client(fake.config);
      const s = await openServer("b", s3);
      try {
        await s.owner.write("노트/a.md", "# A\n원래 내용\n", null);
        const data = Buffer.alloc(50, 7);
        const sha256 = hashContent(data);
        await s3.put(s3.key(`blobs/${sha256.slice(0, 2)}/${sha256}`), data);
        await run(s, { sha256, size: 50 }, path.join(root, "b", "outside.bin"));
      } finally {
        s.index.close();
      }
    } finally {
      await fake.close();
    }
  }

  // 경로마다 시험을 나눈다: 백업을 만들고 받는 데 git 을 여러 번 띄워, 한 시험에 모으면 바쁜 컴퓨터에서 시간 제한을 넘긴다
  it.each([
    ["../outside.bin", () => "../outside.bin"],
    ["절대 경로", (outside: string) => outside],
    [".history/config", () => ".history/config"],
    ["노트/../../outside.bin", () => "노트/../../outside.bin"],
    ["줄바꿈", () => "a.png\n*"],
  ])("첨부 목록이 볼트 밖이나 숨김 폴더를 가리키면 거부하고, 밖에 쓰지 않는다: %s", async (_, at) => {
    await withBlob(async (s, blob, outside) => {
      const index = JSON.stringify({ version: 1, files: { [at(outside)]: blob } });
      await refused(s, await craft([{ path: BLOB_INDEX, content: index }]), "backup_unsafe_path");
      expect(await exists(outside)).toBe(false);
    });
  });

  it("이미 볼트에 놓인 첨부 목록도 읽을 때 걸러, 복원이 볼트 밖의 파일을 지우지 않는다", async () => {
    await withBlob(async (s, blob, outside) => {
      await writeFile(outside, "그대로");
      await writeFile(path.join(s.vault.root, BLOB_INDEX), JSON.stringify({ files: { "../outside.bin": blob } }));
      await s.blobs!.attach();
      expect(s.blobs!.status().count).toBe(0);
      const good = await s.backups.importFile(await craft([]));
      await s.backups.restore(good.name);
      expect(await readFile(outside, "utf8")).toBe("그대로");
    });
  });

  it.each([
    ["kind", "../../../escaped"],
    ["head", "--mixed"],
    ["head", "HEAD"],
    ["createdAt", "어제"],
  ])("manifest 의 %s 가 정한 꼴이 아니면 받지 않는다", async (field, value) => {
    const file = await craft([], { manifest: { [field]: value } });
    const before = await readdir(root);
    await expect(server.backups.importFile(file)).rejects.toMatchObject({ code: "backup_file_invalid" });
    expect(await readdir(root)).toEqual(before);
    // 백업 폴더에 직접 넣은 파일도 같다
    await mkdir(server.backups.dir, { recursive: true });
    const name = "keyring-20261201-000000-manual.tar.gz";
    await writeFile(path.join(server.backups.dir, name), await readFile(file));
    await expect(server.backups.restore(name)).rejects.toMatchObject({ code: "backup_format" });
  });
});

describe("백업의 설정 파일", () => {
  const TOKEN_HASH = "a".repeat(64);
  const hash = (n: string) => `scrypt$${n}$8$1$${Buffer.alloc(16).toString("base64url")}$${Buffer.alloc(32).toString("base64url")}`;

  it.each<[string, unknown]>([
    ["빈 비밀번호 해시(아무 비밀번호나 통과)", { owner: { name: "me", passwordHash: "scrypt$16384$8$1$AAAA$" } }],
    ["너무 큰 scrypt 비용", { owner: { name: "me", passwordHash: hash("1073741824") } }],
    ["글이 아닌 비밀번호 해시", { owner: { name: "me", passwordHash: 1 } }],
    ["제어 문자가 든 소유자 이름", { owner: { name: "me\u0000", passwordHash: null } }],
    ["글이 아닌 토큰 해시", { agents: [{ name: "a", tokenHash: 1, rules: {} }] }],
    ["글이 아닌 에이전트 이름", { agents: [{ name: ["a"], tokenHash: TOKEN_HASH, rules: {} }] }],
    ["객체가 아닌 설정", []],
  ])("%s: 노트를 바꾸기 전에 거부한다", async (_name, config) => {
    await refused(server, await craft([], { config }), "config.restore_invalid", { restoreConfig: true });
    expect(await server.config.checkPassword("correct horse")).toBe(true);
  });

  it("해시 길이가 0 인 비밀번호 해시는 설정 파일에 있어도 통과시키지 않는다", async () => {
    server.config.update((c) => {
      c.owner.passwordHash = "scrypt$16384$8$1$AAAA$";
    });
    expect(await server.config.checkPassword("아무거나")).toBe(false);
  });

  it("설정 자리의 링크는 따라가지 않는다", async () => {
    const other = path.join(root, "other.json");
    await writeFile(other, JSON.stringify({ owner: { name: "링크", passwordHash: null } }));
    await refused(server, await craft([], { configLink: other }), "backup_format", { restoreConfig: true });
  });
});

describe("git 자식 프로세스", () => {
  it("서버의 비밀을 환경 변수로 넘기지 않는다", () => {
    const secrets = { KEYRING_S3_SECRET_ACCESS_KEY: "s", AWS_SECRET_ACCESS_KEY: "s", KEYRING_EMBED_KEY: "s" };
    const before = { ...process.env };
    Object.assign(process.env, secrets);
    try {
      const env = gitEnv({ GIT_AUTHOR_NAME: "me" });
      for (const k of Object.keys(secrets)) expect(env).not.toHaveProperty(k);
      expect(env).toMatchObject({ PATH: process.env.PATH, GIT_TERMINAL_PROMPT: "0", GIT_AUTHOR_NAME: "me" });
    } finally {
      for (const k of Object.keys(secrets)) {
        if (before[k] === undefined) delete process.env[k];
        else process.env[k] = before[k];
      }
    }
  });
});

describe("이미 만든 백업", () => {
  // 그 판의 서버가 만든 백업(비밀번호 "fixture password", 에이전트·기기 하나씩, .obsidian/ 포함)
  it.each(["v0.14.1", "v0.15.0"])("%s 가 만든 백업을 설정까지 복원하고 되돌린다", async (version) => {
    const b = await server.backups.importFile(path.join(import.meta.dirname, "fixtures/backups", `${version}.tar.gz`));
    expect(b).toMatchObject({ appVersion: version.slice(1), kind: "manual", includesConfig: true });
    const r = await server.backups.restore(b.name, { restoreConfig: true });
    expect(withoutEdited((await server.owner.read("노트/a.md")).content)).toBe("# A\n둘째 내용\n");
    expect(await server.owner.history("노트/a.md")).toHaveLength(2);
    expect(await readFile(path.join(server.vault.root, "노트/그림.png"))).toEqual(Buffer.from([1, 2, 3]));
    expect(await readFile(path.join(server.vault.root, ".obsidian/app.json"), "utf8")).toBe("{}");
    expect(await server.config.checkPassword("fixture password")).toBe(true);
    expect(server.config.get().agents.map((a) => a.name)).toEqual(["wiki-agent"]);
    expect(server.config.get().devices).toHaveLength(1);
    await server.backups.restore(r.preRestoreBackup!, { restoreConfig: true });
    expect(withoutEdited((await server.owner.read("노트/a.md")).content)).toBe("# A\n원래 내용\n");
    expect(await server.config.checkPassword("correct horse")).toBe(true);
  });

  it("점 폴더(.obsidian)와 점 파일이 그대로 돌아온다", async () => {
    await mkdir(path.join(server.vault.root, ".obsidian"), { recursive: true });
    await writeFile(path.join(server.vault.root, ".obsidian/app.json"), "{}");
    await writeFile(path.join(server.vault.root, ".gitignore"), "*.tmp\n");
    await mkdir(path.join(server.vault.root, "노트/.history"), { recursive: true });
    await writeFile(path.join(server.vault.root, "노트/.history/x"), "맨 위가 아니면 노트 폴더의 파일이다");
    const b = await server.backups.create("manual");
    await rm(path.join(server.vault.root, ".obsidian"), { recursive: true });
    await rm(path.join(server.vault.root, ".gitignore"));
    await server.backups.restore(b.name);
    expect(await readFile(path.join(server.vault.root, ".obsidian/app.json"), "utf8")).toBe("{}");
    expect(await readFile(path.join(server.vault.root, ".gitignore"), "utf8")).toBe("*.tmp\n");
    expect(await exists(path.join(server.vault.root, "노트/.history/x"))).toBe(true);
  });
});

describe("로그인 쿠키의 서명 키", () => {
  const configIn = async (name: string) => {
    const dir = await mkdtemp(path.join(root, "key-"));
    try {
      await tar.extract({ file: path.join(server.backups.dir, name), cwd: dir });
      return await readFile(path.join(dir, "config.json"), "utf8");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  /** 그 키를 얻은 사람이 만들 수 있는 쿠키 */
  const forge = (key: string) => {
    const payload = `owner.${Date.now() + 60_000}`;
    return `${payload}.${createHmac("sha256", key).update(payload).digest("base64url")}`;
  };

  it("새 백업에 넣지 않고, 그 백업을 복원하면 비밀번호와 토큰은 돌아오고 키는 새로 만든다", async () => {
    const cookie = server.config.issueSession().value;
    const { sessionKey, sessionSecret } = server.config.get();
    const b = await server.backups.create("manual");
    const text = await configIn(b.name);
    expect(text).not.toContain(sessionKey);
    expect(text).not.toContain(sessionSecret);
    expect(Object.keys(JSON.parse(text)).filter((k) => /session/i.test(k))).toEqual([]);
    expect(server.config.verifySession(cookie)).toBe(true);
    await server.backups.restore(b.name, { restoreConfig: true });
    expect(await server.config.checkPassword("correct horse")).toBe(true);
    expect(server.config.verifySession(cookie)).toBe(false);
    expect(server.config.verifySession(server.config.issueSession().value)).toBe(true);
  });

  it("옛 백업에 든 키로 서명한 쿠키는 복원 뒤에도 받지 않는다", async () => {
    const b = await server.backups.importFile(path.join(import.meta.dirname, "fixtures/backups/v0.15.0.tar.gz"));
    const { sessionSecret } = JSON.parse(await configIn(b.name));
    expect(sessionSecret).toMatch(/^[0-9a-f]{64}$/);
    await server.backups.restore(b.name, { restoreConfig: true });
    expect(await server.config.checkPassword("fixture password")).toBe(true);
    expect(server.config.verifySession(forge(sessionSecret))).toBe(false);
    expect(server.config.get().sessionSecret).not.toBe(sessionSecret);
  });

  it("0.15.1 이 쓰던 설정: 옛 키로 만든 쿠키를 받지 않고, 처음 로그인할 때 키를 만들고, 나머지는 그대로 둔다", async () => {
    const file = path.join(root, "old.json");
    const { sessionKey: _, ...old } = server.config.get();
    await writeFile(file, JSON.stringify(old));
    const config = new ConfigStore(file);
    expect(config.verifySession(forge(old.sessionSecret))).toBe(false);
    // 읽기만 해서는 파일을 고치지 않는다
    expect(await readFile(file, "utf8")).toBe(JSON.stringify(old));
    const cookie = config.issueSession().value;
    const { sessionKey, sessionSecret, ...now } = new ConfigStore(file).get();
    expect(new ConfigStore(file).verifySession(cookie)).toBe(true);
    expect(sessionSecret).not.toBe(old.sessionSecret);
    expect(sessionKey).not.toBe(sessionSecret);
    const { sessionSecret: _a, ...kept } = old;
    expect(now).toEqual(kept);
    // 0.15.1 이 백업에 넣는 것은 sessionSecret 뿐이다. 그것으로는 들어올 수 없다
    expect(config.verifySession(forge(sessionSecret))).toBe(false);
  });
});

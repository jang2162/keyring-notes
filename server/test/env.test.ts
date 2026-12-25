import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EnvError, loadEnv, schema } from "../src/env.js";
import { serverLanguage, serverText, setServerLanguage } from "../src/lang.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

const before = serverLanguage();
beforeAll(() => setServerLanguage("en"));
afterAll(() => setServerLanguage(before));

/** docker-compose.yml 이 .env 없이 컨테이너에 넘기는 값(대부분 빈 글). 0.15.1 의 파일을 그대로 옮긴 것이다 */
const COMPOSE_0_15_1 = {
  KEYRING_DATA: "/data",
  KEYRING_HOST: "0.0.0.0",
  KEYRING_PORT: "8787",
  KEYRING_WEB_DIST: "/app/web/dist",
  KEYRING_PUBLIC_URL: "",
  KEYRING_ALLOWED_HOSTS: "",
  KEYRING_FETCH_ALLOW_PRIVATE: "0",
  KEYRING_MARKET_ALLOW_HTTP: "0",
  KEYRING_MARKET_ALLOW_PRIVATE: "0",
  KEYRING_WEBHOOK_ALLOW_PRIVATE: "",
  KEYRING_S3_BUCKET: "",
  KEYRING_S3_ACCESS_KEY_ID: "",
  KEYRING_S3_SECRET_ACCESS_KEY: "",
  KEYRING_S3_REGION: "",
  KEYRING_S3_ENDPOINT: "",
  KEYRING_S3_PREFIX: "",
  KEYRING_S3_PATH_STYLE: "",
  KEYRING_S3_BLOBS: "0",
  KEYRING_S3_BLOB_MIN_KB: "",
  KEYRING_S3_ENCRYPTION_KEY: "",
  KEYRING_S3_ENCRYPTION_KEY_FILE: "",
  KEYRING_EMBED_URL: "",
  KEYRING_EMBED_MODEL: "",
  KEYRING_EMBED_KEY: "",
  KEYRING_SCHEDULER: "",
  KEYRING_BACKUP_SCHEDULER: "",
  TZ: "Asia/Seoul",
};
const S3 = { KEYRING_S3_BUCKET: "b", KEYRING_S3_ACCESS_KEY_ID: "a", KEYRING_S3_SECRET_ACCESS_KEY: "s" };

const problems = (raw: Record<string, string>): string[] => {
  try {
    loadEnv(raw);
  } catch (e) {
    if (e instanceof EnvError) return e.problems;
    throw e;
  }
  return [];
};

describe("환경 변수", () => {
  it("0.15.1 의 compose 가 넘기던 값으로 그때와 같은 설정이 된다", () => {
    expect(loadEnv(COMPOSE_0_15_1)).toMatchObject({
      host: "0.0.0.0",
      port: 8787,
      publicUrl: undefined,
      allowedHosts: [],
      updateUrl: "https://api.github.com/repos/jang2162/keyring-notes/releases/latest",
      paths: { data: "/data", vault: undefined },
      pluginsDir: "/data/plugins",
      webDist: "/app/web/dist",
      scheduler: true,
      backupScheduler: true,
      fetchAllowPrivate: false,
      marketAllowHttp: false,
      marketAllowPrivate: false,
      webhookAllowPrivate: true,
      embed: null,
      s3: null,
      s3Secret: null,
      blobMinBytes: null,
    });
  });

  it("아무것도 없으면 이 컴퓨터에서만 열린다", () => {
    expect(loadEnv({})).toMatchObject({ host: "127.0.0.1", port: 8787, publicUrl: undefined, allowedHosts: [] });
  });

  it("주소를 직접 정했을 때만 호스트를 제한한다", () => {
    for (const name of ["PUBLIC_URL", "KEYRING_PUBLIC_URL"]) {
      expect(loadEnv({ [name]: "https://notes.example.com/" })).toMatchObject({ publicUrl: "https://notes.example.com", allowedHosts: ["notes.example.com"] });
    }
    expect(loadEnv({ PUBLIC_URL: "https://a.example", KEYRING_ALLOWED_HOSTS: " b.example , c.example" }).allowedHosts).toEqual(["b.example", "c.example"]);
  });

  it("업데이트 주소는 빈 값과 없음을 가른다", () => {
    expect(loadEnv({ KEYRING_UPDATE_URL: "" }).updateUrl).toBe("");
    expect(loadEnv({}).updateUrl).toMatch(/releases\/latest$/);
  });

  it("켜고 끄는 값은 true·false 와 1·0 을 받는다", () => {
    for (const [value, on] of [
      ["1", true],
      ["true", true],
      ["0", false],
      ["false", false],
    ] as const) {
      const e = loadEnv({
        KEYRING_SCHEDULER: value,
        KEYRING_BACKUP_SCHEDULER: value,
        KEYRING_FETCH_ALLOW_PRIVATE: value,
        KEYRING_WEBHOOK_ALLOW_PRIVATE: value,
      });
      expect([e.scheduler, e.backupScheduler, e.fetchAllowPrivate, e.webhookAllowPrivate]).toEqual([on, on, on, on]);
    }
    expect(problems({ KEYRING_SCHEDULER: "off" })).toEqual(["KEYRING_SCHEDULER: use true or false"]);
  });

  it("S3: AWS_* 를 대신 읽고, 첨부 기준은 켰을 때만 정한다", () => {
    const e = loadEnv({ KEYRING_S3_BUCKET: "b", AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "s", AWS_REGION: "eu-west-1" });
    expect(e.s3).toMatchObject({ bucket: "b", accessKeyId: "a", secretAccessKey: "s", region: "eu-west-1", pathStyle: false, prefix: "keyring/" });
    expect(e.blobMinBytes).toBeNull();
    expect(loadEnv({ ...S3, KEYRING_S3_BLOBS: "1" }).blobMinBytes).toBe(256 * 1024);
    expect(loadEnv({ ...S3, KEYRING_S3_ENDPOINT: "http://seaweedfs:8333" }).s3?.pathStyle).toBe(true);
    expect(loadEnv({ ...S3, KEYRING_S3_ENDPOINT: "http://seaweedfs:8333", KEYRING_S3_PATH_STYLE: "0" }).s3?.pathStyle).toBe(false);
    expect(problems({ KEYRING_S3_BUCKET: "b" })).toHaveLength(1);
    expect(problems({ KEYRING_S3_ENCRYPTION_KEY: "long enough key" })).toHaveLength(1);
  });

  it("암호화 키: 파일과 값을 함께 주면 파일을 쓰고, 앞뒤 공백을 뗀다", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "kn-env-"));
    try {
      const file = path.join(dir, "s3.key");
      writeFileSync(file, "  key from the file \n\n");
      const warnings: string[] = [];
      const e = loadEnv({ ...S3, KEYRING_S3_ENCRYPTION_KEY: "key from the value", KEYRING_S3_ENCRYPTION_KEY_FILE: file }, (w) => warnings.push(w));
      expect(e.s3Secret).toBe("key from the file");
      expect(warnings).toEqual(["KEYRING_S3_ENCRYPTION_KEY is ignored because KEYRING_S3_ENCRYPTION_KEY_FILE is set."]);
      expect(problems({ ...S3, KEYRING_S3_ENCRYPTION_KEY_FILE: path.join(dir, "none") })[0]).toMatch(/could not read the file/);
      expect(problems({ ...S3, KEYRING_S3_ENCRYPTION_KEY: "short" })).toEqual(["KEYRING_S3_ENCRYPTION_KEY: use at least 12 characters"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("틀린 것을 한 번에 모두 알리고 비밀값은 찍지 않는다", () => {
    const found = problems({
      PORT: "99999",
      KEYRING_PUBLIC_URL: "notes.example.com",
      KEYRING_EMBED_URL: "ollama",
      ...S3,
      KEYRING_S3_ENCRYPTION_KEY: "hunter2",
    });
    expect(found).toHaveLength(4);
    expect(found.join("\n")).not.toContain("hunter2");
  });

  it("cloud 는 아직 뜨지 않는다", () => {
    expect(problems({ DEPLOYMENT_MODE: "cloud", PUBLIC_URL: "https://x.example" })).toEqual(["DEPLOYMENT_MODE: only selfhost is supported"]);
  });

  it("옛 이름과 모르는 이름을 알린다", () => {
    const warnings: string[] = [];
    loadEnv({ KEYRING_PORT: "9000", KEYRING_SCHEDULR: "0", KEYRING_DATA_DIR: "/srv", PATH: "/bin" }, (w) => warnings.push(w));
    expect(warnings).toEqual([
      "KEYRING_PORT is now PORT. The old name stops working in the next major version.",
      "KEYRING_SCHEDULR is not a known setting. Did you mean KEYRING_SCHEDULER?",
    ]);
  });

  it("설정마다 문서에 줄이 있다", () => {
    const hidden = new Set(["DEPLOYMENT_MODE", "KEYRING_WEB_DIST", "KEYRING_VERSION"]);
    for (const lang of ["en", "ko"]) {
      const doc = read(`docs/manual/${lang}/configuration.md`);
      expect(Object.keys(schema.shape).filter((k) => !hidden.has(k) && !doc.includes(`| \`${k}\``))).toEqual([]);
    }
  });

  it("틀린 값의 안내 글이 모두 있다", () => {
    for (const kind of ["flag", "mode", "number", "port", "secret12", "url"]) {
      expect(serverText(`server.config.expect.${kind}`)).not.toContain("server.config");
    }
  });

  it("process.env 는 정해진 곳에서만 읽는다", () => {
    const allowed = ["cli.ts", "git.ts", "index.ts", "lang.ts", "version.ts"];
    const readers = readdirSync(path.join(root, "server/src")).filter((f) =>
      /process\.env\b/.test(read(`server/src/${f}`).replace(/^\s*(\/\/|\*|\/\*).*$/gm, "")),
    );
    expect(readers.filter((f) => !allowed.includes(f))).toEqual([]);
  });
});

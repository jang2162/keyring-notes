import { checkConfig, coreBase, env, extendFragment, getEnvMeta, mergeFragments, publicConfig, suggestKey, type ConfigFragment } from "@sillplate/config";
import { dbConfig } from "@sillplate/db";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { serverText } from "./lang.js";
import { s3ConfigFromEnv, type S3Config } from "./s3.js";
import { StartError } from "./startError.js";

/**
 * 서버가 읽는 환경 변수. 시작할 때 모두 검증하고, 여기서 만든 값만 나머지 코드에 넘긴다.
 * 변수를 더하면 docs/manual/{en,ko}/configuration.md 의 표에도 적는다(env.test.ts 가 본다).
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, "../..");
const DEFAULT_UPDATE_URL = "https://api.github.com/repos/jang2162/keyring-notes/releases/latest";

const UPGRADE_URL = "https://github.com/jang2162/keyring-notes/blob/main/docs/manual/en/how-to/deploy-with-docker.md#upgrade-from-0151-or-earlier";

type Raw = Record<string, string | undefined>;
type Expected = "flag" | "strictFlag" | "url" | "port" | "number" | "secret12" | "mode";

/** 틀린 값일 때 무엇을 적어야 하는지. sillplate 의 오류 글은 한국어뿐이라 서버 언어로 직접 쓴다 */
const expected: Record<string, Expected> = {
  PUBLIC_URL: "url",
  PORT: "port",
  DEPLOYMENT_MODE: "mode",
  MIGRATE_ON_START: "strictFlag",
  KEYRING_UPDATE_URL: "url",
  KEYRING_SHARING: "flag",
  KEYRING_SCHEDULER: "flag",
  KEYRING_BACKUP_SCHEDULER: "flag",
  KEYRING_FETCH_ALLOW_PRIVATE: "flag",
  KEYRING_MARKET_ALLOW_HTTP: "flag",
  KEYRING_MARKET_ALLOW_PRIVATE: "flag",
  KEYRING_WEBHOOK_ALLOW_PRIVATE: "flag",
  KEYRING_EMBED_URL: "url",
  KEYRING_S3_ENDPOINT: "url",
  KEYRING_S3_PATH_STYLE: "flag",
  KEYRING_S3_BLOBS: "flag",
  KEYRING_S3_BLOB_MIN_KB: "number",
  KEYRING_S3_ENCRYPTION_KEY: "secret12",
};

/** 옛 값(1·0)도 받는다. compose 와 운영자의 .env 에 그렇게 적혀 있다 */
const flag = () => z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1");
const httpUrl = () => z.url({ protocol: /^https?$/ });
const text = () => z.string().optional();

const field = <T extends z.ZodType>(schema: T, description: string, opts: { secret?: boolean } = {}): T => env(schema, { description, ...opts });

const core = extendFragment(coreBase.pick({ PUBLIC_URL: true, HOST: true, PORT: true }), {
  // 셀프호스트는 주소를 정하지 않아도 뜬다. 채운 값은 검증만 지나고 쓰지 않는다(publicUrl)
  PUBLIC_URL: { selfhostDefault: "http://localhost:8787" },
  // core 의 기본값 0.0.0.0 을 쓰면 소스로 띄운 서버가 바깥에 열린다
  HOST: { selfhostDefault: "127.0.0.1" },
  // 프록시 설정과 직접 쓴 compose 가 8787 로 보낸다
  PORT: { selfhostDefault: "8787" },
});

const service = z.object({
  DEPLOYMENT_MODE: env(z.enum(["selfhost", "cloud"]).default("selfhost"), { description: "배포 형태", public: "deploymentMode" }),
  KEYRING_DATA: field(text(), "볼트·설정·백업·플러그인을 모두 둘 폴더"),
  KEYRING_VAULT: field(text(), "볼트 폴더"),
  KEYRING_CONFIG: field(text(), "설정 파일"),
  KEYRING_BACKUP_DIR: field(text(), "백업 폴더"),
  KEYRING_INDEX: field(text(), "검색 색인 파일"),
  KEYRING_PLUGINS_DIR: field(text(), "위젯 플러그인 폴더"),
  KEYRING_PACKAGES_DIR: field(text(), "마켓 패키지 캐시 폴더"),
  KEYRING_WEB_DIST: field(text(), "웹 화면 빌드 폴더"),
  KEYRING_VERSION: field(text(), "버전 표시를 바꾼다(시험용)"),
  KEYRING_ALLOWED_HOSTS: field(text(), "받을 호스트 이름(쉼표 구분)"),
  KEYRING_LANG: field(text(), "서버 언어"),
  KEYRING_UPDATE_URL: field(httpUrl().optional(), "업데이트 확인 주소"),
  KEYRING_SHARING: env(flag().default(true), { description: "링크로 노트 공유", public: "sharing" }),
  KEYRING_SCHEDULER: field(flag().default(true), "정기 작업"),
  KEYRING_BACKUP_SCHEDULER: field(flag().default(true), "자동 백업"),
  KEYRING_FETCH_ALLOW_PRIVATE: field(flag().default(false), "URL 수집의 사설 주소 허용"),
  KEYRING_MARKET_ALLOW_HTTP: field(flag().default(false), "마켓의 http 허용"),
  KEYRING_MARKET_ALLOW_PRIVATE: field(flag().default(false), "마켓의 사설 주소 허용"),
  KEYRING_WEBHOOK_ALLOW_PRIVATE: field(flag().default(true), "웹훅의 사설 주소 허용"),
  KEYRING_EMBED_URL: field(httpUrl().optional(), "임베딩 주소"),
  KEYRING_EMBED_MODEL: field(text(), "임베딩 모델"),
  KEYRING_EMBED_KEY: field(text(), "임베딩 API 키", { secret: true }),
  KEYRING_S3_BUCKET: field(text(), "S3 버킷"),
  KEYRING_S3_ACCESS_KEY_ID: field(text(), "S3 키 ID", { secret: true }),
  KEYRING_S3_SECRET_ACCESS_KEY: field(text(), "S3 비밀 키", { secret: true }),
  KEYRING_S3_REGION: field(text(), "S3 리전"),
  KEYRING_S3_ENDPOINT: field(httpUrl().optional(), "S3 엔드포인트"),
  KEYRING_S3_PATH_STYLE: field(flag().optional(), "S3 경로 방식"),
  KEYRING_S3_PREFIX: field(text(), "S3 키 앞부분"),
  KEYRING_S3_BLOBS: field(flag().default(false), "큰 첨부를 S3 에 둔다"),
  KEYRING_S3_BLOB_MIN_KB: field(z.coerce.number().min(0).default(256), "S3 에 둘 첨부의 기준 크기(KB)"),
  KEYRING_S3_ENCRYPTION_KEY: field(z.string().trim().min(12).optional(), "S3 에 올리기 전 암호화 키", { secret: true }),
});

/** 풀 크기(DATABASE_POOL_MAX)는 받지 않는다. 아직 `/ready` 의 연결 하나뿐이다 */
const db = dbConfig.pick({ DATABASE_URL: true, MIGRATE_ON_START: true });

export const schema: ConfigFragment = mergeFragments([core, db], service);

/**
 * 0.15.1 까지의 이름. 이름은 하나만 받는다. 옛 이름이 있으면 무시하지 않고 시작을 멈춘다 — 무시하면 호스트 제한이나 바인드 주소가
 * 말없이 기본값으로 풀린다
 */
const RENAMED: Record<string, string> = { KEYRING_PUBLIC_URL: "PUBLIC_URL", KEYRING_HOST: "HOST", KEYRING_PORT: "PORT" };
/** S3 를 켰을 때 대신 읽던 이름. AWS 도구를 쓰는 셸에는 늘 있을 수 있어, S3 를 켰는데 새 이름이 없을 때만 멈춘다 */
const RENAMED_S3: Record<string, string> = {
  AWS_ACCESS_KEY_ID: "KEYRING_S3_ACCESS_KEY_ID",
  AWS_SECRET_ACCESS_KEY: "KEYRING_S3_SECRET_ACCESS_KEY",
  AWS_REGION: "KEYRING_S3_REGION",
};

/** 이 프로세스가 아니라 compose 나 CLI 가 읽는 이름. 모르는 변수로 알리지 않는다 */
const NOT_OURS = new Set(["KEYRING_PASSWORD", "KEYRING_BIND", "KEYRING_DATA_DIR", "KEYRING_PG_DATA_DIR"]);

/** 직접 정한 자리. 없으면 undefined 이고 기본 자리는 orgPaths 가 정한다 */
export interface PathEnv {
  data?: string;
  vault?: string;
  /** 파일의 자리다. 나머지는 폴더다 */
  config?: string;
  backups?: string;
  index?: string;
  packages?: string;
}

export interface ServerEnv {
  /**
   * 조직의 소유자가 운영자가 아닌 서버(DEPLOYMENT_MODE=cloud). 소유자에게 서버의 사정을 보이지 않고, 소유자가 서버나 다른 조직에 닿는
   * 길을 닫는다. 아직 로그인은 소유자 한 명뿐이라 여러 고객에게 여는 모드가 아니다
   */
  cloud: boolean;
  databaseUrl: string;
  /** 시작할 때 마이그레이션을 스스로 적용한다. DATABASE_URL 이 스키마를 바꿀 수 있는 로그인이어야 한다 */
  migrateOnStart: boolean;
  host: string;
  port: number;
  /** 사용자가 직접 정한 주소만. 이것이 있으면 그 호스트로 온 요청만 받고 로그인 쿠키에 Secure 를 붙인다 */
  publicUrl?: string;
  allowedHosts: string[];
  /** 빈 글이면 확인하지 않는다 */
  updateUrl: string;
  paths: PathEnv;
  /** 없으면 플러그인을 쓰지 않는다 */
  pluginsDir?: string;
  webDist: string;
  /** 링크로 공유하는 기능 전체. 끄면 이미 보낸 링크도 열리지 않는다 */
  sharing: boolean;
  scheduler: boolean;
  backupScheduler: boolean;
  fetchAllowPrivate: boolean;
  marketAllowHttp: boolean;
  marketAllowPrivate: boolean;
  webhookAllowPrivate: boolean;
  embed: { url: string; model: string; key?: string } | null;
  s3: S3Config | null;
  s3Secret: string | null;
  /** 큰 첨부를 S3 에 두는 기준(바이트). null 이면 두지 않는다 */
  blobMinBytes: number | null;
  /** `GET /api/config` 가 내는 값 */
  publicValues: Record<string, unknown>;
}

/** 설정이 틀려 시작하지 못한다. message 는 고칠 것을 한 줄씩 적은 글이다 */
export class EnvError extends StartError {
  override name = "EnvError";
  constructor(readonly problems: string[]) {
    super([serverText("server.config.failed"), ...problems.map((p) => `  - ${p}`)].join("\n"));
  }
}

const present = (v: string | undefined) => (v === undefined || v === "" ? undefined : v);

function explain(issue: { key: string; message: string }, raw: Raw, read: ConfigFragment): string {
  const { key } = issue;
  const file = `${key}_FILE`;
  if (key.endsWith("_FILE") && !(key in read.shape)) return serverText("server.config.file", { key, path: raw[key] ?? "" });
  if (present(raw[key]) !== undefined && present(raw[file]) !== undefined) return serverText("server.config.both", { key, file });
  if (![key, file].some((name) => present(raw[name]) !== undefined))
    return serverText(key === "DATABASE_URL" ? "server.config.missing_db" : "server.config.missing", { key, url: UPGRADE_URL });
  const kind = expected[key];
  return kind ? `${key}: ${serverText(`server.config.expect.${kind}`)}` : serverText("server.config.invalid", { key });
}

function renamedIn(raw: Raw): string[] {
  const on = present(raw.KEYRING_S3_BUCKET) !== undefined;
  const missing = (key: string) => present(raw[key]) === undefined && present(raw[`${key}_FILE`]) === undefined;
  return [...Object.entries(RENAMED), ...Object.entries(RENAMED_S3).filter(([, key]) => on && missing(key))]
    .filter(([old]) => present(raw[old]) !== undefined)
    .map(([old, key]) => serverText("server.config.renamed", { old, key }));
}

function unknownIn(raw: Raw): string[] {
  const names = Object.keys(schema.shape);
  const known = new Set([...NOT_OURS, ...Object.keys(RENAMED), ...names, ...names.filter((k) => getEnvMeta(schema.shape[k])?.secret).map((k) => `${k}_FILE`)]);
  return Object.keys(raw)
    .filter((name) => name.startsWith("KEYRING_") && !known.has(name) && present(raw[name]) !== undefined)
    .map((name) => {
      const hint = suggestKey(name, names);
      return hint ? serverText("server.config.unknown_hint", { name, hint }) : serverText("server.config.unknown", { name });
    });
}

/** 환경 변수를 읽어 검증한다. 틀린 것은 모아서 EnvError 하나로 던진다. raw 는 process.env 다 */
export function loadEnv(raw: Raw, warn: (message: string) => void = () => undefined): ServerEnv {
  for (const w of unknownIn(raw)) warn(w);
  const input = { ...raw };
  // 둘 다 준 서버는 지금까지 파일을 썼다. sillplate 는 이때 시작을 거부한다
  if (present(input.KEYRING_S3_ENCRYPTION_KEY) && present(input.KEYRING_S3_ENCRYPTION_KEY_FILE)) {
    warn(serverText("server.config.ignored", { old: "KEYRING_S3_ENCRYPTION_KEY", key: "KEYRING_S3_ENCRYPTION_KEY_FILE" }));
    delete input.KEYRING_S3_ENCRYPTION_KEY;
  }
  const result = checkConfig({ core: [core, db], service, env: input });
  const renamed = renamedIn(raw);
  if (!result.ok || renamed.length > 0) throw new EnvError([...renamed, ...(result.ok ? [] : result.issues.map((i) => explain(i, input, schema)))]);
  const v = result.values;
  const c = result.values as unknown as { HOST: string; PORT: number; PUBLIC_URL: string; DATABASE_URL: string; MIGRATE_ON_START: boolean };

  const problems: string[] = [];
  const cloud = v.DEPLOYMENT_MODE === "cloud";
  if (cloud) {
    for (const key of ["KEYRING_FETCH_ALLOW_PRIVATE", "KEYRING_MARKET_ALLOW_HTTP", "KEYRING_MARKET_ALLOW_PRIVATE"] as const) {
      if (v[key]) problems.push(serverText("server.config.not_in_cloud", { key }));
    }
    // 기본이 허용이라, 직접 켠 것만 알리고 나머지는 아래에서 끈다
    if (present(raw.KEYRING_WEBHOOK_ALLOW_PRIVATE) && v.KEYRING_WEBHOOK_ALLOW_PRIVATE)
      problems.push(serverText("server.config.not_in_cloud", { key: "KEYRING_WEBHOOK_ALLOW_PRIVATE" }));
    if (v.KEYRING_PLUGINS_DIR) problems.push(serverText("server.config.not_in_cloud", { key: "KEYRING_PLUGINS_DIR" }));
    if (!v.KEYRING_DATA) problems.push(serverText("server.config.missing", { key: "KEYRING_DATA" }));
  }
  let s3: S3Config | null = null;
  try {
    s3 = s3ConfigFromEnv({
      ...v,
      KEYRING_S3_PATH_STYLE: v.KEYRING_S3_PATH_STYLE === undefined ? undefined : v.KEYRING_S3_PATH_STYLE ? "1" : "0",
    } as unknown as Raw);
  } catch (e) {
    problems.push(e instanceof Error ? e.message : String(e));
  }
  if (v.KEYRING_S3_ENCRYPTION_KEY && !v.KEYRING_S3_BUCKET) problems.push(serverText("server.s3_key_without_s3"));
  if (problems.length > 0) throw new EnvError(problems);

  const publicUrl = present(raw.PUBLIC_URL) ? c.PUBLIC_URL : undefined;
  const abs = (p: string | undefined) => (p === undefined ? undefined : path.resolve(p));
  const data = abs(v.KEYRING_DATA);
  return {
    cloud,
    databaseUrl: c.DATABASE_URL,
    migrateOnStart: c.MIGRATE_ON_START,
    host: c.HOST,
    port: c.PORT,
    publicUrl,
    allowedHosts: (v.KEYRING_ALLOWED_HOSTS ?? (publicUrl ? new URL(publicUrl).hostname : ""))
      .split(",")
      .map((h) => h.trim())
      .filter(Boolean),
    // 빈 값은 「확인하지 않음」이고, 없음은 기본 주소다. 검증은 둘을 가르지 않는다
    updateUrl: cloud || raw.KEYRING_UPDATE_URL === "" ? "" : (v.KEYRING_UPDATE_URL ?? DEFAULT_UPDATE_URL),
    paths: {
      data,
      vault: abs(v.KEYRING_VAULT),
      config: abs(v.KEYRING_CONFIG),
      backups: abs(v.KEYRING_BACKUP_DIR),
      index: abs(v.KEYRING_INDEX),
      packages: abs(v.KEYRING_PACKAGES_DIR),
    },
    // 플러그인은 앱과 같은 출처에서 소유자의 권한으로 돈다. 그 사람이 볼 수 있는 모든 조직에 닿는다
    pluginsDir: cloud ? undefined : (abs(v.KEYRING_PLUGINS_DIR) ?? path.join(data ?? repoRoot, "plugins")),
    webDist: abs(v.KEYRING_WEB_DIST) ?? path.join(repoRoot, "web/dist"),
    sharing: v.KEYRING_SHARING,
    scheduler: v.KEYRING_SCHEDULER,
    backupScheduler: v.KEYRING_BACKUP_SCHEDULER,
    fetchAllowPrivate: v.KEYRING_FETCH_ALLOW_PRIVATE,
    marketAllowHttp: v.KEYRING_MARKET_ALLOW_HTTP,
    marketAllowPrivate: v.KEYRING_MARKET_ALLOW_PRIVATE,
    webhookAllowPrivate: !cloud && v.KEYRING_WEBHOOK_ALLOW_PRIVATE,
    embed: v.KEYRING_EMBED_URL && v.KEYRING_EMBED_MODEL ? { url: v.KEYRING_EMBED_URL, model: v.KEYRING_EMBED_MODEL, key: v.KEYRING_EMBED_KEY } : null,
    s3,
    s3Secret: v.KEYRING_S3_ENCRYPTION_KEY ?? null,
    blobMinBytes: s3 && v.KEYRING_S3_BLOBS ? v.KEYRING_S3_BLOB_MIN_KB * 1024 : null,
    publicValues: { ...publicConfig(result.values, schema), publicUrl: publicUrl ?? null },
  };
}

/** DB 를 다루는 명령이 쓴다. 다른 설정이 없거나 틀려도 돈다 */
export function loadDatabaseUrl(raw: Raw): string {
  const only = dbConfig.pick({ DATABASE_URL: true });
  const result = checkConfig({ core: [only], env: raw });
  if (!result.ok) throw new EnvError(result.issues.map((i) => explain(i, raw, only)));
  return result.values.DATABASE_URL as string;
}

/** 자리만 읽는다. 다른 설정이 틀려도 비밀번호를 다시 정할 수 있어야 하는 관리 CLI 가 쓴다 */
export function loadPaths(raw: Raw): PathEnv {
  const at = (name: string) => (present(raw[name]) === undefined ? undefined : path.resolve(raw[name]!));
  return {
    data: at("KEYRING_DATA"),
    vault: at("KEYRING_VAULT"),
    config: at("KEYRING_CONFIG"),
    backups: at("KEYRING_BACKUP_DIR"),
    index: at("KEYRING_INDEX"),
    packages: at("KEYRING_PACKAGES_DIR"),
  };
}

import { serve } from "@hono/node-server";
import { envLang, serverText, setServerLanguage } from "./lang.js";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { createApp } from "./app.js";
import { BackupService } from "./backup.js";
import { ConfigStore } from "./config.js";
import { EnvError, loadEnv } from "./env.js";
import { ChangeFeed } from "./events.js";
import { Ingestor } from "./ingest.js";
import { attachMarketReconcile, MarketCache } from "./marketCache.js";
import { NoteIndex } from "./noteindex.js";
import { ReviewQueue } from "./review.js";
import { Automation } from "./automation.js";
import { ScopedVault } from "./scoped.js";
import { SemanticIndex } from "./embeddings.js";
import { Wiki } from "./wiki.js";
import { BlobStore } from "./blobs.js";
import { S3Client } from "./s3.js";
import { S3Crypto } from "./s3crypto.js";
import { Vault } from "./vault.js";
import { mountWebApp } from "./webApp.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const env = loadEnvOrExit();
// KEYRING_DATA 하나만 주면(도커의 /data) 볼트·설정·백업이 모두 그 아래에 놓인다.
const { data: dataDir } = env.paths;
const vaultDir = env.paths.vault ?? path.join(dataDir ?? path.join(here, "../.."), "vault");
const configFile = env.paths.config ?? path.join(dataDir ?? path.join(here, "../.."), "config", "keyring.json");
const backupDir = env.paths.backups ?? path.join(dataDir ?? path.join(here, "../.."), "backups");
// 마켓 패키지 캐시. 개발 기본값은 저장소 맨 위 market-cache — `../../packages` 는 모노레포의 packages/(core) 폴더다
const packagesDir = env.paths.packages ?? (dataDir ? path.join(dataDir, "packages") : path.join(here, "../../market-cache"));
const { publicUrl, allowedHosts, updateUrl, pluginsDir, webDist, host, port } = env;

function loadEnvOrExit() {
  try {
    return loadEnv(process.env, (message) => console.warn(serverText("server.config.warning", { message })));
  } catch (e) {
    if (!(e instanceof EnvError)) throw e;
    console.error(e.message);
    process.exit(1);
  }
}

const config = new ConfigStore(configFile);
if (config.rotateExposedSessionKey()) console.log(serverText("server.session_key_rotated"));
const vault = new Vault(vaultDir);
// 볼트 언어를 아직 정하지 않았을 때의 볼트 글(커밋 메시지 등): 서버 언어 설정 → KEYRING_LANG → LANG
vault.fallbackLang = config.get().language ?? envLang();
setServerLanguage(config.get().language);
await mkdir(vaultDir, { recursive: true });

// 인덱스는 지워도 되는 캐시다. 볼트 안 숨김 폴더에 두고 Git 추적에서는 뺀다.
const index = new NoteIndex(env.paths.index ?? path.join(vaultDir, ".keyring", "index.db"));
const wiki = new Wiki(vault, index);
const started = Date.now();
// S3(선택): 원격 백업과 큰 첨부 보관
const s3 = env.s3 ? new S3Client(env.s3) : null;
const blobs = s3 && env.blobMinBytes !== null ? new BlobStore(vault, s3, env.blobMinBytes) : null;
// S3에 올리기 전 암호화(선택). 키를 주면 백업·첨부 모두 암호화해 올린다.
const s3Crypto = s3 && env.s3Secret ? S3Crypto.lazy(s3, env.s3Secret) : null;
if (blobs) blobs.crypto = s3Crypto;

// 순서: 위키 토픽을 먼저 찾아 자동 생성 문서를 Git·인덱스 제외 목록에 올린 뒤 볼트를 연다.
// S3 첨부 목록도 먼저 읽어, 시작 커밋에 큰 첨부가 섞이지 않게 한다.
await wiki.prepare();
if (blobs) await blobs.attach();
await vault.init();
await wiki.init();
const synced = await index.sync(vault);
for (const t of wiki.topics) await wiki.regenerate(t);
console.log(serverText("server.index_synced", { updated: synced.updated, removed: synced.removed, topics: wiki.topics.size, ms: Date.now() - started }));
// 순서가 중요하다: 인덱스를 먼저 고친 뒤 그 인덱스로 위키 index·log를 만든다.
vault.onChange((paths) => index.refresh(vault.root, paths));
vault.onChange((paths) => wiki.onChange(paths));

const ingestor = new Ingestor(vault, wiki, { allowPrivate: env.fetchAllowPrivate });
const feed = new ChangeFeed();
vault.onAnnounce((change) => feed.publish(change));
config.onSave = () => feed.recheck();
const backups = new BackupService(vault, config, backupDir, async () => {
  await wiki.resync();
  vault.announce({ rev: await vault.git.head(), paths: null });
});
backups.remote = s3;
backups.blobs = blobs;
backups.crypto = s3Crypto;
// 키가 맞는지 시작할 때 한 번 확인한다(S3가 안 되면 처음 올릴 때 다시)
if (s3Crypto) void s3Crypto().catch((e) => console.error(serverText("server.s3_encryption_error", { message: e instanceof Error ? e.message : String(e) })));
if (env.backupScheduler) backups.start();
if (blobs) blobs.start();
if (s3) {
  const features = [serverText("server.s3_remote_backup")];
  if (blobs) features.push(serverText("server.s3_blobs", { kb: blobs.minBytes / 1024 }));
  if (s3Crypto) features.push(serverText("server.s3_encrypted"));
  console.log(`S3: ${s3.describe()} (${features.join(", ")})`);
}

// 처음 설치: 비밀번호가 없으면 일회용 설정 코드를 만들어 로그에만 보여 준다(웹에서 비밀번호 설정).
let setupCode: string | null = null;
if (config.get().owner.passwordHash === null) {
  setupCode = randomBytes(6)
    .toString("hex")
    .toUpperCase()
    .replace(/(.{4})(?=.)/g, "$1-");
}

const review = new ReviewQueue(vault, config);

// 의미 검색: OpenAI 호환 임베딩 엔드포인트를 설정했을 때만
const semantic = env.embed ? new SemanticIndex(index, vault, env.embed) : undefined;
if (semantic) {
  vault.onChange(() => semantic.schedule());
  void semantic.sync();
  console.log(serverText("server.semantic", { model: semantic.cfg.model, url: semantic.cfg.url }));
}
const ownerPrincipal = () => config.ownerPrincipal();
const automation = new Automation({
  vault,
  wiki,
  config,
  lint: (folder) => new ScopedVault(vault, ownerPrincipal(), index, wiki, review).lint({ folder }),
  allowPrivateWebhooks: env.webhookAllowPrivate,
});
// 인덱스·위키 갱신 뒤에 이벤트를 보낸다
vault.onChange(() => automation.onCommit());
// http:·사설 주소는 운영자 환경 변수로만 — 볼트의 공통 설정에 두면 볼트를 고칠 수 있는 기기·사람이 서버를 내부망으로 보낼 수 있다
const market = new MarketCache({
  root: packagesDir,
  allowHttp: env.marketAllowHttp,
  allowPrivate: env.marketAllowPrivate,
});
void attachMarketReconcile(vault, market);
review.onCreate((p) =>
  automation.emit("proposal.created", {
    id: p.id,
    agent: p.agent,
    message: p.message,
    topic: p.preview[0] ? (wiki.topicOf(p.preview[0].path) ?? p.preview[0].path.split("/")[0]) : null,
    files: p.preview.map((f) => ({ path: f.path })),
  }),
);
if (env.scheduler) automation.start();

const app = createApp({
  pluginsDir,
  semantic,
  review,
  vault,
  index,
  config,
  wiki,
  ingestor,
  admin: { backups, publicUrl, allowedHosts, updateUrl, automation, s3, blobs },
  setupCode: () => (config.get().owner.passwordHash === null ? setupCode : null),
  market,
  feed,
});

mountWebApp(app, webDist, publicUrl);

const server = serve({ fetch: app.fetch, hostname: host, port }, (info) => {
  console.log(`keyring-notes: http://${info.address}:${info.port}  (vault: ${vaultDir}, config: ${configFile})`);
  console.log(`MCP: http://${info.address}:${info.port}/mcp  (Authorization: Bearer <${serverText("server.agent_token")}>)`);
  console.log(
    allowedHosts.length
      ? serverText("server.backup_dir_hosts", { dir: backupDir, hosts: allowedHosts.join(", ") })
      : serverText("server.backup_dir", { dir: backupDir }),
  );
  if (config.get().owner.passwordHash === null) {
    console.warn(`\n${serverText("server.setup_code", { code: setupCode ?? "" })}`);
    console.warn(`${serverText("server.setup_code_cli")}\n`);
  }
});

// 도커 stop(SIGTERM)·Ctrl+C: 새 요청을 받지 않고, 진행 중인 쓰기를 마친 뒤 인덱스를 닫는다.
let stopping = false;
for (const sig of ["SIGTERM", "SIGINT"] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    console.log(serverText("server.stopping", { signal: sig }));
    backups.stop();
    automation.stop();
    // 묶어 둔 doc.changed는 기다리지 않고 지금 보낸다
    automation.flushDocs(true);
    feed.close();
    server.close();
    void vault.maintenance(async () => index.close()).finally(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}

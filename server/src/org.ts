import type { ReadinessCheck } from "@sillplate/http";
import { randomBytes } from "node:crypto";
import { access, constants, mkdir } from "node:fs/promises";
import { createApp } from "./app.js";
import { Automation } from "./automation.js";
import { BackupService } from "./backup.js";
import { BlobStore } from "./blobs.js";
import { ConfigStore } from "./config.js";
import { openStore } from "./db.js";
import { SemanticIndex } from "./embeddings.js";
import type { ServerEnv } from "./env.js";
import { ChangeFeed } from "./events.js";
import { Ingestor } from "./ingest.js";
import { envLang, serverText } from "./lang.js";
import { errorText } from "./logText.js";
import { attachMarketReconcile, MarketCache } from "./marketCache.js";
import { NoteIndex } from "./noteindex.js";
import { ReviewQueue } from "./review.js";
import { S3Client, type S3Config } from "./s3.js";
import { S3Crypto } from "./s3crypto.js";
import { ScopedVault } from "./scoped.js";
import { ShareFiles } from "./share/files.js";
import { ShareService } from "./share/service.js";
import { ShareStore } from "./share/store.js";
import { Vault } from "./vault.js";
import { mountWebApp } from "./webApp.js";
import { Wiki } from "./wiki.js";

/** 조직 하나의 데이터가 있는 자리 */
export interface OrgPaths {
  vault: string;
  config: string;
  backups: string;
  index: string;
  packages: string;
  /** 링크로 공유한 것의 키와 고정한 내용 */
  shares: string;
}

export interface OrgOptions {
  id: string;
  paths: OrgPaths;
  /** 이 조직이 쓸 S3 접두사까지 정한 설정 */
  s3: S3Config | null;
  env: ServerEnv;
  log?: (line: string) => void;
}

export type OrgRuntime = Awaited<ReturnType<typeof openOrg>>;

/**
 * 조직 하나를 연다: 볼트·색인·설정·백업·자동화와, 그것만 아는 HTTP 앱.
 *
 * **조직의 경계는 이 함수다.** 조직마다 createApp 을 따로 만들므로 라우트는 다른 조직의 객체에 닿을 방법이 없다. 조직 데이터를 쥐는 것을
 * 새로 만들면 여기서 만들고, 모듈의 전역 변수에 두지 않는다.
 */
export async function openOrg({ id, paths, s3: s3Config, env, log = console.log }: OrgOptions) {
  const config = new ConfigStore(paths.config);
  const vault = new Vault(paths.vault);
  // 볼트 언어를 아직 정하지 않았을 때의 볼트 글(커밋 메시지 등): 서버 언어 설정 → KEYRING_LANG → LANG
  vault.fallbackLang = config.get().language ?? envLang();
  await mkdir(paths.vault, { recursive: true });

  // 색인은 지워도 되는 캐시다. 볼트 안 숨김 폴더에 두고 Git 추적에서는 뺀다.
  const index = new NoteIndex(paths.index);
  const wiki = new Wiki(vault, index);
  const started = Date.now();
  // S3(선택): 원격 백업과 큰 첨부 보관. 키를 주면 백업·첨부 모두 암호화해 올린다.
  const s3 = s3Config ? new S3Client(s3Config) : null;
  const blobs = s3 && env.blobMinBytes !== null ? new BlobStore(vault, s3, env.blobMinBytes) : null;
  const s3Crypto = s3 && env.s3Secret ? S3Crypto.lazy(s3, env.s3Secret) : null;
  if (blobs) blobs.crypto = s3Crypto;

  // 순서: 위키 토픽을 먼저 찾아 자동 생성 문서를 Git·색인 제외 목록에 올린 뒤 볼트를 연다.
  // S3 첨부 목록도 먼저 읽어, 시작 커밋에 큰 첨부가 섞이지 않게 한다.
  await wiki.prepare();
  if (blobs) await blobs.attach();
  await vault.init();
  await wiki.init();
  const synced = await index.sync(vault);
  for (const t of wiki.topics) await wiki.regenerate(t);
  log(serverText("server.index_synced", { updated: synced.updated, removed: synced.removed, topics: wiki.topics.size, ms: Date.now() - started }));
  // 순서가 중요하다: 색인을 먼저 고친 뒤 그 색인으로 위키 index·log를 만든다.
  vault.onChange((changed) => index.refresh(vault.root, changed));
  vault.onChange((changed) => wiki.onChange(changed));

  const ingestor = new Ingestor(vault, wiki, { allowPrivate: env.fetchAllowPrivate });
  const feed = new ChangeFeed();
  vault.onAnnounce((change) => feed.publish(change));
  config.onSave = () => feed.recheck();
  const backups = new BackupService(vault, config, paths.backups, async () => {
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
    log(`S3: ${s3.describe()} (${features.join(", ")})`);
  }

  // 처음 설치: 비밀번호가 없으면 일회용 설정 코드를 만들어 로그에만 보여 준다(웹에서 비밀번호 설정).
  const code =
    config.get().owner.passwordHash === null
      ? randomBytes(6)
          .toString("hex")
          .toUpperCase()
          .replace(/(.{4})(?=.)/g, "$1-")
      : null;
  const setupCode = () => (config.get().owner.passwordHash === null ? code : null);

  const review = new ReviewQueue(vault, config);
  // 의미 검색: OpenAI 호환 임베딩 엔드포인트를 설정했을 때만
  const semantic = env.embed ? new SemanticIndex(index, vault, env.embed) : undefined;
  if (semantic) {
    vault.onChange(() => semantic.schedule());
    void semantic.sync();
    log(serverText("server.semantic", { model: semantic.cfg.model, url: semantic.cfg.url }));
  }
  const automation = new Automation({
    vault,
    wiki,
    config,
    lint: (folder) => new ScopedVault(vault, config.ownerPrincipal(), index, wiki, review).lint({ folder }),
    allowPrivateWebhooks: env.webhookAllowPrivate,
  });
  // 색인·위키 갱신 뒤에 이벤트를 보낸다
  vault.onChange(() => automation.onCommit());
  // http:·사설 주소는 운영자 환경 변수로만 — 볼트의 공통 설정에 두면 볼트를 고칠 수 있는 기기·사람이 서버를 내부망으로 보낼 수 있다
  const market = new MarketCache({ root: paths.packages, allowHttp: env.marketAllowHttp, allowPrivate: env.marketAllowPrivate });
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

  const shares = env.sharing
    ? new ShareService({
        store: new ShareStore(openStore(env.databaseUrl), id),
        files: new ShareFiles(paths.shares),
        vault,
        wiki,
        config,
        owner: () => new ScopedVault(vault, config.ownerPrincipal(), index, wiki, review),
        base: env.publicUrl ?? null,
      })
    : null;
  if (shares) {
    review.sharing = shares;
    vault.onChange((changed, detail) => shares.onChange(changed, detail));
    vault.onAnnounce((change) => void shares.onAnnounce(change).catch((e) => console.error(errorText(e))));
    backups.around = { before: () => shares.beforeRestore(), after: () => shares.afterRestore() };
    // DB 에 닿지 못해도 노트는 연다. 공유는 다음 요청에서 다시 읽는다
    await shares.ready().catch(() => undefined);
  }

  const { publicUrl, allowedHosts, updateUrl, pluginsDir } = env;
  const app = createApp({
    pluginsDir,
    semantic,
    review,
    vault,
    index,
    config,
    wiki,
    ingestor,
    admin: { cloud: env.cloud, backups, publicUrl, allowedHosts, updateUrl, automation, s3, blobs },
    setupCode,
    market,
    feed,
    shares,
  });
  mountWebApp(app, env.webDist, publicUrl);

  /** `/ready` 가 보는 것 */
  const readiness: ReadinessCheck[] = [
    { name: "vault", check: () => access(vault.root, constants.R_OK | constants.W_OK) },
    { name: "index", check: async () => index.ping() },
  ];

  /** 진행 중인 쓰기를 마친 뒤 색인을 닫는다 */
  const close = async () => {
    backups.stop();
    blobs?.stop();
    automation.stop();
    // 묶어 둔 doc.changed는 기다리지 않고 지금 보낸다
    automation.flushDocs(true);
    feed.close();
    // 색인보다 먼저 닫는다. 하던 일이 색인을 읽는다
    await shares?.close();
    await vault.maintenance(async () => index.close());
  };

  return { id, paths, app, config, vault, index, wiki, review, backups, automation, market, feed, shares, setupCode, readiness, close };
}

/** 열린 조직들. 처음 부를 때 열고, 같은 조직을 동시에 불러도 한 번만 연다 */
export class OrgRegistry {
  private orgs = new Map<string, Promise<OrgRuntime>>();

  constructor(private open: (id: string) => Promise<OrgRuntime>) {}

  get(id: string): Promise<OrgRuntime> {
    const opened = this.orgs.get(id);
    if (opened) return opened;
    const opening = this.open(id);
    this.orgs.set(id, opening);
    // 열지 못한 조직은 다음에 다시 열어 본다
    opening.catch(() => this.orgs.delete(id));
    return opening;
  }

  async close(): Promise<void> {
    const opened = await Promise.allSettled(this.orgs.values());
    this.orgs.clear();
    await Promise.all(opened.map((o) => (o.status === "fulfilled" ? o.value.close() : undefined)));
  }
}

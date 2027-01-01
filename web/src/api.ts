export interface TreeNode {
  name: string;
  path: string;
  type: "dir" | "file";
  children?: TreeNode[];
  /** 문서 아이콘(프런트매터 icon) */
  icon?: string;
  /** 노트의 하위 정렬(프런트매터 sort) */
  sort?: ChildSort;
  /** 커스텀 순서 키(프런트매터 rank) */
  rank?: string;
  /** 수정 시각(ms): 프런트매터 edited, 없으면 파일 시각 */
  edited?: number;
  /** 스스로 잠긴 노트(프런트매터 locked) */
  locked?: true;
}

import {
  ORG_API,
  serverErrorOf,
  sha256Hex,
  type ChildSort,
  type Mention,
  type PropertyStat,
  type ServerErrorBody,
  type TrashPage,
  type UnusedAttachment,
  type UnusedDeleteResult,
  type UnusedReport,
} from "@keyring-notes/core";
import { isNetworkError, NoAnswer, offline } from "./offline";
import { bumpRawVersion, versioned } from "./rawVersion";

export interface Doc {
  path: string;
  content: string;
  hash: string;
  /** 서버가 만드는 문서(위키 index·log). 고칠 수 없다. */
  generated?: boolean;
  /** 오프라인에서 저장해 아직 서버로 보내지 못한 내용이다: 대기열에서의 이름과 hash 버전의 서버 글(openDocs.ts 의 unsent) */
  pending?: { id: string; base: string | null };
  /** 연결이 없어 이 기기에 남은 사본을 보여 주는 중 */
  cachedOffline?: boolean;
}

/** 열어 둔 노트의 지금 상태. hash 가 null 이면 없다 — movedTo 가 있으면 그리로 옮겨졌다 */
export interface FileState {
  path: string;
  hash: string | null;
  movedTo?: string;
  /** 이 노트를 잠근 노트(맨 위 것). 없으면 잠기지 않았다 */
  locked?: string;
}

export interface Topic {
  name: string;
  wiki: boolean;
  pages: number;
  raw: number;
}

export interface IngestResult {
  path: string;
  title: string;
  asset?: string;
}

export type IngestRequest =
  | { kind: "url"; topic: string; url: string; title?: string }
  | { kind: "html"; topic: string; html: string; url?: string; selectionHtml?: string; title?: string }
  | { kind: "text"; topic: string; text: string; title: string; url?: string };

export interface CommitInfo {
  rev: string;
  author: string;
  email: string;
  date: string;
  message: string;
}

/**
 * 서버 오류. code: 종류(not_found·forbidden·conflict·bad_request…), key·params: 화면이 번역할 메시지 키(error.<key>)와
 * 끼워 넣을 값(오래된 서버는 없다 → message를 그대로 보인다)
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly currentHash?: string | null,
    readonly key?: string,
    readonly params?: Record<string, string | number>,
  ) {
    super(message);
  }
}

/** 응답 본문 → ApiError */
export function apiErrorOf(status: number, data: ServerErrorBody, fallback: string): ApiError {
  const { kind, code, params, message, currentHash } = serverErrorOf(data);
  return new ApiError(status, kind ?? "error", message ?? fallback, currentHash, code, params);
}

/** 이 창이 만든 커밋(최근 것만). 서버의 변경 알림에서 내 쓰기를 가린다(changeFeed.ts) */
const ownRevs = new Set<string>();
export const isOwnRev = (rev: string): boolean => ownRevs.has(rev);
function rememberRev(data: unknown): void {
  const rev = (data as { rev?: unknown } | null)?.rev;
  if (typeof rev !== "string") return;
  ownRevs.add(rev);
  if (ownRevs.size > 200) ownRevs.delete(ownRevs.values().next().value!);
}

/** limit(ms): 이 안에 답이 없으면 끊고 연결이 없는 것으로 친다. 서버는 그 요청을 받았을 수 있다 */
async function request<T>(method: string, url: string, body?: unknown, limit?: number): Promise<T> {
  const stop = limit === undefined ? null : new AbortController();
  const timer = stop && setTimeout(() => stop.abort(), limit);
  const silent = (e: unknown) => {
    throw stop?.signal.aborted ? new NoAnswer() : e;
  };
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    ...(stop ? { signal: stop.signal } : {}),
  }).catch(silent);
  const data = await res.json().catch((e) => (stop?.signal.aborted ? silent(e) : {}));
  if (timer) clearTimeout(timer);
  if (res.status === 401 && !url.startsWith("/api/auth/")) {
    window.dispatchEvent(new Event("keyring:unauthorized"));
  }
  if (!res.ok) throw apiErrorOf(res.status, data, res.statusText);
  if (method !== "GET") rememberRev(data);
  return data as T;
}

export type Send = <T>(method: string, url: string, body?: unknown) => Promise<T>;
/** 공유와 허락의 요청을 보내는 길. 기기 볼트로 도는 앱은 연결한 서버로 보낸다(local/appShares.ts) */
let shareSend: Send = request;
export const setShareBackend = (send: Send): void => void (shareSend = send);

/** 목록 응답({ data, nextCursor })의 항목들 */
const list = async <T>(method: string, url: string, body?: unknown, send: Send = request): Promise<T[]> => (await send<{ data: T[] }>(method, url, body)).data;

const q = (path: string) => encodeURIComponent(path);

function toBase64(data: Uint8Array): string {
  let s = "";
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}

export interface SearchHit {
  path: string;
  title: string;
  /** 첫 일치 줄(없으면 1) */
  line: number;
  snippet: string;
  /** 일치 줄들(앞에서부터, lines 만큼) */
  matches?: { line: number; snippet: string }[];
  /** 일치 줄의 전체 개수 */
  matchCount?: number;
}

/** 검색 범위·조건. folder: 그 노드(노트 포함) 안만, tags: 모두 가진 문서, lines: 결과마다 일치 줄 몇 개까지 */
export interface SearchOptions {
  folder?: string;
  tags?: string[];
  lines?: number;
}

export interface TaskRow {
  path: string;
  line: number;
  done: boolean;
  text: string;
}

export interface WidgetRow {
  path: string;
  title: string;
  values: Record<string, unknown>;
  /** 문서 해시(위젯에서 프런트매터를 고칠 때 baseHash) */
  hash: string;
  summary?: string;
  /** summary 에서 노트 이름이 든 자리 [처음, 다음] */
  summaryLinks?: [number, number][];
}

/** 문서 목록 위젯(query·table·cards·kanban) */
export interface ListWidgetResult {
  type: "query" | "table" | "cards" | "kanban";
  title?: string;
  columns: string[];
  rows: WidgetRow[];
  total: number;
  /** 묶을 필드(kanban은 칸) */
  group?: string;
  /** kanban 칸 순서 */
  lanes?: string[];
}

export type WidgetResult =
  | ListWidgetResult
  | { type: "tasks"; title?: string; groups: { path: string; title: string; hash: string; tasks: TaskRow[] }[]; total: number }
  | { type: "chart"; title?: string; chart: "bar" | "line"; x: string; y: string; series: { label: string; value: number }[] }
  | {
      type: "plugin";
      plugin: string;
      options: Record<string, unknown>;
      title?: string;
      columns: string[];
      rows: WidgetRow[];
      total: number;
    };

export interface AuthStatus {
  authenticated: boolean;
  principal: { name: string; kind: "owner" | "agent" } | null;
  passwordSet: boolean;
  /** 이 주소로 등록한 패스키가 있다 */
  passkey?: boolean;
}

export interface PasskeyInfo {
  id: string;
  name: string;
  rpID: string;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

/** 이 브라우저가 패스키를 쓸 수 있는지(https 또는 localhost) */
export const passkeySupported = () => typeof window !== "undefined" && window.isSecureContext && typeof window.PublicKeyCredential === "function";

/** 패스키 로그인(서버 모드). 브라우저 쪽 WebAuthn 도우미는 쓸 때만 불러온다 */
export async function passkeyLogin(): Promise<void> {
  const { startAuthentication } = await import("@simplewebauthn/browser");
  const { id, options } = await request<{ id: string; options: Parameters<typeof startAuthentication>[0]["optionsJSON"] }>(
    "POST",
    "/api/auth/passkey/options",
    {},
  );
  const response = await startAuthentication({ optionsJSON: options });
  await request<{ ok: true }>("POST", "/api/auth/passkey/login", { id, response });
}

export type Level = "hidden" | "read" | "append" | "write" | "delete" | "issue";

export interface AgentInfo {
  name: string;
  createdAt: string;
  rules: Record<string, Level>;
  /** 이 토큰을 발급한 에이전트 이름. 사람이 만든 에이전트면 null */
  issuedBy?: string | null;
  lastUsed: string | null;
}

export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: string;
  lastUsed: string | null;
}

export interface BackupInfo {
  name: string;
  kind: "auto" | "manual" | "pre-restore";
  size: number;
  createdAt: string;
  head: string | null;
  commits: number;
  includesConfig: boolean;
  appVersion: string;
}

export interface BackupSettings {
  enabled: boolean;
  intervalHours: number;
  keep: number;
  includeConfig: boolean;
  /** 백업을 S3에도 올리기 */
  remote: boolean;
  remoteKeep: number;
}

export interface RemoteBackupInfo {
  name: string;
  kind: "auto" | "manual" | "pre-restore";
  size: number;
  uploadedAt: string;
  local: boolean;
}

export interface AdminStatus {
  /** null·없음: 운영자가 따로 있는 서버(DEPLOYMENT_MODE=cloud)는 서버의 사정을 보이지 않는다 */
  app: { version: string; node: string; startedAt: string; uptimeSec: number; memoryMb: number } | null;
  vault: { path: string | null; documents: number; files: number; bytes: number; topics: number; wikiTopics: string[] };
  history: { commits: number; bytes: number; last: { author: string; date: string; message: string } | null };
  index: { documents: number; bytes: number };
  disk: { freeBytes: number; totalBytes: number } | null;
  backups: { dir: string | null; count: number; last: BackupInfo | null; next: string | null; settings: BackupSettings; lastError: string | null };
  agents: { name: string; lastUsed: string | null }[];
  security: { https: boolean; publicUrl: string | null; allowedHosts: string[] | null };
  storage?: {
    s3: string | null;
    remoteBackups: { enabled: boolean; encrypted?: boolean; lastUpload: string | null; lastError: string | null } | null;
    blobs: { count: number; bytes: number; pending: number; minBytes: number; lastError: string | null } | null;
  };
}

export interface UpdateInfo {
  current: string;
  latest: string | null;
  checked: boolean;
  updateAvailable?: boolean;
  url?: string | null;
  notes?: string;
  error?: string;
  instructions: { docker: string; source: string };
}

const enc = encodeURIComponent;

export interface FilePreview {
  path: string;
  before: string | null;
  after: string | null;
  beforeHash: string | null;
  afterHash: string | null;
  binary: boolean;
  /** 첨부의 바이트 수. 오래된 서버는 주지 않는다 */
  size?: { before: number | null; after: number | null };
  /** 지금 읽을 수 없어 글을 뺐다 */
  hidden?: boolean;
}

export interface ProposalSummary {
  id: string;
  agent: string;
  message: string;
  createdAt: string;
  status: "pending" | "approved" | "rejected";
  decidedAt?: string;
  decidedBy?: string;
  reason?: string;
  rev?: string | null;
  stale: boolean;
  files: { path: string; change: "add" | "modify" | "delete"; binary: boolean }[];
}

export interface Proposal extends Omit<ProposalSummary, "stale" | "files"> {
  preview: FilePreview[];
  /** 보인 변경의 표. 승인할 때 그대로 돌려보낸다. 오래된 서버는 주지 않는다 */
  seen?: unknown;
  /** 지금은 적용할 수 없는 이유 */
  blocked?: { code: string; params?: Record<string, string | number> };
}

export const review = {
  list: (status?: string) => list<ProposalSummary>("GET", `${ORG_API}/proposals${status ? `?status=${status}` : ""}`),
  get: (id: string) => request<Proposal>("GET", `${ORG_API}/proposals/${enc(id)}`),
  /** seen: 화면이 보인 변경(Proposal.seen). 그사이 달라졌으면 서버가 409 로 거절한다 */
  approve: (id: string, seen?: unknown) => request<ProposalSummary>("POST", `${ORG_API}/proposals/${enc(id)}/approve`, seen === undefined ? {} : { seen }),
  reject: (id: string, reason: string) => request<ProposalSummary>("POST", `${ORG_API}/proposals/${enc(id)}/reject`, { reason }),
  settings: () => request<{ reviewPaths: string[] }>("GET", `${ORG_API}/proposals/settings`),
  saveSettings: (reviewPaths: string[]) => request<{ reviewPaths: string[] }>("PUT", `${ORG_API}/proposals/settings`, { reviewPaths }),
};

export type LintKind = "broken_link" | "broken_source" | "orphan" | "no_sources" | "missing_frontmatter" | "stale" | "unprocessed_raw" | "daily_mismatch";

export interface LintReport {
  checkedAt: string;
  folder: string | null;
  counts: Partial<Record<LintKind, number>>;
  /** 설명은 화면이 kind·params로 만든다(lint.<kind>) */
  issues: { kind: LintKind; path: string; params?: Record<string, string | number>; target?: string }[];
}

export interface GraphData {
  nodes: { id: string; title: string; topic: string; degree: number }[];
  edges: { source: string; target: string; kind: "link" | "source" }[];
}

/** 연결되지 않은 언급: 이 문서의 이름이 링크 없이 나오는 다른 문서(줄·위치는 그 문서 원문 기준) */
export interface MentionsInfo {
  path: string;
  names: string[];
  docs: { path: string; title: string; hash: string; mentions: Mention[] }[];
}

export interface SourcesInfo {
  path: string;
  /** anchor: `#제목`·`#^블록`(원본의 어느 부분을 인용했는지) */
  sources: { target: string; path: string | null; anchor?: string }[];
  citedBy: { path: string; title: string }[];
  linkedBy: { path: string; title: string }[];
}

export interface WebhookInfo {
  id: string;
  name: string;
  url: string;
  secret: string;
  events: string[];
  topics: string[];
  enabled: boolean;
}

export interface JobInfo {
  id: string;
  name: string;
  cron: string;
  webhook: string;
  topic: string | null;
  lint: boolean;
  instructions: string | null;
  enabled: boolean;
  next?: string | null;
  lastRun?: string | null;
  lastResult?: string | null;
  error?: string;
}

export interface DeliveryInfo {
  id: string;
  webhook: string;
  event: string;
  time: string;
  attempts: number;
  status: "pending" | "ok" | "failed";
  httpStatus?: number;
  error?: string;
}

export const automation = {
  get: () => request<{ events: string[]; webhooks: WebhookInfo[]; jobs: JobInfo[]; deliveries: DeliveryInfo[] }>("GET", `${ORG_API}/automations`),
  saveWebhooks: (webhooks: Partial<WebhookInfo>[]) =>
    request<{ webhooks: WebhookInfo[]; newSecrets: Record<string, string> }>("PUT", `${ORG_API}/automations/webhooks`, { webhooks }),
  saveJobs: (jobs: Partial<JobInfo>[]) => request<{ jobs: JobInfo[] }>("PUT", `${ORG_API}/automations/jobs`, { jobs }),
  test: (id: string) => request<DeliveryInfo>("POST", `${ORG_API}/automations/webhooks/${enc(id)}/test`, {}),
  run: (id: string) => request<{ delivery: DeliveryInfo | null; job: JobInfo }>("POST", `${ORG_API}/automations/jobs/${enc(id)}/run`, {}),
};

export interface ShareInfo {
  id: string;
  path: string;
  title: string;
  /** `/s/…`. 서버가 키를 잃었으면 null */
  address: string | null;
  /** PUBLIC_URL 까지 붙인 전체 주소. 서버에 그 설정이 없으면 null */
  url: string | null;
  pinned: boolean;
  pinnedAt: string | null;
  access: "link" | "password";
  expiresAt: string | null;
  expired: boolean;
  /** 멈춘 까닭: 백업에서 복원함, 앞 버전의 서버에서 에이전트가 고침 */
  paused: "restored" | "agent" | null;
  /** 공유한 노트. 맨 앞이 path 다 */
  notes: string[];
  /** 고정한 내용이 지금 노트와 다르다 */
  differs: boolean;
  /** 공유한 뒤에 생긴 하위 노트 */
  added: string[];
  /** 노트가 있는가. 고정한 공유는 노트를 지워도 남는다 */
  exists: boolean;
}
export interface ShareNote {
  path: string;
  title: string;
  depth: number;
  /** 너무 커서 보일 수 없다 */
  broken: boolean;
  /** location: 촬영 위치가 든 사진 */
  files: { path: string; size: number; location: boolean }[];
  links: string[];
  hiddenLinks: string[];
  hiddenEmbeds: string[];
  external: string[];
  widgets: number;
}
export interface SharePreview {
  path: string;
  notes: ShareNote[];
  /** 이 노트를 고칠 수 있는 에이전트의 수 */
  agents: number;
  base: string | null;
  share: ShareInfo | null;
}
export interface ShareInput {
  path: string;
  notes: string[];
  pinned: boolean;
  access: "link" | "password";
  password?: string;
  days?: number | null;
}
/** 링크로 공유 */
export const shares = {
  list: () => list<ShareInfo>("GET", `${ORG_API}/shares`, undefined, shareSend),
  preview: (path: string) => shareSend<SharePreview>("GET", `${ORG_API}/shares/preview?path=${encodeURIComponent(path)}`),
  create: (b: ShareInput) => shareSend<ShareInfo>("POST", `${ORG_API}/shares`, b),
  save: (id: string, b: ShareInput) => shareSend<ShareInfo>("PUT", `${ORG_API}/shares/${enc(id)}`, b),
  pin: (id: string, b: ShareInput) => shareSend<ShareInfo>("POST", `${ORG_API}/shares/${enc(id)}/pin`, b),
  stop: (id: string) => shareSend<{ ok: true }>("POST", `${ORG_API}/shares/${enc(id)}/stop`, {}),
  stopAll: () => shareSend<{ ok: true }>("POST", `${ORG_API}/shares/stop-all`, {}),
};

export interface WaitingApproval {
  id: string;
  /** 요청한 기기의 이름 */
  device: string;
  code: string;
}
/** 앱의 요청을 브라우저에서 정한다(ApprovePage). 앱이 요청하는 쪽은 approval.ts */
export const approvals = {
  waiting: () => list<WaitingApproval>("GET", `${ORG_API}/device-approvals`),
  approve: (id: string) => request<{ ok: true }>("POST", `${ORG_API}/device-approvals/${enc(id)}/approve`, {}),
  deny: (id: string) => request<{ ok: true }>("POST", `${ORG_API}/device-approvals/${enc(id)}/deny`, {}),
};

export const admin = {
  status: () => request<AdminStatus>("GET", "/api/admin/status"),
  /** 서버·CLI 언어(null = LANG)와 에이전트 언어 */
  language: () => request<{ language: string | null; agentLanguage: string }>("GET", `${ORG_API}/vault-settings/language`),
  setLanguage: (patch: { language?: string | null; agentLanguage?: string }) =>
    request<{ language: string | null; agentLanguage: string }>("PUT", `${ORG_API}/vault-settings/language`, patch),
  update: (force = false) => request<UpdateInfo>("GET", `/api/admin/update${force ? "?force=1" : ""}`),
  agents: () => list<AgentInfo>("GET", `${ORG_API}/agents`),
  createAgent: (name: string) => request<{ name: string; token: string }>("POST", `${ORG_API}/agents`, { name }),
  rotate: (name: string) => request<{ name: string; token: string }>("POST", `${ORG_API}/agents/${enc(name)}/rotate`, {}),
  setRules: (name: string, rules: Record<string, Level>) => request<{ rules: Record<string, Level> }>("PUT", `${ORG_API}/agents/${enc(name)}/rules`, { rules }),
  removeAgent: (name: string) => request<{ ok: true; removed: string[] }>("DELETE", `${ORG_API}/agents/${enc(name)}`, {}),
  devices: () => request<{ devices: DeviceInfo[] }>("GET", "/api/admin/devices").then((r) => r.devices),
  removeDevice: (id: string) => request<unknown>("DELETE", `/api/admin/devices/${enc(id)}`, {}),
  password: (current: string, next: string) => request<unknown>("POST", "/api/admin/password", { current, next }),
  passkeys: () => request<{ passkeys: PasskeyInfo[]; here: string | null }>("GET", "/api/admin/passkeys"),
  async registerPasskey(name: string): Promise<PasskeyInfo> {
    const { startRegistration } = await import("@simplewebauthn/browser");
    const { id, options } = await request<{ id: string; options: Parameters<typeof startRegistration>[0]["optionsJSON"] }>(
      "POST",
      "/api/admin/passkeys/options",
      {},
    );
    const response = await startRegistration({ optionsJSON: options });
    return request<PasskeyInfo>("POST", "/api/admin/passkeys", { id, response, name });
  },
  removePasskey: (id: string) => request<unknown>("DELETE", `/api/admin/passkeys/${enc(id)}`, {}),
  backups: async () => {
    const [backups, { settings }] = await Promise.all([
      list<BackupInfo>("GET", `${ORG_API}/backups`),
      request<{ settings: BackupSettings }>("GET", `${ORG_API}/backups/settings`),
    ]);
    return { backups, settings };
  },
  createBackup: (includeConfig?: boolean) => request<BackupInfo>("POST", `${ORG_API}/backups`, { includeConfig }),
  backupSettings: (s: Partial<BackupSettings>) => request<{ settings: BackupSettings }>("PUT", `${ORG_API}/backups/settings`, s),
  removeBackup: (name: string) => request<unknown>("DELETE", `${ORG_API}/backups/${enc(name)}`, {}),
  remoteBackups: () =>
    request<{ configured: boolean; location?: string | null; backups: RemoteBackupInfo[]; lastError?: string | null }>("GET", `${ORG_API}/backups/remote`),
  fetchRemote: (name: string) => request<BackupInfo>("POST", `${ORG_API}/backups/remote/${enc(name)}/fetch`, {}),
  pushRemote: (name: string) => request<unknown>("POST", `${ORG_API}/backups/${enc(name)}/push`, {}),
  restore: (name: string, restoreConfig: boolean) =>
    request<{
      restoredHead: string;
      previousRef: string | null;
      preRestoreBackup: string | null;
      configRestored: boolean;
      attachments?: { downloaded: string[]; removed: string[]; missing: string[] };
    }>("POST", `${ORG_API}/backups/${enc(name)}/restore`, { restoreConfig }),
  downloadUrl: (name: string) => `${ORG_API}/backups/${enc(name)}`,
  async upload(file: File): Promise<BackupInfo> {
    const res = await fetch(`${ORG_API}/backups/upload`, {
      method: "POST",
      headers: { "content-type": "application/gzip", "x-keyring-upload": "1" },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw apiErrorOf(res.status, data, res.statusText);
    return data as BackupInfo;
  },
};

const remoteApi = {
  setup: (code: string, password: string) => request<{ ok: true }>("POST", "/api/auth/setup", { code, password }),
  status: () => request<AuthStatus>("GET", "/api/auth/status"),
  login: (password: string) => request<{ ok: true }>("POST", "/api/auth/login", { password }),
  logout: () => request<{ ok: true }>("POST", "/api/auth/logout", {}),
  /** 연결이 없으면 마지막으로 받은 트리 */
  async tree(): Promise<TreeNode[]> {
    try {
      const t = await list<TreeNode>("GET", `${ORG_API}/nodes/tree`);
      void offline.saveTree(t).catch(() => undefined);
      return t;
    } catch (e) {
      const cached = isNetworkError(e) ? await offline.getTree().catch(() => undefined) : undefined;
      if (cached) return cached;
      throw e;
    }
  },
  /** 오프라인 저장 대기 내용이 있으면 그것을, 연결이 없으면 이 기기의 사본을 돌려준다. fresh: 대기분을 건너뛰고 서버 것을 읽는다(병합할 때) */
  async read(path: string, opts: { fresh?: boolean; limit?: number } = {}): Promise<Doc> {
    const pending = opts.fresh ? undefined : await offline.pendingFor(path).catch(() => undefined);
    if (pending) return { path, content: pending.content, hash: pending.baseHash ?? "", pending: { id: pending.id, base: pending.baseContent ?? null } };
    try {
      const d = await request<Doc>("GET", `${ORG_API}/files/content?path=${q(path)}`, undefined, opts.limit);
      void offline.saveDoc(d).catch(() => undefined);
      return d;
    } catch (e) {
      const cached = isNetworkError(e) ? await offline.getDoc(path).catch(() => undefined) : undefined;
      if (cached) return { ...cached, cachedOffline: true };
      throw e;
    }
  },
  /** 노트와 첨부가 지금 있는지, 어느 판인지, 어디로 옮겨졌는지(500개까지) */
  fileStates: (paths: string[]) => list<FileState>("POST", `${ORG_API}/files/states`, { paths }),
  /** coalesce: 자동 저장. 서버가 같은 문서의 잇단 저장을 한 커밋으로 묶는다 */
  write: (path: string, content: string, baseHash: string | null, opts: { coalesce?: boolean; limit?: number } = {}) =>
    request<Doc>("PUT", `${ORG_API}/files/content`, { path, content, baseHash, ...(opts.coalesce ? { coalesce: true } : {}) }, opts.limit),
  remove: (path: string, baseHash: string) => request<unknown>("DELETE", `${ORG_API}/files/content`, { path, baseHash }),
  /** 이동·이름 바꾸기. 기본으로 이 문서를 가리키던 링크도 같이 고친다(linksUpdated: 고친 문서, linkCount: 고친 링크 수, linksLeft: 옛 이름의 링크가 남은 문서) */
  move: (from: string, to: string, baseHash: string, opts: { updateLinks?: boolean } = {}) =>
    request<Doc & { linksUpdated?: string[]; linkCount?: number; linksLeft?: string[] }>("POST", `${ORG_API}/files/move`, {
      from,
      to,
      baseHash,
      updateLinks: opts.updateLinks,
    }),
  /** 노드 옮기기·이름 바꾸기: 노드 노트(A.md)와 하위(A/ 아래 문서·첨부)를 한 커밋으로(링크도 같이 고친다) */
  moveNode: (from: string, to: string) =>
    request<{ moved: [string, string][]; linksUpdated: string[]; linkCount: number; linksLeft?: string[] }>("POST", `${ORG_API}/files/move`, {
      from,
      to,
      node: true,
    }),
  /**
   * 노드 삭제: 노드 노트와 하위 전체를 한 커밋으로. files(지우기 전에 읽은 경로와 해시)가 그 사이 바뀌었으면 409.
   * 되살릴 수 있게 지운 내용을 돌려준다(부르는 쪽이 미리 읽어 넘긴다)
   */
  deleteNode: (path: string, files: { path: string; hash: string }[]) =>
    request<{ deleted: string[] }>("POST", `${ORG_API}/nodes/delete`, { path, files: files.map((f) => ({ path: f.path, baseHash: f.hash })) }),
  /** 지운 파일 되살리기(노드 삭제 되돌리기): 마크다운은 글, 첨부는 바이트. 한 커밋으로 */
  async restoreFiles(files: { path: string; content?: string; data?: Uint8Array }[]): Promise<void> {
    const operations = files.map((f) =>
      f.content !== undefined
        ? { op: "write", path: f.path, content: f.content, baseHash: null }
        : { op: "put", path: f.path, data: toBase64(f.data ?? new Uint8Array()) },
    );
    await request("POST", `${ORG_API}/files/batch`, { operations });
  },
  /** 여러 문서를 한 커밋으로 쓴다(하위 노트 정렬·순서 바꾸기). baseHash 하나라도 틀리면 아무것도 바뀌지 않는다(409) */
  async writeMany(files: { path: string; content: string; baseHash: string | null }[], message: string): Promise<{ path: string; hash: string }[]> {
    const operations = files.map((f) => ({ op: "write", path: f.path, content: f.content, baseHash: f.baseHash }));
    const res = await request<{ files: { path: string; hash: string | null }[] }>("POST", `${ORG_API}/files/batch`, { operations, message });
    // 내용이 그대로인 파일은 서버 결과에 없다 — 보낸 내용의 해시가 지금 해시다
    const hashes = new Map(res.files.map((f) => [f.path, f.hash]));
    return Promise.all(files.map(async (f) => ({ path: f.path, hash: hashes.get(f.path) ?? (await sha256Hex(f.content)) })));
  },
  /** 여러 문서를 한 커밋으로 옮긴다(링크 자동 갱신). 데일리 노트 형식 옮기기 */
  async moveFiles(pairs: [string, string][], message: string): Promise<{ linksUpdated: string[]; linkCount: number; linksLeft?: string[] }> {
    const operations = [];
    for (const [from, to] of pairs) operations.push({ op: "move", from, to, baseHash: (await remoteApi.read(from, { fresh: true })).hash });
    return request("POST", `${ORG_API}/files/batch`, { operations, message });
  },
  /** 휴지통: 지운 노트 묶음(최근 것부터). folder: 워크스페이스 안만, cursor: 앞 쪽의 next */
  trash: (folder?: string, cursor?: string) =>
    request<{ data: TrashPage["items"]; nextCursor: TrashPage["next"] }>(
      "GET",
      `${ORG_API}/trash-items?${new URLSearchParams({ ...(folder ? { folder } : {}), ...(cursor ? { cursor } : {}) })}`,
    ).then((r): TrashPage => ({ items: r.data, next: r.nextCursor })),
  /** 지우기 직전 내용(휴지통 미리보기) */
  trashPreview: (id: string, path: string) =>
    request<{ content: string }>("GET", `${ORG_API}/trash-items/preview?id=${enc(id)}&path=${q(path)}`).then((r) => r.content),
  /** 휴지통에서 되살리기(paths: 화면이 본 노트). restored: [원래 경로, 만든 경로], lost: 되살리지 못한 첨부 수 */
  restoreTrash: (id: string, paths: string[]) =>
    request<{ restored: [string, string][]; lost: number }>("POST", `${ORG_API}/trash-items/restore`, { id, paths }),
  history: (path: string) => list<CommitInfo>("GET", `${ORG_API}/revisions?path=${q(path)}`),
  revision: (path: string, rev: string) =>
    request<{ content: string | null }>("GET", `${ORG_API}/revisions/content?path=${q(path)}&rev=${rev}`).then((r) => r.content),
  /** 그 버전이 바꾸기 바로 앞의 내용과 그때의 경로(이름이 바뀐 버전이면 옛 경로). 첫 버전이면 content 가 null */
  previousRevision: (path: string, rev: string) =>
    request<{ path: string; content: string | null }>("GET", `${ORG_API}/revisions/previous?path=${q(path)}&rev=${rev}`),
  rollback: (path: string, rev: string, baseHash: string | null) => request<Doc>("POST", `${ORG_API}/revisions/rollback`, { path, rev, baseHash }),
  /** 검색(SearchOptions 참고) */
  search: (query: string, opts: SearchOptions = {}) => {
    const params = new URLSearchParams({ q: query, limit: "50" });
    if (opts.folder) params.set("folder", opts.folder);
    for (const tag of opts.tags ?? []) params.append("tag", tag);
    if (opts.lines) params.set("lines", String(opts.lines));
    return list<SearchHit>("GET", `${ORG_API}/documents/search?${params}`);
  },
  backlinks: (path: string) => list<{ path: string; title: string }>("GET", `${ORG_API}/documents/backlinks?path=${q(path)}`),
  /** 태그와 문서 수(folder: 워크스페이스·노드 안만) */
  tags: (folder?: string) => list<{ tag: string; count: number }>("GET", `${ORG_API}/documents/tags${folder ? `?folder=${q(folder)}` : ""}`),
  widget: (source: string) => request<WidgetResult>("POST", `${ORG_API}/widget-queries`, { source }),
  setTask: (path: string, line: number, done: boolean, baseHash: string) => request<Doc>("POST", `${ORG_API}/tasks`, { path, line, done, baseHash }),
  topics: () => list<Topic>("GET", `${ORG_API}/topics`),
  createTopic: (name: string) => request<{ topic: string; schema: string }>("POST", `${ORG_API}/topics`, { name }),
  ingest: (req: IngestRequest) => request<IngestResult>("POST", `${ORG_API}/ingestions`, req),
  /** 첨부 파일 새로 만들기(붙여넣기·끌어놓기). 이미 있으면 409 */
  async uploadAttachment(path: string, file: Blob): Promise<{ path: string; hash: string | null }> {
    const res = await fetch(`${ORG_API}/attachments?path=${q(path)}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream", "x-keyring-upload": "1" },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) window.dispatchEvent(new Event("keyring:unauthorized"));
    if (!res.ok) throw apiErrorOf(res.status, data, res.statusText);
    return data as { path: string; hash: string | null };
  },
  /** 첨부 내용 교체(같은 경로, 링크 그대로). baseHash 는 지금 내용 해시 — 다른 창·기기가 먼저 바꿨으면 409 */
  async replaceAttachment(path: string, file: Blob, baseHash: string): Promise<{ path: string; hash: string | null }> {
    const res = await fetch(`${ORG_API}/attachments?path=${q(path)}&baseHash=${enc(baseHash)}`, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream", "x-keyring-upload": "1" },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) window.dispatchEvent(new Event("keyring:unauthorized"));
    if (!res.ok) throw apiErrorOf(res.status, data, res.statusText);
    bumpRawVersion([path], remoteApi.rawUrl);
    return data as { path: string; hash: string | null };
  },
  async uploadFile(topic: string, file: File): Promise<IngestResult> {
    const res = await fetch(`${ORG_API}/ingestions/file?topic=${q(topic)}&name=${q(file.name)}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream", "x-keyring-upload": "1" },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) window.dispatchEvent(new Event("keyring:unauthorized"));
    if (!res.ok) throw apiErrorOf(res.status, data, res.statusText);
    return data as IngestResult;
  },
  lint: (folder?: string) => request<LintReport>("GET", `${ORG_API}/documents/lint${folder ? `?folder=${q(folder)}` : ""}`),
  /** 어디에서도 쓰지 않는 첨부(folder: 워크스페이스·노드 안만) */
  unusedAttachments: (folder?: string) => request<UnusedReport>("GET", `${ORG_API}/attachments/unused${folder ? `?folder=${q(folder)}` : ""}`),
  /** 고른 첨부를 다시 판정해 여전히 안 쓰는 것만 지운다. kept: 남긴 것 */
  deleteUnusedAttachments: (files: UnusedAttachment[]) => request<UnusedDeleteResult>("POST", `${ORG_API}/attachments/unused/delete`, { files }),
  sources: (path: string) => request<SourcesInfo>("GET", `${ORG_API}/documents/sources?path=${q(path)}`),
  properties: () => list<PropertyStat>("GET", `${ORG_API}/documents/properties`),
  mentions: (path: string) => request<MentionsInfo>("GET", `${ORG_API}/documents/mentions?path=${q(path)}`),
  graph: (folder?: string) => request<GraphData>("GET", `${ORG_API}/documents/graph${folder ? `?folder=${q(folder)}` : ""}`),
  semanticStatus: () =>
    request<{ enabled: boolean; model?: string; pending?: number; chunks?: number; lastError?: string | null }>(
      "GET",
      `${ORG_API}/documents/semantic-search/status`,
    ),
  semantic: (query: string, folder?: string) =>
    list<{ path: string; title: string; score: number; heading: string; snippet: string }>(
      "GET",
      `${ORG_API}/documents/semantic-search?q=${encodeURIComponent(query)}&limit=20${folder ? `&folder=${q(folder)}` : ""}`,
    ),
  /** 노드를 ZIP 으로(하위·첨부 포함). 서버는 내려받을 주소, 기기 볼트는 ZIP 조각. 없는 노드 등은 여기서 던진다 */
  nodeZip: async (path: string): Promise<string | AsyncIterable<Uint8Array>> => {
    const url = `${ORG_API}/nodes/zip?path=${q(path)}`;
    // 내려받기 링크는 오류를 알려 주지 않으므로 먼저 묻는다
    const res = await fetch(url, { method: "HEAD" });
    if (res.status === 401) window.dispatchEvent(new Event("keyring:unauthorized"));
    if (!res.ok)
      throw new ApiError(res.status, "error", res.statusText || String(res.status), undefined, res.status === 404 ? "node_missing" : undefined, { path });
    return url;
  },
  rawUrl: (path: string) => versioned(`${ORG_API}/files/raw?path=${q(path)}`, path),
  /** 휴지통의 지운 첨부 바이트(그림 미리보기). 기기 볼트는 첨부를 휴지통에 남기지 않아 null */
  trashRawUrl: (id: string, path: string): string | null => `${ORG_API}/trash-items/raw?id=${enc(id)}&path=${q(path)}`,
  /** 그려진 주소(rawUrl·trashRawUrl 이 준 것)가 가리키는 첨부. 그 밖의 주소는 null */
  imageAt: (src: string): { path: string; trash: boolean } | null => {
    const url = URL.canParse(src, location.href) ? new URL(src, location.href) : null;
    const path = url?.searchParams.get("path");
    if (!url || !path || url.origin !== location.origin) return null;
    const trash = url.pathname === ORG_API + "/trash-items/raw";
    if (!trash && url.pathname !== ORG_API + "/files/raw") return null;
    return { path, trash };
  },
  /** 첨부 파일 내용(PDF 보기) */
  readBytes: async (path: string): Promise<Uint8Array> => {
    const res = await fetch(`${ORG_API}/files/raw?path=${q(path)}`, { credentials: "same-origin" });
    if (res.status === 401) window.dispatchEvent(new Event("keyring:unauthorized"));
    if (!res.ok)
      throw new ApiError(res.status, res.status === 404 ? "not_found" : "error", res.statusText, undefined, res.status === 404 ? "fileNotFound" : undefined, {
        path,
      });
    return new Uint8Array(await res.arrayBuffer());
  },
};

/** 화면이 쓰는 볼트 API. 서버(REST)와 기기 로컬 볼트가 같은 모양으로 구현한다. */
export type VaultApi = typeof remoteApi;

export const appMode = {
  /** 기기 로컬 볼트(데스크톱·모바일 앱, 브라우저 ?local)로 도는 중 */
  local: false,
};

let active: VaultApi = remoteApi;

/** 로컬 볼트로 바꾼다(앱 시작 때 한 번). */
export function setLocalBackend(backend: VaultApi) {
  active = backend;
  appMode.local = true;
}

/** 이 창이 쓴 것 하나: base 판(없던 파일이면 null) 위에 써서 hash 판이 됐다 */
export interface OwnWrite {
  path: string;
  base: string | null;
  hash: string;
}
const writeListeners = new Set<(w: OwnWrite) => void>();
/** 이 창이 쓸 때마다 부른다. 돌려주는 함수를 부르면 그만 듣는다 */
export function onOwnWrite(heard: (w: OwnWrite) => void): () => void {
  writeListeners.add(heard);
  return () => void writeListeners.delete(heard);
}
const wrote = <T extends { hash: string | null }>(path: string, base: string | null, done: T): T => {
  if (done.hash !== null) for (const heard of writeListeners) heard({ path, base, hash: done.hash });
  return done;
};

const telling: Partial<VaultApi> = {
  write: async (path, content, base, opts) => wrote(path, base, await active.write(path, content, base, opts)),
  replaceAttachment: async (path, file, base) => wrote(path, base, await active.replaceAttachment(path, file, base)),
};

/** 지금 쓰는 백엔드로 넘겨 주는 대리자. 화면 코드는 어느 쪽인지 몰라도 된다. */
export const api: VaultApi = new Proxy({} as VaultApi, {
  get: (_t, key) => telling[key as keyof VaultApi] ?? active[key as keyof VaultApi],
});

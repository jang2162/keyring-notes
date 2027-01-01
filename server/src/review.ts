import { randomBytes } from "node:crypto";
import { asShown, editedStamp, isTextAttachment, KeyedError, stampedOnly } from "@keyring-notes/core";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { atLeast, covers, foldPath } from "./access.js";
import type { ConfigStore } from "./config.js";
import { serverText } from "./lang.js";
import { errorText } from "./logText.js";
import { normalizeVaultPath, PathError } from "./paths.js";
import { agentLevel, checkOpLevels, opGuard } from "./scoped.js";
import { cleanMessage, ConflictError, ForbiddenError, hashContent, NotFoundError, type FilePreview, type Op, type Vault } from "./vault.js";

/**
 * 변경 검토 대기열(W5). 검토 대상 경로에 에이전트가 쓰면 바로 커밋하지 않고 제안으로 쌓아 두었다가,
 * 사람이 diff를 보고 승인하면 그때 에이전트 이름으로 커밋한다.
 *
 * 제안은 <볼트>/.keyring/proposals/<id>/ 에 둔다(Git·검색 밖). 첨부 파일(put)의 바이트는 따로 저장한다.
 */
export type ProposalStatus = "pending" | "approved" | "rejected";

export interface Proposal {
  id: string;
  agent: string;
  agentEmail: string;
  message: string;
  createdAt: string;
  status: ProposalStatus;
  decidedAt?: string;
  decidedBy?: string;
  reason?: string;
  /** 승인해 만든 커밋 */
  rev?: string | null;
  /** 저장 형식의 연산(put의 data는 파일로 따로) */
  ops: StoredOp[];
  preview: FilePreview[];
  /** 이동 때 링크 자동 갱신: 켰는지와 미리보기에서 고친 문서. 승인 때는 이 문서로만 제한해 다시 계산한다 */
  links?: { enabled: boolean; paths: string[] };
}

type StoredOp = Exclude<Op, { op: "put" }> | { op: "put"; path: string; dataFile: string; baseHash?: string };

export interface ProposalSummary extends Omit<Proposal, "ops" | "preview"> {
  files: { path: string; change: "add" | "modify" | "delete"; binary: boolean }[];
  /** 제안 뒤에 대상 문서가 바뀌어 그대로는 적용할 수 없을 수 있음 */
  stale: boolean;
}

/**
 * 화면에 보인 파일 하나. before·after 는 그 글의 표(seenOf)이고, 없던 파일과 없어질 파일은 null 이다.
 * 승인할 때 그대로 돌려보내면, 쓰기 직전에 다시 계산한 것과 파일의 목록까지 같을 때만 쓴다
 */
export interface SeenFile {
  path: string;
  before: string | null;
  after: string | null;
}

/** 검토하는 사람에게 주는 제안. 연산(ops)은 주지 않는다. 읽을 수 없어 preview 에서 뺀 글이 거기 그대로 있다 */
export interface OpenProposal extends Omit<Proposal, "preview" | "ops"> {
  /** 기다리는 제안이면 지금 노트 위에서 다시 계산한 것. hidden: 보는 사람이 읽을 수 없어 글을 뺐다 */
  preview: (FilePreview & { hidden?: boolean })[];
  seen: SeenFile[];
  /** 지금은 적용할 수 없는 이유. preview 는 제안한 때의 것이다 */
  blocked?: { code: string; params: KeyedError["params"] };
}

const ID_RE = /^[0-9a-f]{16}$/;
const KEEP_DECIDED_DAYS = 30;

/**
 * 검토 대상 경로 판정: 설정의 reviewPaths(접두 경로, "/"는 전체) 중 하나 아래면 검토 대상.
 * 권한 규칙과 같은 함수로 견준다(access.ts covers — 경로 `X` 는 하위 `X/…` 와 노드 노트 `X.md` 를 덮는다). 어긋나면 권한으로는
 * 쓸 수 있는 경로가 검토 없이 커밋된다.
 * 대소문자·정규화는 접어서 견준다. 검토는 제한이므로 철자가 달라도 적용된다(AccessPolicy 의 「제한하는 규칙」과 같은 이유) —
 * 검토 대상 폴더가 다른 철자로 먼저 생겨도 그 안의 쓰기가 검토를 비켜 가지 않는다
 */
export function underReview(rel: string, reviewPaths: string[]): boolean {
  const target = foldPath(rel);
  return reviewPaths.some((p) => covers(foldPath(p.replace(/^\/+|\/+$/g, "")), target));
}

/** 본 글의 표. 수정 시각만 다른 글은 같은 표다(asShown) */
const seenOf = (files: FilePreview[]): SeenFile[] => {
  const mark = (path: string, text: string | null, hash: string | null) => (text === null ? hash : hashContent(asShown(path, text)));
  return files.map((f) => ({ path: f.path, before: mark(f.path, f.before, f.beforeHash), after: mark(f.path, f.after, f.afterHash) }));
};

/** 화면이 돌려보낸 것을 읽는다. 모양이 틀리면 통과시키지 않는다 */
function readSeen(input: unknown): SeenFile[] {
  const text = (v: unknown) => v === null || typeof v === "string";
  const ok = Array.isArray(input) && input.every((f) => f && typeof f.path === "string" && text(f.before) && text(f.after));
  if (!ok) throw new PathError("proposal_seen_invalid");
  return input as SeenFile[];
}

const sameSeen = (a: SeenFile[], b: SeenFile[]): boolean => {
  const lines = (l: SeenFile[]) => l.map((f) => JSON.stringify([f.path, f.before, f.after])).sort();
  return JSON.stringify(lines(a)) === JSON.stringify(lines(b));
};

/** 시각만 새로 적힌 노트에 대한 연산의 baseHash 를 지금 해시로. 앞 연산이 옮긴 노트는 새 경로로 따라간다 */
function rebased(ops: Op[], stamped: Map<string, { before: string; now: string }>): Op[] {
  const at = new Map(stamped);
  return ops.map((op) => {
    const from = normalizeVaultPath(op.op === "move" ? op.from : op.path);
    const s = at.get(from);
    if (op.op === "move") {
      at.delete(from);
      if (s) at.set(normalizeVaultPath(op.to), s);
    }
    return s && op.baseHash === s.before ? { ...op, baseHash: s.now } : op;
  });
}

export class ReviewQueue {
  private dir: string;
  private listeners: ((p: Proposal) => void)[] = [];

  constructor(
    private vault: Vault,
    private config: ConfigStore,
  ) {
    this.dir = path.join(vault.root, ".keyring", "proposals");
  }

  /** 새 제안이 쌓였을 때(웹훅 알림용) */
  onCreate(fn: (p: Proposal) => void) {
    this.listeners.push(fn);
  }

  /** 링크로 공유해 바깥에 바로 보이는 것(ShareService). 에이전트가 고치면 사람이 보기 전에 나가므로 검토 대상이다 */
  sharing: { anyOut: () => boolean; goesOut: (paths: readonly string[]) => boolean } | null = null;

  /** 검토 대상 경로가 하나라도 있는지 */
  enabled(): boolean {
    return this.config.get().reviewPaths.length > 0 || (this.sharing?.anyOut() ?? false);
  }

  needsReview(paths: string[]): boolean {
    const reviewPaths = this.config.get().reviewPaths;
    if (this.sharing?.goesOut(paths)) return true;
    return reviewPaths.length > 0 && paths.some((p) => underReview(p, reviewPaths));
  }

  async create(
    agent: { name: string; email: string },
    ops: Op[],
    message: string | undefined,
    preview: FilePreview[],
    links?: { enabled: boolean; paths: string[] },
  ): Promise<Proposal> {
    const id = randomBytes(8).toString("hex");
    const pdir = path.join(this.dir, id);
    await mkdir(pdir, { recursive: true });
    const stored: StoredOp[] = [];
    let n = 0;
    for (const op of ops) {
      if (op.op === "put") {
        const dataFile = `put-${n++}.bin`;
        await writeFile(path.join(pdir, dataFile), op.data);
        stored.push({ op: "put", path: op.path, dataFile, ...(op.baseHash === undefined ? {} : { baseHash: op.baseHash }) });
      } else stored.push(op);
    }
    const proposal: Proposal = {
      id,
      agent: agent.name,
      agentEmail: agent.email,
      message: cleanMessage(message ?? "").trim() || this.defaultMessage(ops, preview.length),
      createdAt: new Date().toISOString(),
      status: "pending",
      ops: stored,
      preview,
      links,
    };
    await this.save(proposal);
    for (const fn of this.listeners) {
      try {
        fn(proposal);
      } catch (e) {
        console.error(serverText("server.log.proposal_listener_failed"), errorText(e));
      }
    }
    return proposal;
  }

  private async save(p: Proposal) {
    await writeFile(path.join(this.dir, p.id, "proposal.json"), JSON.stringify(p, null, 2));
  }

  async get(id: string): Promise<Proposal> {
    if (!ID_RE.test(id)) throw new PathError("proposal_id_invalid");
    try {
      return JSON.parse(await readFile(path.join(this.dir, id, "proposal.json"), "utf8")) as Proposal;
    } catch {
      throw new NotFoundError("proposal_missing", { id });
    }
  }

  /**
   * 제안 때 본 파일이 지금도 그대로인가. 바뀌었으면 null, 그대로면 수정 시각(edited)만 새로 적힌 노트의 제안 때 해시와 지금 해시.
   * 노트를 옮겼다 도로 옮기면 시각만 달라진다 — 승인은 사람이 본 내용에 묶이고, 시각은 그 내용이 아니다.
   * 해시는 견준 그 바이트의 것이다. 견준 뒤에 바뀌면 쓰는 순간의 확인(Vault.batch)이 거절한다
   */
  private async unchanged(p: Proposal): Promise<Map<string, { before: string; now: string }> | null> {
    const stamped = new Map<string, { before: string; now: string }>();
    for (const f of p.preview) {
      const data = await readFile(path.join(this.vault.root, f.path)).catch(() => null);
      const now = data && hashContent(data);
      if (now === f.beforeHash) continue;
      if (!data || !now || f.before === null || f.beforeHash === null) return null;
      // 글로 옮기며 달라지는 바이트(UTF-8 이 아닌 것)가 있으면 견줄 수 없다
      const text = data.toString("utf8");
      if (hashContent(f.before) !== f.beforeHash || hashContent(text) !== now || !stampedOnly(f.path, f.before, text)) return null;
      stamped.set(f.path, { before: f.beforeHash, now });
    }
    return stamped;
  }

  async summarize(p: Proposal): Promise<ProposalSummary> {
    const { ops: _ops, preview, ...rest } = p;
    const stale = p.status === "pending" && (await this.unchanged(p)) === null;
    return {
      ...rest,
      stale,
      files: preview.map((f) => ({
        path: f.path,
        change: f.beforeHash === null ? "add" : f.afterHash === null ? "delete" : "modify",
        binary: f.binary,
      })),
    };
  }

  /** 제안 목록(최신 먼저). agent를 주면 그 에이전트의 것만. 오래된 결정 기록은 정리한다. */
  async list(opts: { status?: ProposalStatus; agent?: string } = {}): Promise<ProposalSummary[]> {
    const ids = await readdir(this.dir).catch(() => [] as string[]);
    const out: ProposalSummary[] = [];
    const cutoff = Date.now() - KEEP_DECIDED_DAYS * 86400_000;
    for (const id of ids) {
      if (!ID_RE.test(id)) continue;
      let p: Proposal;
      try {
        p = await this.get(id);
      } catch {
        continue;
      }
      if (p.status !== "pending" && p.decidedAt && Date.parse(p.decidedAt) < cutoff) {
        await rm(path.join(this.dir, id), { recursive: true, force: true });
        continue;
      }
      if (opts.status && p.status !== opts.status) continue;
      if (opts.agent && p.agent !== opts.agent) continue;
      out.push(await this.summarize(p));
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * 기다리는 제안이 담은 글(쓸 내용·경로·미리보기)과 글 첨부의 바이트가 든 파일. 승인되면 볼트에 들어가므로 안 쓰는 첨부의
   * 판정이 함께 본다. 깨진 제안 파일은 원문 그대로 준다
   */
  async pendingContents(): Promise<{ texts: string[]; files: string[] }> {
    const texts: string[] = [];
    const files: string[] = [];
    const gather = (v: unknown) => {
      if (typeof v === "string") texts.push(v);
      else if (v && typeof v === "object") Object.values(v).forEach(gather);
    };
    for (const id of await readdir(this.dir).catch(() => [] as string[])) {
      if (!ID_RE.test(id)) continue;
      const raw = await readFile(path.join(this.dir, id, "proposal.json"), "utf8").catch((e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT") return null;
        throw e;
      });
      if (raw === null) continue;
      let p: Proposal;
      try {
        p = JSON.parse(raw) as Proposal;
      } catch {
        texts.push(raw);
        continue;
      }
      if (p.status !== "pending") continue;
      gather(p.ops);
      gather(p.preview);
      for (const op of p.ops) if (op.op === "put" && isTextAttachment(op.path)) files.push(path.join(this.dir, id, op.dataFile));
    }
    return { texts, files };
  }

  async pendingCount(): Promise<number> {
    return (await this.list({ status: "pending" })).length;
  }

  /** 메시지 없는 제안의 커밋 제목: 첨부 하나 쓰기는 그 동작(「첨부 교체: …」 등), 나머지는 「변경 N건」 */
  private defaultMessage(ops: Op[], files: number): string {
    const T = this.vault.text().commit;
    const op = ops.length === 1 ? ops[0] : null;
    if (op?.op === "put") return op.baseHash === undefined ? T.attach(normalizeVaultPath(op.path)) : T.replaceAttachment(normalizeVaultPath(op.path));
    return T.proposal(files);
  }

  /** 한 제안을 처리하는 일은 차례로 한다. 둘이 함께 승인하면 덧붙이기가 두 번 들어가고, 승인과 거절이 겹치면 둘 다 된다 */
  private turns = new Map<string, Promise<unknown>>();
  private async inTurn<T>(id: string, run: () => Promise<T>): Promise<T> {
    const work = (this.turns.get(id) ?? Promise.resolve()).catch(() => undefined).then(run);
    this.turns.set(id, work);
    try {
      return await work;
    } finally {
      if (this.turns.get(id) === work) this.turns.delete(id);
    }
  }

  /**
   * 저장해 둔 연산을 지금 적용할 때 쓸 것. 권한은 지금의 설정으로 다시 판정한다(하위 토큰이면 발급자의 지금 규칙에 깎인 정책).
   * seen: 사람이 지금 다시 계산한 변경을 보고 정한다. 그러면 그사이 생긴 노트의 링크도 고친다. 아니면 제안 때 보인 노트로 제한한다
   */
  private async plan(p: Proposal, seen: boolean) {
    const policy = this.config.policyOf(p.agent);
    if (!policy) throw new ForbiddenError("proposal_agent_missing", { name: p.agent });
    const level = (rel: string) => agentLevel(policy, rel);
    const ops: Op[] = [];
    for (const op of p.ops) {
      if (op.op === "put")
        ops.push({
          op: "put",
          path: op.path,
          data: new Uint8Array(await readFile(path.join(this.dir, p.id, op.dataFile))),
          ...(op.baseHash === undefined ? {} : { baseHash: op.baseHash }),
        });
      else ops.push(op);
    }
    checkOpLevels(ops, level);
    const stamped = await this.unchanged(p);
    // 링크 갱신은 지금의 내용으로 다시 계산하되, 그 에이전트가 볼 수 있는 경로로만
    const links = p.links?.enabled
      ? { enabled: true, fullPaths: true, canSee: (rel: string) => atLeast(level(rel), "read"), ...(seen ? {} : { only: new Set(p.links.paths) }) }
      : { enabled: false };
    return {
      ops: stamped?.size ? rebased(ops, stamped) : ops,
      // 승인해 적용하는 것도 에이전트의 쓰기다 — 승인한 때의 시각을 적는다
      opts: { guard: opGuard(level), links, edited: editedStamp(new Date()), lock: "agent" as const },
    };
  }

  /**
   * 사람이 검토할 제안. 기다리는 것이면 지금 노트 위에서 다시 계산한 변경을 준다: 승인하면 들어갈 바로 그 글이다.
   * 지금은 적용할 수 없으면 이유(blocked)와 제안한 때의 변경을 준다. canRead: 보는 사람이 지금 읽을 수 있는 경로
   */
  async open(id: string, canRead: (rel: string) => boolean): Promise<OpenProposal> {
    const p = await this.get(id);
    const { ops: _, ...rest } = p;
    const shown = (preview: FilePreview[]) => preview.map((f) => (canRead(f.path) ? f : { ...f, before: null, after: null, hidden: true }));
    if (p.status !== "pending") return { ...rest, preview: shown(p.preview), seen: [] };
    try {
      const { ops, opts } = await this.plan(p, true);
      const { preview = [] } = await this.vault.batch(ops, { name: p.agent, email: p.agentEmail }, { ...opts, dryRun: true });
      return { ...rest, preview: shown(preview), seen: seenOf(preview) };
    } catch (e) {
      if (!(e instanceof KeyedError)) throw e;
      return { ...rest, preview: shown(p.preview), seen: [], blocked: { code: e.code, params: e.params } };
    }
  }

  /**
   * 승인: 저장해 둔 연산을 적용한다. 그 사이 문서가 바뀌었으면 충돌로 거부되고 제안은 pending 으로 남는다. 제안 뒤에 권한이 줄었거나
   * 노트가 잠긴 것도 같다(승인해도 에이전트의 쓰기다). 소유자가 거절할 수 있다.
   * seen: 화면이 보인 변경(open 이 준 것). 쓰기 직전에 다시 계산한 것과 파일 하나라도 다르면 쓰지 않는다. 보내지 않는 옛 화면은 연산의
   * baseHash 로만 견준다
   */
  async approve(id: string, approver: string, seen?: unknown): Promise<Proposal> {
    const shown = seen === undefined ? null : readSeen(seen);
    return this.inTurn(id, async () => {
      const p = await this.get(id);
      if (p.status !== "pending") throw new PathError("proposal_done", { status: p.status });
      const { ops, opts } = await this.plan(p, shown !== null);
      const res = await this.vault.batch(
        ops,
        { name: p.agent, email: p.agentEmail },
        {
          ...opts,
          message: `${p.message}\n\n${this.vault.text().commit.approved(approver, p.id)}`,
          check: shown
            ? (changes) => {
                if (!sameSeen(seenOf(changes), shown)) throw new ConflictError(null, "proposal_changed");
              }
            : undefined,
        },
      );
      p.status = "approved";
      p.decidedAt = new Date().toISOString();
      p.decidedBy = approver;
      p.rev = res.rev;
      await this.save(p);
      await this.dropBlobs(p);
      return p;
    });
  }

  async reject(id: string, decider: string, reason?: string): Promise<Proposal> {
    return this.inTurn(id, async () => {
      const p = await this.get(id);
      if (p.status !== "pending") throw new PathError("proposal_done", { status: p.status });
      p.status = "rejected";
      p.decidedAt = new Date().toISOString();
      p.decidedBy = decider;
      if (reason?.trim()) p.reason = reason.trim().slice(0, 1000);
      await this.save(p);
      await this.dropBlobs(p);
      return p;
    });
  }

  private async dropBlobs(p: Proposal) {
    for (const op of p.ops) if (op.op === "put") await rm(path.join(this.dir, p.id, op.dataFile), { force: true });
  }
}

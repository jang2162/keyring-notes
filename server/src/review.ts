import { randomBytes } from "node:crypto";
import { editedStamp, isTextAttachment, stampedOnly } from "@keyring-notes/core";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { atLeast, covers, foldPath } from "./access.js";
import type { ConfigStore } from "./config.js";
import { serverText } from "./lang.js";
import { errorText } from "./logText.js";
import { normalizeVaultPath, PathError } from "./paths.js";
import { agentLevel, checkOpLevels, opGuard } from "./scoped.js";
import { cleanMessage, ForbiddenError, hashContent, NotFoundError, type FilePreview, type Op, type Vault } from "./vault.js";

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

  /**
   * 승인: 저장해 둔 연산을 그대로(같은 baseHash로) 적용한다. 그 사이 문서가 바뀌었으면 충돌로 거부된다.
   * 권한은 승인 시점의 설정으로 다시 판정한다(하위 토큰이면 발급자의 지금 규칙에 깎인 정책) — 제안 뒤에 줄었으면 거부되고
   * 제안은 pending 으로 남아 소유자가 거절할 수 있다. 제안 뒤에 잠긴 노트도 같다(승인해도 에이전트의 쓰기다)
   */
  async approve(id: string, approver: string): Promise<Proposal> {
    const p = await this.get(id);
    if (p.status !== "pending") throw new PathError("proposal_done", { status: p.status });
    const policy = this.config.policyOf(p.agent);
    if (!policy) throw new ForbiddenError("proposal_agent_missing", { name: p.agent });
    const level = (rel: string) => agentLevel(policy, rel);
    const ops: Op[] = [];
    for (const op of p.ops) {
      if (op.op === "put")
        ops.push({
          op: "put",
          path: op.path,
          data: new Uint8Array(await readFile(path.join(this.dir, id, op.dataFile))),
          ...(op.baseHash === undefined ? {} : { baseHash: op.baseHash }),
        });
      else ops.push(op);
    }
    checkOpLevels(ops, level);
    const stamped = await this.unchanged(p);
    // 링크 갱신은 승인 시점의 내용으로 다시 계산하되, 제안 때와 같은 범위(그 에이전트가 볼 수 있는 경로, 미리보기에 보인 문서)로만
    const links = p.links?.enabled
      ? { enabled: true, fullPaths: true, only: new Set(p.links.paths), canSee: (rel: string) => atLeast(level(rel), "read") }
      : { enabled: false };
    const res = await this.vault.batch(
      stamped?.size ? rebased(ops, stamped) : ops,
      { name: p.agent, email: p.agentEmail },
      // 승인해 적용하는 것도 에이전트의 쓰기다 — 승인한 때의 시각을 적는다
      {
        message: `${p.message}\n\n${this.vault.text().commit.approved(approver, p.id)}`,
        guard: opGuard(level),
        links,
        edited: editedStamp(new Date()),
        lock: "agent",
      },
    );
    p.status = "approved";
    p.decidedAt = new Date().toISOString();
    p.decidedBy = approver;
    p.rev = res.rev;
    await this.save(p);
    await this.dropBlobs(p);
    return p;
  }

  async reject(id: string, decider: string, reason?: string): Promise<Proposal> {
    const p = await this.get(id);
    if (p.status !== "pending") throw new PathError("proposal_done", { status: p.status });
    p.status = "rejected";
    p.decidedAt = new Date().toISOString();
    p.decidedBy = decider;
    if (reason?.trim()) p.reason = reason.trim().slice(0, 1000);
    await this.save(p);
    await this.dropBlobs(p);
    return p;
  }

  private async dropBlobs(p: Proposal) {
    for (const op of p.ops) if (op.op === "put") await rm(path.join(this.dir, p.id, op.dataFile), { force: true });
  }
}

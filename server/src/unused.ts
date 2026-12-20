import { createHash } from "node:crypto";
import { open, readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  type AttachmentStat,
  AttachmentUse,
  isCleanupCandidate,
  isTextAttachment,
  sameAttachment,
  sortUnused,
  type UnreadableFile,
  type UnusedAttachment,
  type UnusedDeleteResult,
  type UnusedReport,
} from "@keyring-notes/core";
import { BLOB_INDEX, type BlobEntry } from "./blobs.js";
import type { Author } from "./git.js";
import { isMarkdown } from "./paths.js";
import { ConflictError, ForbiddenError, NotFoundError, type Op, type TreeNode, type Vault } from "./vault.js";
import type { Wiki } from "./wiki.js";

/** 한 커밋에 지우는 첨부 수(일괄 쓰기 한도)와 바이트(지울 때와 되살릴 때 모두 메모리에 올린다) */
const CHUNK_FILES = 500;
const CHUNK_BYTES = 200 * 1024 * 1024;
/** 통째로 읽는 파일의 한도. 이만한 것은 READERS 개까지 함께 읽고, 큰 것은 하나씩 흘려 읽는다 */
export const SMALL_FILE = 1024 * 1024;
const READERS = 16;

/** 판정한 뒤 볼트가 바뀌었다(쓰기 잠금 안에서 알아챈다) */
class VaultMoved extends Error {}

interface Sources {
  wiki?: Wiki;
  /** 검토를 기다리는 제안의 글과, 제안한 글 첨부가 든 파일(절대 경로) */
  pending: () => Promise<{ texts: string[]; files: string[] }>;
  /** 휴지통에 있는 노트와 글 첨부 */
  trashed: () => AsyncIterable<TrashedFile>;
}

export interface TrashedFile {
  path: string;
  /** 지우기 직전의 바이트를 처음부터 준다. 다음 것을 달라고 하기 전까지만 부를 수 있다. 저장소에서 받지 못했으면 null */
  open: (() => Iterable<Uint8Array> | AsyncIterable<Uint8Array>) | null;
}

interface Judged {
  use: AttachmentUse;
  files: string[];
  unreadable: UnreadableFile[];
  /** 읽기 시작할 때의 Vault.changeSeq */
  seq: number;
}

/** 서버 볼트의 안 쓰는 첨부 찾기·지우기. 무엇이 쓰는 것인지는 core 의 unusedAttachments.ts 가 정한다 */
export class UnusedCleaner {
  constructor(
    private vault: Vault,
    private sources: Sources,
  ) {}

  async find(folder: string): Promise<UnusedReport> {
    const judged = await this.catchUp(await this.judge());
    const { unreadable } = judged;
    const found = unreadable.length ? [] : await this.candidates(judged, judged.files, folder);
    const safe = await this.restorable(found.map((f) => f.path));
    return {
      checkedAt: new Date().toISOString(),
      folder: folder || null,
      items: sortUnused(found.map((f) => ({ ...f, restorable: safe.has(f.path) }))),
      unreadable,
    };
  }

  /**
   * 고른 것을 다시 판정해 여전히 안 쓰는 것만 휴지통으로 보낸다. 커밋마다 쓰기 잠금 안에서 볼트가 판정 뒤로 바뀌었는지 보고,
   * 바뀌었으면 그사이 바뀐 글을 마저 본 뒤 다시 한다
   */
  async delete(files: UnusedAttachment[], author: Author): Promise<UnusedDeleteResult> {
    const asked = new Map(files.map((f) => [f.path, f]));
    let judged = await this.judge();
    const deleted: string[] = [];
    let left = [...asked.keys()];
    while (left.length > 0) {
      judged = await this.catchUp(judged);
      if (judged.unreadable.length) throw new ConflictError(null, "unused_unreadable", { path: judged.unreadable[0].path });
      const now = await this.candidates(judged, left, "");
      const ready = now.filter((f) => sameAttachment(f, asked.get(f.path)!));
      const picked: AttachmentStat[] = [];
      let bytes = 0;
      for (const f of ready) {
        if (picked.length === CHUNK_FILES || (picked.length > 0 && bytes + f.size > CHUNK_BYTES)) break;
        picked.push(f);
        bytes += f.size;
      }
      if (picked.length === 0) break;
      // 지울 내용의 해시: 되살릴 수 있는지를 이것으로 보고, 커밋도 이것과 같을 때만 지운다
      const digests = new Map<string, Digest>();
      for (const f of picked) {
        const d = await digest(this.abs(f.path)).catch(() => null);
        if (d) digests.set(f.path, d);
      }
      const safe = await this.restorable([...digests.keys()], digests);
      // 그사이 사라진 것과, 되살릴 수 있다고 보였는데 이제 그렇지 않은 것은 남긴다
      const chunk = [...digests.keys()].filter((p) => safe.has(p) || !asked.get(p)!.restorable);
      left = left.filter((p) => chunk.includes(p) || !picked.some((f) => f.path === p));
      if (chunk.length === 0) continue;
      // 이력에 없는 것은 먼저 담는다. 그래도 담지 못한 것(볼트의 .gitignore 등)은 커밋할 수 없어 남긴다
      const lost = chunk.filter((p) => !safe.has(p));
      if (lost.length > 0) {
        await this.vault.recordOutside(lost).catch(() => null);
        const { intact, blobs } = await this.history();
        const stuck = new Set(lost.filter((p) => !intact.has(p.normalize("NFC")) && !blobs[p]));
        if (stuck.size > 0) {
          left = left.filter((p) => !stuck.has(p));
          continue;
        }
      }
      const ops: Op[] = chunk.map((p) => ({ op: "delete", path: p, baseHash: digests.get(p)!.sha256 }));
      const { seq } = judged;
      const guard = () => {
        if (this.vault.changeSeq !== seq) throw new VaultMoved();
      };
      try {
        await this.vault.batch(ops, author, { message: this.vault.text().commit.cleanAttachments(ops.length), guard });
      } catch (e) {
        if (e instanceof VaultMoved) continue;
        // 쓰기 잠금 밖에서 읽은 뒤 서버 밖에서 바뀌었거나 사라졌거나 노트 잠금이 걸린 파일: 그것만 남기고 다시 한다
        const bad = e instanceof ConflictError || e instanceof NotFoundError || e instanceof ForbiddenError ? e.params.path : undefined;
        if (typeof bad !== "string" || !left.includes(bad)) throw e;
        left = left.filter((p) => p !== bad);
        continue;
      }
      deleted.push(...chunk);
      left = left.filter((p) => !chunk.includes(p));
      judged = { ...judged, seq: seq + 1 };
    }
    const done = new Set(deleted);
    return { deleted, kept: [...asked.keys()].filter((p) => !done.has(p)) };
  }

  /** 볼트의 모든 노트·글 첨부, 휴지통, 기다리는 제안을 훑는다 */
  private async judge(): Promise<Judged> {
    const seq = this.vault.changeSeq;
    const files: string[] = [];
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        if (n.type === "dir") walk(n.children ?? []);
        else files.push(n.path);
      }
    };
    walk(await this.vault.tree());
    const use = new AttachmentUse(files);
    const unreadable = await this.readInto(use, files);
    for await (const t of this.sources.trashed()) {
      if (isMarkdown(t.path)) use.addNotePath(t.path);
      try {
        if (!t.open) throw new Error("not fetched");
        await use.addStream(t.open, t.path, breathe);
      } catch {
        unreadable.push({ path: t.path, reason: "trash" });
      }
    }
    return { use, files, unreadable, seq };
  }

  /** 판정 뒤에 바뀐 파일과 새 제안을 더 본다. 무엇이 바뀌었는지 모르면 처음부터 다시 */
  private async catchUp(judged: Judged): Promise<Judged> {
    const seq = this.vault.changeSeq;
    const changed = this.vault.changesSince(judged.seq);
    if (changed === null) return this.catchUp(await this.judge());
    const unreadable = await this.readInto(judged.use, changed);
    for (const p of changed) if (isMarkdown(p)) judged.use.addNotePath(p);
    const pending = await this.sources.pending();
    for (const text of pending.texts) {
      judged.use.add(text);
      await breathe();
    }
    for (const file of pending.files) {
      await judged.use
        .addStream(() => fileChunks(file), undefined, breathe)
        .catch((e: NodeJS.ErrnoException) => {
          // 그사이 승인·거절된 제안
          if (e.code !== "ENOENT") throw e;
        });
    }
    const again = new Set(changed);
    return { ...judged, unreadable: [...judged.unreadable.filter((u) => !again.has(u.path)), ...unreadable], seq };
  }

  private abs(rel: string): string {
    return path.join(this.vault.root, rel);
  }

  /** 노트와 글 첨부를 읽어 use 에 넣고, 읽지 못한 것을 돌려준다 */
  private async readInto(use: AttachmentUse, paths: string[]): Promise<UnreadableFile[]> {
    const unreadable: UnreadableFile[] = [];
    const queue = paths.filter((p) => isMarkdown(p) || isTextAttachment(p));
    const large: string[] = [];
    const attempt = async (p: string, read: () => Promise<void>) => {
      try {
        await read();
      } catch (e) {
        const { code } = e as NodeJS.ErrnoException;
        // 그사이 지운 파일은 휴지통에서 본다. 그 밖의 실패는 무엇을 쓰는지 모르는 것이다
        if (code === "ENOENT") return;
        unreadable.push({ path: p, reason: code === "EACCES" || code === "EPERM" ? "permission" : "failed", ...(code && { code }) });
      }
    };
    let at = 0;
    const reader = async () => {
      while (at < queue.length) {
        const p = queue[at++];
        await attempt(p, async () => {
          if ((await stat(this.abs(p))).size > SMALL_FILE) return void large.push(p);
          const data = await readFile(this.abs(p));
          await use.addStream(() => [data], p, breathe);
        });
      }
    };
    await Promise.all(Array.from({ length: READERS }, reader));
    for (const p of large) await attempt(p, () => use.addStream(() => fileChunks(this.abs(p)), p, breathe));
    return unreadable.sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  /** paths 가운데 안 쓰이고 정리 대상이 되는 것. 잠긴 노드의 것은 지울 수 없으므로 뺀다 */
  private async candidates(judged: Judged, paths: string[], folder: string): Promise<AttachmentStat[]> {
    const now = Date.now();
    const out: AttachmentStat[] = [];
    for (const p of paths) {
      if (isMarkdown(p) || judged.use.has(p)) continue;
      const st = await stat(this.abs(p)).catch(() => null);
      if (!st?.isFile()) continue;
      // 밖에서 복사해 넣은 파일은 옛 mtime 을 갖고 오지만 ctime 은 들어온 때다
      const changed = Math.floor(Math.max(st.mtimeMs, st.ctimeMs));
      if (!isCleanupCandidate({ path: p, size: st.size, mtime: changed }, { folder, now, wiki: this.sources.wiki })) continue;
      out.push({ path: p, size: st.size, mtime: Math.floor(st.mtimeMs) });
    }
    const locked = await this.vault.lockedAmong(out.map((f) => f.path));
    return out.filter((f) => !locked.has(f.path));
  }

  /**
   * 지금 바이트 그대로 되살릴 수 있는 것. S3 목록과 git 의 변경 검사는 내용이 달라도 같다고 할 수 있어(크기만 같은 파일,
   * .gitattributes 의 필터) 그런 것은 내용의 해시로 견준다. digests: 이미 잰 해시. 커밋할 때의 필터가 그 뒤 없어졌으면
   * 지금의 속성으로는 알 수 없으므로, 잰 것이 있으면 늘 견준다
   */
  private async restorable(paths: string[], digests = new Map<string, Digest>()): Promise<Set<string>> {
    if (paths.length === 0) return new Set();
    const { intact, blobs } = await this.history();
    const filtered = await this.vault.git.filteredPaths(paths);
    const hashed = async (p: string) => digests.get(p) ?? (await digest(this.abs(p)).catch(() => null));
    const out = new Set<string>();
    for (const p of paths) {
      const blob = blobs[p];
      const oid = intact.get(p.normalize("NFC"));
      if (blob && !blob.pending && this.vault.blobSource !== null) {
        const st = await stat(this.abs(p)).catch(() => null);
        if (st?.size === blob.size && (await hashed(p))?.sha256 === blob.sha256) out.add(p);
      } else if (oid && ((!filtered.has(p) && !digests.has(p)) || (await hashed(p))?.[oid.length === 64 ? "gitSha256" : "gitSha1"] === oid)) out.add(p);
    }
    return out;
  }

  /** 내용이 어디에 남아 있는지. intact: Git 이 지금 내용 그대로라고 보는 경로(NFC)와 객체 해시, blobs: S3 에 둔 첨부의 목록 */
  private async history(): Promise<{ intact: Map<string, string>; blobs: Partial<Record<string, BlobEntry>> }> {
    const intact = new Map([...(await this.vault.git.intactPaths())].map(([p, oid]) => [p.normalize("NFC"), oid]));
    const index = await readFile(path.join(this.vault.root, BLOB_INDEX), "utf8").catch(() => "{}");
    try {
      return { intact, blobs: (JSON.parse(index) as { files?: Record<string, BlobEntry> }).files ?? {} };
    } catch {
      return { intact, blobs: {} };
    }
  }
}

/** 파일을 처음부터 흘려 읽는다. 준 조각은 다음 조각을 달라고 하면 덮어쓴다 */
export async function* fileChunks(file: string): AsyncGenerator<Uint8Array> {
  const handle = await open(file);
  try {
    const buf = Buffer.allocUnsafe(256 * 1024);
    for (;;) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, null);
      if (bytesRead === 0) return;
      yield buf.subarray(0, bytesRead);
    }
  } finally {
    await handle.close();
  }
}

interface Digest {
  sha256: string;
  /** 필터를 거치지 않은 git 객체 해시(`git hash-object --no-filters` 와 같다) */
  gitSha1: string;
  gitSha256: string;
}

async function digest(file: string): Promise<Digest> {
  const head = `blob ${(await stat(file)).size}\0`;
  const plain = createHash("sha256");
  const sha1 = createHash("sha1").update(head);
  const sha256 = createHash("sha256").update(head);
  for await (const chunk of fileChunks(file)) for (const h of [plain, sha1, sha256]) h.update(chunk);
  return { sha256: plain.digest("hex"), gitSha1: sha1.digest("hex"), gitSha256: sha256.digest("hex") };
}

let rested = 0;
/** 글을 훑는 동안 다른 요청이 밀리지 않게 20ms 마다 이벤트 루프에 자리를 내준다 */
async function breathe(): Promise<void> {
  if (performance.now() - rested < 20) return;
  await new Promise((r) => setImmediate(r));
  rested = performance.now();
}

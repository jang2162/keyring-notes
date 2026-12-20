import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  AttachmentUse,
  isCleanupCandidate,
  isTextAttachment,
  sameAttachment,
  sortUnused,
  type UnusedAttachment,
  type UnusedDeleteResult,
  type UnusedReport,
} from "@keyring-notes/core";
import { BLOB_INDEX, type BlobEntry } from "./blobs.js";
import type { Author } from "./git.js";
import { isMarkdown } from "./paths.js";
import { ConflictError, hashContent, NotFoundError, type Op, type TreeNode, type Vault } from "./vault.js";
import type { Wiki } from "./wiki.js";

/** 한 커밋에 지우는 첨부 수(일괄 쓰기 한도)와 바이트(지울 때와 되살릴 때 모두 메모리에 올린다) */
const CHUNK_FILES = 500;
const CHUNK_BYTES = 200 * 1024 * 1024;
const READERS = 16;

/** 판정한 뒤 볼트가 바뀌었다(쓰기 잠금 안에서 알아챈다) */
class VaultMoved extends Error {}

interface Sources {
  wiki?: Wiki;
  /** 검토를 기다리는 제안의 글 */
  pending: () => Promise<(string | Uint8Array)[]>;
  /** 휴지통에 있는 노트와 글 첨부 */
  trashed: () => AsyncIterable<{ path: string; data: Uint8Array }>;
}

interface Judged {
  use: AttachmentUse;
  files: string[];
  unreadable: string[];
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
    return {
      checkedAt: new Date().toISOString(),
      folder: folder || null,
      items: judged.unreadable.length ? [] : sortUnused(await this.unused(judged, judged.files, folder)),
      unreadable: judged.unreadable,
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
      if (judged.unreadable.length) throw new ConflictError(null, "unused_unreadable", { path: judged.unreadable[0] });
      const now = await this.unused(judged, left, "");
      // 되살릴 수 있다고 보인 것이 이제 그렇지 않으면 남긴다
      const ready = now.filter((f) => sameAttachment(f, asked.get(f.path)!) && (f.restorable || !asked.get(f.path)!.restorable));
      const chunk: UnusedAttachment[] = [];
      let bytes = 0;
      for (const f of ready) {
        if (chunk.length === CHUNK_FILES || (chunk.length > 0 && bytes + f.size > CHUNK_BYTES)) break;
        chunk.push(f);
        bytes += f.size;
      }
      if (chunk.length === 0) break;
      // 이력에 없는 것은 먼저 담는다. 그래도 담지 못한 것(볼트의 .gitignore 등)은 커밋할 수 없어 남긴다
      const lost = chunk.filter((f) => !f.restorable).map((f) => f.path);
      if (lost.length > 0) {
        await this.vault.recordOutside(lost).catch(() => null);
        const { intact, blobs } = await this.history();
        const stuck = new Set(lost.filter((p) => !intact.has(p.normalize("NFC")) && !blobs[p]));
        if (stuck.size > 0) {
          left = left.filter((p) => !stuck.has(p));
          continue;
        }
      }
      const ops: Op[] = [];
      for (const f of chunk) {
        const data = await readFile(path.join(this.vault.root, f.path)).catch(() => null);
        if (data) ops.push({ op: "delete", path: f.path, baseHash: hashContent(data) });
      }
      const gone = new Set(ops.map((op) => (op as { path: string }).path));
      // 그사이 사라진 파일은 다시 보지 않는다
      left = left.filter((p) => gone.has(p) || !chunk.some((f) => f.path === p));
      if (ops.length === 0) continue;
      const { seq } = judged;
      const guard = () => {
        if (this.vault.changeSeq !== seq) throw new VaultMoved();
      };
      try {
        await this.vault.batch(ops, author, { message: this.vault.text().commit.cleanAttachments(ops.length), guard });
      } catch (e) {
        if (e instanceof VaultMoved) continue;
        // 잠금 밖에서 읽은 뒤 서버 밖에서 바뀌었거나 사라진 파일: 그것만 남기고 다시 한다
        const bad = e instanceof ConflictError || e instanceof NotFoundError ? e.params.path : undefined;
        if (typeof bad !== "string" || !left.includes(bad)) throw e;
        left = left.filter((p) => p !== bad);
        continue;
      }
      deleted.push(...gone);
      left = left.filter((p) => !gone.has(p));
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
      use.addBytes(t.data);
      await breathe();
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
    for (const text of await this.sources.pending()) {
      if (typeof text === "string") judged.use.add(text);
      else judged.use.addBytes(text);
    }
    return { ...judged, unreadable: [...judged.unreadable, ...unreadable], seq };
  }

  private async readInto(use: AttachmentUse, paths: string[]): Promise<string[]> {
    const unreadable: string[] = [];
    const queue = paths.filter((p) => isMarkdown(p) || isTextAttachment(p));
    let at = 0;
    const reader = async () => {
      while (at < queue.length) {
        const p = queue[at++];
        try {
          use.addBytes(await readFile(path.join(this.vault.root, p)), p);
        } catch (e) {
          // 그사이 지운 파일은 휴지통에서 본다. 그 밖의 실패는 무엇을 쓰는지 모르는 것이다
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") unreadable.push(p);
        }
        await breathe();
      }
    };
    await Promise.all(Array.from({ length: READERS }, reader));
    return unreadable.sort();
  }

  private async unused(judged: Judged, paths: string[], folder: string): Promise<UnusedAttachment[]> {
    const now = Date.now();
    const { intact, blobs } = await this.history();
    const out: UnusedAttachment[] = [];
    for (const p of paths) {
      if (isMarkdown(p) || judged.use.has(p)) continue;
      const st = await stat(path.join(this.vault.root, p)).catch(() => null);
      if (!st?.isFile()) continue;
      // 밖에서 복사해 넣은 파일은 옛 mtime 을 갖고 오지만 ctime 은 들어온 때다
      const changed = Math.floor(Math.max(st.mtimeMs, st.ctimeMs));
      if (!isCleanupCandidate({ path: p, size: st.size, mtime: changed }, { folder, now, wiki: this.sources.wiki })) continue;
      const blob = blobs[p];
      const inS3 = blob !== undefined && !blob.pending && blob.size === st.size && this.vault.blobSource !== null;
      const restorable = inS3 || intact.has(p.normalize("NFC"));
      out.push({ path: p, size: st.size, mtime: Math.floor(st.mtimeMs), restorable });
    }
    return out;
  }

  /** 내용이 어디에 남아 있는지. intact: Git 에 지금 내용 그대로 든 경로(NFC), blobs: S3 에 둔 첨부의 목록 */
  private async history(): Promise<{ intact: Set<string>; blobs: Partial<Record<string, BlobEntry>> }> {
    const intact = new Set([...(await this.vault.git.intactPaths())].map((p) => p.normalize("NFC")));
    const index = await readFile(path.join(this.vault.root, BLOB_INDEX), "utf8").catch(() => "{}");
    try {
      return { intact, blobs: (JSON.parse(index) as { files?: Record<string, BlobEntry> }).files ?? {} };
    } catch {
      return { intact, blobs: {} };
    }
  }
}

let rested = 0;
/** 글을 훑는 동안 다른 요청이 밀리지 않게 20ms 마다 이벤트 루프에 자리를 내준다 */
async function breathe(): Promise<void> {
  if (performance.now() - rested < 20) return;
  await new Promise((r) => setImmediate(r));
  rested = performance.now();
}

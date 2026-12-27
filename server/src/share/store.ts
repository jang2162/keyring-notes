import { getDbMode, withTenant, type DbHandle, type DbMode } from "@sillplate/db";
import { sql, type Transaction } from "kysely";
import type { LinkTable } from "./worker.js";

export interface Item {
  /** 주소에 쓰는 이름 */
  key: string;
  kind: "note" | "file" | "left";
  path: string;
  /** 고정한 내용의 해시 */
  blob: string | null;
}

/** 공유 하나. 값을 바꾸지 않고 새로 만들어 갈아 끼운다(ShareService) */
export interface Share {
  readonly id: string;
  /** 공유한 노트의 지금 경로. 고정한 뒤 노트를 지웠으면 null */
  readonly root: string | null;
  readonly pinned: boolean;
  /** 주소의 sha256(hex) */
  readonly hash: string;
  readonly password: string | null;
  readonly passwordRev: number;
  readonly expiresAt: Date | null;
  /** 멈춘 까닭. 열려 있으면 null */
  readonly paused: "restored" | "agent" | null;
  readonly links: LinkTable | null;
  readonly createdAt: Date;
  readonly pinnedAt: Date | null;
  /** 보이는 순서. 맨 앞이 공유한 노트다 */
  readonly items: readonly Item[];
}

interface Row {
  id: string;
  root_path: string | null;
  pinned: boolean;
  token_hash: Buffer;
  password_hash: string | null;
  password_rev: number;
  expires_at: Date | null;
  reason: Share["paused"];
  links: LinkTable | null;
  created_at: Date;
  pinned_at: Date | null;
}

/** 공유의 목록(PostgreSQL). 모든 질의가 조직 하나의 행만 보는 트랜잭션에서 돈다 */
export class ShareStore {
  private mode: DbMode | null = null;

  constructor(
    private handle: DbHandle,
    private org: string,
  ) {}

  private async tenant<T>(work: (trx: Transaction<unknown>) => Promise<T>): Promise<T> {
    this.mode ??= await getDbMode(this.handle.pool);
    if (this.mode === null) throw new Error("the database is not migrated");
    return withTenant(this.handle.db, this.org, work, this.mode);
  }

  all(): Promise<Share[]> {
    return this.tenant(async (trx) => {
      const { rows } = await sql<Row>`SELECT * FROM public.shares`.execute(trx);
      const items = await sql<Item & { share_id: string }>`SELECT share_id, key, kind, path, blob FROM public.share_items ORDER BY ord`.execute(trx);
      return rows.map((r) => ({
        id: r.id,
        root: r.root_path,
        pinned: r.pinned,
        hash: r.token_hash.toString("hex"),
        password: r.password_hash,
        passwordRev: r.password_rev,
        expiresAt: r.expires_at,
        paused: r.reason,
        links: r.links,
        createdAt: r.created_at,
        pinnedAt: r.pinned_at,
        items: items.rows.filter((i) => i.share_id === r.id).map(({ key, kind, path, blob }) => ({ key, kind, path, blob })),
      }));
    });
  }

  /** 주소의 해시로 찾은 열린 공유의 id */
  find(hash: string): Promise<string | null> {
    return this.tenant(async (trx) => {
      const { rows } = await sql<{ id: string }>`SELECT id FROM public.shares WHERE token_hash = ${Buffer.from(hash, "hex")} AND state = 'open'`.execute(trx);
      return rows[0]?.id ?? null;
    });
  }

  /** 한꺼번에 적는다. 하나라도 실패하면 아무것도 바뀌지 않는다 */
  apply(write: readonly Share[], remove: readonly string[]): Promise<void> {
    return this.tenant(async (trx) => {
      if (remove.length > 0) await sql`DELETE FROM public.shares WHERE id = ANY(${remove}::uuid[])`.execute(trx);
      for (const s of write) {
        await sql`INSERT INTO public.shares
            (id, org_id, root_path, pinned, token_hash, password_hash, password_rev, expires_at, state, reason, links, created_at, pinned_at)
          VALUES (${s.id}, ${this.org}, ${s.root}, ${s.pinned}, ${Buffer.from(s.hash, "hex")}, ${s.password}, ${s.passwordRev}, ${s.expiresAt},
            ${s.paused ? "paused" : "open"}, ${s.paused}, ${s.links && JSON.stringify(s.links)}::jsonb, ${s.createdAt}, ${s.pinnedAt})
          ON CONFLICT (id) DO UPDATE SET root_path = excluded.root_path, pinned = excluded.pinned, password_hash = excluded.password_hash,
            password_rev = excluded.password_rev, expires_at = excluded.expires_at, state = excluded.state, reason = excluded.reason,
            links = excluded.links, pinned_at = excluded.pinned_at`.execute(trx);
        await sql`DELETE FROM public.share_items WHERE share_id = ${s.id}`.execute(trx);
        await sql`INSERT INTO public.share_items (org_id, share_id, key, kind, path, ord, blob)
          SELECT ${this.org}::uuid, ${s.id}::uuid, i.key, i.kind, i.path, i.ord, i.blob
          FROM jsonb_to_recordset(${JSON.stringify(s.items.map((i, ord) => ({ ...i, ord })))}::jsonb)
            AS i (key text, kind text, path text, ord integer, blob text)`.execute(trx);
      }
    });
  }

  close = (): Promise<void> => this.handle.close();
}

import { createTestPool } from "@sillplate/testing";
import { mkdir, readFile, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KIDS, makeSite, ORG, ROOT, shareDb, type Site } from "./shareHelpers.js";

let db: Awaited<ReturnType<typeof shareDb>>;
let s: Site;
beforeEach(async () => {
  db = await shareDb();
  s = await makeSite(db.url);
});
afterEach(() => s.cleanup());

const text = async (at: string) => (await s.get(at)).text;

describe("복원과 되돌리기", () => {
  const dump = () => ({ shares: db.query("SELECT * FROM public.shares"), items: db.query("SELECT * FROM public.share_items") });
  /** DB 만 옛 덤프로 되돌린 것 */
  async function load(old: { shares: unknown[]; items: unknown[] }) {
    await db.query("TRUNCATE public.shares CASCADE");
    await db.query("INSERT INTO public.shares SELECT * FROM jsonb_populate_recordset(NULL::public.shares, $1)", [JSON.stringify(old.shares.map(hexed))]);
    await db.query("INSERT INTO public.share_items SELECT * FROM jsonb_populate_recordset(NULL::public.share_items, $1)", [JSON.stringify(old.items)]);
  }
  const hexed = (row: unknown) => ({ ...(row as object), token_hash: `\\x${(row as { token_hash: Buffer }).token_hash.toString("hex")}` });

  it("백업에서 복원하면 고정하지 않은 공유는 볼트를 바꾸기 전에 멈추고, 닫은 것은 닫혀 있다", async () => {
    const pinned = await s.share(ROOT, KIDS, { pinned: true });
    const live = await s.share("작업실/독서 모임.md");
    const stopped = await s.share("작업실/커피.md");
    const then = await s.crawl(pinned.address);
    const backup = await s.ok("POST", "/api/admin/backups", {});
    await s.ok("POST", `/shares/${stopped.id}/stop`, {});

    const during: number[] = [];
    const { git } = s.org.vault;
    const raw = git.raw.bind(git);
    git.raw = async (args, allowFail) => {
      if (args[0] === "reset") during.push((await s.get(live.address)).status, (await s.get(pinned.address)).status);
      return raw(args, allowFail);
    };
    await s.ok("POST", `/api/admin/backups/${backup.name}/restore`, { restoreConfig: true });
    // 설정까지 되돌리면 로그인이 풀린다
    s.login();
    expect(during).toEqual([404, 200]);
    expect((await s.get(live.address)).status).toBe(404);
    expect((await s.get(stopped.address)).status).toBe(404);
    expect(await s.crawl(pinned.address)).toEqual(then);
    expect((await s.list()).find((x: { id: string }) => x.id === live.id)).toMatchObject({ paused: "restored" });
    await s.stop();
    await s.start();
    expect((await s.get(live.address)).status).toBe(404);
    // 사람이 다시 열면 같은 주소다
    expect((await s.change(live)).address).toBe(live.address);
    expect((await s.get(live.address)).status).toBe(200);
  });

  it("복원이 실패해도 멈춘 채로 남고 서버는 계속 된다", async () => {
    const live = await s.share("작업실/독서 모임.md");
    const backup = await s.ok("POST", "/api/admin/backups", {});
    const { git } = s.org.vault;
    const raw = git.raw.bind(git);
    git.raw = async (args, allowFail) => {
      if (args[0] === "reset") throw new Error("디스크 고장");
      return raw(args, allowFail);
    };
    expect((await s.request("POST", `/api/admin/backups/${backup.name}/restore`, {})).status).toBe(500);
    git.raw = raw;
    expect((await s.get(live.address)).status).toBe(404);
    await s.change(live);
    expect((await s.get(live.address)).status).toBe(200);
  });

  it("공유 쪽이 실패해도 복원은 성공으로 끝나고, 앞뒤를 한 번씩만 부른다", async () => {
    await s.share("작업실/독서 모임.md");
    const backup = await s.ok("POST", "/api/admin/backups", {});
    const calls: string[] = [];
    s.org.backups.around = {
      before: async () => void calls.push("before"),
      after: async () => {
        calls.push("after");
        throw new Error("공유 쪽의 고장");
      },
    };
    expect((await s.ok("POST", `/api/admin/backups/${backup.name}/restore`, {})).restoredHead).toBe(backup.head);
    expect(calls).toEqual(["before", "after"]);
  });

  it("DB 에 멈춤을 적지 못한 채 복원하고 꺼졌어도, 켤 때 이력이 이어지지 않는 것을 보고 멈춘다", async () => {
    const live = await s.share("작업실/독서 모임.md");
    const backup = await s.ok("POST", "/api/admin/backups", {});
    await s.write("작업실/커피.md", "뒤의 커밋\n");
    await s.stop();
    // 공유를 끈 서버(또는 앞 버전)에서 복원했다
    await s.start({ KEYRING_SHARING: "0" });
    await s.ok("POST", `/api/admin/backups/${backup.name}/restore`, {});
    await s.stop();
    await s.start();
    expect((await s.get(live.address)).status).toBe(404);
    expect((await s.list())[0]).toMatchObject({ paused: "restored" });
  });

  it("닫은 기록을 적지 못하면 알리고, 적힐 때까지 다시 해 본다. 그동안에도 닫혀 있다", async () => {
    const a = await s.share("작업실/커피.md");
    expect(a.url).toBeNull();
    const file = path.join(s.paths.shares, "closed");
    await mkdir(file);
    expect((await s.request("POST", `/shares/${a.id}/stop`, {})).status).toBe(500);
    expect((await s.get(a.address)).status).toBe(404);
    await rm(file, { recursive: true });
    await expect.poll(() => readFile(file, "utf8").catch(() => ""), { timeout: 12_000 }).toMatch(/^[0-9a-f]{64}\n$/);
    await expect.poll(async () => (await db.query("SELECT 1 FROM public.shares")).length).toBe(0);
  });

  it("DB 만 옛 덤프로 되돌려도 닫은 링크는 열리지 않는다", async () => {
    const stopped = await s.share("작업실/커피.md");
    const deleted = await s.share("작업실/독서 모임.md");
    const { shares, items } = dump();
    const old = { shares: await shares, items: await items };
    await s.ok("POST", `/shares/${stopped.id}/stop`, {});
    await s.remove("작업실/독서 모임.md");
    await s.stop();
    await load(old);
    expect(await db.query("SELECT 1 FROM public.shares WHERE state = 'open'")).toHaveLength(2);
    await s.start();
    expect((await s.get(stopped.address)).status).toBe(404);
    expect((await s.get(deleted.address)).status).toBe(404);
    expect(await s.list()).toEqual([]);
    await expect.poll(async () => (await db.query("SELECT 1 FROM public.shares")).length).toBe(0);
  });

  it("공유를 모르는 앞 버전으로 돌던 동안의 일을 켤 때 살핀다", async () => {
    const byAgent = await s.share("작업실/커피.md");
    const byPerson = await s.share("작업실/독서 모임.md");
    await s.write("작업실/다시 만듦.md", "처음 노트\n");
    const remade = await s.share("작업실/다시 만듦.md");
    const pinned = await s.share(ROOT, [], { pinned: true });
    const agent = s.agent();
    await s.stop();
    await s.start({ KEYRING_SHARING: "0" });
    expect((await s.write("작업실/커피.md", "검토 없이 쓴 글\n", agent)).body.pending).toBeUndefined();
    await s.write("작업실/독서 모임.md", "사람이 고친 글\n");
    await s.remove("작업실/다시 만듦.md");
    await s.write("작업실/다시 만듦.md", "같은 이름의 다른 노트\n");
    await s.write(ROOT, "에이전트가 고친 고정 노트\n", agent);
    await s.stop();
    await s.start();
    expect((await s.get(byAgent.address)).status).toBe(404);
    expect(await text(byPerson.address)).toContain("사람이 고친 글");
    expect((await s.get(remade.address)).status).toBe(404);
    expect(await text(pinned.address)).toContain("올해 워크숍");
    const all = await s.list();
    expect(all.map((x: { path: string; paused: string | null }) => [x.path, x.paused]).sort()).toEqual([
      ["작업실/독서 모임.md", null],
      [ROOT, null],
      ["작업실/커피.md", "agent"],
    ]);
  });

  it("앞 버전에서 에이전트가 첨부를 바꿨으면 고정하지 않은 공유를 모두 멈춘다", async () => {
    const live = await s.share("작업실/독서 모임.md");
    const agent = s.agent();
    await s.stop();
    await s.start({ KEYRING_SHARING: "0" });
    await s.put("작업실/assets/해안.png", Buffer.from("바꾼 그림"), agent);
    await s.stop();
    await s.start();
    expect((await s.get(live.address)).status).toBe(404);
    expect((await s.list())[0]).toMatchObject({ paused: "agent" });
  });

  it("공유가 없으면 shares 폴더를 만들지 않고, 있으면 키와 주소를 남이 읽지 못하게 둔다", async () => {
    await expect(readdir(s.paths.shares)).rejects.toThrow("ENOENT");
    const a = await s.share("작업실/커피.md", [], { pinned: true });
    await s.ok("POST", `/shares/${a.id}/stop`, {});
    expect((await readdir(s.paths.shares)).sort()).toEqual(["blobs", "closed", "key", "seen"]);
    for (const f of ["key", "closed"]) expect((await stat(path.join(s.paths.shares, f))).mode & 0o077).toBe(0);
    // 주소의 값은 파일에도 DB 에도 없다
    const token = a.address.slice(3);
    expect(await readFile(path.join(s.paths.shares, "closed"), "utf8")).not.toContain(token);
  });
});

describe("DB", () => {
  it("다른 조직의 공유는 보이지도 열리지도 않는다. DB 가 스스로 막는다", async () => {
    const other = await makeSite(db.url, { id: "00000000-0000-7000-8000-00000000000b" });
    try {
      const a = await s.share(ROOT);
      const b = await other.share(ROOT);
      expect(await s.list()).toHaveLength(1);
      expect((await other.list())[0].id).toBe(b.id);
      expect((await s.get(b.address)).status).toBe(404);
      expect((await other.get(a.address)).status).toBe(404);
      for (const at of ["", "/pin", "/stop"]) {
        const input = { path: ROOT, notes: [], pinned: true, access: "link" };
        expect((await other.request(at ? "POST" : "PUT", `/shares/${a.id}${at}`, input)).status, at).toBe(404);
      }
      // 다시 켜서 DB 에서 읽어도 자기 것뿐이다
      await other.stop();
      await other.start();
      expect((await other.list()).map((x: { id: string }) => x.id)).toEqual([b.id]);
      expect((await other.get(a.address)).status).toBe(404);
      await other.ok("POST", "/shares/stop-all", {});
      expect((await s.get(a.address)).status).toBe(200);
      // 조직을 정하지 않으면 한 행도 안 보이고, 남의 조직으로는 쓰지 못한다
      const pool = createTestPool({ connectionString: db.url, max: 1 });
      try {
        await expect(pool.query("SELECT * FROM public.shares")).rejects.toThrow("permission denied");
        await pool.query("BEGIN; SET LOCAL ROLE app_user");
        expect((await pool.query("SELECT * FROM public.shares")).rows).toEqual([]);
        await pool.query("SELECT set_config('app.org_id', $1, true)", ["00000000-0000-7000-8000-00000000000b"]);
        expect((await pool.query("SELECT * FROM public.shares WHERE id = $1", [a.id])).rows).toEqual([]);
        await expect(
          pool.query("INSERT INTO public.share_items (org_id, share_id, key, kind, path, ord) VALUES ($1, $2, 'x', 'note', 'x', 9)", [ORG, a.id]),
        ).rejects.toThrow("row-level security");
        await pool.query("ROLLBACK");
      } finally {
        await pool.end();
      }
    } finally {
      await other.cleanup();
    }
  });
});

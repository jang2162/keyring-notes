import { format } from "node:util";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeSite, ROOT, shareDb, type Site } from "./shareHelpers.js";

// 로그에 행의 값(노트의 경로, 비밀번호의 해시)이 남지 않는지 본다. 값은 23514 에서는 detail 에, 22P02 에서는 문구에 있다

let db: Awaited<ReturnType<typeof shareDb>>;
let s: Site;
let logged: string[];
beforeAll(async () => {
  db = await shareDb();
});
beforeEach(async () => {
  s = await makeSite(db.url);
  logged = [];
  for (const k of ["log", "info", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((...a) => void logged.push(format(...a)));
});
afterEach(async () => {
  await s.cleanup();
  vi.restoreAllMocks();
});
afterAll(() => vi.restoreAllMocks());

const SECRET = "비공개-행의-값";
const failure = (sql: string) =>
  db.query(sql).then(
    () => {
      throw new Error("실패해야 하는 질의다");
    },
    (e: Error & { code: string; detail?: string }) => e,
  );
const failures = async () => {
  await db.query(`CREATE TABLE IF NOT EXISTS public.probe (v text CONSTRAINT probe_check CHECK (v <> '${SECRET}'))`);
  const found = [await failure(`INSERT INTO public.probe VALUES ('${SECRET}')`), await failure(`SELECT '${SECRET}'::int`)];
  await db.query("DROP TABLE public.probe");
  // 값이 정말 오류에 들어 있어야 시험이 뜻이 있다
  for (const e of found) expect(`${e.message} ${e.detail}`).toContain(SECRET);
  expect(found.map((e) => e.code)).toEqual(["23514", "22P02"]);
  return found;
};

describe("오류를 남기는 로그", () => {
  it("요청을 처리하다 난 오류: 코드와 제약의 이름, 스택만 남긴다", async () => {
    for (const e of await failures()) {
      logged = [];
      vi.spyOn(s.org.vault, "tree").mockRejectedValue(new Error("읽지 못했다", { cause: e }));
      expect((await s.request("GET", "/api/tree")).status).toBe(500);
      expect((await s.request("GET", "/nodes/tree")).status).toBe(500);
      vi.spyOn(s.org.vault, "tree").mockRejectedValue(e);
      expect((await s.request("GET", "/api/tree")).status).toBe(500);
      expect((await s.request("GET", "/nodes/tree")).status).toBe(500);
      expect(logged).toHaveLength(4);
      for (const line of logged) {
        expect(line).not.toContain(SECRET);
        expect(line).toContain(e.code);
        expect(line).toMatch(/\n\s+at /);
      }
      if (e.code === "23514") expect(logged[0]).toContain("probe_check");
    }
  });

  it.each([
    ["22P02", "PERFORM NEW.root_path::int"],
    ["23514", "RAISE check_violation USING MESSAGE = 'refused', DETAIL = 'Failing row contains ' || NEW.root_path"],
  ])("공유를 DB 에 적지 못한 오류(%s): 노트의 경로가 남지 않는다", async (code, body) => {
    await db.query(`CREATE FUNCTION public.refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body}; RETURN NEW; END $$;
      CREATE TRIGGER refuse BEFORE INSERT ON public.shares FOR EACH ROW EXECUTE FUNCTION public.refuse()`);
    try {
      const r = await s.request("POST", "/shares", { path: ROOT, notes: [], pinned: false, access: "link", days: null });
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(r.body)).not.toContain("invalid input");
    } finally {
      await db.query("DROP TRIGGER refuse ON public.shares; DROP FUNCTION public.refuse()");
    }
    const all = logged.join("\n");
    expect(all).toContain(code);
    expect(all).not.toContain("봄 워크숍");
  });
});

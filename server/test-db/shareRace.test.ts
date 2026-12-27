import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DIR, KIDS, makeSite, ROOT, shareDb, type Site } from "./shareHelpers.js";

/** 화면을 그리거나 첨부를 읽는 도중에 공유가 바뀔 때. 볼트의 읽기 하나를 붙잡아 때를 맞춘다 */
let db: Awaited<ReturnType<typeof shareDb>>;
let s: Site;
beforeEach(async () => {
  db = await shareDb();
  s = await makeSite(db.url);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await s.cleanup();
});

/**
 * 이 경로를 읽은 것을 한 번 붙잡는다. note 는 공유가 그리려고 읽는 것, file 은 첨부, store 는 DB 에 적기 직전이다. 저장의 응답이 읽는 것을 붙잡으면 저장이 멈춘다.
 * reached 는 거기까지 왔을 때, release 는 놓아 준다. 읽은 내용은 붙잡기 전의 것이다
 */
function hold(what: "note" | "file" | "store", path: string) {
  const { pages, d } = s.org.shares as unknown as { pages: object; d: { store: object } };
  const [on, how] = { note: [pages, "note"] as const, file: [s.org.vault, "openRaw"] as const, store: [d.store, "apply"] as const }[what];
  const target = on as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const real = target[how]!.bind(on);
  let release!: () => void;
  let arrive!: () => void;
  const reached = new Promise<void>((r) => (arrive = r));
  const gate = new Promise<void>((r) => (release = r));
  let caught = false;
  target[how] = async (...args) => {
    if (caught || (what !== "store" && args[0] !== path)) return real(...args);
    caught = true;
    const got = what === "store" ? null : await real(...args);
    arrive();
    await gate;
    return what === "store" ? real(...args) : got;
  };
  return { reached, release };
}
const text = async (at: string) => (await s.get(at)).text;
/** 기억한 것을 버려 다음 요청이 다시 그리게 한다 */
const touch = (p: string, content: string) => s.write(p, content);

describe("그리는 도중에 목록이 바뀌면 옛 목록으로 그린 것이 남지 않는다", () => {
  it("하위 노트를 빼고 저장: 그 내용도 이름도 보이지 않는다", async () => {
    await s.write(ROOT, "처음\n");
    const a = await s.share(ROOT, KIDS);
    const h = hold("note", ROOT);
    // 저장이 뒤에서 미리 그리기(warm)를 시작하고, 방문자도 함께 기다린다
    await touch(ROOT, "맨 위 [[일정]]\n\n![[준비물]]\n");
    const visitor = text(a.address);
    await h.reached;
    await s.change(a, { notes: [KIDS[0]!] });
    h.release();
    for (const got of [await visitor, await text(a.address)]) {
      expect(got).toContain("맨 위");
      expect(got).not.toMatch(/신발|준비물/);
      expect(got).toContain("일정");
    }
  });

  it("공유를 시작하자마자 빼고 저장해도 같다(미리 그리기가 도는 중)", async () => {
    await s.write(ROOT, "맨 위\n\n![[준비물]]\n");
    const h = hold("note", ROOT);
    const a = await s.share(ROOT, KIDS);
    await h.reached;
    await s.change(a, { notes: [] });
    h.release();
    await expect.poll(() => s.org.review.needsReview(["작업실/상관없는 첨부.png"]), { timeout: 10_000 }).toBe(false);
    expect(await text(a.address)).not.toMatch(/신발|준비물/);
  });

  it("고정: 살아 있는 노트를 그린 것이 고정한 자리에 들어가지 않는다", async () => {
    await s.write("작업실/커피.md", "고정할 글\n");
    const a = await s.share("작업실/커피.md");
    // 고정할 글을 담고 DB 에 적는 사이에, 새로 쓴 초안을 누가 열어 그리기 시작한다
    const saving = hold("store", "");
    const pinned = s.change(a, { pinned: true });
    await saving.reached;
    const drawing = hold("note", "작업실/커피.md");
    await s.write("작업실/커피.md", "고정한 뒤에 쓴 초안\n");
    const visitor = text(a.address);
    await drawing.reached;
    saving.release();
    await pinned;
    drawing.release();
    for (const got of [await visitor, await text(a.address)]) {
      expect(got).toContain("고정할 글");
      expect(got).not.toContain("초안");
    }
  });

  it("이름을 바꾸거나 옮기면 새 자리의 노트가 보인다. 404 로 남지 않는다", async () => {
    const a = await s.share(ROOT, KIDS);
    const h = hold("note", ROOT);
    await touch(ROOT, "옮길 글\n");
    const visitor = s.get(a.address);
    await h.reached;
    await s.moveNode(DIR, "작업실/여름 모임");
    h.release();
    for (const got of [await visitor, await s.get(a.address)]) {
      expect(got.status).toBe(200);
      expect(got.text).toContain('<h1 dir="auto">여름 모임</h1>');
      expect(got.text).not.toContain("봄 워크숍");
    }
  });
});

describe("내보내기 직전에 다시 본다", () => {
  let turn = 0;
  const during = async (work: (a: { id: string; path: string }) => Promise<unknown>, o: Record<string, unknown> = {}) => {
    const a = await s.share("작업실/독서 모임.md", [], o);
    const cookie = o.password ? (await s.enter(a.address, String(o.password))).headers.get("set-cookie")!.split(";")[0]! : "";
    const h = hold("note", "작업실/독서 모임.md");
    // 부를 때마다 다른 글이어야 한다. 같은 글을 쓰면 바뀐 것이 없어, 미리 그려 둔 것이 바로 나가고 읽기가 오지 않는다
    await touch("작업실/독서 모임.md", `그리는 중의 글 ${++turn}\n\n![[assets/해안.png]]\n`);
    const page = s.get(a.address, { cookie });
    await h.reached;
    await work(a);
    h.release();
    return page;
  };

  it("그리는 사이에 중지하면 404", async () => {
    const r = await during((a) => s.ok("POST", `/shares/${a.id}/stop`, {}));
    expect(r).toMatchObject({ status: 404, text: expect.not.stringContaining("그리는 중") });
  });

  it("그리는 사이에 비밀번호를 걸거나 바꾸면 내용이 나가지 않는다", async () => {
    const set = await during((a) => s.change(a, { access: "password", password: "새-비밀번호-5678" }));
    expect(set).toMatchObject({ status: 404, text: expect.not.stringContaining("그리는 중") });
    await s.ok("POST", "/shares/stop-all", {});
    const changed = await during((a) => s.change(a, { access: "password", password: "새-비밀번호-5678" }), {
      access: "password",
      password: "옛-비밀번호-1234",
    });
    expect(changed).toMatchObject({ status: 404, text: expect.not.stringContaining("그리는 중") });
  });

  it("그리는 사이에 기간이 끝나면 404", async () => {
    const r = await during(
      async () => {
        const now = Date.now();
        vi.spyOn(Date, "now").mockReturnValue(now + 2 * 86400_000);
      },
      { days: 1 },
    );
    expect(r.status).toBe(404);
  });

  it.each([
    ["중지", (a: { id: string; path: string }) => s.ok("POST", `/shares/${a.id}/stop`, {})],
    ["그 첨부가 든 노트를 뺌", (a: { id: string; path: string }) => s.change(a, { notes: [] })],
  ])("첨부를 읽는 사이에 %s: 나가지 않는다", async (_, work) => {
    await s.write(ROOT, "첨부 없음\n");
    const a = await s.share(ROOT, [KIDS[2]!]);
    const kid = /href="([^"]+)"[^>]*>숙소</.exec(await text(a.address))![1]!;
    const file = /src="([^"]+\/f\/[^"]+)"/.exec(await text(kid))![1]!;
    expect((await s.get(file)).status).toBe(200);
    const h = hold("file", "작업실/assets/약도.png");
    const got = s.get(file);
    await h.reached;
    await work(a);
    h.release();
    expect((await got).status).toBe(404);
    expect((await s.get(file)).status).toBe(404);
  });
});

describe("저장하는 도중에 중지하면", () => {
  /** 고정할 글을 읽는 중, 또는 DB 에 적기 직전 */
  it.each([
    ["읽는 중", "note", ROOT],
    ["적기 직전", "store", ""],
  ] as const)("%s에 중지: 기다리지 않고 바로 닫히고, 저장이 끝나도 되살아나지 않는다", async (_, what, at) => {
    const a = await s.share(ROOT, KIDS);
    expect(await text(a.address)).toContain("올해 워크숍");
    const h = hold(what, at);
    const saving = s.request("PUT", `/shares/${a.id}`, { path: ROOT, notes: KIDS, pinned: true, access: "link" });
    await h.reached;
    await s.ok("POST", `/shares/${a.id}/stop`, {});
    expect((await s.get(a.address)).status).toBe(404);
    h.release();
    expect((await saving).status).toBe(404);
    expect((await s.get(a.address)).status).toBe(404);
    expect(await s.list()).toEqual([]);
    expect(await db.query("SELECT 1 FROM public.shares")).toEqual([]);
    await s.stop();
    await s.start();
    expect((await s.get(a.address)).status).toBe(404);
  });

  it("만드는 중에 모두 중지: 그것도 열리지 않는다", async () => {
    const h = hold("store", "");
    const saving = s.request("POST", "/shares", { path: ROOT, notes: [], pinned: false, access: "link" });
    await h.reached;
    await s.ok("POST", "/shares/stop-all", {});
    h.release();
    expect((await saving).status).toBe(404);
    expect(await s.list()).toEqual([]);
    expect(await db.query("SELECT 1 FROM public.shares")).toEqual([]);
  });

  it("저장하는 중에 노트를 지워도 되살아나지 않는다", async () => {
    const a = await s.share("작업실/커피.md");
    const h = hold("store", "");
    const saving = s.request("PUT", `/shares/${a.id}`, { path: a.path, notes: [], pinned: false, access: "link", days: 7 });
    await h.reached;
    await s.remove("작업실/커피.md");
    h.release();
    expect((await saving).status).toBe(404);
    expect((await s.get(a.address)).status).toBe(404);
  });
});

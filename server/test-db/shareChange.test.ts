import { execFileSync } from "node:child_process";
import { readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DIR, KIDS, makeSite, ROOT, shareDb, type Site } from "./shareHelpers.js";

let db: Awaited<ReturnType<typeof shareDb>>;
let s: Site;
beforeEach(async () => {
  db = await shareDb();
  s = await makeSite(db.url);
});
afterEach(() => s.cleanup());

const text = async (at: string) => (await s.get(at)).text;
/** 맨 위 화면의 목록에서 그 노트의 주소 */
const linkTo = async (address: string, title: string) => new RegExp(`href="([^"]+)"[^>]*>${title}</a>`).exec(await text(address))?.[1];

describe("에이전트의 변경", () => {
  /** 뒤에서 그리기가 끝나, 나가는 첨부와 아닌 첨부를 가를 수 있을 때까지 */
  const warmed = () => expect.poll(() => s.org.review.needsReview(["작업실/전혀 다른 첨부.png"]), { timeout: 10_000 }).toBe(false);

  it("공유 중인 노트를 고치면 검토로 가고, 승인한 뒤에 바깥에 보인다", async () => {
    const a = await s.share(ROOT, KIDS);
    const agent = s.agent();
    const kid = (await linkTo(a.address, "일정"))!;
    const r = await s.write(KIDS[0]!, "에이전트가 옮겨 적은 글\n", agent);
    expect(r.body.pending).toBeTruthy();
    expect(await text(kid)).not.toContain("옮겨 적은");
    await s.ok("POST", `/proposals/${r.body.pending.proposal}/approve`, {});
    expect(await text(kid)).toContain("옮겨 적은");
    // 공유하지 않은 노트는 전처럼 바로 쓴다
    expect((await s.write("작업실/커피.md", "바로 고침\n", agent)).body.pending).toBeUndefined();
    // 중지하면 다시 바로 쓴다
    await s.ok("POST", `/shares/${a.id}/stop`, {});
    expect((await s.write(KIDS[0]!, "이제 바로\n", agent)).body.pending).toBeUndefined();
  });

  it("다른 철자로 적은 같은 노트도 검토로 간다", async () => {
    await s.share(ROOT);
    const agent = s.agent();
    const nfd = ROOT.normalize("NFD");
    const baseHash = await s.hash(ROOT);
    const r = await s.request("PUT", "/files/content", { path: nfd, content: "NFD\n", baseHash }, agent);
    expect(r.status !== 200 || r.body.pending).toBeTruthy();
    expect((await s.list())[0].exists).toBe(true);
  });

  it("나가는 첨부, 깨진 링크의 자리에 만드는 첨부, 링크를 가로채는 첨부가 모두 검토로 간다. 상관없는 첨부는 바로 쓴다", async () => {
    await s.write(ROOT, "![[assets/해안.png]] ![[아직 없는 그림.png]]\n");
    await s.share(ROOT);
    await warmed();
    const agent = s.agent();
    const data = Buffer.from("에이전트의 그림");
    for (const p of ["작업실/assets/해안.png", "작업실/아직 없는 그림.png", "작업실/봄 워크숍/해안.png"]) {
      expect((await s.put(p, data, agent)).body.pending, p).toBeTruthy();
    }
    expect((await s.put("작업실/상관없음.png", data, agent)).body.pending).toBeUndefined();
  });

  it("공유 노트의 링크 글자까지 고치는 이동도 검토로 간다", async () => {
    await s.share(ROOT);
    await warmed();
    const r = await s.request("POST", "/files/move", { node: true, from: "작업실/인사/작년 평가", to: "작업실/인사/옮김" }, s.agent());
    expect(r.body.pending).toBeTruthy();
  });

  it("검토 대상인지 본 뒤에 공유되면 바로 쓰지 못한다", async () => {
    const agent = s.agent();
    const { review } = s.org;
    const real = review.needsReview.bind(review);
    review.needsReview = () => false;
    try {
      await s.share("작업실/커피.md");
      expect((await s.write("작업실/커피.md", "틈새\n", agent)).status).toBe(409);
    } finally {
      review.needsReview = real;
    }
  });

  it("고정한 공유의 노트는 검토 없이 고친다", async () => {
    const a = await s.share("작업실/커피.md", [], { pinned: true });
    expect((await s.write("작업실/커피.md", "바꿈\n", s.agent())).body.pending).toBeUndefined();
    expect(await text(a.address)).toContain("92도");
  });
});

describe("노트가 바뀔 때", () => {
  it("저장하면 바로 보이고, 끼워 넣은 노트가 바뀌어도 보인다", async () => {
    await s.write(ROOT, "처음 글 ![[일정]]\n\n![[일정]]\n");
    const a = await s.share(ROOT, KIDS);
    expect(await text(a.address)).toContain("첫날 10시");
    await s.write(KIDS[0]!, "둘째 날로 바뀜\n");
    expect(await text(a.address)).toContain("둘째 날로 바뀜");
    await s.write(ROOT, "바로 보이는 새 글\n");
    expect(await text(a.address)).toContain("바로 보이는 새 글");
  });

  it("깨진 이미지 링크는 파일이 생기면 보이고, 지우면 사라진다", async () => {
    await s.write(ROOT, "![[나중.png]]\n");
    const a = await s.share(ROOT);
    expect(await text(a.address)).toContain("공유하지 않은 내용");
    await s.put("작업실/나중.png", Buffer.from("그림"));
    expect(await text(a.address)).toMatch(/<img [^>]*src="\/s\//);
    await s.remove("작업실/나중.png");
    expect(await text(a.address)).toContain("공유하지 않은 내용");
  });

  it("나중에 생기거나 옮겨 온 하위 노트는 나가지 않고 알린다", async () => {
    const a = await s.share(ROOT, KIDS.slice(0, 2));
    // 사람이 일부러 뺀 것은 새것이 아니다
    expect(a.added).toEqual([]);
    await s.write(`${DIR}/새 하위.md`, "새 글\n");
    await s.moveNode("작업실/커피", `${DIR}/커피`);
    expect((await s.list())[0].added.sort()).toEqual([`${DIR}/새 하위.md`, `${DIR}/커피.md`]);
    expect(Object.values(await s.crawl(a.address)).join("")).not.toMatch(/새 하위|커피/);
    // 고르면 보인다
    await s.change(a, { notes: [...KIDS.slice(0, 2), `${DIR}/새 하위.md`] });
    expect(await linkTo(a.address, "새 하위")).toBeTruthy();
    expect((await s.list())[0].added).toEqual([]);
  });

  it("이름을 바꾸고 옮겨도 주소가 같다. 아래를 벗어난 하위는 빠지고, 돌아와도 들어오지 않는다", async () => {
    const a = await s.share(ROOT, KIDS);
    const kid = await linkTo(a.address, "준비물");
    await s.moveNode(DIR, "작업실/행사/여름 모임");
    expect(await text(a.address)).toContain('<h1 dir="auto">여름 모임</h1>');
    expect((await s.list())[0]).toMatchObject({ path: "작업실/행사/여름 모임.md", added: [] });
    expect(await linkTo(a.address, "준비물")).toBe(kid);
    await s.moveNode("작업실/행사/여름 모임/준비물", "작업실/준비물");
    expect((await s.get(kid!)).status).toBe(404);
    await s.moveNode("작업실/준비물", "작업실/행사/여름 모임/준비물");
    expect((await s.get(kid!)).status).toBe(404);
    // 다시 켜도 같다
    await s.stop();
    await s.start();
    expect((await s.get(a.address)).status).toBe(200);
    expect((await s.get(kid!)).status).toBe(404);
  });

  it("두 노트가 자리를 맞바꿔도 저마다의 주소가 따라간다", async () => {
    const a = await s.share("작업실/커피.md");
    const b = await s.share("작업실/독서 모임.md");
    const op = async (from: string, to: string) => ({ op: "move", from, to, baseHash: await s.hash(from) });
    const [x, y] = [await op("작업실/커피.md", "작업실/임시.md"), await op("작업실/독서 모임.md", "작업실/커피.md")];
    await s.ok("POST", "/files/batch", { operations: [x, y, { ...x, from: "작업실/임시.md", to: "작업실/독서 모임.md" }] });
    expect(await text(a.address)).toContain("92도");
    expect(await text(b.address)).toContain("제목숨김본문");
    await s.stop();
    await s.start();
    expect(await text(a.address)).toContain("92도");
  });

  it("지우면 닫히고, 되살리거나 같은 이름으로 만들어도 열리지 않는다. 다시 공유하면 새 주소다", async () => {
    const a = await s.share(ROOT, KIDS);
    const kid = await linkTo(a.address, "일정");
    await s.remove(KIDS[0]!);
    expect((await s.get(kid!)).status).toBe(404);
    await s.write(KIDS[0]!, "같은 이름의 새 노트\n");
    expect((await s.get(kid!)).status).toBe(404);
    await s.remove(ROOT);
    expect((await s.get(a.address)).status).toBe(404);
    await s.write(ROOT, "전혀 다른 노트\n");
    expect((await s.get(a.address)).status).toBe(404);
    expect(await s.list()).toEqual([]);
    const again = await s.share(ROOT);
    expect(again.address).not.toBe(a.address);
    expect((await s.get(a.address)).status).toBe(404);
    expect(await text(again.address)).toContain("전혀 다른 노트");
  });

  it("서버가 꺼진 동안 밖에서 지운 노트의 공유는 켤 때 닫힌다. 고친 것은 그대로 보인다", async () => {
    const a = await s.share("작업실/커피.md");
    const b = await s.share("작업실/독서 모임.md");
    await s.stop();
    await rm(path.join(s.paths.vault, "작업실/커피.md"));
    await writeFile(path.join(s.paths.vault, "작업실/독서 모임.md"), "밖에서 고침\n");
    await s.start();
    expect((await s.get(a.address)).status).toBe(404);
    expect(await text(b.address)).toContain("밖에서 고침");
  });

  it("서버가 도는 동안 밖에서 지운 것도 커밋할 때 닫힌다", async () => {
    const a = await s.share("작업실/커피.md");
    await rm(path.join(s.paths.vault, "작업실/커피.md"));
    await s.org.vault.absorbOutsideChanges();
    await expect.poll(async () => (await s.list()).length).toBe(0);
    await writeFile(path.join(s.paths.vault, "작업실/커피.md"), "새 노트\n");
    expect((await s.get(a.address)).status).toBe(404);
  });

  it("보일 수 없는 노트는 그렇다고 보이고 서버는 계속 답한다", async () => {
    const a = await s.share("작업실/커피.md");
    await s.write("작업실/커피.md", `${"<div>".repeat(50_000)}x\n`);
    const at = performance.now();
    expect(await text(a.address)).toContain("노트가 너무 커서");
    expect(performance.now() - at).toBeLessThan(10_000);
    await s.write("작업실/커피.md", "다시 짧게\n");
    expect(await text(a.address)).toContain("다시 짧게");
  });

  it("큰 노트를 그리는 동안에도 다른 요청이 답을 받는다", async () => {
    const a = await s.share("작업실/커피.md");
    await s.write("작업실/커피.md", `| a | b |\n| - | - |\n${"| 글 | [[없음]] |\n".repeat(30_000)}`);
    let done = false;
    const page = s.get(a.address).then((r) => ((done = true), r));
    let answered = 0;
    let longest = 0;
    while (!done) {
      const at = performance.now();
      await s.get("/api/health");
      await new Promise((r) => setTimeout(r, 5));
      longest = Math.max(longest, performance.now() - at);
      if (!done) answered++;
    }
    expect((await page).status).toBe(200);
    expect(answered).toBeGreaterThan(10);
    expect(longest).toBeLessThan(500);
  });
});

describe("고정", () => {
  it("노트와 첨부를 고치고 지우고 이력을 정리해도 그때 그대로다", async () => {
    const a = await s.share(ROOT, KIDS, { pinned: true });
    const then = await s.crawl(a.address);
    expect(Object.keys(then)).toHaveLength(6);
    expect(a.differs).toBe(false);
    await s.write(ROOT, "완전히 다른 글\n");
    await s.write(KIDS[0]!, "일정도 바꿈\n");
    // 링크가 이제 다른 노트로 풀린다
    await s.write("작업실/인사/일정.md", "같은 이름의 비공개\n");
    await s.remove("작업실/assets/해안.png");
    expect(await s.crawl(a.address)).toEqual(then);
    expect((await s.list())[0]).toMatchObject({ differs: true, exists: true });
    await s.ok("POST", "/nodes/delete", { path: DIR });
    execFileSync("git", ["--git-dir", path.join(s.paths.vault, ".history"), "gc", "--prune=now", "-q"], { stdio: "ignore" });
    expect(await s.crawl(a.address)).toEqual(then);
    expect((await s.list())[0]).toMatchObject({ exists: false, differs: false });
    await s.stop();
    await s.start();
    expect(await s.crawl(a.address)).toEqual(then);
  });

  it("다시 고정하면 같은 주소에 지금 글이 담기고, 옛 내용은 정리된다", async () => {
    const a = await s.share("작업실/독서 모임.md", [], { pinned: true });
    const blobs = () => readdir(path.join(s.paths.shares, "blobs"));
    expect(await blobs()).toHaveLength(2);
    await s.write("작업실/독서 모임.md", "새로 담을 글\n");
    const b = await s.ok("POST", `/shares/${a.id}/pin`, { path: a.path, notes: [], pinned: true, access: "link" });
    expect(b).toMatchObject({ address: a.address, differs: false });
    expect(await text(a.address)).toContain("새로 담을 글");
    expect(await blobs()).toHaveLength(3);
    // 방금 담은 것은 남긴다
    expect(await s.org.shares!.sweep()).toBe(0);
    expect(await s.org.shares!.sweep(Date.now() + 2 * 3600_000)).toBe(2);
    expect(await blobs()).toHaveLength(1);
    expect(await text(a.address)).toContain("새로 담을 글");
    await s.ok("POST", `/shares/${a.id}/stop`, {});
    expect(await s.org.shares!.sweep(Date.now() + 2 * 3600_000)).toBe(1);
  });

  it("보이지 않는 속성만 바뀌면 다르다고 하지 않는다", async () => {
    const a = await s.share("작업실/커피.md", [], { pinned: true });
    await s.write("작업실/커피.md", "---\ntags: [x]\n---\n물 온도 92도.\n");
    expect((await s.list())[0].differs).toBe(false);
    expect(a.differs).toBe(false);
  });

  it("다른 옵션만 바꾸면 내용은 그대로고, 노트를 빼면 그 첨부도 닫힌다", async () => {
    const a = await s.share(ROOT, KIDS, { pinned: true });
    const kid = (await linkTo(a.address, "숙소"))!;
    const map = /src="([^"]+)"/.exec(await text(kid))![1]!;
    expect((await s.get(map)).status).toBe(200);
    await s.write(ROOT, "바뀐 글\n");
    const b = await s.change(a, { notes: KIDS.slice(0, 2), pinned: true, days: 30 });
    expect(b.pinnedAt).toBe(a.pinnedAt);
    expect(await text(a.address)).toContain("올해 워크숍");
    expect((await s.get(kid)).status).toBe(404);
    expect((await s.get(map)).status).toBe(404);
  });

  it("고정을 풀면 지금 노트가 보이고, 지운 노트의 고정은 옵션만 바꿀 수 있다", async () => {
    const a = await s.share("작업실/커피.md", [], { pinned: true });
    await s.write("작업실/커피.md", "지금 글\n");
    await s.change(a);
    expect(await text(a.address)).toContain("지금 글");
    await s.change(a, { pinned: true });
    await s.remove("작업실/커피.md");
    expect((await s.change(a, { pinned: true, days: 1 })).expiresAt).toBeTruthy();
    expect((await s.request("PUT", `/shares/${a.id}`, { path: a.path, notes: [], pinned: false, access: "link" })).status).toBe(404);
    // 그 자리에 만든 새 노트는 다른 노트라 따로 공유한다
    await s.write("작업실/커피.md", "새 노트\n");
    const b = await s.share("작업실/커피.md");
    expect(await text(b.address)).toContain("새 노트");
    expect(await text(a.address)).toContain("지금 글");
  });
});

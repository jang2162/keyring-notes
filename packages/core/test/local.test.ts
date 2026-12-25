import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ConflictError,
  ForbiddenError,
  LocalVault,
  MemoryStore,
  NotFoundError,
  parseFrontmatter,
  sha256Hex,
  sha256Sync,
  SyncEngine,
  utf8,
} from "../src/index.js";
import { FakeServer } from "./fakeServer.js";

const KO_SETTINGS = "---\nkeyring: settings\nvault:\n  language: ko\n---\n";

/** 쓰기 계층이 적은 수정 시각(edited) 줄을 뗀 내용 — 시각이 아닌 다른 동작을 보는 시험에서 내용을 비교할 때 */
const unstamped = (s: string | null | undefined) =>
  (s ?? "").replace(/^---\n((?:.*\n)*?)edited: [^\n]*\n((?:.*\n)*?)---\n/, (_m, a: string, b: string) => (a + b ? `---\n${a}${b}---\n` : ""));

/** 볼트 언어는 한국어(커밋 메시지·위키 목차가 한국어) */
async function vault(files: Record<string, string> = {}) {
  const store = new MemoryStore();
  store.touch("keyring-settings.md", KO_SETTINGS);
  for (const [p, c] of Object.entries(files)) store.touch(p, c);
  const v = new LocalVault(store, { author: "노트북" });
  await v.open();
  return { store, v };
}

describe("해시", () => {
  it("순수 구현이 WebCrypto와 같다", async () => {
    for (const s of ["", "abc", "한글 문서\n", "x".repeat(1000)]) {
      expect(sha256Sync(utf8(s))).toBe(await sha256Hex(s));
    }
    expect(sha256Sync(utf8("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("로컬 볼트", () => {
  it("서버 없이 쓰기·읽기·검색·백링크·태그·위젯", async () => {
    const { v, store } = await vault({ "일기/첫날.md": "# 첫날\n\n#일상 오늘 [[계획]]을 세웠다.\n\n- [ ] 운동\n" });
    const plan = await v.write("계획.md", "---\nstatus: 진행\n---\n# 계획\n\n금리 공부\n", null);
    expect(plan.hash).toBe(await sha256Hex(plan.content));
    expect(unstamped(plan.content)).toBe("---\nstatus: 진행\n---\n# 계획\n\n금리 공부\n");
    expect(new TextDecoder().decode((await store.read("계획.md"))!)).toContain("금리 공부");
    expect(v.search("금리").map((h) => h.path)).toEqual(["계획.md"]);
    // 1~2글자 한글 단어도 찾는다
    expect(v.search("오늘").map((h) => h.path)).toEqual(["일기/첫날.md"]);
    expect(v.search("#일상").map((h) => h.path)).toEqual(["일기/첫날.md"]);
    expect(v.backlinks("계획.md")).toEqual([{ path: "일기/첫날.md", title: "첫날" }]);
    expect(v.tags()).toEqual([{ tag: "일상", count: 1 }]);
    const w = v.widget("type: table\nwhere: status = 진행\nshow: [status]");
    expect(w.type === "table" && w.rows.map((r) => r.path)).toEqual(["계획.md"]);
    const t = v.widget("type: tasks");
    expect(t.type === "tasks" && t.total).toBe(1);
    expect(v.tree().map((n) => n.name)).toEqual(["일기", "계획.md", "keyring-settings.md"]);
  });

  it("baseHash가 다르면 덮어쓰지 않는다", async () => {
    const { v } = await vault({ "a.md": "하나" });
    const a = await v.read("a.md");
    await v.write("a.md", "둘", a.hash);
    await expect(v.write("a.md", "셋", a.hash)).rejects.toBeInstanceOf(ConflictError);
    await expect(v.write("a.md", "새로", null)).rejects.toBeInstanceOf(ConflictError);
    await expect(v.read("없음.md")).rejects.toBeInstanceOf(NotFoundError);
    expect(unstamped((await v.read("a.md")).content)).toBe("둘");
  });

  it("같은 폴더를 연 다른 창이 먼저 저장했으면 낡은 해시로 덮어쓰지 않는다", async () => {
    // 창마다 볼트가 따로 있고 파일 해시를 메모리에 들고 있다. 다른 창의 저장은 이 창이 rescan 하기 전에는 메모리에 없다
    const { store, v: a } = await vault({ "a.md": "하나" });
    const b = new LocalVault(store, { author: "노트북" });
    await b.open();
    const base = (await b.read("a.md")).hash;
    await a.write("a.md", "A 창", (await a.read("a.md")).hash);
    await expect(b.write("a.md", "B 창", base)).rejects.toBeInstanceOf(ConflictError);
    expect(unstamped(new TextDecoder().decode((await store.read("a.md"))!))).toBe("A 창");
    // 충돌을 받은 뒤 다시 읽으면 다른 창의 내용이 보이고, 그 해시로는 쓸 수 있다
    const fresh = await b.read("a.md");
    expect(unstamped(fresh.content)).toBe("A 창");
    await b.write("a.md", "B 창", fresh.hash);
    // 지우기도 같다
    await expect(a.remove("a.md", (await a.read("a.md")).hash)).rejects.toBeInstanceOf(ConflictError);
  });

  it("이력: 처음 고칠 때 기존 내용을 남기고, 되돌릴 수 있다", async () => {
    const { v } = await vault({ "a.md": "원래" });
    const a = await v.read("a.md");
    const b = await v.write("a.md", "고침1", a.hash);
    const c = await v.write("a.md", "고침2", b.hash);
    const hist = v.history("a.md");
    expect(hist.map((h) => h.message)).toEqual(["수정: a.md", "수정: a.md", "기존 내용"]);
    expect(await v.revision("a.md", hist[2].rev)).toBe("원래");
    expect(unstamped(await v.revision("a.md", hist[1].rev))).toBe("고침1");
    const r = await v.rollback("a.md", hist[2].rev, c.hash);
    expect(unstamped(r.content)).toBe("원래");
    await v.remove("a.md", r.hash);
    expect(await v.revision("a.md", v.history("a.md")[0].rev)).toBeNull();
  });

  it("이동하면 이력이 이어지고, 링크 갱신을 끄면 링크가 깨진다", async () => {
    const { v } = await vault({ "a.md": "내용", "b.md": "[[a]]" });
    const a = await v.read("a.md");
    const r = await v.move("a.md", "폴더/a2.md", a.hash, { updateLinks: false });
    expect(r.linksUpdated).toEqual([]);
    await expect(v.read("a.md")).rejects.toBeInstanceOf(NotFoundError);
    expect(unstamped((await v.read("폴더/a2.md")).content)).toBe("내용");
    expect(v.history("폴더/a2.md")[0].message).toContain("이동");
    expect(v.lint().issues.map((i) => i.kind)).toContain("broken_link");
  });

  it("바로 앞 버전: 첫 버전은 없고, 이름이 바뀐 노트는 옛 경로의 내용을 찾는다", async () => {
    const { v } = await vault({ "a.md": "원래" });
    const a = await v.read("a.md");
    const b = await v.write("a.md", "고침", a.hash);
    await v.move("a.md", "폴더/b.md", b.hash);
    const before = async (p: string, i: number) => {
      const r = await v.previousRevision(p, v.history(p)[i].rev);
      return { path: r.path, content: unstamped(r.content) };
    };
    // 이동 기록의 앞 버전은 옛 경로의 것
    expect(await before("폴더/b.md", 0)).toEqual({ path: "a.md", content: "고침" });
    // 옛 이름으로 본 이동 기록(지워진 것)의 앞 버전
    expect(await before("a.md", 0)).toEqual({ path: "a.md", content: "고침" });
    expect(await before("a.md", 1)).toEqual({ path: "a.md", content: "원래" });
    expect((await v.previousRevision("a.md", v.history("a.md")[2].rev)).content).toBeNull();
    await expect(v.previousRevision("a.md", "없는기록")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("바로 앞 버전: 앱 밖에서 이름을 바꾼 노트(한 기록의 지우기+만들기)도 짝을 찾는다", async () => {
    const { v, store } = await vault({ "a.md": "처음" });
    const a = await v.read("a.md");
    const b = await v.write("a.md", "같은 내용", a.hash);
    await store.remove("a.md");
    store.touch("b.md", b.content);
    await v.rescan();
    await v.write("c.md", "새 노트", null);
    expect(await v.previousRevision("b.md", v.history("b.md")[0].rev)).toEqual({ path: "a.md", content: b.content });
    expect((await v.previousRevision("c.md", v.history("c.md")[0].rev)).content).toBeNull();
  });

  it("이동하면 링크를 같은 기록 안에서 함께 고친다", async () => {
    const { v } = await vault({
      "업무/계획.md": "# 계획\n[회의](회의록.md)",
      "업무/회의록.md": "# 회의록",
      "노트.md": "---\nsources: ['[[계획]]']\n---\n[[계획#일정|일정]] 그리고 [본문](업무/계획.md)",
      "무관.md": "[[회의록]]",
    });
    const a = await v.read("업무/계획.md");
    const r = await v.move("업무/계획.md", "보관/2026 계획.md", a.hash);
    expect(r.linksUpdated.sort()).toEqual(["노트.md", "보관/2026 계획.md"]);
    expect(r.linkCount).toBe(4);
    expect(unstamped(r.content)).toBe("# 계획\n[회의](../업무/회의록.md)");
    expect(unstamped((await v.read("노트.md")).content)).toBe(
      "---\nsources: ['[[2026 계획]]']\n---\n[[2026 계획#일정|일정]] 그리고 [본문](보관/2026%20계획.md)",
    );
    expect(v.lint().issues.filter((i) => i.kind === "broken_link")).toEqual([]);
    // 한 기록으로 남는다
    const entry = v.entries().at(-1)!;
    expect(entry.message).toBe("이동: 업무/계획.md → 보관/2026 계획.md");
    expect(entry.files.map((f) => f.path).sort()).toEqual(["노트.md", "보관/2026 계획.md"]);
  });

  it("앱 밖에서 바뀐 파일을 다시 읽고 기록한다", async () => {
    const { v, store } = await vault({ "a.md": "하나" });
    const a = await v.read("a.md");
    await v.write("a.md", "둘", a.hash);
    const seen: string[][] = [];
    v.onChange((p, src) => seen.push([src, ...p]));
    store.touch("a.md", "다른 편집기에서 고침");
    store.touch("새 문서.md", "새로");
    expect((await v.rescan()).sort()).toEqual(["a.md", "새 문서.md"]);
    expect((await v.read("a.md")).content).toBe("다른 편집기에서 고침");
    expect(v.history("a.md")[0].author).toBe("external");
    expect(seen[0][0]).toBe("external");
    // 다시 열어도 기록은 남는다
    const again = new LocalVault(store);
    await again.open();
    expect(again.history("a.md").map((h) => h.author)).toEqual(["external", "노트북", "노트북"]);
  });

  it("위키 토픽: index·log를 앱이 만들고 고칠 수 없다", async () => {
    const { v } = await vault({ "업무/경제/raw/기사.md": "# 기사\n본문", "업무/경제/wiki/index.md": "옛 파일" });
    await expect(v.createTopic("경제")).rejects.toMatchObject({ code: "topic_name" });
    await v.createTopic("업무/경제");
    expect(v.topics().find((t) => t.name === "업무/경제")).toMatchObject({ wiki: true, raw: 1, pages: 0 });
    const idx = await v.read("업무/경제/wiki/index.md");
    expect(idx.generated).toBe(true);
    expect(idx.content).toContain("미반영 원본");
    expect(idx.content).toContain("[[업무/경제/raw/기사|기사]]");
    await v.write("업무/경제/wiki/금리.md", "---\nsources: ['[[업무/경제/raw/기사]]']\n---\n# 금리\n", null);
    expect((await v.read("업무/경제/wiki/index.md")).content).toContain("페이지 1개에서 인용");
    expect((await v.read("업무/경제/wiki/log.md")).content).toContain("위키 토픽 만들기: 업무/경제");
    await expect(v.write("업무/경제/wiki/index.md", "x", idx.hash)).rejects.toBeInstanceOf(ForbiddenError);
    expect(v.search("옛").length).toBe(0);
    expect(v.graph().edges).toEqual([{ source: "업무/경제/wiki/금리.md", target: "업무/경제/raw/기사.md", kind: "source" }]);
  });

  it("할 일 체크", async () => {
    const { v } = await vault({ "t.md": "- [ ] 하나\n- [ ] 둘\n" });
    const d = await v.read("t.md");
    const r = await v.setTask("t.md", 2, true, d.hash);
    expect(unstamped(r.content)).toBe("- [ ] 하나\n- [x] 둘\n");
  });
});

describe("공통 설정·노드 이동", () => {
  it("설정 파일은 검색·위젯·속성 통계에서 빠지고, [[날짜]]는 같은 워크스페이스의 그날 데일리 노트로", async () => {
    const { v } = await vault({
      "keyring-settings.md":
        "---\nkeyring: settings\nvault:\n  language: ko\nworkspaces:\n  개인:\n    daily:\n      format: YYYY/YYYY-MM-DD\n---\n# Keyring Notes 설정\n일기",
      "개인/데일리 노트/2026/2026-10-07 회의.md": "---\nicon: 📅\n---\n회의 일기",
      "업무/데일리 노트/2026-10-07.md": "업무 일기",
      "개인/a.md": "[[2026-10-07]] 일기",
      "업무/b.md": "[[2026-10-07]]",
    });
    expect(v.daily().of("개인")).toMatchObject({ folder: "개인/데일리 노트", format: "YYYY/YYYY-MM-DD" });
    expect(
      v
        .search("일기")
        .map((h) => h.path)
        .sort(),
    ).toEqual(["개인/a.md", "개인/데일리 노트/2026/2026-10-07 회의.md", "업무/데일리 노트/2026-10-07.md"]);
    expect(v.properties().map((p) => p.key)).toEqual(["icon"]);
    const w = v.widget("type: query\nfrom: 개인");
    expect(w.type === "query" && w.rows.map((r) => r.path).sort()).toEqual(["개인/a.md", "개인/데일리 노트/2026/2026-10-07 회의.md"]);
    expect(v.backlinks("개인/데일리 노트/2026/2026-10-07 회의.md").map((b) => b.path)).toEqual(["개인/a.md"]);
    expect(v.backlinks("업무/데일리 노트/2026-10-07.md").map((b) => b.path)).toEqual(["업무/b.md"]);
    expect(v.graph().nodes.map((n) => n.id)).not.toContain("keyring-settings.md");
  });

  it("첨부 이동: keyring-widget 블록의 state.file 이 새 경로로, 첨부 백링크에 그 노트", async () => {
    const blk = (f: string) => `# 그림\n\n\`\`\`keyring-widget\n{"widget": "keyring/excalidraw@1", "state": {"file": "${f}"}}\n\`\`\`\n`;
    const { v, store } = await vault({ "회의록.md": blk("그림/스케치-3f9a.excalidraw.json") });
    store.touch("그림/스케치-3f9a.excalidraw.json", "{}");
    await v.rescan();
    await v.move("그림/스케치-3f9a.excalidraw.json", "보관/스케치.excalidraw.json", await sha256Hex(utf8("{}")));
    expect(unstamped((await v.read("회의록.md")).content)).toBe(blk("보관/스케치.excalidraw.json"));
    expect(v.backlinks("보관/스케치.excalidraw.json").map((b) => b.path)).toEqual(["회의록.md"]);
  });

  it("노드 이동: 노트와 하위(문서·첨부)를 한 기록으로, 링크(첨부 임베드·상대 경로) 갱신", async () => {
    const { v, store } = await vault({
      "업무/프로젝트.md": "# 프로젝트 소개 [[계획]]",
      "업무/프로젝트/계획.md": "![[도식.png]] ![](도식.png) [[참고]]",
      "업무/프로젝트/참고.md": "참고",
      "업무/밖.md": "[[프로젝트]] [[프로젝트/참고]] ![[프로젝트/도식.png]] [x](프로젝트/도식.png)",
    });
    store.touch("업무/프로젝트/도식.png", "PNG");
    await v.rescan();
    const r = await v.moveNode("업무/프로젝트", "보관/2026 프로젝트");
    // 처음 고치는 문서의 "기존 내용" 기록 뒤에 이동 한 건
    expect(
      v
        .entries()
        .map((e) => e.message)
        .slice(-2),
    ).toEqual(["기존 내용", "이동: 업무/프로젝트 → 보관/2026 프로젝트"]);
    expect(r.moved.map(([, t]) => t).sort()).toEqual([
      "보관/2026 프로젝트.md",
      "보관/2026 프로젝트/계획.md",
      "보관/2026 프로젝트/도식.png",
      "보관/2026 프로젝트/참고.md",
    ]);
    expect(unstamped((await v.read("업무/밖.md")).content)).toBe(
      "[[2026 프로젝트]] [[보관/2026 프로젝트/참고]] ![[보관/2026 프로젝트/도식.png]] [x](../보관/2026%20프로젝트/도식.png)",
    );
    expect(unstamped((await v.read("보관/2026 프로젝트/계획.md")).content)).toBe("![[도식.png]] ![](도식.png) [[참고]]");
    expect(new TextDecoder().decode(await v.readBytes("보관/2026 프로젝트/도식.png"))).toBe("PNG");
    await expect(v.readBytes("업무/프로젝트/도식.png")).rejects.toBeInstanceOf(NotFoundError);
    await expect(v.moveNode("보관", "보관/안")).rejects.toMatchObject({ code: "node_into_self" });
  });

  it("노드 삭제는 하위까지 한 기록, 되살리면 하위까지", async () => {
    const { v, store } = await vault({ "개인/여행.md": "여행", "개인/여행/제주.md": "제주", "개인/여행/제주/일정.md": "일정" });
    store.touch("개인/여행/사진.png", "IMG");
    await v.rescan();
    const before = v.entries().length;
    const { deleted } = await v.deleteNode("개인/여행");
    expect(deleted.map((d) => d.path)).toEqual(["개인/여행.md", "개인/여행/사진.png", "개인/여행/제주.md", "개인/여행/제주/일정.md"]);
    expect(v.entries().length - before).toBe(2); // 기존 내용 + 노드 삭제
    expect(v.entries().at(-1)!.message).toBe("삭제: 개인/여행");
    expect(v.tree().find((n) => n.name === "개인")).toBeUndefined();
    await v.restoreFiles(deleted);
    expect(unstamped((await v.read("개인/여행/제주/일정.md")).content)).toBe("일정");
    expect(new TextDecoder().decode(await v.readBytes("개인/여행/사진.png"))).toBe("IMG");
  });
});

/**
 * 같은 폴더를 여러 창(데스크톱 새 창·브라우저 탭)이 열면 창마다 볼트가 따로 있고 파일 해시를 메모리에 든다.
 * 한 창(A)이 저장한 뒤 메모리가 낡은 다른 창(B)이 그 파일을 건드리는 모든 경로에서 A 의 저장이 조용히 사라지면 안 된다.
 */
describe("다른 창이 먼저 바꾼 파일", () => {
  const dec = (u: Uint8Array | null) => (u ? new TextDecoder().decode(u) : null);
  async function two(files: Record<string, string>, store = new MemoryStore()) {
    store.touch("keyring-settings.md", KO_SETTINGS);
    for (const [p, c] of Object.entries(files)) store.touch(p, c);
    const a = new LocalVault(store, { author: "A" });
    const b = new LocalVault(store, { author: "B" });
    await a.open();
    await b.open();
    return { store, a, b };
  }

  it("move: 낡은 해시로 옮기면 충돌, 다시 읽은 해시로는 A 의 내용을 옮긴다", async () => {
    const { store, a, b } = await two({ "a.md": "원래" });
    const base = (await b.read("a.md")).hash;
    await a.write("a.md", "A 가 고친 글", (await a.read("a.md")).hash);
    await expect(b.move("a.md", "b.md", base)).rejects.toBeInstanceOf(ConflictError);
    expect(unstamped(dec(await store.read("a.md")))).toBe("A 가 고친 글");
    await b.move("a.md", "b.md", (await b.read("a.md")).hash);
    expect(unstamped(dec(await store.read("b.md")))).toBe("A 가 고친 글");
  });

  it("move 의 링크 고치기: 링크를 가진 다른 문서는 디스크의 내용으로 고친다", async () => {
    const { store, a, b } = await two({ "a.md": "대상", "c.md": "[[a]] 원래" });
    const base = (await b.read("a.md")).hash;
    await a.write("c.md", "[[a]] A 가 고친 글", (await a.read("c.md")).hash);
    await b.move("a.md", "b.md", base);
    expect(unstamped(dec(await store.read("c.md")))).toBe("[[b]] A 가 고친 글");
  });

  it("moveNode: 하위 문서는 디스크의 내용으로 옮긴다", async () => {
    const { store, a, b } = await two({ "N.md": "노드", "N/x.md": "원래" });
    await a.write("N/x.md", "A 가 고친 글", (await a.read("N/x.md")).hash);
    await b.moveNode("N", "M");
    expect(unstamped(dec(await store.read("M/x.md")))).toBe("A 가 고친 글");
    expect(await store.read("N/x.md")).toBeNull();
  });

  it("deleteNode: 되살리기용으로 돌려주는 내용은 디스크의 것이다", async () => {
    const { store, a, b } = await two({ "N.md": "노드", "N/x.md": "원래" });
    await a.write("N/x.md", "A 가 고친 글", (await a.read("N/x.md")).hash);
    const r = await b.deleteNode("N");
    expect(unstamped(r.deleted.find((d) => d.path === "N/x.md")?.content)).toBe("A 가 고친 글");
    expect(await store.read("N/x.md")).toBeNull();
  });

  it("deleteNode: 미리 읽은 해시가 디스크와 다르면 충돌로 지우지 않고, 다시 읽은 해시로는 지운다", async () => {
    const { store, a, b } = await two({ "N.md": "노드" });
    const stale = (await b.read("N.md")).hash;
    await a.write("N.md", "A 가 고친 글", (await a.read("N.md")).hash);
    await expect(b.deleteNode("N", [{ path: "N.md", baseHash: stale }])).rejects.toMatchObject({ code: "conflict_path" });
    expect(unstamped(dec(await store.read("N.md")))).toBe("A 가 고친 글");
    // 실패한 시도가 메모리를 디스크로 맞췄다 — 다시 읽으면 지금 해시가 나온다(화면의 「다시 시도」 가 된다)
    await b.deleteNode("N", [{ path: "N.md", baseHash: (await b.read("N.md")).hash }]);
    expect(await store.read("N.md")).toBeNull();
  });

  it("deleteNode: 미리 읽은 목록에 없는 하위(다른 창이 만든 것)가 있으면 충돌로 지우지 않는다", async () => {
    const { store, a, b } = await two({ "N.md": "노드" });
    const expectList = [{ path: "N.md", baseHash: (await b.read("N.md")).hash }];
    await a.write("N/새.md", "A 가 만든 하위", null);
    await expect(b.deleteNode("N", expectList)).rejects.toMatchObject({ code: "node_children_changed" });
    expect(await store.read("N.md")).not.toBeNull();
    expect(await store.read("N/새.md")).not.toBeNull();
    // 목록에 있는데 이미 없는 파일도 같은 충돌
    await expect(b.deleteNode("N", [...expectList, { path: "N/없음.md", baseHash: "x" }])).rejects.toMatchObject({ code: "node_children_changed" });
  });

  it("deleteNode: 화면 목록에 낀 생성 문서(위키 index·log)는 대지 않는다", async () => {
    const { store, b } = await two({ "W/T.md": "주제" });
    await b.createTopic("W/T");
    const files = b.tree().flatMap(function walk(n): string[] {
      return n.type === "dir" ? (n.children ?? []).flatMap(walk) : [n.path];
    });
    const shown = files.filter((p) => p === "W/T.md" || p.startsWith("W/T/"));
    expect(shown).toContain("W/T/wiki/index.md");
    const list = await Promise.all(
      shown.map(async (p) => ({ path: p, baseHash: p.endsWith(".md") ? (await b.read(p)).hash : await sha256Hex((await b.readBytes(p)) ?? new Uint8Array()) })),
    );
    await b.deleteNode("W/T", list);
    expect(await store.read("W/T.md")).toBeNull();
  });

  it("moveNode: 위키 토픽의 wiki 폴더는 옮기지 못한다. 토픽째로는 옮기고, 밖에 나간 폴더는 도로 들인다", async () => {
    const { v } = await vault({ "W.md": "", "W/X/wiki/밖.md": "밖" });
    await v.createTopic("W/T");
    await v.write("W/T/wiki/page.md", "# page", null);
    for (const to of ["W/X/wiki2", "W/T/raw/wiki", "W/T/글"]) await expect(v.moveNode("W/T/wiki", to)).rejects.toMatchObject({ code: "wiki_folder_move" });
    expect((await v.read("W/T/wiki/page.md")).content).toContain("# page");
    await v.moveNode("W/X/wiki", "W/T/wiki");
    expect((await v.read("W/T/wiki/밖.md")).content).toContain("밖");
    await v.moveNode("W/T", "W/U");
    expect((await v.read("W/U/wiki/page.md")).content).toContain("# page");
    expect((await v.read("W/U/wiki/index.md")).generated).toBe(true);
    expect(JSON.stringify(v.tree())).not.toContain("W/T");
  });

  it("restoreFiles: 노드 삭제 되돌리기는 생성 문서를 실제 파일로 쓰지 않는다(다시 지운 뒤 유령이 남지 않는다)", async () => {
    const { store, v } = await vault({ "W.md": "" });
    await v.createTopic("W/T");
    await v.write("W/T/wiki/page.md", "# page", null);
    // 화면(removeNode)처럼 트리의 생성 문서까지 읽어 둔다
    const shown = ["W/T/wiki/index.md", "W/T/wiki/log.md", "W/T/wiki/page.md", "W/T/SCHEMA.md"];
    const saved = await Promise.all(shown.map(async (p) => ({ path: p, content: (await v.read(p)).content })));
    await v.deleteNode("W/T");
    await v.restoreFiles(saved);
    expect(v.topics().find((t) => t.name === "W/T")).toMatchObject({ wiki: true });
    expect((await v.read("W/T/wiki/index.md")).generated).toBe(true);
    expect(await store.read("W/T/wiki/index.md")).toBeNull();
    await v.deleteNode("W/T");
    const left = (await store.list()).map((e) => e.path).filter((p) => p.startsWith("W/"));
    expect(left).toEqual([]);
  });

  it("restoreFiles: 토픽이 아닌 노드의 사람이 쓴 wiki/index.md 는 되살린다", async () => {
    const { store, v } = await vault({ "W.md": "", "W/X.md": "", "W/X/wiki/index.md": "사람 목차", "W/X/wiki/a.md": "a" });
    const shown = ["W/X.md", "W/X/wiki/index.md", "W/X/wiki/a.md"];
    const saved = await Promise.all(shown.map(async (p) => ({ path: p, content: (await v.read(p)).content })));
    await v.deleteNode("W/X");
    expect(await store.read("W/X/wiki/index.md")).toBeNull();
    await v.restoreFiles(saved);
    const back = await store.read("W/X/wiki/index.md");
    expect(back).not.toBeNull();
    expect(unstamped(new TextDecoder().decode(back!))).toBe("사람 목차");
  });

  it("deleteNode: 첨부도 바이트 해시로 대 본다", async () => {
    const { store, b } = await two({ "N.md": "노드" });
    store.touch("N/img.png", "IMG");
    await b.rescan();
    const list = [
      { path: "N.md", baseHash: (await b.read("N.md")).hash },
      { path: "N/img.png", baseHash: await sha256Hex(new TextEncoder().encode("IMG")) },
    ];
    store.touch("N/img.png", "IMH");
    await expect(b.deleteNode("N", list)).rejects.toMatchObject({ code: "conflict_path" });
    store.touch("N/img.png", "IMG");
    await b.deleteNode("N", list);
    expect(await store.read("N/img.png")).toBeNull();
  });

  it("restoreFiles: 다른 창이 그 자리에 만든 문서는 덮지 않고 충돌", async () => {
    const { store, a, b } = await two({});
    await a.write("r.md", "A 가 만든 글", null);
    await expect(b.restoreFiles([{ path: "r.md", content: "B 되살림" }])).rejects.toBeInstanceOf(ConflictError);
    expect(unstamped(dec(await store.read("r.md")))).toBe("A 가 만든 글");
  });

  it("putFile: 다른 창이 먼저 올린 같은 이름 첨부는 덮지 않고 충돌", async () => {
    const { store, a, b } = await two({});
    await a.putFile("img.png", new Uint8Array([1, 2, 3]));
    await expect(b.putFile("img.png", new Uint8Array([9]))).rejects.toBeInstanceOf(ConflictError);
    expect([...(await store.read("img.png"))!]).toEqual([1, 2, 3]);
  });

  it("수정 시각·크기가 같아도(거친 mtime) 내용 해시로 판정해 덮지 않는다", async () => {
    class Coarse extends MemoryStore {
      override async write(path: string, data: Uint8Array) {
        this.files.set(path, { data: new Uint8Array(data), mtime: 5000 });
        return { path, size: data.length, mtime: 5000 };
      }
      override touch(path: string, text: string) {
        this.files.set(path, { data: new TextEncoder().encode(text), mtime: 5000 });
      }
    }
    const { store, a, b } = await two({ "a.md": "aaaa" }, new Coarse());
    const base = (await b.read("a.md")).hash;
    await a.write("a.md", "AAAA", (await a.read("a.md")).hash);
    await expect(b.write("a.md", "BBBB", base)).rejects.toBeInstanceOf(ConflictError);
    expect(unstamped(dec(await store.read("a.md")))).toBe("AAAA");
    expect(unstamped((await b.read("a.md")).content)).toBe("AAAA");
  });

  it("applySync: 동기화 스냅샷 뒤 다른 창이 저장했으면 서버 내용으로 덮지 않고 건너뛴다", async () => {
    const { store, a: main, b: solo } = await two({ "a.md": "원래" });
    const snap = await main.snapshot();
    const expectHash = snap.get("a.md")!.hash;
    await solo.write("a.md", "새 창에서 고친 글", (await solo.read("a.md")).hash);
    const applied = await main.applySync([{ path: "a.md", data: new TextEncoder().encode("서버 글"), expect: expectHash }], "pull");
    expect(applied).toEqual([]);
    expect(unstamped(dec(await store.read("a.md")))).toBe("새 창에서 고친 글");
    // 다음 동기화의 스냅샷은 새 창의 저장을 본다(그때 기존 규칙으로 합치거나 충돌 사본을 만든다)
    expect((await main.snapshot()).get("a.md")!.hash).not.toBe(expectHash);
  });

  it("applySync: 다른 창이 그 자리에 새로 만든 파일도 덮지 않는다", async () => {
    const { store, a: main, b: solo } = await two({});
    await main.snapshot();
    await solo.write("n.md", "새 창 새 글", null);
    expect(await main.applySync([{ path: "n.md", data: new TextEncoder().encode("서버 새 글"), expect: null }], "pull")).toEqual([]);
    expect(unstamped(dec(await store.read("n.md")))).toBe("새 창 새 글");
  });
});

describe("트리에 정렬·순서·수정 시각", () => {
  it("BOM 으로 시작하는 노트도 sort·icon·rank·edited 를 싣는다", async () => {
    const T = "2026-10-30T09:12:33Z";
    const store = new MemoryStore();
    store.touch("keyring-settings.md", KO_SETTINGS);
    store.files.set("W/b.md", { data: utf8(`\uFEFF---\nsort: custom\nicon: 🎍\nrank: k\nedited: ${T}\n---\n본문\n`), mtime: 5000 });
    const v = new LocalVault(store, { author: "노트북" });
    await v.open();
    expect(v.tree().find((n) => n.path === "W")!.children![0]).toMatchObject({ sort: "custom", icon: "🎍", rank: "k", edited: Date.parse(T) });
  });

  it("폴더로 쓰는 노트(folder: true)는 트리에 folder 를 싣는다", async () => {
    const store = new MemoryStore();
    store.touch("keyring-settings.md", KO_SETTINGS);
    store.touch("W/a.md", "---\nfolder: true\n---\n");
    store.touch("W/b.md", "비");
    const v = new LocalVault(store, { author: "노트북" });
    await v.open();
    const kids = v.tree().find((n) => n.path === "W")!.children!;
    expect(kids.find((n) => n.path === "W/a.md")!.folder).toBe(true);
    expect(kids.find((n) => n.path === "W/b.md")!.folder).toBeUndefined();
  });

  it("저장소가 파일 시각을 모르면(-1) 트리에 시각을 싣지 않고, 기록 날짜도 1970년 전이 되지 않는다", async () => {
    /** 시각을 주지 않는 저장소(앱 저장소가 stat 에서 시각을 못 받은 경우) */
    class NoTime extends MemoryStore {
      override async list() {
        return (await super.list()).map((e) => ({ ...e, mtime: -1 }));
      }
      override async write(path: string, data: Uint8Array) {
        return { ...(await super.write(path, data)), mtime: -1 };
      }
    }
    const store = new NoTime();
    store.touch("keyring-settings.md", KO_SETTINGS);
    store.touch("W/a.md", "에이");
    const v = new LocalVault(store, { author: "노트북" });
    await v.open();
    expect(v.tree().find((n) => n.path === "W")!.children![0].edited).toBeUndefined();
    await v.write("W/a.md", "에이 2", (await v.read("W/a.md")).hash);
    // 처음 고칠 때 남기는 「기존 내용」 기록의 날짜
    for (const e of v.entries()) expect(Date.parse(e.date)).toBeGreaterThan(Date.parse("2000-01-01T00:00:00Z"));
  });

  it("edited 가 있으면 그 시각, 없으면 파일 시각. sort·rank 는 맞는 값만", async () => {
    const T = "2026-10-30T09:12:33Z";
    const { v, store } = await vault({
      "업무.md": `---\nsort: custom\nedited: ${T}\n---\n업무`,
      "업무/가.md": "---\nrank: a0\n---\n가",
      "업무/나.md": "---\nsort: Custom\nrank: 3\n---\n나",
    });
    const tree = v.tree();
    const ws = tree.find((n) => n.path === "업무.md")!;
    expect(ws).toMatchObject({ sort: "custom", edited: Date.parse(T) });
    expect(ws.rank).toBeUndefined();
    const kids = tree.find((n) => n.path === "업무")!.children!;
    expect(kids.find((n) => n.path === "업무/가.md")).toMatchObject({ rank: "a0", edited: store.files.get("업무/가.md")!.mtime });
    const na = kids.find((n) => n.path === "업무/나.md")!;
    expect(na.sort).toBeUndefined();
    expect(na.rank).toBeUndefined();
    expect(na.edited).toBe(store.files.get("업무/나.md")!.mtime);
    expect(tree.find((n) => n.path === "업무")!.edited).toBeUndefined();
  });
});

describe("로컬 볼트의 수정 시각(edited)과 rank", () => {
  const NOW = "2026-10-30T09:12:33Z";
  const text = (d: Uint8Array | null) => new TextDecoder().decode(d!);
  const editedIn = (content: string) => parseFrontmatter(content).data?.edited;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-30T09:12:33.789Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("write 한 노트에 지금 시각이 적히고, 돌려준 내용·해시가 디스크의 것이다", async () => {
    const { v, store } = await vault();
    const doc = await v.write("A.md", "# A\n본문", null);
    const disk = text(await store.read("A.md"));
    expect(disk).toBe(`---\nedited: ${NOW}\n---\n# A\n본문`);
    expect(doc.content).toBe(disk);
    expect(doc.hash).toBe(await sha256Hex(disk));
    expect((await v.read("A.md")).hash).toBe(doc.hash);
    expect(v.entries().at(-1)!.files[0].hash).toBe(doc.hash);
  });

  it("옛 edited 가 든 초안을 쓰면 새 시각으로 적힌다", async () => {
    const { v, store } = await vault({ "A.md": "---\nedited: 2026-01-01T00:00:00Z\n---\n처음" });
    const base = (await v.read("A.md")).hash;
    await v.write("A.md", "---\nedited: 2026-01-01T00:00:00Z\n---\n고침", base);
    expect(editedIn(text(await store.read("A.md")))).toBe(NOW);
  });

  it("BOM 으로 시작하는 노트도 프런트매터가 하나다", async () => {
    const { v, store } = await vault();
    await store.write("bom.md", utf8("\uFEFF---\ntitle: 제목\n---\n본문\n"));
    await v.rescan();
    const doc = await v.read("bom.md");
    await v.write("bom.md", doc.content.replace("본문", "고친 본문"), doc.hash);
    const disk = text(await store.read("bom.md")).replace(/^\uFEFF/, "");
    expect(disk).toBe(`---\ntitle: 제목\nedited: ${NOW}\n---\n고친 본문\n`);
    expect(parseFrontmatter(disk).data).toEqual({ title: "제목", edited: NOW });
  });

  it("사용자의 프런트매터 모양은 그대로 두고 edited 한 줄만 더한다", async () => {
    const { v, store } = await vault({ "A.md": "---\ntags:\n- a\ny: [a,b]\n---\n처음" });
    await v.write("A.md", "---\ntags:\n- a\ny: [a,b]\n---\n고침", (await v.read("A.md")).hash);
    expect(text(await store.read("A.md"))).toBe(`---\ntags:\n- a\ny: [a,b]\nedited: ${NOW}\n---\n고침`);
  });

  it("YAML 이 깨진 노트도 저장되고 내용은 그대로다", async () => {
    const { v, store } = await vault();
    const broken = "---\na: [\n---\n본문";
    const doc = await v.write("B.md", broken, null);
    expect(text(await store.read("B.md"))).toBe(broken);
    expect(doc.hash).toBe(await sha256Hex(broken));
  });

  it("이름을 바꾸면 옮긴 노트와 링크를 고친 다른 노트 모두 edited 가 지금", async () => {
    const { v, store } = await vault({ "A.md": "에이", "B.md": "[[A]] 를 본다" });
    const r = await v.move("A.md", "C.md", (await v.read("A.md")).hash);
    expect(r.linksUpdated).toContain("B.md");
    expect(editedIn(r.content)).toBe(NOW);
    expect(editedIn(text(await store.read("C.md")))).toBe(NOW);
    expect(text(await store.read("B.md"))).toBe(`---\nedited: ${NOW}\n---\n[[C]] 를 본다`);
  });

  it("동기화로 받은 노트와 공통 설정 파일에는 edited 를 적지 않는다", async () => {
    const { v, store } = await vault();
    const server = new FakeServer();
    await server.put("서버.md", "서버에서 쓴 글");
    const report = await new SyncEngine(v, server).run();
    expect(report.pulled).toContain("서버.md");
    expect(text(await store.read("서버.md"))).toBe("서버에서 쓴 글");
    const s = await v.read("keyring-settings.md");
    const next = s.content + "\n메모\n";
    await v.write("keyring-settings.md", next, s.hash);
    expect(text(await store.read("keyring-settings.md"))).toBe(next);
  });

  it("다른 부모로 옮긴 노드는 노트의 rank 를 지우고, 같은 부모 안 이름 바꾸기는 남긴다", async () => {
    const { v, store } = await vault({
      "업무/A.md": "---\nrank: V\nicon: 📁\n---\n에이",
      "업무/A/b.md": "---\nrank: k\n---\n비",
      "개인.md": "개인",
    });
    await v.moveNode("업무/A", "업무/B");
    expect(parseFrontmatter(text(await store.read("업무/B.md"))).data).toEqual({ rank: "V", icon: "📁", edited: NOW });
    const before = v.entries().length;
    await v.moveNode("업무/B", "개인/B");
    expect(v.entries().length).toBe(before + 1);
    expect(parseFrontmatter(text(await store.read("개인/B.md"))).data).toEqual({ icon: "📁", edited: NOW });
    // 함께 옮긴 하위 노트의 rank 는 새 부모(B) 안의 순서라 그대로다
    expect(parseFrontmatter(text(await store.read("개인/B/b.md"))).data).toEqual({ rank: "k", edited: NOW });
  });

  it("writeMany 는 여러 파일을 한 기록으로 쓰고, baseHash 하나라도 틀리면 아무것도 바꾸지 않는다", async () => {
    const { v, store } = await vault({ "a.md": "에이", "b.md": "비" });
    const a = await v.read("a.md");
    const b = await v.read("b.md");
    const before = v.entries().length;
    const out = await v.writeMany(
      [
        { path: "a.md", content: "에이 2", baseHash: a.hash },
        { path: "c.md", content: "씨", baseHash: null },
      ],
      "순서",
    );
    // 처음 고치는 a.md 의 「기존 내용」 기록 뒤에 두 파일이 든 기록 하나
    expect(
      v
        .entries()
        .slice(before)
        .filter((e) => e.message === "순서"),
    ).toHaveLength(1);
    expect(v.entries().at(-1)!.message).toBe("순서");
    expect(
      v
        .entries()
        .at(-1)!
        .files.map((f) => f.path),
    ).toEqual(["a.md", "c.md"]);
    expect(out).toEqual([
      { path: "a.md", hash: await sha256Hex(text(await store.read("a.md"))) },
      { path: "c.md", hash: await sha256Hex(text(await store.read("c.md"))) },
    ]);
    expect(editedIn(text(await store.read("c.md")))).toBe(NOW);
    const now = v.entries().length;
    await expect(
      v.writeMany(
        [
          { path: "b.md", content: "비 2", baseHash: b.hash },
          { path: "a.md", content: "에이 3", baseHash: a.hash },
        ],
        "틀림",
      ),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(v.entries().length).toBe(now);
    expect(text(await store.read("b.md"))).toBe("비");
  });
});

describe("기기 볼트: 첨부 지우기·바꾸기", () => {
  const b = (...x: number[]) => new Uint8Array(x);
  const open = async () => {
    const store = new MemoryStore();
    const v = new LocalVault(store, { author: "폰" });
    await v.open();
    await v.putFile("W/그림.png", b(1, 2));
    return { store, v };
  };

  it("remove 는 첨부도 지운다(내용 해시가 맞을 때만) — 기록에는 남지 않는다", async () => {
    const { v, store } = await open();
    const entries = v.entries().length;
    await expect(v.remove("W/그림.png", await sha256Hex(b(9)))).rejects.toBeInstanceOf(ConflictError);
    await v.remove("W/그림.png", await sha256Hex(b(1, 2)));
    expect(await store.read("W/그림.png")).toBeNull();
    await expect(v.readBytes("W/그림.png")).rejects.toThrow();
    expect(v.entries().length).toBe(entries);
  });

  it("replaceFile 은 같은 경로에 새 바이트를 쓴다. 다른 창·앱 밖에서 먼저 바뀌었으면 충돌", async () => {
    const { v, store } = await open();
    const r = await v.replaceFile("W/그림.png", b(3), await sha256Hex(b(1, 2)));
    expect(r).toEqual({ path: "W/그림.png", hash: await sha256Hex(b(3)) });
    expect([...(await store.read("W/그림.png"))!]).toEqual([3]);
    // 메모리는 [3] 이라고 알지만 저장소는 앱 밖에서 [8] 로 바뀌었다
    await store.write("W/그림.png", b(8));
    await expect(v.replaceFile("W/그림.png", b(4), await sha256Hex(b(3)))).rejects.toBeInstanceOf(ConflictError);
    expect([...(await store.read("W/그림.png"))!]).toEqual([8]);
    await expect(v.replaceFile("W/없음.png", b(4), await sha256Hex(b(3)))).rejects.toThrow();
    await expect(v.replaceFile("W/글.md", b(4), await sha256Hex(b(3)))).rejects.toThrow();
  });

  it("backlinks 는 첨부를 가리키는 노트(임베드·위키링크·상대 마크다운 링크)를 센다", async () => {
    const { v } = await open();
    await v.write("W/임베드.md", "![[그림.png]]", null);
    await v.write("W/sub/링크.md", "[보기](../그림.png)", null);
    await v.write("W/코드.md", "`![[그림.png]]`", null);
    expect(v.backlinks("W/그림.png").map((x) => x.path)).toEqual(["W/sub/링크.md", "W/임베드.md"]);
  });
});

describe("노드 내보내기", () => {
  it("노트·하위·첨부와 가리키는 노드 밖 첨부를 하나씩 읽어 건넨다. 없는 노드와 읽지 못하는 파일은 오류", async () => {
    const { store, v } = await vault({ "W/a.md": "![[그림.png]]", "W/a/b.md": "하위", "W/첨부/그림.png": "png", "W/첨부/딴것.png": "x", "W/c.md": "" });
    const all = async () => {
      const out: [string, string][] = [];
      for await (const e of await v.exportNode("W/a")) out.push([e.path, new TextDecoder().decode(e.data as Uint8Array)]);
      return out;
    };
    expect(await all()).toEqual([
      ["W/a.md", "![[그림.png]]"],
      ["W/a/b.md", "하위"],
      ["W/첨부/그림.png", "png"],
    ]);
    await expect(v.exportNode("W/없음")).rejects.toThrow(NotFoundError);
    await store.remove("W/첨부/그림.png");
    await expect(all()).rejects.toThrow(NotFoundError);
  });
});

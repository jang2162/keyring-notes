import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttachmentUse, attachmentsOf, isCleanupCandidate, linkingDocs, LocalVault, MemoryStore, UNUSED_MIN_AGE_MS } from "../src/index.js";

const IMG = "W/_첨부/그림 1.png";
const used = (text: string, files: string[] = [IMG], self?: string) => {
  const u = new AttachmentUse([...files, "W/n.md"]);
  u.add(text, self);
  return files.filter((f) => u.has(f));
};

describe("쓰는 첨부의 판정", () => {
  it.each([
    ["위키링크", "[[그림 1.png]]"],
    ["임베드와 크기", "![[그림 1.png|300]]"],
    ["표 안의 이스케이프한 세로줄", "| ![[그림 1.png\\|300]] |"],
    ["경로와 꼬리", "[[W/_첨부/그림 1.png#page=2]]"],
    ["마크다운 이미지", "![](<_첨부/그림 1.png>)"],
    ["공백만 인코딩", "![](_첨부/그림%201.png)"],
    ["전부 인코딩", `![](${encodeURI("_첨부/그림 1.png")})`],
    ["잘못된 인코딩이 함께 있음", `100% %ZZ ![](${encodeURIComponent("그림 1.png")})`],
    ["NFD", "![[그림 1.png]]".normalize("NFD")],
    ["대소문자", "![[그림 1.PNG]]"],
    ["HTML 속성", "<img width=3 src='_첨부/그림 1.png'>"],
    ["HTML 엔티티", "<img src='그림&#32;1.png'>"],
    ["프런트매터 값", "---\ncover: 그림 1.png\n---\n"],
    ["줄을 접은 프런트매터 값", "---\ncover: >-\n  _첨부/그림\n  1.png\n---\n"],
    ["위젯 데이터", '```keyring-widget\n{"widget":"a/b@1","state":{"file":"W/_첨부/그림 1.png"}}\n```'],
    ["JSON 유니코드 이스케이프", '{"file":"\\uadf8\\ub9bc 1.png"}'],
    ["코드 블록", "```\n그림 1.png\n```"],
    ["인라인 코드", "`그림 1.png`"],
    ["주석", "%% ![[그림 1.png]] %%"],
    ["닫지 않은 링크", "![[그림 1.png"],
    ["확장자 없는 링크", "![[그림 1]]"],
    ["macOS 화면 캡처의 좁은 공백", "![[그림\u202f1.png]]"],
  ])("%s", (_name, text) => expect(used(text)).toEqual([IMG]));

  it("이스케이프한 글자와 엔티티가 든 이름", () => {
    expect(used("![](my\\_file\\(1\\).png)", ["W/my_file(1).png"])).toHaveLength(1);
    expect(used('<img src="R&amp;D.png">', ["W/R&D.png"])).toHaveLength(1);
    // 이름 자체에 %20 이 든 파일
    expect(used("![[a%20b.png]]", ["W/a%20b.png"])).toHaveLength(1);
  });

  it("나오지 않는 이름, 더 긴 다른 이름의 일부, 자기 이름은 쓰는 것이 아니다", () => {
    expect(used("그림 2.png")).toEqual([]);
    expect(used("![[a1.png]]", ["W/1.png"])).toEqual([]);
    expect(used("W/d.html", ["W/d.html"], "W/d.html")).toEqual([]);
  });

  it("이름만 적으면 같은 이름 모두, 폴더까지 적으면 그 폴더의 것만, 폴더가 맞지 않으면 모두", () => {
    const two = ["W/a/x.png", "W/b/x.png"];
    expect(used("![[x.png]]", two)).toEqual(two);
    expect(used("![[a/x.png]]", two)).toEqual(["W/a/x.png"]);
    expect(used("![](../x.png)", two)).toEqual(two);
    expect(used("![](a/../x.png)", two)).toEqual(two);
  });

  it("확장자를 뺀 이름은 그 이름의 노트가 있으면 노트를 가리킨 것이다", () => {
    const u = new AttachmentUse([IMG, "W/그림 1.md"]);
    u.add("[[그림 1]]");
    expect(u.has(IMG)).toBe(false);
  });

  it("짝 노트가 있는 PDF 는 이름이 없어도 쓰는 것이다(휴지통의 짝 노트도)", () => {
    expect(new AttachmentUse(["W/assets/책.pdf", "W/책.md"]).has("W/assets/책.pdf")).toBe(true);
    const u = new AttachmentUse(["W/책.pdf"]);
    expect(u.has("W/책.pdf")).toBe(false);
    u.addNotePath("W/책.md");
    expect(u.has("W/책.pdf")).toBe(true);
  });

  it("UTF-8 이 아닌 파일도 흔한 인코딩으로 풀어 본다", () => {
    const u = new AttachmentUse(["W/가.png", "W/x.png"]);
    u.addBytes(new Uint8Array([0xb0, 0xa1, 0x2e, 0x70, 0x6e, 0x67])); // EUC-KR 「가.png」
    u.addBytes(new Uint8Array([..."x.png"].flatMap((c) => [c.charCodeAt(0), 0]))); // BOM 없는 UTF-16LE
    expect([u.has("W/가.png"), u.has("W/x.png")]).toEqual([true, true]);
  });

  it("링크 해석이 첨부를 찾는 링크는 늘 쓰는 것이다", () => {
    const files = ["W/n.md", "W/d/n.md", "W/a/x y.png", "W/b/X y.png", "W/d/a/x y.png", "V/a(1).pdf", "x y.png", "W/d/한 글.csv"];
    const names = ["x y.png", "a/x y.png", "../a/x y.png", "./a/x y.png", "W/b/X y.png", "V/a(1).pdf", "a(1).pdf", "../../V/a(1).pdf", "한 글.csv", "/x y.png"];
    const shapes = [
      (n: string) => `[[${n}]]`,
      (n: string) => `![[${n}|3]]`,
      (n: string) => `[a](<${n}>)`,
      (n: string) => `![a](${encodeURI(n).replace(/\(/g, "%28").replace(/\)/g, "%29")} "t")`,
      (n: string) => `---\nsources: ["${n}"]\n---\n`,
      (n: string) => `\`\`\`keyring-widget\n{"widget":"a/b@1","state":{"file":"${n}"}}\n\`\`\``,
    ];
    let found = 0;
    for (const path of ["W/n.md", "W/d/n.md"])
      for (const n of names)
        for (const shape of shapes) {
          const content = shape(n);
          const u = new AttachmentUse(files);
          u.add(content, path);
          for (const f of files.filter((x) => !x.endsWith(".md"))) {
            if (linkingDocs([{ path, content }], f, files).length || attachmentsOf({ path, content }, files).includes(f)) {
              found++;
              expect(u.has(f), `${path}: ${content} → ${f}`).toBe(true);
            }
          }
        }
    expect(found).toBeGreaterThan(50);
  });

  it("닫히지 않은 괄호가 많은 줄도 바로 끝난다", () => {
    const start = performance.now();
    used("[[".repeat(200_000) + "%20\\".repeat(50_000));
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("정리 대상", () => {
  const now = 10 * UNUSED_MIN_AGE_MS;
  const ok = (path: string, mtime = 0, folder = "") =>
    isCleanupCandidate({ path, size: 1, mtime }, { folder, now, wiki: { isGenerated: () => false, topicOf: (p) => (p.startsWith("W/T/") ? "W/T" : null) } });
  it("노트·위키 원본·최근 것·시각을 모르는 것·범위 밖은 뺀다", () => {
    expect(ok("W/a.png")).toBe(true);
    expect(ok("W/a.md")).toBe(false);
    expect(ok("W/T/raw/assets/a.png")).toBe(false);
    expect(ok("W/T/wiki/a.png")).toBe(true);
    expect(ok("W/a.png", now - UNUSED_MIN_AGE_MS + 1)).toBe(false);
    expect(ok("W/a.png", now - UNUSED_MIN_AGE_MS)).toBe(true);
    expect(ok("W/a.png", now + 1000)).toBe(false);
    expect(ok("W/a.png", -1)).toBe(false);
    expect(ok("W/a.png", 0, "W")).toBe(true);
    expect(ok("W2/a.png", 0, "W")).toBe(false);
  });
});

describe("노트가 가리키는 첨부(attachmentsOf)", () => {
  const files = ["W/n.md", "W/a.png", "W/a(1).png", "W/sub/b c.pdf", "W/데이터.excalidraw.json", "W/cover.jpg", "V/a.png"];
  const refs = (content: string) => attachmentsOf({ path: "W/n.md", content }, files);
  it("링크·이미지·HTML·프런트매터·위젯을 실제로 풀고 노트는 뺀다", () => {
    expect(refs("---\ncover: cover.jpg\nsources: ['[[a.png]]']\n---\n[[n]]")).toEqual(["W/a.png", "W/cover.jpg"]);
    expect(refs("![[a.png\\|100]] [p](sub/b%20c.pdf#page=2)")).toEqual(["W/a.png", "W/sub/b c.pdf"]);
    expect(refs("![x][r]\n\n[r]: sub/b%20c.pdf")).toEqual(["W/sub/b c.pdf"]);
    expect(refs("<img src='../V/a.png'>")).toEqual(["V/a.png"]);
    expect(refs("![](a\\(1\\).png)")).toEqual(["W/a(1).png"]);
    expect(refs('![](a(1).png "제목")')).toEqual(["W/a(1).png"]);
    expect(refs('```keyring-widget\n{"widget":"a/b@1","state":{"file":"W/데이터.excalidraw.json"}}\n```')).toEqual(["W/데이터.excalidraw.json"]);
  });
  it("코드·주석 안의 링크, 이름만 스친 글, 바깥 주소는 넣지 않는다", () => {
    expect(refs("`![[a.png]]` %% ![[a.png]] %% a.png ![](https://x.test/a.png) ![](//x.test/a.png)\n```\n![[a.png]]\n```")).toEqual([]);
  });
});

describe("기기 볼트의 안 쓰는 첨부", () => {
  let store: MemoryStore;
  let v: LocalVault;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000);
    store = new MemoryStore();
  });
  afterEach(() => vi.useRealTimers());
  const open = async (files: Record<string, string>) => {
    for (const [p, c] of Object.entries(files)) store.touch(p, c);
    v = new LocalVault(store);
    await v.open();
  };
  const paths = async (folder?: string) => (await v.unusedAttachments({ folder })).items.map((i) => i.path);

  it("안 쓰는 것만, 큰 것부터, 되살릴 수 없음으로 나온다. 범위 밖 노트가 쓰는 것도 쓰는 것이다", async () => {
    await open({ "W/n.md": "![[a.png]]", "V/n.md": "![[W/b.png]]", "W/a.png": "1", "W/b.png": "1", "W/c.png": "1", "W/d.png": "22", "V/e.png": "1" });
    const r = await v.unusedAttachments({ folder: "W" });
    expect(r.items).toMatchObject([
      { path: "W/d.png", size: 2, restorable: false },
      { path: "W/c.png", size: 1, restorable: false },
    ]);
    expect(await paths()).toEqual(["W/d.png", "V/e.png", "W/c.png"]);
  });

  it("휴지통의 노트가 쓰는 것과 다른 첨부가 쓰는 것은 남기고, 옛 버전만 쓰는 것은 나온다", async () => {
    await open({ "W/n.md": "![[a.png]]", "W/m.md": "![[old.png]]", "W/a.png": "1", "W/old.png": "1", "W/in.png": "1", "W/p.html": "<img src=in.png>" });
    await v.remove("W/n.md", (await v.read("W/n.md")).hash);
    await v.write("W/m.md", "[[p.html]]", (await v.read("W/m.md")).hash);
    expect(await paths()).toEqual(["W/old.png"]);
  });

  it("앱이 떠 있는 동안 들어온 첨부는 수정 시각이 옛것이어도 24시간 동안 뺀다", async () => {
    await open({ "W/n.md": "" });
    store.touch("W/new.png", "1");
    expect(await paths()).toEqual([]);
    vi.setSystemTime(1_800_000_000_000 + UNUSED_MIN_AGE_MS);
    expect(await paths()).toEqual(["W/new.png"]);
  });

  it("읽지 못한 노트가 있으면 하나도 내지 않고, 지우기도 거절한다", async () => {
    await open({ "W/n.md": "", "W/a.png": "1" });
    const [item] = (await v.unusedAttachments()).items;
    const read = store.read.bind(store);
    store.touch("W/bad.md", "![[a.png]]");
    store.read = async (p) => (p === "W/bad.md" ? null : read(p));
    expect(await v.unusedAttachments()).toMatchObject({ items: [], unreadable: ["W/bad.md"] });
    await expect(v.deleteUnusedAttachments([item])).rejects.toMatchObject({ code: "unused_unreadable" });
    expect(store.files.has("W/a.png")).toBe(true);
  });

  it("지우기 직전에 다시 본다: 그사이 쓰이거나 바뀐 것은 남긴다", async () => {
    await open({ "W/n.md": "", "W/a.png": "1", "W/b.png": "1", "W/c.png": "1" });
    const { items } = await v.unusedAttachments();
    await v.write("W/n.md", "![[a.png]]", (await v.read("W/n.md")).hash);
    store.touch("W/b.png", "달라짐");
    // 바뀐 것을 알아챈 지 24시간이 지나 다시 정리 대상이 되어도, 화면이 본 그 파일이 아니다
    await v.unusedAttachments();
    vi.setSystemTime(Date.now() + UNUSED_MIN_AGE_MS);
    expect(await v.deleteUnusedAttachments(items)).toEqual({ deleted: ["W/c.png"], kept: ["W/a.png", "W/b.png"] });
    expect([...store.files.keys()].sort()).toEqual(["W/a.png", "W/b.png", "W/n.md"]);
  });
});

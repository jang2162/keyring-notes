import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AttachmentUse,
  isCleanupCandidate,
  isTextAttachment,
  linkingDocs,
  LocalVault,
  MemoryStore,
  setFrontmatterField,
  UNUSED_MIN_AGE_MS,
} from "../src/index.js";

const LOCKED = "---\nlocked: true\n---\n";
const IMG = "W/_첨부/그림 1.png";
const rest = async () => undefined;
/** 바이트를 size 개씩 잘라 흘린다(받는 쪽이 조각을 붙들고 있지 않은지 보려고 같은 버퍼를 다시 쓴다) */
function* pieces(data: Uint8Array, size: number) {
  const buf = new Uint8Array(size);
  for (let i = 0; i < data.length; i += size) {
    const part = data.subarray(i, i + size);
    buf.set(part);
    yield buf.subarray(0, part.length);
  }
}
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
    ["이름 있는 HTML 엔티티", "![](그림&ensp;1&period;png)"],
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

  it("이름에 퍼센트 꼴이 글자 그대로 들고 빈칸만 인코딩한 주소", () => {
    expect(used("![](가%2Fb%20c.png)", ["W/가%2Fb c.png"])).toHaveLength(1);
  });

  it("이스케이프한 글자와 엔티티가 든 이름", () => {
    expect(used("![](my\\_file\\(1\\).png)", ["W/my_file(1).png"])).toHaveLength(1);
    expect(used('<img src="R&amp;D.png">', ["W/R&D.png"])).toHaveLength(1);
    expect(used("![](_a/caf&eacute;.png) ![](a&mdash;b&lpar;1&rpar;.png)", ["W/_a/café.png", "W/a—b(1).png"])).toHaveLength(2);
    // markdown-it 처럼 닫는 `;` 이 없으면 엔티티가 아니다
    expect(used("![](old&times%20new.png)", ["W/old&times new.png"])).toHaveLength(1);
    // 풀 수 없는 바이트가 옆에 붙어 있어도 나머지는 푼다
    expect(used("![](%B0%20%EA%B7%B8%EB%A6%BC%201.png)", ["W/그림 1.png"])).toHaveLength(1);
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

  it("UTF-8 이 아닌 파일도 흔한 인코딩으로 풀어 본다", async () => {
    const u = new AttachmentUse(["W/가.png", "W/x.png"]);
    await u.addStream(() => [new Uint8Array([0xb0, 0xa1, 0x2e, 0x70, 0x6e, 0x67])], undefined, rest); // EUC-KR 「가.png」
    await u.addStream(() => [new Uint8Array([..."x.png"].flatMap((c) => [c.charCodeAt(0), 0]))], undefined, rest); // BOM 없는 UTF-16LE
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
            if (linkingDocs([{ path, content }], f, files).length) {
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

describe("YAML 을 풀어야 이름이 되는 꼴", () => {
  it.each([
    ["작은따옴표 두 개", "original: '[[Tom''s book.pdf]]'", "Tom's book.pdf"],
    ["줄 잇기", 'a: "long\\\n   name.pdf"', "longname.pdf"],
    ["공백 이스케이프", 'a: "a\\ b.pdf"', "a b.pdf"],
    ["줄바꿈 없는 공백", 'a: "a\\_b.pdf"', "a\u00a0b.pdf"],
    ["여덟 자리 유니코드", 'a: ["\\U0001F600.pdf"]', "😀.pdf"],
    ["푼 뒤의 퍼센트 인코딩", "a: '[x](Tom''s%20book.pdf)'", "Tom's book.pdf"],
    ["키", "'Tom''s book.pdf': 1", "Tom's book.pdf"],
    ["확장자 없는 링크", "a: '[[Tom''s book]]'", "Tom's book.pdf"],
  ])("%s", (_name, yaml, file) => {
    expect(used(`---\n${yaml}\n---\n본문`, [`W/${file}`])).toHaveLength(1);
    // YAML 첨부는 프런트매터가 없어도 푼다
    expect(used(yaml, [`W/${file}`], "W/x.yaml")).toHaveLength(1);
  });

  it("YAML 을 푼 값 안의 마크다운 이스케이프", () => {
    expect(used('---\na: "![](my\\\\_file.pdf)"\n---\n', ["W/my_file.pdf"])).toHaveLength(1);
  });

  it("앱의 속성 편집이 스스로 쓴 링크", () => {
    const note = setFrontmatterField("---\noriginal: '[[old.pdf]]'\n---\n", "original", "[[Tom's book.pdf]]");
    expect(note).toContain("Tom''s book.pdf");
    expect(used(note, ["W/Tom's book.pdf"])).toHaveLength(1);
  });

  it("YAML 이 깨진 노트도 원문으로 본다", () => {
    expect(used('---\na: ["b\\ c.pdf\n그림 1.png\n---\n', [IMG, "W/b c.pdf"])).toEqual([IMG, "W/b c.pdf"]);
  });
});

describe("조각으로 읽기", () => {
  /** 되풀이할 수 있는 난수 */
  const random = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const names = ["그림 1.png", "1.png", "café.png", "한글 이름 아주 긴 것.pdf", "😀 a.png", "R&D (2).pdf", "Tom's_b.csv", "ΐ.svg", "x.png", "보고서 x.png"];
  const files = names.flatMap((n) => [`W/a/${n}`, `W/나 폴더/${n}`]);
  const hex = (c: string) => [...new TextEncoder().encode(c)].map((b) => `%${b.toString(16).padStart(2, "0")}`).join("");
  const shapes: ((n: string) => string)[] = [
    (n) => n,
    (n) => n.normalize("NFD"),
    (n) => encodeURIComponent(n),
    (n) => [...n.normalize("NFD")].map(hex).join(""),
    (n) => [...n.normalize("NFD")].map((c) => `&#x${c.codePointAt(0)!.toString(16).padStart(6, "0")};`).join(""),
    (n) => [...n].map((c) => `\\U${c.codePointAt(0)!.toString(16).padStart(8, "0")}`).join(""),
    (n) => JSON.stringify(n).replace(/[^ -~]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`),
    (n) => n.replace(/ /g, `${" ".repeat(9000)}\n`),
    (n) => `[[${n.replace(/\.\w+$/, "")}|별칭]]`,
    (n) => `나 폴더/${n}`,
    (n) => `é${n}`,
    (n) => `&eacute;${n}`,
  ];
  const fillers = ["본문 ", "lorem ipsum ", "%", "\\", "&", "\n", "가나다", "&amp; ", "%EC%95", "'' ", "a1", ". "];
  const text = (next: () => number) => {
    const pick = <T>(a: T[]) => a[Math.floor(next() * a.length)];
    let out = "";
    for (let n = 0; n < 6; n++) {
      const until = out.length + next() * 9000;
      while (out.length < until) out += pick(fillers);
      out += pick(["", " ", "(", "/"]) + pick(shapes)(pick(names));
    }
    return out + pick(fillers).repeat(Math.floor(next() * 3000));
  };
  const result = (u: AttachmentUse) => files.filter((f) => u.has(f));

  it("어디서 잘라도 통째로 본 것과 같다", async () => {
    let found = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const next = random(seed * 7919);
      const s = text(next);
      const whole = new AttachmentUse(files);
      whole.add(s);
      const data = new TextEncoder().encode(s);
      const cut = new AttachmentUse(files);
      await cut.addStream(() => pieces(data, 1 + Math.floor(next() * (seed % 3 ? 5000 : 7))), undefined, rest);
      expect(result(cut), `seed ${seed}`).toEqual(result(whole));
      found += result(whole).length;
    }
    expect(found).toBeGreaterThan(150);
  }, 60_000);

  it("여러 바이트 글자가 조각 사이에서 나뉘어도 다른 인코딩을 푼다", async () => {
    // 풀기만 있는 표준 API 로 EUC-KR 표를 거꾸로 만든다
    const eucKr = new Map<string, number[]>();
    const decoder = new TextDecoder("euc-kr");
    for (let a = 0xb0; a <= 0xc8; a++) for (let b = 0xa1; b <= 0xfe; b++) eucKr.set(decoder.decode(new Uint8Array([a, b])), [a, b]);
    const encoders = [
      (s: string) => new Uint8Array([...s].flatMap((c) => eucKr.get(c) ?? [c.charCodeAt(0)])),
      (s: string) => new Uint8Array([...s].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])),
    ];
    for (let seed = 1; seed <= 24; seed++) {
      const next = random(seed * 104729);
      const fill = (n: number) => "한글 본문 abc, ".repeat(Math.floor(next() * n));
      const s = `${fill(900)}"한글 이름 아주 긴 것.pdf"${fill(900)}"그림 1.png"${fill(900)}`;
      const u = new AttachmentUse(files);
      await u.addStream(() => pieces(encoders[seed % 2](s), 1 + Math.floor(next() * 3000)), "W/d.csv", rest);
      expect(
        result(u).map((f) => f.slice(f.lastIndexOf("/") + 1)),
        `seed ${seed}`,
      ).toEqual(expect.arrayContaining(["한글 이름 아주 긴 것.pdf", "그림 1.png"]));
      expect(u.has("W/a/x.png")).toBe(false);
    }
  }, 60_000);

  it("조각의 첫머리가 더 긴 이름의 가운데여도 그 일부를 쓰는 것으로 치지 않는다", async () => {
    const data = new TextEncoder().encode("a1.png ".repeat(8000));
    for (const size of [997, 1009, 1013, 4099, 60_000]) {
      const u = new AttachmentUse(["W/1.png"]);
      await u.addStream(() => pieces(data, size), undefined, rest);
      expect(u.has("W/1.png"), `${size}`).toBe(false);
    }
  });

  it("프런트매터가 여러 조각에 걸쳐도 푼다", async () => {
    const u = new AttachmentUse(["W/Tom's book.pdf", "W/ab.pdf"]);
    const s = `\ufeff---\r\ntags: [${"a, ".repeat(3000)}b]\r\noriginal: '[[Tom''s book.pdf]]'\r\nx: "a\\\r\n  b.pdf"\r\n---\r\n본문`;
    await u.addStream(() => pieces(new TextEncoder().encode(s), 11), "W/n.md", rest);
    expect([u.has("W/Tom's book.pdf"), u.has("W/ab.pdf")]).toEqual([true, true]);
  });

  it("읽다가 실패하면 던진다", async () => {
    const broken = function* () {
      yield new TextEncoder().encode("글");
      throw new Error("EIO");
    };
    await expect(new AttachmentUse([IMG]).addStream(broken, "W/a.csv", rest)).rejects.toThrow("EIO");
  });
});

describe("정리 대상", () => {
  it("다른 파일을 가리키는 글 형식", () => {
    for (const p of ["a.excalidraw", "a.DRAWIO", "a.gltf", "a.m3u8", "a.mtl", "a.scss", "a.csv"]) expect(isTextAttachment(`W/${p}`), p).toBe(true);
    for (const p of ["a.png", "a.pdf", "csv", "a.zip"]) expect(isTextAttachment(`W/${p}`), p).toBe(false);
  });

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
    expect(await v.unusedAttachments()).toMatchObject({ items: [], unreadable: [{ path: "W/bad.md", reason: "failed" }] });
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

  it("잠긴 노드의 첨부는 목록에 나오지 않고, 풀면 나온다", async () => {
    await open({ "W/A.md": LOCKED, "W/A/a.png": "1", "w/a/속/b.png": "1", "W/z.png": "1" });
    expect(await paths()).toEqual(["W/z.png"]);
    await v.write("W/A.md", "", (await v.read("W/A.md")).hash);
    expect(await paths()).toEqual(["W/A/a.png", "W/z.png", "w/a/속/b.png"]);
  });

  it("찾은 뒤 잠긴 것만 남기고 나머지는 지운다", async () => {
    await open({ "W/A.md": "", "W/A/a.png": "1", "W/z.png": "1" });
    const { items } = await v.unusedAttachments();
    expect(items).toHaveLength(2);
    await v.write("W/A.md", LOCKED, (await v.read("W/A.md")).hash);
    expect(await v.deleteUnusedAttachments(items)).toEqual({ deleted: ["W/z.png"], kept: ["W/A/a.png"] });
    expect(store.files.has("W/A/a.png")).toBe(true);
  });

  it("지우는 도중에 다른 창이 잠가도 그 뒤의 것은 남긴다", async () => {
    await open({ "W/A.md": "", "W/A/a.png": "1", "W/b.png": "1", "W/z.png": "1" });
    const by = new Map((await v.unusedAttachments()).items.map((i) => [i.path, i]));
    const remove = store.remove.bind(store);
    store.remove = async (p) => {
      await remove(p);
      if (p === "W/b.png") store.touch("W/A.md", LOCKED);
    };
    const files = ["W/b.png", "W/A/a.png", "W/z.png"].map((p) => by.get(p)!);
    expect(await v.deleteUnusedAttachments(files)).toEqual({ deleted: ["W/b.png", "W/z.png"], kept: ["W/A/a.png"] });
    expect(store.files.has("W/A/a.png")).toBe(true);
  });
});

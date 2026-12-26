// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { api } from "./api";
import { readImage, safeFileName, vaultImage } from "./imageRef";

describe("readImage", () => {
  it("첨부의 주소에서 볼트 경로를 읽는다", () => {
    expect(readImage(api.rawUrl("책방/안내 #1.png"), "안내")).toMatchObject({ kind: "vault", path: "책방/안내 #1.png", name: "안내 #1.png", alt: "안내" });
    expect(readImage(vaultImage("a/b.svg").src)).toMatchObject({ kind: "vault", path: "a/b.svg" });
  });

  it("휴지통의 첨부는 따로 가른다", () => {
    expect(readImage(api.trashRawUrl("abc", "책방/사진.png"))).toMatchObject({ kind: "trash", path: "책방/사진.png" });
  });

  it("바깥 주소와 글로 박힌 이미지", () => {
    expect(readImage("https://example.com/a/%EA%BD%83.jpg?x=1")).toMatchObject({ kind: "remote", path: null, name: "꽃.jpg" });
    expect(readImage("data:image/png;base64,AAAA")).toMatchObject({ kind: "data", name: "image.png" });
  });

  it("같은 서버의 다른 길, 읽는 중인 그림, 이미지가 아닌 것은 받지 않는다", () => {
    for (const src of ["/api/v1/orgs/default/backups/1", "data:,", "data:text/html,<b>", "javascript:alert(1)", "file:///etc/passwd", "", null])
      expect(readImage(src), String(src)).toBeNull();
  });

  it("같은 길이라도 출처가 다르면 바깥 이미지다", () => {
    expect(readImage(`https://evil.example${api.rawUrl("a.png")}`)).toMatchObject({ kind: "remote", path: null });
  });
});

describe("safeFileName", () => {
  it.each([
    ["안내문.png", "안내문.png"],
    ["../../etc/passwd", "_.._etc_passwd"],
    ["C:\\a\\b.png", "C__a_b.png"],
    ["a\u0000\n\rb.png", "ab.png"],
    ["사진\u202Egnp.exe", "사진gnp.exe"],
    ["...", "image"],
    [".png", "png"],
    ["", "image"],
  ])("%j → %j", (from, to) => {
    expect(safeFileName(from)).toBe(to);
  });

  it("긴 이름은 확장자를 남기고 줄인다", () => {
    const out = safeFileName(`${"가".repeat(300)}.png`);
    expect(out.endsWith(".png")).toBe(true);
    expect(new TextEncoder().encode(out).length).toBeLessThan(255);
  });
});

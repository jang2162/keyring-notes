import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import appIcon from "../../assets/logo/app-icon.svg?raw";
import favicon from "../../assets/logo/favicon.svg?raw";
import html from "../index.html?raw";
import webFavicon from "../public/favicon.svg?raw";
import webIcon from "../public/icon.svg?raw";
import manifestText from "../public/manifest.webmanifest?raw";
import sw from "../public/sw.js?raw";
import { Login } from "./Login";
import { LogoMark } from "./Logo";

describe("LogoMark", () => {
  it("한 화면에 여럿 있어도 id 가 겹치지 않고, 저마다 자기 id 를 가리킨다", () => {
    const html = renderToStaticMarkup(
      <>
        <LogoMark size={28} />
        <LogoMark size={16} />
      </>,
    );
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect([...html.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]).sort()).toEqual([...ids].sort());
  });

  it("24px 부터 본래 마크, 그보다 작으면 작은 크기 전용 마크다", () => {
    expect(renderToStaticMarkup(<LogoMark size={24} />)).toContain("M30 39h19M30 47h12");
    expect(renderToStaticMarkup(<LogoMark size={23} />)).toContain("M30 42h18");
  });

  it("로그인 화면 제목은 장식 마크와 이름이고, 이름을 한 번만 읽는다", () => {
    const h1 = renderToStaticMarkup(<Login passwordSet onDone={() => undefined} />).match(/<h1>.*?<\/h1>/)![0];
    expect(h1).toMatch(/<svg class="logo-mark"[^>]*aria-hidden="true"/);
    expect(h1.match(/Keyring Notes/g)).toHaveLength(1);
  });
});

describe("아이콘 파일", () => {
  const files = Object.keys(import.meta.glob("../public/*")).map((f) => f.replace("../public", ""));
  const manifest = JSON.parse(manifestText) as { icons: { src: string; purpose: string }[] };
  const links = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]+)"/g)].map((m) => m[1]!);
  const used = [...links, ...manifest.icons.map((i) => i.src)];

  it("index.html 과 manifest 가 가리키는 아이콘이 모두 있고, 쓰지 않는 아이콘이 남아 있지 않다", () => {
    expect(links).toEqual(["/favicon.ico", "/favicon.svg", "/apple-touch-icon.png"]);
    expect(manifest.icons.some((i) => i.purpose === "maskable")).toBe(true);
    // favicon.ico 는 빌드가 brand/favicon 에서 낸다(test-screen/icons.test.ts)
    expect(["/favicon.ico", ...files.filter((f) => /\.(png|svg)$/.test(f))].sort()).toEqual([...used].sort());
  });

  it("서비스 워커가 그 아이콘을 모두 미리 받는다", () => {
    const list = JSON.parse(sw.match(/const STATIC = (\[[^\]]*\])/)![1]!.replace(/,\s*\]/, "]")) as string[];
    expect([...list].sort()).toEqual(["/manifest.webmanifest", ...used].sort());
  });

  it("웹의 SVG 는 로고 원본과 같다(pnpm --filter @keyring-notes/app icons)", () => {
    expect(webFavicon).toBe(favicon);
    expect(webIcon).toBe(appIcon);
  });
});

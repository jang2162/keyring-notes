// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appMode } from "./api";
import { ImageViewer } from "./DiagramViewer";
import { setLanguage } from "./i18n";
import { setImageOpener } from "./imageActions";
import { readImage, vaultImage, type ImageRef } from "./imageRef";
import { ImageLayer, imageMenu } from "./images";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const vault = vaultImage("책방/산책길.jpg");
const remote = readImage("https://img.example.com/flower.png")!;
const row = (label: string | null, off: boolean) => (off ? "-" : "") + label;

describe("크게 보기 창의 막대", () => {
  let el: HTMLElement;
  let root: Root;
  const secure = (on: boolean) => {
    vi.stubGlobal("isSecureContext", on);
    vi.stubGlobal("ClipboardItem", on ? class {} : undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: on ? { write: vi.fn(), writeText: vi.fn() } : undefined });
  };
  /** 막대의 버튼과 메뉴의 항목. 둘은 언제나 같다 */
  const shown = (image: ImageRef) => {
    act(() =>
      root.render(
        <>
          <ImageLayer embedText={(p) => `![[${p}]]`} copyText={() => undefined} canReveal={(p) => p === vault.path} reveal={() => undefined} />
          <ImageViewer images={[image]} menu={(i) => imageMenu(i)} onClose={() => undefined} />
        </>,
      ),
    );
    const buttons = [...document.querySelectorAll<HTMLElement>(".image-actions button")];
    const bar = buttons.map((b) => row(b.getAttribute("aria-label"), b.getAttribute("aria-disabled") === "true"));
    const menu = imageMenu(image).flatMap((it) => (it === "-" ? [] : [row(it.label, !!it.disabled)]));
    expect(bar).toEqual(menu);
    return { bar, why: buttons.map((b) => b.dataset.tipWhy) };
  };
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("no server")));
    secure(true);
    setLanguage("ko");
    el = document.body.appendChild(document.createElement("div"));
    root = createRoot(el);
  });
  afterEach(() => {
    act(() => root.unmount());
    el.remove();
    setImageOpener(null);
    vi.unstubAllGlobals();
  });

  it("첨부는 모두 켜지고, 서버의 화면에는 원본 열기가 있다", () => {
    expect(appMode.local).toBe(false);
    expect(shown(vault)).toEqual({ bar: ["이미지 복사", "마크다운 복사", "다운로드", "파일 목록에서 보기", "원본 열기"], why: Array(5).fill(undefined) });
  });

  it("데스크톱 앱에는 기본 앱으로 열기가 있고, SVG 에는 없다", () => {
    setImageOpener(async () => undefined);
    expect(shown(vault).bar).toContain("기본 앱으로 열기");
    const svg = shown(vaultImage("책방/책갈피.svg"));
    expect(svg.bar).toEqual(["이미지 복사", "마크다운 복사", "다운로드", "-파일 목록에서 보기"]);
    expect(svg.why.at(-1)).toBe("파일 목록에 없는 이미지입니다.");
  });

  it("바깥 이미지는 복사와 다운로드가 꺼지고 이유가 나온다", () => {
    const why = "다른 웹사이트의 이미지에는 쓸 수 없습니다.";
    expect(shown(remote)).toEqual({ bar: ["-이미지 복사", "이미지 주소 복사", "-다운로드"], why: [why, undefined, why] });
  });

  it("HTTPS 가 아니면 복사만 꺼지고 이유가 나온다", () => {
    secure(false);
    const { bar, why } = shown(vault);
    expect(bar.slice(0, 3)).toEqual(["-이미지 복사", "-마크다운 복사", "다운로드"]);
    expect(why.slice(0, 3)).toEqual([...Array(2).fill("HTTPS나 localhost로 연 화면에서만 복사할 수 있습니다."), undefined]);
  });
});

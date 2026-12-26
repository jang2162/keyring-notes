import { readFile } from "node:fs/promises";
import type { Browser, Page } from "playwright-core";
import type { PreviewServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ENGINES, openNote, openVault, serve, type Engine } from "./app.ts";

const NOTE = "책방/야외 모임.md";
const BODY = `# 야외 모임

![[산책길.jpg]]

가운데 줄

![[배치도.png]]

[![사진첩](_첨부/산책길.jpg)](https://example.com/album)

${"긴 글\n\n".repeat(30)}

![[책갈피.svg]]

![[하늘.webp]]

![바깥](https://img.example.com/flower.png)
`;
// 노트를 쓴 사람의 스크립트. 어디에서도 돌면 안 된다
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" onload="window.top.pwned = 1"><script>window.top.pwned = 1; localStorage.setItem("pwned", "1")</script><rect width="120" height="80" fill="#0a0"/></svg>`;

let url: string;
let server: PreviewServer;
let vault: Record<string, string | Uint8Array>;

beforeAll(async () => {
  ({ url, server } = await serve());
  // 형식마다 진짜 파일을 만든다
  const browser = await ENGINES.chromium.launch();
  const page = await browser.newPage();
  const draw = async (type: string, w: number, h: number) =>
    Buffer.from(
      await page.evaluate(
        ({ type, w, h }) => {
          const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
          const ctx = c.getContext("2d")!;
          ctx.fillStyle = "#c50";
          ctx.fillRect(0, 0, w, h);
          return c.toDataURL(type).split(",")[1]!;
        },
        { type, w, h },
      ),
      "base64",
    );
  vault = {
    "책방.md": "# 책방\n",
    [NOTE]: BODY,
    "책방/_첨부/산책길.jpg": await draw("image/jpeg", 640, 400),
    "책방/_첨부/배치도.png": await draw("image/png", 300, 200),
    "책방/_첨부/하늘.webp": await draw("image/webp", 200, 100),
    "책방/_첨부/책갈피.svg": SVG,
  };
  await browser.close();
});
afterAll(async () => {
  await server?.close();
});

// 메뉴의 틀도 역할이 dialog 다
const dialog = (page: Page) => page.locator(".diagram-viewer");
const facts = (page: Page) => page.locator(".image-facts");
const item = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });
/** 크게 보기, 이미지 복사 …. 꺼진 것에는 - 를 붙인다 */
const items = (page: Page) =>
  page.getByRole("menuitem").evaluateAll((all) => all.map((e) => (e.getAttribute("aria-disabled") === "true" ? "-" : "") + e.textContent));

describe.each(Object.keys(ENGINES) as Engine[])("이미지: %s", (engine) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await ENGINES[engine].launch();
  });
  afterAll(async () => {
    await browser?.close();
  });

  const open = async (mode: "편집" | "미리보기", phone = false) => {
    const page = await openVault(browser, url, vault, {
      viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      hasTouch: phone,
      ...(engine === "chromium" ? { permissions: ["clipboard-read", "clipboard-write"] } : {}),
    });
    await page.route("https://**", (r) => r.fulfill({ body: vault["책방/_첨부/배치도.png"] as Buffer, contentType: "image/png" }));
    await openNote(page, url, NOTE);
    if (!phone) await page.locator(`[role="radio"]:has([aria-label="${mode}"])`).first().click();
    const root = page.locator(mode === "편집" ? ".cm-editor" : ".preview-pane .markdown-body");
    const image = (name: string) => root.locator(`img[alt="${name}"]`).first();
    await image("산책길.jpg").waitFor();
    return { page, root, image };
  };

  it.concurrent("누르면 크게 보고, 앞뒤로 넘기고, 닫으면 포커스와 스크롤이 돌아온다", async ({ expect }) => {
    const { page, image } = await open("미리보기");
    const target = image("책갈피.svg");
    await target.scrollIntoViewIfNeeded();
    const scroll = () => page.locator(".pane:has(.preview-pane)").evaluateAll((all) => all.map((e) => e.scrollTop));
    const before = await scroll();
    await target.click();
    await dialog(page).waitFor();
    await expect.poll(() => facts(page).textContent()).toBe("120 × 80 · 216 B · 100%");
    expect(await page.locator(".image-nav").textContent()).toBe("4 / 6");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect.poll(() => facts(page).textContent()).toContain("300 × 200");
    await page.keyboard.press("+");
    await expect.poll(() => facts(page).textContent()).toContain("125%");
    // 확대한 동안의 화살표는 넘기지 않고 옮긴다
    await page.keyboard.press("ArrowLeft");
    expect(await page.locator(".image-nav").textContent()).toBe("2 / 6");
    await page.keyboard.press("Escape");
    await dialog(page).waitFor({ state: "detached" });
    expect(await scroll()).toEqual(before);
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("alt"))).toBe("책갈피.svg");
    expect(await page.evaluate(() => [(window as { pwned?: number }).pwned, localStorage.getItem("pwned")])).toEqual([undefined, null]);
    await page.context().close();
  });

  it.concurrent("크게 보는 동안 본문이 다시 그려져도 포커스가 같은 이미지로 돌아온다", async ({ expect }) => {
    const { page, image } = await open("미리보기");
    await image("배치도.png").click();
    await dialog(page).waitFor();
    await page.locator(".preview-pane .markdown-body").evaluate((body) => (body.innerHTML = String(body.innerHTML)));
    await page.keyboard.press("Escape");
    await dialog(page).waitFor({ state: "detached" });
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("alt"))).toBe("배치도.png");
    await page.context().close();
  });

  it.concurrent("링크가 걸린 이미지는 링크가 먼저이고, 메뉴로 크게 본다", async ({ expect }) => {
    const { page, image } = await open("미리보기");
    await page.evaluate(() => document.addEventListener("click", (e) => ((window as { went?: boolean }).went = !e.defaultPrevented), { once: true }));
    await page.evaluate(() => window.addEventListener("click", (e) => e.preventDefault(), { once: true }));
    await image("사진첩").click();
    expect(await dialog(page).count()).toBe(0);
    expect(await page.evaluate(() => (window as { went?: boolean }).went)).toBe(true);
    await image("사진첩").click({ button: "right" });
    await item(page, "크게 보기").click();
    await dialog(page).waitFor();
    await page.context().close();
  });

  it.concurrent("바깥 이미지는 복사와 다운로드가 꺼지고 주소만 복사한다", async ({ expect }) => {
    const { page, image } = await open("미리보기");
    await image("바깥").click({ button: "right" });
    await item(page, "크게 보기").waitFor();
    expect(await items(page)).toEqual(["크게 보기", "-이미지 복사", "이미지 주소 복사", "-다운로드"]);
    // WebKit 은 우클릭한 이미지를 골라 파랗게 칠한다
    expect(await page.evaluate(() => getSelection()!.rangeCount)).toBe(0);
    await page.context().close();
  });

  it.concurrent("편집 화면에서 누르면 원문이 나오고, 버튼과 우클릭은 커서를 옮기지 않는다", async ({ expect }) => {
    const { page, root, image } = await open("편집");
    const source = root.locator(".cm-line", { hasText: "![[산책길.jpg]]" });
    const target = image("산책길.jpg");
    await target.click({ button: "right" });
    await item(page, "크게 보기").waitFor();
    expect(await items(page)).toEqual(["크게 보기", "이미지 복사", "마크다운 복사", "다운로드", "파일 목록에서 보기"]);
    expect(await source.count()).toBe(0);
    await page.keyboard.press("Escape");
    await item(page, "크게 보기").waitFor({ state: "detached" });
    await target.hover();
    await page.getByRole("button", { name: "‘산책길.jpg’ 크게 보기" }).click();
    // 화면 밖이라 편집기가 그리지 않은 이미지까지 센다
    await expect.poll(() => page.locator(".image-nav").textContent()).toBe("1 / 6");
    await page.keyboard.press("Escape");
    await dialog(page).waitFor({ state: "detached" });
    expect(await source.count()).toBe(0);
    await target.click();
    await expect.poll(() => source.count()).toBe(1);
    expect(await dialog(page).count()).toBe(0);
    await page.context().close();
  });

  // 클립보드는 브라우저에 하나라 차례로 한다
  it.each([
    ["산책길.jpg", 640, 400],
    ["배치도.png", 300, 200],
    ["하늘.webp", 200, 100],
    // SVG 는 두 배로 그린다
    ["책갈피.svg", 240, 160],
  ])("%s 을 복사하면 PNG 가 붙는다", async (name, w, h) => {
    const { page, image } = await open("미리보기");
    // WebKit 은 이 컴퓨터의 클립보드에 쓸 수 있어 넘기는 것만 받는다. 누른 그 자리에서 불렀는지도 본다
    if (engine === "webkit")
      await page.evaluate(() => {
        navigator.clipboard.write = async (list) => {
          if (!navigator.userActivation.isActive) throw new Error("no gesture");
          Object.assign(window, { copied: await list[0]!.getType("image/png") });
        };
      });
    await image(name).click({ button: "right" });
    await item(page, "이미지 복사").click();
    await page.getByText("이미지를 복사했습니다.").first().waitFor();
    const got = await page.evaluate(async (webkit) => {
      const blob = webkit ? (window as unknown as { copied: Blob }).copied : await (await navigator.clipboard.read())[0]!.getType("image/png");
      const img = await createImageBitmap(blob);
      const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      return { type: blob.type, w: img.width, h: img.height, alpha: ctx.getImageData(5, 5, 1, 1).data[3] };
    }, engine === "webkit");
    expect(got).toEqual({ type: "image/png", w, h, alpha: 255 });
    await page.context().close();
  });

  it.concurrent("다운로드는 원본 그대로 받는다", async ({ expect }) => {
    const { page, image } = await open("미리보기");
    await image("산책길.jpg").click({ button: "right" });
    const [download] = await Promise.all([page.waitForEvent("download"), item(page, "다운로드").click()]);
    expect(download.suggestedFilename().normalize("NFC")).toBe("산책길.jpg");
    expect(await readFile(await download.path())).toEqual(vault["책방/_첨부/산책길.jpg"]);
    await page.context().close();
  });

  it.concurrent("「파일 목록에서 보기」 는 패널을 열고 그 줄에 선다. 키보드로도 메뉴가 열린다", async ({ expect }) => {
    const { page, image } = await open("미리보기");
    await image("배치도.png").focus();
    await page.keyboard.press("Shift+F10");
    await item(page, "파일 목록에서 보기").click();
    // 메뉴가 닫히는 순간의 포커스는 body 이고 body 의 글에는 모든 이름이 있다. 줄인지까지 본다
    await page.locator(".attachment-item:focus", { hasText: "배치도.png" }).waitFor();
    await page.keyboard.press("Shift+F10");
    await item(page, "크게 보기").waitFor();
    expect((await items(page)).slice(0, 4)).toEqual(["크게 보기", "이미지 복사", "마크다운 복사", "다운로드"]);
    await item(page, "크게 보기").click();
    await expect.poll(() => facts(page).textContent()).toContain("300 × 200");
    await page.context().close();
  });

  // 데스크톱 WebKit 에는 Touch 를 만들 길이 없다
  it.runIf(engine === "chromium")("휴대폰에서는 누르면 크게 보고 길게 누르면 메뉴가 열린다", async () => {
    const { page, image } = await open("미리보기", true);
    await image("산책길.jpg").tap();
    await expect.poll(() => facts(page).textContent()).toContain("640 × 400");
    await page.keyboard.press("Escape");
    await dialog(page).waitFor({ state: "detached" });
    const box = (await image("산책길.jpg").boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + 40, y: box.y + 40 }] });
    await item(page, "크게 보기").waitFor();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(300);
    expect(await items(page)).toContain("이미지 복사");
    expect(await dialog(page).count()).toBe(0);
    await page.context().close();
  });
});

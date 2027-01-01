import type { PreviewServer } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ENGINES, openNote, openVault, serve, type Engine } from "./app.ts";

let url: string;
let server: PreviewServer;
beforeAll(async () => void ({ url, server } = await serve()));
afterAll(() => server?.close());

it.each(Object.keys(ENGINES) as Engine[])("휴대폰에서 지난 버전을 고르면 서랍이 비키고, 비교와 복원의 단추가 화면 안에 있다 (%s)", async (engine) => {
  const browser = await ENGINES[engine].launch();
  try {
    const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
    const page = await openVault(browser, url, { "책방.md": "", "책방/가 메모.md": "처음 글\n" }, phone);
    await openNote(page, url, "책방/가 메모.md");
    await page.getByRole("radio", { name: "편집", exact: true }).tap();
    await page.locator(".cm-content").tap();
    await page.keyboard.type("고친 글");
    await page.keyboard.press("ControlOrMeta+s");
    await page.getByRole("button", { name: "개요, 백링크, 버전 기록" }).tap();
    await page.getByRole("radio", { name: "버전 기록" }).tap();
    await page.locator(".history-list li").first().tap();
    await page.getByRole("button", { name: "이 버전으로 복원" }).waitFor();
    expect(await page.locator(".right-panel").isVisible()).toBe(false);
    // 처음부터 현재와 견준 것이 보인다. 비교할 대상을 고르는 단추가 함께 있어도 화면 밖으로 밀리지 않는다
    await page.getByRole("radio", { name: "현재와 비교", checked: true }).waitFor();
    const box = (await page.getByRole("button", { name: "이 버전으로 복원" }).boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  } finally {
    await browser.close();
  }
});

it.each((Object.keys(ENGINES) as Engine[]).flatMap((e) => [390, 1100].map((width) => [e, width] as const)))(
  "긴 영어에서도 지난 버전의 단추가 제 칸 안에 있고 글이 잘리지 않는다 (%s, %d)",
  async (engine, width) => {
    const browser = await ENGINES[engine].launch();
    try {
      const phone = width < 800 ? { hasTouch: true, isMobile: true } : {};
      const page = await openVault(
        browser,
        url,
        { "책방.md": "", "책방/가 메모.md": "처음 글\n" },
        { viewport: { width, height: 800 }, locale: "en-US", ...phone },
      );
      await openNote(page, url, "책방/가 메모.md");
      if (width < 800) await page.getByRole("radio", { name: "Edit", exact: true }).tap();
      await page.locator(".cm-content").click();
      await page.keyboard.type("고친 글");
      await page.keyboard.press("ControlOrMeta+s");
      await page.getByRole("button", { name: "Note menu", exact: true }).first().click();
      await page.getByRole("menuitem", { name: "Version history" }).click();
      await page.locator(".history-list li").first().click();
      await page.getByRole("button", { name: "Restore this version" }).waitFor();
      const out = await page.locator(".banner-actions").evaluate((row) => {
        const right = row.closest(".split-pane")!.getBoundingClientRect().right;
        return [...row.querySelectorAll("button, [role=radiogroup]")]
          .filter((b) => b.getBoundingClientRect().right > right || b.scrollWidth > b.clientWidth + 1)
          .map((b) => b.textContent);
      });
      expect(out).toEqual([]);
    } finally {
      await browser.close();
    }
  },
);

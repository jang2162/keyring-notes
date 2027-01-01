import type { PreviewServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ENGINES, openNote, openVault, serve, type Engine } from "./app.ts";

let url: string;
let server: PreviewServer;
beforeAll(async () => void ({ url, server } = await serve()));
afterAll(() => server?.close());

describe.each(Object.keys(ENGINES) as Engine[])("휴대폰의 검색 (%s)", (engine) => {
  it.each(["reduce", "no-preference"] as const)("누르면 바로 칠 수 있다 (prefers-reduced-motion: %s)", async (reducedMotion) => {
    const browser = await ENGINES[engine].launch();
    try {
      const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion };
      const page = await openVault(browser, url, { "책방.md": "", "책방/가 메모.md": "보온병\n" }, phone);
      await openNote(page, url, "책방/가 메모.md");
      await page.locator(".bottom-bar").getByRole("button", { name: "검색", exact: true }).tap();
      await page.locator(".left-dock input").waitFor();
      await page.waitForTimeout(300);
      await page.keyboard.type("보온병");
      expect(await page.locator(".left-dock input").inputValue()).toBe("보온병");
    } finally {
      await browser.close();
    }
  });
});

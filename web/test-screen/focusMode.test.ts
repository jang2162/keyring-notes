import type { PreviewServer } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ENGINES, openNote, openVault, serve, type Engine } from "./app.ts";

let url: string;
let server: PreviewServer;
beforeAll(async () => void ({ url, server } = await serve()));
afterAll(() => server?.close());

it.each(Object.keys(ENGINES) as Engine[])("집중 모드는 글만 남기고 창의 폭을 모두 쓴다 (%s)", async (engine) => {
  const browser = await ENGINES[engine].launch();
  try {
    const page = await openVault(browser, url, { "책방.md": "", "책방/가 메모.md": "# 가\n" }, { viewport: { width: 1100, height: 700 } });
    await openNote(page, url, "책방/가 메모.md");
    await page.keyboard.press("ControlOrMeta+.");
    await page.locator(".focus-bar").waitFor();
    for (const hidden of [".left-dock", ".statusbar", ".tabbar", ".doc-head"]) expect(await page.locator(hidden).first().isVisible(), hidden).toBe(false);
    for (const full of [".focus-bar", ".center"]) expect(await page.locator(full).boundingBox(), full).toMatchObject({ x: 0, width: 1100 });
  } finally {
    await browser.close();
  }
});

import type { PreviewServer } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ENGINES, openNote, openVault, serve, type Engine } from "./app.ts";

let url: string;
let server: PreviewServer;
beforeAll(async () => void ({ url, server } = await serve()));
afterAll(() => server?.close());

it.each(Object.keys(ENGINES) as Engine[])("휴대폰에서 지난 버전을 고르면 서랍이 비켜 그 버전이 보인다 (%s)", async (engine) => {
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
    await page.getByRole("button", { name: "이 버전으로 복원" }).tap();
  } finally {
    await browser.close();
  }
});

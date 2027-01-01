import type { PreviewServer } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ENGINES, openNote, openVault, serve, type Engine } from "./app.ts";

let url: string;
let server: PreviewServer;
beforeAll(async () => void ({ url, server } = await serve()));
afterAll(() => server?.close());

it.each(Object.keys(ENGINES) as Engine[])("처음 쓰는 사람은 한 번 눌러 첫 노트의 제목을 친다 (%s)", async (engine) => {
  const browser = await ENGINES[engine].launch();
  try {
    const page = await openVault(browser, url, {});
    await page.goto(`${url}?local`);
    // 브라우저의 빈 볼트는 이 기기의 설정을 먼저 보인다
    await page.getByRole("dialog", { name: "설정" }).getByRole("button", { name: "닫기" }).click();
    await page.getByRole("button", { name: "만들고 첫 노트 쓰기" }).click();
    await page.locator(".inline-title:focus").waitFor();
    await page.keyboard.type("첫 생각");
    await page.keyboard.press("Enter");
    await page.getByRole("tab", { name: "첫 생각" }).waitFor();
  } finally {
    await browser.close();
  }
});

it.each(Object.keys(ENGINES) as Engine[])("왼쪽 메뉴의 홈으로 갔다가 최근 노트로 돌아온다. 탭은 그대로다 (%s)", async (engine) => {
  const browser = await ENGINES[engine].launch();
  try {
    const page = await openVault(browser, url, { "책방.md": "", "책방/가 메모.md": "글\n" });
    await openNote(page, url, "책방/가 메모.md");
    await page.getByRole("navigation", { name: "도구" }).getByRole("button", { name: "홈" }).click();
    expect(await page.getByRole("tab", { name: "가 메모" }).getAttribute("aria-selected")).not.toBe("true");
    await page
      .locator(".home")
      .getByRole("button", { name: /^가 메모/ })
      .click();
    await page.locator(".cm-content").waitFor();
  } finally {
    await browser.close();
  }
});

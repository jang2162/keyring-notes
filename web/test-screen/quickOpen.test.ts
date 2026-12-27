import type { Page } from "playwright-core";
import type { PreviewServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ENGINES, openNote, openVault, serve, type Engine } from "./app.ts";

let url: string;
let server: PreviewServer;
beforeAll(async () => void ({ url, server } = await serve()));
afterAll(() => server?.close());

const LONG = "아주 긴 이름의 상위 폴더와 그 아래의 긴 폴더";
const FILES = Object.fromEntries(["가 메모", "나 메모", "다 메모", "라 메모", `${LONG}/마 메모`].map((n) => [`책방/${n}.md`, `# ${n}\n`]));
const row = (page: Page) => page.locator(".palette [role=option]");
const viewed = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("keyring:viewed") ?? "{}") as Record<string, number>);

async function quickOpen(page: Page) {
  await page.keyboard.press("ControlOrMeta+o");
  await row(page).first().waitFor();
}
/** 창이 닫히고 그 노트가 보일 때까지 */
async function pick(page: Page, name: string, key = "Enter") {
  await quickOpen(page);
  await page.keyboard.type(name);
  await page.waitForFunction((n) => document.querySelector(".palette li.on")?.textContent?.includes(n), name);
  await page.keyboard.press(key);
  await page.locator(".palette").waitFor({ state: "detached" });
  await page.waitForFunction((n) => decodeURIComponent(location.hash).endsWith(`${n}.md`), name);
}

describe.each(Object.keys(ENGINES) as Engine[])("빠른 열기 (%s)", (engine) => {
  it("최근에 연 순서로 보이고, 열린 노트는 차례 대신 표시로 알린다", async () => {
    const browser = await ENGINES[engine].launch();
    try {
      const page = await openVault(browser, url, { "책방.md": "", ...FILES });
      await openNote(page, url, "책방/나 메모.md");
      await pick(page, "라 메모", "ControlOrMeta+Enter");
      await pick(page, "다 메모");
      await quickOpen(page);
      // 라는 다에게 탭을 내줬고 나는 아직 탭에 있다
      expect(await row(page).allTextContents()).toEqual(["다 메모책방 · 탭", "라 메모책방", "나 메모책방 · 탭", "가 메모책방", `마 메모책방/${LONG}`]);
      expect(await row(page).first().getAttribute("aria-selected")).toBe("true");
      await page.keyboard.type("탭");
      await page.locator(".palette li.meta").waitFor();
      await page.keyboard.press("Escape");
      // 명령 창에는 표시가 없다
      await page.keyboard.press("ControlOrMeta+p");
      await row(page).first().waitFor();
      expect(await page.locator(".palette-mark").count()).toBe(0);
    } finally {
      await browser.close();
    }
  });

  it("새로 고쳐 되살린 칸은 연 것으로 세지 않는다. 주소의 노트만 센다", async () => {
    const browser = await ENGINES[engine].launch();
    try {
      const page = await openVault(browser, url, { "책방.md": "", ...FILES }, { viewport: { width: 1400, height: 900 } });
      await openNote(page, url, "책방/가 메모.md");
      await page.keyboard.press("ControlOrMeta+\\");
      await page.locator(".cm-content").nth(1).waitFor();
      await pick(page, "나 메모");
      await pick(page, "다 메모", "ControlOrMeta+Enter");
      const before = await viewed(page);
      await page.reload();
      await page.locator(".cm-content").nth(1).waitFor();
      await page.waitForFunction((at) => JSON.parse(localStorage.getItem("keyring:viewed")!)["책방/다 메모.md"] > at, before["책방/다 메모.md"]!);
      const after = await viewed(page);
      expect({ ...after, "책방/다 메모.md": 0 }).toEqual({ ...before, "책방/다 메모.md": 0 });
      await quickOpen(page);
      expect((await row(page).allTextContents()).slice(0, 3)).toEqual(["다 메모책방 · 탭", "나 메모책방 · 탭", "가 메모책방 · 탭"]);
    } finally {
      await browser.close();
    }
  });

  it("좁은 화면에서도 이름과 표시가 잘리지 않고 폴더가 줄어든다", async () => {
    const browser = await ENGINES[engine].launch();
    try {
      const page = await openVault(browser, url, { "책방.md": "", ...FILES }, { viewport: { width: 360, height: 780 } });
      await openNote(page, url, `책방/${LONG}/마 메모.md`);
      await quickOpen(page);
      const fits = await row(page)
        .first()
        .evaluate((li) => {
          const cut = (sel: string) => {
            const el = li.querySelector(sel)!;
            return el.scrollWidth > el.clientWidth;
          };
          const mark = li.querySelector(".palette-mark")!.getBoundingClientRect();
          return { name: cut(".palette-label"), folder: cut(".palette-folder"), inside: mark.width > 0 && mark.right <= li.getBoundingClientRect().right };
        });
      expect(fits).toEqual({ name: false, folder: true, inside: true });
    } finally {
      await browser.close();
    }
  });
});

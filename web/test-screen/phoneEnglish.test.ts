import type { Page } from "playwright-core";
import type { PreviewServer } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ENGINES, openNote, openVault, serve, type Engine } from "./app.ts";

let url: string;
let server: PreviewServer;
beforeAll(async () => void ({ url, server } = await serve()));
afterAll(() => server?.close());

/** 부품은 넘친 단추를 숨긴다. 숨은 단추는 누를 수 없다 */
const clipped = (page: Page) =>
  page
    .getByRole("dialog")
    .last()
    .locator("[role=radiogroup]")
    .evaluateAll((groups) => groups.filter((g) => g.scrollWidth > g.clientWidth + 1).map((g) => g.textContent));

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: "en-US" };
const run = async (engine: Engine, test: (page: Page) => Promise<void>) => {
  const browser = await ENGINES[engine].launch();
  try {
    const page = await openVault(
      browser,
      url,
      { "Work.md": "", "Work/Note.md": "First line\n", "Work/Jobs.md": "", "Work/Jobs/A.md": "---\nstatus: todo\n---\n" },
      phone,
    );
    await openNote(page, url, "Work/Note.md");
    await page.getByRole("radio", { name: "Edit", exact: true }).tap();
    await test(page);
  } finally {
    await browser.close();
  }
};

it.each(Object.keys(ENGINES) as Engine[])("영어 휴대폰에서 할 일 목록을 골라 넣을 수 있다 (%s)", (engine) =>
  run(engine, async (page) => {
    await page.getByRole("button", { name: "Insert", exact: true }).tap();
    await page.getByRole("menuitem", { name: "Kanban board" }).tap();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("Folder with the notes").waitFor();
    expect(await clipped(page)).toEqual([]);
    await dialog.getByLabel("Type").selectOption("tasks");
    await dialog.getByRole("button", { name: "Insert", exact: true }).tap();
    await page.locator(".cm-lp-query .widget-empty").waitFor();
  }),
);

it.each(Object.keys(ENGINES) as Engine[])("영어 휴대폰에서 충돌의 세 가지를 모두 고를 수 있다 (%s)", (engine) =>
  run(engine, async (page) => {
    await page.locator(".cm-content").tap();
    await page.keyboard.press("End");
    // 앱이 읽은 뒤 다른 곳에서 같은 줄을 바꾼 것
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const open = indexedDB.open("keyring-local-vault");
          open.onsuccess = () => {
            const t = open.result.transaction("files", "readwrite");
            t.objectStore("files").put({ path: "Work/Note.md", data: new TextEncoder().encode("First line, changed elsewhere\n"), mtime: Date.now() + 5000 });
            t.oncomplete = () => (open.result.close(), resolve());
          };
        }),
    );
    await page.keyboard.type(", changed here");
    await page.keyboard.press("ControlOrMeta+s");
    await page.getByRole("button", { name: "Compare and choose" }).tap();
    await page.getByRole("dialog").getByRole("radio", { name: "Both" }).waitFor();
    expect(await clipped(page)).toEqual([]);
  }),
);

// 한글의 폭은 글꼴마다 달라, 단추 줄이 들어가는지도 기기마다 다르다
it("한국어 휴대폰에서도 종류를 모두 고를 수 있다. 단추 줄이 들어가면 단추로, 아니면 고르는 칸으로 (chromium)", async () => {
  const browser = await ENGINES.chromium.launch();
  try {
    const page = await openVault(browser, url, { "일.md": "", "일/메모.md": "첫 줄\n" }, { ...phone, locale: "ko-KR" });
    await openNote(page, url, "일/메모.md");
    await page.getByRole("radio", { name: "편집", exact: true }).tap();
    await page.getByRole("button", { name: "삽입", exact: true }).tap();
    await page.getByRole("menuitem", { name: "칸반 보드" }).tap();
    const dialog = page.getByRole("dialog");
    const button = dialog.getByRole("radio", { name: "할 일" });
    const field = dialog.getByLabel("종류").and(dialog.locator("select"));
    await button.or(field).waitFor();
    expect(await clipped(page)).toEqual([]);
    await ((await button.isVisible()) ? button.tap() : field.selectOption("tasks"));
    await dialog.getByRole("button", { name: "삽입", exact: true }).tap();
    await page.locator(".cm-lp-query .widget-empty").waitFor();
  } finally {
    await browser.close();
  }
});

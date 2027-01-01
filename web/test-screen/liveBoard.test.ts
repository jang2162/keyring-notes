import type { Page } from "playwright-core";
import type { PreviewServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ENGINES, openNote, openVault, serve, type Engine } from "./app.ts";

let url: string;
let server: PreviewServer;
beforeAll(async () => void ({ url, server } = await serve()));
afterAll(() => server?.close());

const BOARD = "```widget\ntype: kanban\nfrom: 책방/일\ngroup: 상태\nlanes: [할 일, 완료]\n```";
const NOTE = `첫 줄\n\n${BOARD}\n\n끝 줄\n`;
const card = (state: string, extra = "") => `---\n상태: ${state}\n${extra}---\n몸글\n`;
const FILES = {
  "책방.md": "",
  "책방/판.md": NOTE,
  "책방/일.md": "",
  "책방/일/가.md": card("할 일"),
  "책방/일/나.md": card("완료"),
  "책방/일/잠김.md": card("할 일", "locked: true\n"),
};

const run = async (
  engine: Engine,
  test: (page: Page) => Promise<void>,
  { files = FILES as Record<string, string>, path = "책방/판.md", autosave = true } = {},
) => {
  const browser = await ENGINES[engine].launch();
  try {
    const page = await openVault(browser, url, files);
    await page.evaluate((on) => localStorage.setItem("keyring:prefs-local", JSON.stringify({ autosave: on })), autosave);
    await openNote(page, url, path);
    await page.locator(".cm-lp-query .kanban-lane").first().waitFor();
    await test(page);
  } finally {
    await browser.close();
  }
};
/** 기기의 볼트에 저장된 글 */
const saved = (page: Page, path: string) =>
  page.evaluate(
    (p) =>
      new Promise<string>((resolve, reject) => {
        const req = indexedDB.open("keyring-local-vault");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const get = req.result.transaction("files").objectStore("files").get(p);
          get.onsuccess = () => (req.result.close(), resolve(get.result ? new TextDecoder().decode(get.result.data) : ""));
        };
      }),
    path,
  );
/** 저장할 때 앱이 적는 시각을 뺀 글 */
const body = (text: string) => text.replace(/^edited: .*\n/m, "").replace(/^---\n---\n/, "");
const note = async (page: Page) => {
  await page.keyboard.press("ControlOrMeta+s");
  await page.getByText("저장됨").first().waitFor();
  return body(await saved(page, "책방/판.md"));
};
const lane = (page: Page, name: string) => page.locator(`.cm-lp-query .kanban-lane[aria-label="상태: ${name}"]`);
const click = async (page: Page, line: string) => {
  await page.locator(".cm-line", { hasText: line }).click();
  await page.keyboard.press("End");
};

describe.each(Object.keys(ENGINES) as Engine[])("편집기 안의 보드 (%s)", (engine) => {
  it("보드 앞뒤로 커서가 지나가고, 지나가며 친 글이 제자리에 들어간다", () =>
    run(engine, async (page) => {
      await click(page, "첫 줄");
      await page.keyboard.type("!");
      // 아래로 내려가면 블록의 글을 지나 뒤의 글에 닿는다
      for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowDown");
      await page.keyboard.press("End");
      await page.locator(".cm-lp-query").waitFor();
      for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowUp");
      await page.keyboard.press("Home");
      await page.keyboard.type("?");
      expect(await note(page)).toBe(NOTE.replace("첫 줄", "?첫 줄!"));
    }));

  it("모두 골라 복사하면 보드는 글로 복사되고, 붙이면 보드가 하나 더 생긴다", () =>
    run(engine, async (page) => {
      await click(page, "첫 줄");
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.press("ControlOrMeta+c");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ControlOrMeta+ArrowDown");
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.press("ControlOrMeta+v");
      await page.waitForFunction(() => document.querySelectorAll(".cm-lp-query").length === 2);
      expect(await note(page)).toBe(NOTE + NOTE);
      await page.keyboard.press("ControlOrMeta+z");
      expect(await note(page)).toBe(NOTE);
    }));

  it("카드를 옮기면 그 카드의 노트만 바뀌고, 쓰던 글과 커서와 되돌리기가 그대로다", () =>
    run(engine, async (page) => {
      await click(page, "끝 줄");
      await page.keyboard.type(" 쓰던 글");
      await lane(page, "할 일").getByRole("combobox", { name: /가/ }).selectOption("완료");
      await lane(page, "완료").getByRole("link", { name: "가" }).waitFor();
      expect(await saved(page, "책방/일/가.md")).toContain("상태: 완료");
      await page.locator(".cm-content").focus();
      await page.keyboard.type(" 이어서");
      expect(await note(page)).toBe(NOTE.replace("끝 줄", "끝 줄 쓰던 글 이어서"));
      await page.keyboard.press("ControlOrMeta+z");
      await page.keyboard.press("ControlOrMeta+z");
      const back = await note(page);
      expect([NOTE, NOTE.replace("끝 줄", "끝 줄 쓰던 글")]).toContain(back);
      // 되돌리기는 이 노트의 것이다
      expect(await saved(page, "책방/일/가.md")).toContain("상태: 완료");
    }));

  it("잠긴 노트의 카드는 옮겨지지 않고 이유를 알린다", () =>
    run(engine, async (page) => {
      const before = await saved(page, "책방/일/잠김.md");
      await lane(page, "할 일")
        .getByRole("combobox", { name: /잠김/ })
        .selectOption("완료");
      await page.locator(".cm-lp-query .widget-error").waitFor();
      expect(await saved(page, "책방/일/잠김.md")).toBe(before);
      await lane(page, "할 일").getByRole("link", { name: "잠김" }).waitFor();
    }));

  it("저장하지 않은 글이 있는 노트의 카드를 옮기면 미리보기에서 옮길 때와 똑같이, 쓰던 글은 남고 저장할 때 합쳐진다", async () => {
    const own = `---\n상태: 할 일\n---\n첫 줄\n\n${BOARD}\n\n끝 줄\n`;
    const seen: unknown[] = [];
    for (const mode of ["편집", "미리보기"])
      await run(
        engine,
        async (page) => {
          await click(page, "끝 줄");
          await page.keyboard.type(" 쓰던 글");
          if (mode === "미리보기") await page.keyboard.press("ControlOrMeta+e");
          const board = page
            .locator(mode === "편집" ? ".cm-lp-query" : ".preview .widget, .markdown-body .widget")
            .filter({ visible: true })
            .first();
          await board.getByRole("combobox", { name: /판/ }).selectOption("완료");
          await page.getByText("위젯이 이 노트를 변경했습니다").first().waitFor();
          const disk = body(await saved(page, "책방/일/판.md"));
          await page.keyboard.press("ControlOrMeta+s");
          await page.waitForFunction(() => !document.querySelector(".save-state.dirty"));
          await page.waitForTimeout(500);
          seen.push({ disk, after: body(await saved(page, "책방/일/판.md")), dialogs: await page.getByRole("dialog").count() });
        },
        { files: { "책방.md": "", "책방/일.md": "", "책방/일/판.md": own }, path: "책방/일/판.md", autosave: false },
      );
    expect(seen[0]).toEqual(seen[1]);
    expect(seen[0]).toEqual({
      disk: own.replace("할 일\n---", "완료\n---"),
      after: own.replace("할 일\n---", "완료\n---").replace("끝 줄", "끝 줄 쓰던 글"),
      dialogs: 0,
    });
  });

  it("「원문」 을 누르면 글로 고치고, 밖으로 나오면 다시 그린다", () =>
    run(engine, async (page) => {
      await page.getByRole("button", { name: "원문", exact: true }).click();
      await page.locator(".cm-line", { hasText: "group: 상태" }).waitFor();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("limit: 1");
      await click(page, "끝 줄");
      await page.locator(".cm-lp-query .widget-more").waitFor();
      expect(await note(page)).toBe(NOTE.replace("type: kanban\n", "type: kanban\nlimit: 1\n"));
    }));

  it("골라서 고치면 고르지 않은 조건은 남고, 한 번에 되돌린다", () =>
    run(
      engine,
      async (page) => {
        await page.getByRole("button", { name: "수정", exact: true }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("radio", { name: "표", exact: true }).click();
        await dialog.getByRole("button", { name: "수정", exact: true }).click();
        await page.locator(".cm-lp-query .widget-table").waitFor();
        const next = await note(page);
        expect(next).toContain('type: table\nfrom: 책방/일\nwhere: "상태 != 보류"');
        expect(next).not.toContain("lanes");
        await page.keyboard.press("ControlOrMeta+z");
        expect(await note(page)).toContain(BOARD.replace("group:", 'where: "상태 != 보류"\ngroup:'));
      },
      { files: { ...FILES, "책방/판.md": NOTE.replace("group:", 'where: "상태 != 보류"\ngroup:') } },
    ));
});

it("보드 바로 위와 아래에서 한글을 조합해도 글자가 깨지지 않는다 (chromium)", () =>
  run("chromium", async (page) => {
    const ime = await page.context().newCDPSession(page);
    const compose = async (...steps: string[]) => {
      for (const text of steps) await ime.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
      await ime.send("Input.insertText", { text: steps.at(-1)! });
    };
    await click(page, "첫 줄");
    await page.keyboard.press("Enter");
    await compose("ㅎ", "하", "한");
    await compose("ㄱ", "그", "글");
    // 조합하는 사이 보드를 다시 읽는다
    await ime.send("Input.imeSetComposition", { text: "보", selectionStart: 1, selectionEnd: 1 });
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await page.waitForTimeout(300);
    await compose("보", "볼");
    await click(page, "끝 줄");
    await page.keyboard.press("Home");
    await compose("ㅇ", "아", "앞");
    expect(await note(page)).toBe(NOTE.replace("첫 줄\n", "첫 줄\n한글볼\n").replace("끝 줄", "앞끝 줄"));
  }));

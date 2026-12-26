import type { Browser, Locator, Page } from "playwright-core";
import type { PreviewServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ENGINES, openNote, openVault, serve, type Engine } from "./app.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC", "base64");
const NOTE = "책방/독서 모임.md";
const VAULT = {
  "책방.md": "# 책방\n",
  [NOTE]: "# 독서 모임\n\n## 준비\n\n- [ ] 안내문 붙이기\n\n자리는 [[행사 공간]]입니다.\n\n모임 모임\n",
  "책방/행사 공간.md": "# 행사 공간\n\n[[독서 모임]]\n",
  "책방/사진.md": "# 사진\n\n![[안내문.png]]\n",
  "책방/독서 모임/안내문.png": PNG,
  "책방/독서 모임/배치도.png": PNG,
};

const sides = ["top", "right", "bottom", "left"] as const;
/** 링이 요소의 테두리에서 이만큼 안팎에 있으면 그 면의 링으로 본다(CSS px) */
const NEAR = 5;

/**
 * 키보드로 포커스를 준 요소의 네 면에 링이 그려졌는지 그림으로 잰다. 계산된 스타일은 스크롤 상자에 잘린 것을 모른다.
 * 링의 색을 화면에 없는 색으로 바꾸고, 면마다 세 자리에서 그 색을 찾는다.
 */
async function ringSides(page: Page, target: Locator): Promise<{ seen: string[]; moved: boolean }> {
  await page.addStyleTag({
    content: ":root, :root * { --ui-focus: #f0f !important; transition: none !important; animation: none !important } .tooltip { display: none !important }",
  });
  await target.scrollIntoViewIfNeeded();
  await page.keyboard.press("Tab");
  await target.evaluate((el: HTMLElement) => el.blur());
  const size = (await target.boundingBox())!;
  await target.focus();
  const box = (await target.boundingBox())!;
  const view = page.viewportSize()!;
  const x = Math.max(0, Math.floor(box.x - NEAR));
  const y = Math.max(0, Math.floor(box.y - NEAR));
  const clip = {
    x,
    y,
    width: Math.min(view.width, Math.ceil(box.x + box.width + NEAR)) - x,
    height: Math.min(view.height, Math.ceil(box.y + box.height + NEAR)) - y,
  };
  const shot = (await page.screenshot({ clip })).toString("base64");
  // 그림은 빈 화면에서 푼다. 앱의 CSP 와 상관없게
  const reader = await page.context().newPage();
  const seen = await reader.evaluate(
    async ({ shot, box, clip, near }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${shot}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, img.width, img.height);
      const scale = img.width / clip.width;
      const hit = (px: number, py: number) => {
        const i = Math.round((px - clip.x) * scale);
        const j = Math.round((py - clip.y) * scale);
        if (i < 0 || j < 0 || i >= img.width || j >= img.height) return false;
        const o = (j * img.width + i) * 4;
        return data[o]! > 180 && data[o + 1]! < 110 && data[o + 2]! > 180;
      };
      const near1 = (at: (d: number) => boolean) => {
        for (let d = -near; d <= near; d += 1 / scale) if (at(d)) return true;
        return false;
      };
      const along = [0.25, 0.5, 0.75];
      const found = {
        top: along.every((q) => near1((d) => hit(box.x + box.width * q, box.y + d))),
        right: along.every((q) => near1((d) => hit(box.x + box.width + d, box.y + box.height * q))),
        bottom: along.every((q) => near1((d) => hit(box.x + box.width * q, box.y + box.height + d))),
        left: along.every((q) => near1((d) => hit(box.x + d, box.y + box.height * q))),
      };
      return Object.entries(found)
        .filter(([, ok]) => ok)
        .map(([side]) => side);
    },
    { shot, box, clip, near: NEAR },
  );
  await reader.close();
  return { seen, moved: size.width !== box.width || size.height !== box.height };
}

type Scene = { name: string; phone?: boolean; go: (page: Page) => Promise<Locator> };
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).first().click();
const scenes: Scene[] = [
  {
    name: "「파일」 패널의 줄",
    go: async (page) => (await press(page, "파일"), page.getByRole("button", { name: /안내문\.png/ }).first()),
  },
  {
    name: "검색 결과의 첫 줄",
    go: async (page) => {
      await press(page, "검색");
      await page.locator(".search-box input").fill("모임");
      return page.locator(".search-results a").first();
    },
  },
  { name: "탭", go: async (page) => page.locator(".tab-name").first() },
  {
    name: "크게 보기 창의 막대",
    go: async (page) => {
      await press(page, "파일");
      await page
        .getByRole("button", { name: /안내문\.png/ })
        .first()
        .click();
      return page.locator(".image-actions button").first();
    },
  },
  {
    name: "휴대폰의 크게 보기 창의 막대",
    phone: true,
    go: async (page) => {
      await page.goto(`${url}?local#/${encodeURIComponent("책방/사진.md")}`);
      await page.locator(".markdown-body img[data-image]").filter({ visible: true }).first().click();
      return page.locator(".image-actions button").last();
    },
  },
  { name: "휴대폰의 하단 바", phone: true, go: async (page) => page.locator(".bar-cell").first() },
  { name: "휴대폰의 미리보기 접기 단추", phone: true, go: async (page) => page.locator(".pv-fold").first() },
  { name: "휴대폰의 할 일 체크박스", phone: true, go: async (page) => page.locator("input.task").first() },
  { name: "본문의 링크", phone: true, go: async (page) => page.locator(".markdown-body a.wikilink").first() },
];

let url: string;
let server: PreviewServer;
beforeAll(async () => {
  ({ url, server } = await serve());
});
afterAll(async () => {
  await server?.close();
});

describe.each(Object.keys(ENGINES) as Engine[])("포커스 링: %s", (engine) => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await ENGINES[engine].launch();
  });
  afterAll(async () => {
    await browser?.close();
  });

  it.concurrent.each(scenes)("$name: 네 면이 모두 보이고 크기가 그대로다", async ({ phone, go }) => {
    const page = await openVault(
      browser,
      url,
      VAULT,
      phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : { viewport: { width: 1280, height: 800 } },
    );
    await openNote(page, url, NOTE);
    const target = await go(page);
    await target.waitFor();
    const { seen, moved } = await ringSides(page, target);
    expect(seen).toEqual([...sides]);
    expect(moved).toBe(false);
    await page.context().close();
  });
});

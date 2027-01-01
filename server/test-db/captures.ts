import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { saveWebCapture } from "capturebound/web";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import { expect, onTestFinished, test, vi } from "vitest";
import { makeSite, shareDb, type Site } from "./shareHelpers.js";

/**
 * 웹 화면과 공유 화면을 찍어 `temp/captures/` 에 둔다. 폴더 안의 경로가 Capturebound 의 화면 키다(docs/guides/captures.md).
 *
 * 코드가 같으면 그림도 같아야 한다. 조금이라도 다르면 고치지 않은 화면이 새 버전으로 올라간다. 그래서 시계를 세우고, 포트를 열지 않고 요청을
 * 앱에 바로 넘기고, 무작위인 공유 주소는 정해진 글로 바꿔 보인다. **자료는 모두 지어낸 것이다. 올린 캡처는 지울 수 없다.**
 */
const OUT = path.resolve(import.meta.dirname, "../../temp/captures");
const ORIGIN = "https://notes.example.com";
const NOW = Date.parse("2026-03-10T01:00:00Z");
const PROFILES: Record<string, BrowserContextOptions> = {
  "desktop-1440": { viewport: { width: 1440, height: 900 } },
  "mobile-390": { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true },
};

const TRIP = "모임/봄 소풍.md";
const NOTES: Record<string, string> = {
  [TRIP]: `토요일 아침 10시에 공원 정문에서 만납니다. 비가 오면 [[모임/봄 소풍/비 오는 날|실내 계획]]으로 바꿉니다.

## 할 일

- [x] 돗자리 빌리기
- [ ] 도시락 나누기
- [ ] 사진 담당 정하기

## 가져올 것

| 물건 | 맡은 사람 |
| --- | --- |
| 돗자리 | 하늘 |
| 보온병 | 바다 |

> [!tip] 가는 길
> 정류장에서 내려 강을 따라 5분 걸으면 됩니다.
`,
  "모임/봄 소풍/비 오는 날.md": "도서관 1층 모임방을 씁니다. 오후 3시까지 쓸 수 있습니다.\n",
  "모임/봄 소풍/지난 소풍.md": "작년에는 호수 쪽으로 갔습니다.\n",
  "모임/독서 모임.md": "이번 달 책은 아직 정하지 않았습니다.\n",
  "살림/장보기.md": "- [ ] 쌀\n- [ ] 달걀\n",
  "모임/맡은 일/장소 예약.md": "---\n상태: 할 일\n맡은 사람: 하늘\n---\n",
  "모임/맡은 일/간식 고르기.md": "---\n상태: 진행 중\n맡은 사람: 바다\n---\n",
  "모임/맡은 일/안내 글 쓰기.md": "---\n상태: 완료\n맡은 사람: 하늘\n---\n",
};
/** 에이전트가 쓴 것. 모두 사람의 검토를 기다린다 */
const PROPOSED: Record<string, string> = {
  "모임/독서 모임.md": "이번 달 책은 『바닷가의 정원』입니다.\n\n넷째 주 금요일 저녁 7시에 모입니다.\n",
  "모임/봄 소풍/준비물.md": "- [ ] 돗자리 둘\n- [ ] 보온병\n- [ ] 쓰레기봉투\n",
};
/** 무작위인 공유 주소 대신 보일 글. 길이가 같다 */
const SHOWN = "example-address-not-a-real-link0";

async function open(browser: Browser, s: Site, options: BrowserContextOptions, signedIn: boolean, tokens: string[]): Promise<Page> {
  const context = await browser.newContext({
    ...options,
    baseURL: ORIGIN,
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    reducedMotion: "reduce",
    serviceWorkers: "block",
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== ORIGIN) return route.abort();
    // 끝나지 않는 응답이다. 답하지 않고 두면 화면은 이어진 것으로 본다
    if (url.pathname === "/api/events") return;
    // 트리와 노트가 함께 오면 앱이 노트를 한 번 더 읽어 편집기를 새로 만들고, 그 편집기가 열린 창의 포커스를 가져간다. 노트를 먼저 보인다
    if (url.pathname.endsWith("/nodes/tree") && page.url().includes(encodeURIComponent(TRIP)))
      await noteText(page)
        .waitFor()
        .catch(() => undefined);
    const res = await s.org.app.request(request.url(), {
      method: request.method(),
      headers: { ...request.headers(), ...(signedIn ? { cookie: s.cookie } : {}) },
      body: request.postDataBuffer() as BodyInit | null,
    });
    const raw = Buffer.from(await res.arrayBuffer());
    const json = res.headers.get("content-type")?.includes("json");
    const body = json ? tokens.reduce((text, t) => text.replaceAll(t, SHOWN), raw.toString("utf8")) : raw;
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  // page.clock 을 쓰지 않는다. requestAnimationFrame 까지 바꿔, 휴대폰에서 창(React Aria 의 모달)이 보이지 않은 채 남는다
  await page.addInitScript((now) => {
    const Real = Date;
    globalThis.Date = class extends Real {
      constructor(...a: [] | [number]) {
        super(...((a.length > 0 ? a : [now]) as [number]));
      }
      static override now = () => now;
    } as DateConstructor;
  }, NOW);
  await page.addInitScript(() => {
    const seen = globalThis as { dialogFocus?: number };
    document.addEventListener(
      "focusin",
      (e) => {
        if ((e.target as Element).getAttribute("role") === "dialog") seen.dialogFocus = (seen.dialogFocus ?? 0) + 1;
      },
      true,
    );
  });
  return page;
}

const noteText = (page: Page) => page.locator(".cm-content, .markdown-body").filter({ hasText: "공원 정문" }).filter({ visible: true }).first();
async function openNote(page: Page) {
  const tree = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith("/nodes/tree"));
  await page.goto(`/#/${encodeURIComponent(TRIP)}`);
  await noteText(page).waitFor();
  await tree;
}
async function openShare(page: Page) {
  await openNote(page);
  await page.getByRole("button", { name: "노트 메뉴", exact: true }).first().click();
  // 휴대폰에서는 메뉴의 덮개가 누르는 자리를 가린다고 Playwright 가 본다
  await page.getByRole("menuitem", { name: "공유", exact: true }).press("Enter");
  await page.getByRole("dialog").getByText("공유되는 내용").waitFor();
  await shown(page);
}

/** 화면 키와 여는 길. **키는 한 번 올리면 바꾸지 않는다.** 보이는 이름은 capturebound.yaml 에 적는다 */
type Shot = [key: string, open: (page: Page) => Promise<void>];
const SIGNED_IN: Shot[] = [
  ["note", openNote],
  ["share", openShare],
  [
    "settings",
    async (page) => {
      await openNote(page);
      await page.keyboard.press("ControlOrMeta+,");
      await page.getByText("테마", { exact: true }).filter({ visible: true }).first().waitFor();
      await shown(page);
    },
  ],
];
const dialog = (page: Page) => page.getByRole("dialog").last();
/** 검토를 기다리는 제안과 에이전트가 있는 화면 */
const WITH_AGENT: Shot[] = [
  ["home", async (page) => (await page.goto("/"), await page.getByText("최근에 바뀐 노트").waitFor())],
  [
    "review",
    async (page) => {
      await page.goto("/");
      await page
        .getByRole("button", { name: /moim-bot/ })
        .first()
        .click();
      // 「승인」 은 1초 뒤에 켜진다
      await expect.poll(() => dialog(page).getByRole("button", { name: "승인", exact: true }).isEnabled(), { timeout: 10_000 }).toBe(true);
      await shown(page);
    },
  ],
  [
    "agent-new",
    async (page) => {
      await page.goto("/#/:settings/server-agents");
      await page.getByRole("button", { name: "새 에이전트", exact: true }).click();
      await dialog(page).getByRole("textbox").first().fill("helper");
      // 다른 에이전트가 이미 쓰는 폴더다. 승인이 꺼지고 까닭이 보인다
      await dialog(page).locator("select").first().selectOption("살림");
      // 넓은 화면은 단추로, 휴대폰은 고르는 칸으로 정한다
      const level = dialog(page).getByRole("radio", { name: "쓰기", exact: true });
      await ((await level.count()) > 0 ? level.click() : dialog(page).locator("select").nth(1).selectOption("write"));
      await dialog(page).getByText("moim-bot").waitFor();
      await still(page);
    },
  ],
  [
    "insert",
    async (page) => {
      await openNote(page);
      // 휴대폰은 읽기 화면으로 연다
      const insert = page.getByRole("button", { name: "삽입", exact: true });
      if (!(await insert.isVisible())) await page.keyboard.press("ControlOrMeta+e");
      await insert.click();
      await page.getByRole("menuitem", { name: "칸반 보드", exact: true }).press("Enter");
      await dialog(page).locator("select").first().selectOption("모임/맡은 일");
      await dialog(page).getByText("간식 고르기").waitFor();
      await still(page);
    },
  ],
];
const heading = (page: Page) => page.getByRole("heading", { level: 1 }).waitFor();
const PUBLIC = (link: string, locked: string): Shot[] => [
  ["login", async (page) => (await page.goto("/"), await page.locator("input[type=password]").waitFor())],
  ["public/note", async (page) => (await page.goto(link), await heading(page))],
  ["public/password", async (page) => (await page.goto(locked), await heading(page))],
  ["public/gone", async (page) => (await page.goto(`/s/${"A".repeat(32)}`), await heading(page))],
];

/**
 * 창이 보인다. `waitFor` 는 투명한 것도 보인다고 한다.
 *
 * React Aria 의 창은 뜨고 0.5초 뒤에 포커스를 놓았다 다시 잡는다. 그것까지 기다린다. 창이 뜨자마자 찍으면 휴대폰 크기에서 픽셀 하나의 색이 갈린다
 */
const shown = async (page: Page) => {
  await still(page);
  await page.waitForFunction(() => ((globalThis as { dialogFocus?: number }).dialogFocus ?? 0) >= 2);
};
/** 창 안의 것을 이미 고른 뒤에는 창이 포커스를 다시 잡지 않는다. 보이는지만 기다린다 */
const still = (page: Page) =>
  expect.poll(() => dialog(page).evaluate((d) => d.checkVisibility({ opacityProperty: true }) && d.getAnimations({ subtree: true }).length === 0)).toBe(true);

/** 글꼴과 그림이 다 오고 움직임이 멎은 뒤에 찍는다. 긴 화면은 창을 그 길이로 늘린다 */
async function snap(page: Page, key: string, profile: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, (image) => image.decode().catch(() => undefined)));
  });
  const { width, height } = page.viewportSize()!;
  const full = await page.evaluate(() => document.documentElement.scrollHeight);
  if (full > height) await page.setViewportSize({ width, height: full });
  // 늦게 자리를 잡는 것(트리의 열림, 편집기의 표)을 기다린다. 두 번 이어서 같으면 멎은 것이다
  let last: Buffer | null = null;
  await expect
    .poll(
      async () => {
        const next = await page.screenshot({ animations: "disabled", caret: "hide" });
        const same = last !== null && next.equals(last);
        last = next;
        return same;
      },
      { interval: 300, timeout: 10_000 },
    )
    .toBe(true);
  const file = path.join(OUT, `${key}~${profile}.png`);
  await mkdir(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file, animations: "disabled", caret: "hide" });
  await saveWebCapture(page, file);
}

test("captures", async () => {
  await rm(OUT, { recursive: true, force: true });
  process.env.GIT_AUTHOR_DATE = process.env.GIT_COMMITTER_DATE = new Date(NOW - 3600_000).toISOString();
  const db = await shareDb();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW - 3600_000 });
  onTestFinished(() => void vi.useRealTimers());
  const s = await makeSite(db.url, { notes: NOTES });
  onTestFinished(() => s.cleanup());
  // 주소를 정한 서버로 다시 연다. 공유 창이 그 주소를 보인다
  await s.stop();
  await s.start({ PUBLIC_URL: ORIGIN });
  vi.setSystemTime(NOW);
  // 바뀐 자리만 다시 그리면 그림이 오는 순서에 따라 가장자리의 색이 달라진다
  const browser = await chromium.launch({ args: ["--disable-partial-raster", "--num-raster-threads=1", "--disable-gpu"] });
  onTestFinished(() => browser.close());

  const take = (shots: Shot[], signedIn: boolean, tokens: string[]) =>
    Promise.all(
      Object.entries(PROFILES).map(async ([profile, options]) => {
        for (const [key, go] of shots) {
          const page = await open(browser, s, options, signedIn, tokens);
          await go(page);
          await snap(page, key, profile);
          await page.context().close();
        }
      }),
    );
  // 공유하기 전의 화면부터 찍는다
  await take(SIGNED_IN, true, []);
  const { token } = await s.ok("POST", "/agents", { name: "moim-bot" });
  await s.ok("PUT", "/agents/moim-bot/rules", { rules: { 모임: "write", 살림: "write" } });
  await s.ok("PUT", "/proposals/settings", { reviewPaths: ["모임"] });
  // 시각이 같으면 보이는 차례가 찍을 때마다 바뀐다
  for (const [i, [p, content]] of Object.entries(PROPOSED).entries()) {
    vi.setSystemTime(NOW - (40 - i * 20) * 60_000);
    await s.write(p, content, { authorization: `Bearer ${token}` });
  }
  vi.setSystemTime(NOW);
  expect((await s.ok("GET", "/proposals?status=pending")).data).toHaveLength(2);
  await take(WITH_AGENT, true, []);
  const link: string = (await s.share(TRIP, ["모임/봄 소풍/비 오는 날.md"], { days: 7 })).address;
  const locked: string = (await s.share("모임/독서 모임.md", [], { access: "password", password: "지어낸-비밀번호-1" })).address;
  await take(
    [["share@shared", openShare]],
    true,
    [link, locked].map((a) => a.split("/").pop()!),
  );
  await take(PUBLIC(link, locked), false, []);
});

import { existsSync } from "node:fs";
import path from "node:path";
import { chromium, webkit, type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import { preview, type PreviewServer } from "vite";

const root = path.resolve(import.meta.dirname, "..");

export const ENGINES = { chromium, webkit };
export type Engine = keyof typeof ENGINES;

/** 빌드한 화면을 빈 포트에 띄운다. 서버 없이 도는 로컬 모드(`?local`)로 연다 */
export async function serve(): Promise<{ url: string; server: PreviewServer }> {
  if (!existsSync(path.join(root, "dist/index.html"))) throw new Error("web/dist 가 없다. 먼저 `pnpm build` 를 돌린다");
  const server = await preview({ root, configFile: false, logLevel: "error", preview: { host: "127.0.0.1", port: 0 } });
  return { url: server.resolvedUrls!.local[0]!, server };
}

/** 볼트에 파일을 넣고 연 화면. 볼트는 이 컨텍스트에만 있다 */
export async function openVault(browser: Browser, url: string, files: Record<string, string | Uint8Array>, options: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser.newContext({ locale: "ko-KR", deviceScaleFactor: 2, serviceWorkers: "block", ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  // 앱이 뜨기 전에 넣는다. 같은 출처의 글 파일이라 앱이 돌지 않는다
  await page.goto(`${url}licenses.txt`);
  await page.evaluate(
    async (rows) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open("keyring-local-vault", 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore("files", { keyPath: "path" });
          req.result.createObjectStore("meta");
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise<void>((resolve, reject) => {
        const t = db.transaction("files", "readwrite");
        for (const [p, bytes] of rows) t.objectStore("files").put({ path: p, data: new Uint8Array(bytes), mtime: Date.now() });
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
      });
      db.close();
    },
    Object.entries(files).map(([p, v]) => [p, [...(typeof v === "string" ? new TextEncoder().encode(v) : v)]] as [string, number[]]),
  );
  return page;
}

export async function openNote(page: Page, url: string, note: string) {
  await page.goto(`${url}?local#/${encodeURIComponent(note)}`);
  await page.locator(".shell").waitFor();
  // 휴대폰은 읽기 화면으로 열고 편집기는 숨겨 둔다
  await page.locator(".cm-content, .markdown-body").filter({ visible: true }).first().waitFor();
}

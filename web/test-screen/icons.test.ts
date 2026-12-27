import { afterAll, beforeAll, expect, it } from "vitest";
import type { PreviewServer } from "vite";
import { serve } from "./app.ts";

let url: string;
let server: PreviewServer;
beforeAll(async () => ({ url, server } = await serve()));
afterAll(() => server.close());

// 없는 주소에도 화면(HTML)이 200 으로 답한다. 상태가 아니라 형식을 본다
it("빌드한 화면이 가리키는 아이콘이 모두 이미지로 온다", async () => {
  const html = await (await fetch(url)).text();
  const manifest = (await (await fetch(new URL("/manifest.webmanifest", url))).json()) as { icons: { src: string }[] };
  const icons = [...[...html.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]+)"/g)].map((m) => m[1]!), ...manifest.icons.map((i) => i.src)];
  expect(icons).toContain("/favicon.ico");
  for (const icon of icons) expect([icon, (await fetch(new URL(icon, url))).headers.get("content-type")]).toEqual([icon, expect.stringMatching(/^image\//)]);
});

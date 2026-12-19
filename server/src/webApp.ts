import { serveStatic } from "@hono/node-server/serve-static";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Env, Hono } from "hono";
import { llmsTxt, prefersText, withLlmsPointer } from "./llmsTxt.js";

/**
 * 웹 화면 빌드(web/dist)를 단다: 있는 파일은 그대로, 나머지 GET 은 index.html(화면 안 경로).
 * /api·/assets·/widget-frame 의 없는 경로는 404 다 — /assets 에 index.html 을 주면 서비스 워커(web/public/sw.js)가 그 HTML 을
 * 조각 주소로 캐시하고, 화면은 조각 대신 HTML 을 받아 깨진다. dist 가 없으면(개발 서버) 아무것도 달지 않고 false.
 * 루트(/)는 /llms.txt 를 가리킨다: Link 헤더, HTML 안의 표시, 글을 먼저 원하는 Accept 에는 llms.txt 본문.
 * publicUrl 은 KEYRING_PUBLIC_URL(끝 슬래시 없음)이다.
 * index.ts 가 createApp 뒤에 부른다 — /llms.txt 처럼 앞에 단 경로는 가로채지 않는다
 */
export function mountWebApp<E extends Env>(app: Hono<E>, webDist: string, publicUrl?: string): boolean {
  if (!existsSync(path.join(webDist, "index.html"))) return false;
  const root = path.relative(process.cwd(), webDist);
  const indexHtml = withLlmsPointer(readFileSync(path.join(webDist, "index.html"), "utf8"));
  // serveStatic 보다 먼저 단다 — 뒤에 달면 정적 index.html 이 루트를 가져간다
  app.get("/", (c) => {
    c.header("vary", "Accept");
    c.header("link", '</llms.txt>; rel="alternate"; type="text/markdown"');
    if (prefersText(c.req.header("accept"))) return c.body(llmsTxt(publicUrl), 200, { "content-type": "text/plain; charset=utf-8" });
    return c.html(indexHtml);
  });
  app.use("/*", serveStatic({ root }));
  // /widget-frame(위젯 iframe 묶음)도 같은 까닭으로 404
  const noFallback = ["/api/", "/assets/", "/widget-frame/"];
  app.get("*", (c) => (noFallback.some((p) => c.req.path.startsWith(p)) ? c.notFound() : c.html(indexHtml)));
  return true;
}

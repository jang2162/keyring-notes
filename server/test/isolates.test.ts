import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { BackupService } from "../src/backup.js";
import { ConfigStore } from "../src/config.js";
import { ReviewQueue } from "../src/review.js";
import { openVault, tempDir } from "./helpers.js";

/** 방향 격리 문자. 화면(DOM)·응답·파일에 넣으면 복사하거나 에이전트가 옮겨 적을 때 보이지 않는 채 볼트에 남는다 */
const ISOLATES = /[\u2066-\u2069]/;

describe("방향 격리 문자", () => {
  it("만드는 코드는 캔버스에 그리는 Graph.tsx 하나다(화면은 web 의 LinkText 로 낸다)", () => {
    const root = fileURLToPath(new URL("../..", import.meta.url));
    const files = ["packages/core/src", "server/src", "web/src"].flatMap((dir) =>
      readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
        .filter((f) => /\.(?:tsx?|css|json|html)$/.test(f) && !/\.test\.tsx?$/.test(f))
        .map((f) => path.posix.join(dir, f.replaceAll("\\", "/"))),
    );
    expect(files.length).toBeGreaterThan(200);
    // 글자 그대로, 이스케이프(\\u2066 · \\u{2066} · \\2066), 문자 참조, 숫자로 적은 것
    const made = /[\u2066-\u2069]|(?:\\u?\{?|&#x|0x)206[6-9]|&(?:lri|rli|fsi|pdi);|\b829[4-7]\b/i;
    const found = files.filter((f) => made.test(readFileSync(path.join(root, f), "utf8")));
    // linkEdits.ts 는 이름에 든 것을 가려내 거부하려고 적는다
    expect(found.sort()).toEqual(["packages/core/src/linkEdits.ts", "web/src/Graph.tsx"]);
  });

  it("에이전트와 화면이 받는 query 의 응답에 없다. 요약의 링크 자리는 따로 온다", async () => {
    const t = await tempDir("keyring-isolates-");
    const opened = await openVault(path.join(t.dir, "vault"));
    const config = new ConfigStore(path.join(t.dir, "config.json"));
    const token = config.issueToken("bot");
    config.setRules("bot", { 업무: "write" });
    const app = createApp({
      ...opened,
      config,
      review: new ReviewQueue(opened.vault, config),
      admin: { backups: new BackupService(opened.vault, config, path.join(t.dir, "backups"), () => opened.wiki.resync()) },
    });
    const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const client = new Client({ name: "t", version: "1" });
    try {
      const write = await app.request("/api/file", {
        method: "PUT",
        headers,
        body: JSON.stringify({ path: "업무/글.md", content: '---\nsources: ["[[업무/שלום]]"]\n---\n앞 [[업무/שלום]] 100 200 뒤\n', baseHash: null }),
      });
      expect(write.status).toBe(200);
      const url = new URL("http://localhost/mcp");
      await client.connect(
        new StreamableHTTPClientTransport(url, { requestInit: { headers }, fetch: (u, init) => Promise.resolve(app.request(String(u), init)) }),
      );
      for (const type of ["cards", "kanban", "table", "query"]) {
        const source = `type: ${type}\nfrom: 업무\nshow: [title, sources]`;
        const rest = await (await app.request("/api/widget", { method: "POST", headers, body: JSON.stringify({ source }) })).text();
        const mcp = JSON.stringify(await client.callTool({ name: "query", arguments: { spec: source } }));
        for (const out of [rest, mcp]) {
          expect(out, type).toContain("업무/שלום");
          expect(out, type).not.toMatch(ISOLATES);
          expect(out).not.toMatch(/\\u206[6-9]/i);
        }
        if (type === "cards") expect(JSON.parse(rest)).toMatchObject({ rows: [{ summary: "앞 업무/שלום 100 200 뒤", summaryLinks: [[2, 9]] }] });
      }
    } finally {
      await client.close();
      opened.index.close();
      await t.cleanup();
    }
  });
});

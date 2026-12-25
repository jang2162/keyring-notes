import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { BackupService } from "../src/backup.js";
import { ConfigStore } from "../src/config.js";
import { openVault, tempDir } from "./helpers.js";

const running = vi.hoisted(() => ({ version: "" }));
vi.mock("../src/version.js", () => ({
  get APP_VERSION() {
    return running.version;
  },
}));
afterEach(() => vi.unstubAllGlobals());

it("관리 화면의 「업데이트 있음」 은 semver 순서로 정하고, 읽지 못하는 태그에는 띄우지 않는다", async () => {
  const t = await tempDir("keyring-update-");
  const { vault, index, wiki } = await openVault(path.join(t.dir, "vault"));
  try {
    const config = new ConfigStore(path.join(t.dir, "keyring.json"));
    config.setPassword("correct horse");
    const backups = new BackupService(vault, config, path.join(t.dir, "backups"), () => wiki.resync());
    const app = createApp({ vault, index, config, wiki, ingestor: undefined as never, admin: { backups, updateUrl: "https://updates.example.com" } });
    const login = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "correct horse" }),
    });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const offered = async (current: string, tag_name: string) => {
      running.version = current;
      vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ tag_name })));
      const u = await (await app.request("/api/admin/update?force=1", { headers: { cookie } })).json();
      expect(u).toMatchObject({ current, latest: tag_name.replace(/^v/, ""), checked: true });
      return u.updateAvailable;
    };
    for (const [current, tag, want] of [
      ["0.15.1", "v0.15.1", false],
      ["0.15.1", "v0.15.0", false],
      ["0.15.1", "v0.15.2", true],
      ["0.9.0", "v0.10.0", true],
      ["0.15.1", "0.16.0", true],
      ["0.16.0-preview.1", "v0.15.1", false],
      ["0.16.0-preview.1", "v0.16.0", true],
      ["0.16.0", "v0.16.0-preview.1", false],
      ["0.16.0-preview.9", "v0.16.0-preview.10", true],
      ["0.16.0-preview.10", "v0.16.0-preview.9", false],
      ["0.15.1", "nightly-2026", false],
      ["0.15.1", "v99", false],
    ] as const)
      expect.soft(await offered(current, tag), `${current} → ${tag}`).toBe(want);
  } finally {
    index.close();
    await t.cleanup();
  }
});

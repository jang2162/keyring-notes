import { defineConfig } from "vitest/config";
import base from "./vitest.config.ts";

// PostgreSQL 이 필요한 시험. Docker 가 있어야 하므로 `pnpm test` 와 나눈다(docs/guides/development.md 「검사」).
// mergeConfig 는 include 를 합쳐 모든 시험을 돌리므로 쓰지 않는다
export default defineConfig({
  ...base,
  test: { ...base.test, include: ["test-db/**/*.test.ts"], globalSetup: ["test-db/globalSetup.ts"], testTimeout: 60_000, hookTimeout: 120_000 },
});

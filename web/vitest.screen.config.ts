import { defineConfig } from "vitest/config";

// 빌드한 화면(web/dist)을 진짜 브라우저로 여는 시험. 브라우저가 있어야 해서 `pnpm test` 와 나눈다
export default defineConfig({
  test: { include: ["test-screen/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 60_000 },
});

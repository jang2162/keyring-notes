import { defineConfig } from "vitest/config";

// 빌드한 화면(web/dist)을 진짜 브라우저로 여는 시험. 브라우저가 있어야 해서 `pnpm test` 와 나눈다.
// CI 의 WebKit 은 여럿을 함께 그리면 한 화면에 10초가 넘게 걸린다. 한 번에 셋만 연다
export default defineConfig({
  test: { include: ["test-screen/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 60_000, fileParallelism: false, maxConcurrency: 3 },
});

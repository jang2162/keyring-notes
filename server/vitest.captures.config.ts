import { defineConfig } from "vitest/config";
import base from "./vitest.config.ts";

/** Capturebound 에 올릴 화면을 찍는다. 시험이 아니다. 루트의 `pnpm captures` 가 화면을 빌드한 뒤 돌린다 */
export default defineConfig({
  ...base,
  test: { ...base.test, include: ["test-db/captures.ts"], globalSetup: ["test-db/globalSetup.ts"], testTimeout: 120_000, hookTimeout: 120_000 },
});

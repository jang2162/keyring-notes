// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { setLanguage } from "./i18n";
import { LintPanel } from "./Lint";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  api: { lint: async () => ({ checkedAt: "2026-01-01T00:00:00Z", folder: null, issues: [{ kind: "orphan", path: "위키/물.md" }] }) },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("점검 결과가 먼저고, 사용하지 않는 첨부는 그 아래다", async () => {
  setLanguage("ko");
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(<LintPanel folders={[]} unsaved={() => []} onClose={() => undefined} onOpen={() => undefined} onChanged={() => undefined} />),
  );
  const text = document.querySelector('[role="dialog"]')!.textContent!;
  expect(text.indexOf("연결되지 않은 위키 페이지")).toBeGreaterThan(-1);
  expect(text.indexOf("연결되지 않은 위키 페이지")).toBeLessThan(text.indexOf("사용하지 않는 첨부"));
  await act(async () => root.unmount());
});

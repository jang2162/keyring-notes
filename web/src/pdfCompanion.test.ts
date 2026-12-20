import { expect, it, vi } from "vitest";
import { editCompanion } from "./pdfCompanion";

const write = vi.hoisted(() => vi.fn(async () => ({ hash: "h1" })));
vi.mock("./api", () => ({ api: { write } }));

const target = (over: object) => ({
  pdf: "W/a.pdf",
  companion: { path: "W/a.pdf.md", content: null, hash: null },
  openDraft: null,
  onEditOpenDoc: vi.fn(),
  onWritten: vi.fn(),
  ...over,
});

it("PDF 가 그사이 옮겨졌거나 지워졌으면 짝 노트를 옛 자리에 만들지 않는다", async () => {
  await expect(editCompanion(target({ gone: true }), (c) => `${c}메모`)).rejects.toThrow();
  expect(write).not.toHaveBeenCalled();
  await editCompanion(target({ gone: false }), (c) => `${c}메모`);
  expect(write).toHaveBeenCalledExactlyOnceWith("W/a.pdf.md", expect.stringMatching(/\[\[W\/a\.pdf\]\][\s\S]*메모$/), null);
});

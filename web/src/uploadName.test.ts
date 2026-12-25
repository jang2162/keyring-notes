import { vaultText } from "@keyring-notes/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadStem } from "./uploadName";

const text = vaultText("ko");
afterEach(() => vi.unstubAllEnvs());

describe("uploadStem", () => {
  it("붙여넣은 이미지의 시각은 사람이 있는 시간대다", () => {
    vi.stubEnv("TZ", "Asia/Seoul");
    expect(uploadStem("image.png", text, new Date("2026-12-25T15:59:08Z"))).toBe("붙여넣은 이미지 20261226-005908");
    expect(uploadStem("", text, new Date("2026-12-25T15:59:08Z"))).toBe("붙여넣은 이미지 20261226-005908");
  });
  it("이름이 있으면 그 이름에서 경로와 링크에 못 쓰는 글자만 뺀다", () => {
    expect(uploadStem("보고서 [1].pdf", text)).toBe("보고서  1");
    expect(uploadStem("#.png", text)).toBe("첨부");
  });
});

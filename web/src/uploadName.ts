import { localStamp, type VaultText } from "@keyring-notes/core";

/** 올리는 첨부의 이름(확장자 앞). 클립보드의 이미지는 이름이 image.png 라 시각을 적는다 */
export function uploadStem(name: string, text: Pick<VaultText, "pastedImage" | "attachmentName">, at = new Date()): string {
  if (!name || /^image\.\w+$/i.test(name)) return `${text.pastedImage} ${localStamp(at)}`;
  return (
    name
      .replace(/\.[A-Za-z0-9]+$/, "")
      .replace(/[\\/:*?"<>|#^[\]]/g, " ")
      .trim() || text.attachmentName
  );
}

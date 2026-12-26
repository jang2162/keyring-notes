import { Button, Text } from "@develma/ui";
import { ExternalLink } from "lucide-react";
import { api } from "./api";
import { ImageViewer } from "./DiagramViewer";
import { Glyph } from "./Glyph";
import { IMAGE_RE, vaultImage } from "./imageRef";
import { imageMenu } from "./images";
import { Modal } from "./Modal";
import { t } from "./i18n";

/** 첨부 보기: 이미지는 확대 창에서, 그 밖은 원본 열기 */
export function FileViewer({ path, onClose }: { path: string; onClose: () => void }) {
  if (IMAGE_RE.test(path)) return <ImageViewer images={[vaultImage(path)]} menu={(image) => imageMenu(image, { leave: onClose })} onClose={onClose} />;
  const name = path.split("/").pop()!;
  return (
    <Modal
      title={name}
      size="md"
      onClose={onClose}
      footer={
        <Button color="neutral" href={api.rawUrl(path)} target="_blank" rel="noreferrer" startIcon={<Glyph of={ExternalLink} />}>
          {t("file.openOriginal")}
        </Button>
      }
    >
      <Text as="p" color="muted">
        {path}
      </Text>
      <Text as="p">{t("file.noPreview")}</Text>
    </Modal>
  );
}

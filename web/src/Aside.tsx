import { Button, Text } from "@develma/ui";
import { ExternalLink } from "lucide-react";
import { api } from "./api";
import { Glyph } from "./Glyph";
import { Modal } from "./Modal";
import { t } from "./i18n";

/** 첨부 보기: 이미지는 앱 안에서, 그 밖은 원본 열기 */
export function FileViewer({ path, onClose }: { path: string; onClose: () => void }) {
  const image = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(path);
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
      {image ? <img className="file-viewer-img" src={api.rawUrl(path)} alt={name} /> : <Text as="p">{t("file.noPreview")}</Text>}
    </Modal>
  );
}

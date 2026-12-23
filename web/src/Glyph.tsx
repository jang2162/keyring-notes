import { Icon } from "@develma/ui";
import type { LucideIcon } from "lucide-react";

/** @develma/ui 부품 안에 두는 아이콘. 크기는 그 부품이 정한다(단추·메뉴·목록) */
export function Glyph({ of: Of }: { of: LucideIcon }) {
  return (
    <Icon size="control">
      <Of strokeWidth={1.75} />
    </Icon>
  );
}

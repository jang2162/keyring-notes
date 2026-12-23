import { Glyph } from "./Glyph";
import { Button, IconButton, List, ListItem, Text } from "@develma/ui";
import type { ReactNode } from "react";
import { FilePlus, X } from "lucide-react";
import { DocIcon } from "./IconPicker";
import { Modal } from "./Modal";
import { t } from "./i18n";
import { stemOf } from "./Tree";

/**
 * 좁은 화면의 열린 탭 목록(화면 전체 시트). 탭 줄 대신 여기서 골라 전환하고, 닫고, 새 노트를 만든다.
 * 고르거나 새로 만들면 닫힌다. 탭을 닫아도 목록은 열려 있다(여러 개를 차례로 닫는다)
 */
export function TabSwitcher({
  tabs,
  active,
  isDirty,
  label,
  icon,
  onPick,
  onCloseTab,
  onNew,
  canNew,
  onClose,
}: {
  tabs: string[];
  active: string | null;
  isDirty: (path: string) => boolean;
  label: (path: string) => ReactNode;
  icon: (path: string) => string | null;
  onPick: (path: string) => void;
  onCloseTab: (path: string) => void;
  onNew: () => void;
  canNew: boolean;
  onClose: () => void;
}) {
  return (
    <Modal title={t("tab.label")} size="sm" onClose={onClose}>
      <Button color="neutral" disabled={!canNew} onClick={onNew}>
        <Glyph of={FilePlus} /> {t("tree.newNote")}
      </Button>
      <List aria-label={t("tab.label")} flush emptyState={<Text color="muted">{t("tab.none")}</Text>}>
        {tabs.map((tp) => (
          <ListItem
            key={tp}
            isCurrent={tp === active}
            onClick={() => onPick(tp)}
            title={
              <span className="tab-sheet-name">
                <DocIcon icon={icon(tp)} />
                {label(tp)}
              </span>
            }
            action={
              <>
                {isDirty(tp) ? <span className="tab-dirty" aria-label={t("status.unsaved")} /> : null}
                <IconButton icon={<Glyph of={X} />} label={t("tab.closeName", { name: stemOf(tp) })} tooltip={false} onClick={() => onCloseTab(tp)} />
              </>
            }
          >
            {tp.includes("/") ? tp.slice(0, tp.lastIndexOf("/")) : undefined}
          </ListItem>
        ))}
      </List>
    </Modal>
  );
}

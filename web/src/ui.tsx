import { Glyph } from "./Glyph";
import {
  ContextMenuPopup,
  IconButton as UiIconButton,
  MenuItem as UiMenuItem,
  MenuSection,
  MenuSeparator,
  Segment,
  SegmentedControl,
  Tooltip,
} from "@develma/ui";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { LucideIcon } from "lucide-react";
import { t } from "./i18n";
import { formatCombo } from "./shortcuts";
import { tipProps } from "./Tooltip";
import { isTouch } from "./touch";
import { pushOverlay } from "./backStack";

/**
 * 아이콘 단추. 눌린 모양·개수·점은 @develma/ui 의 것이고, 툴팁은 앱의 것(Tooltip.tsx)이다 — 터치에서 길게 누르면 이름이 뜨고,
 * 못 쓰는 까닭(why)을 함께 보인다. 비활성이어도 툴팁이 뜨게 aria 로 막는다.
 */
export function IconButton({
  icon: Icon,
  label,
  keys,
  onClick,
  active,
  disabled,
  why,
  badge,
  dot,
  failed,
  className,
  size = 18,
  small,
  side,
  showLabel,
  shortLabel,
}: {
  icon: LucideIcon;
  label: string;
  keys?: string;
  onClick: (e: React.MouseEvent<Element>) => void;
  active?: boolean;
  disabled?: boolean;
  why?: string;
  badge?: number;
  /** 아이콘 귀퉁이의 알림 점(새 버전이 있다 등). 무엇을 알리는지는 label 에 담는다 */
  dot?: boolean;
  /** 이 단추가 여는 일이 실패한 채다(동기화). 까닭은 여는 화면이 보인다 */
  failed?: boolean;
  className?: string;
  /** 아이콘의 크기(px) */
  size?: number;
  /** 촘촘한 줄(사이드바 머리·고정한 노트)의 작은 단추 */
  small?: boolean;
  /** 툴팁을 띄울 쪽(레일은 오른쪽) */
  side?: "right" | "bottom" | "top" | "left";
  /** 아이콘 아래에 이름도(레일 "아이콘 + 글자") */
  showLabel?: boolean;
  /** 보이는 이름이 길 때 레일에 쓸 짧은 이름(툴팁·접근성 이름은 label) */
  shortLabel?: string;
}) {
  const icon = <Icon size={size} strokeWidth={1.75} aria-hidden />;
  const tip = tipProps({ label, keys, why: disabled ? why : undefined, side });
  // 아이콘 아래에 글이 붙는 단추는 @develma/ui 에 없다(이 앱의 레일뿐이다)
  if (showLabel)
    return (
      <button
        type="button"
        className={`rail-btn${active ? " active" : ""}${failed ? " failed" : ""}${className ? ` ${className}` : ""}`}
        aria-label={label}
        aria-pressed={active}
        {...tip}
        onClick={onClick}
      >
        {icon}
        <span className="rail-btn-label">{shortLabel ?? label}</span>
        {!!badge && <span className="rail-badge">{badge}</span>}
        {dot && <span className="update-dot rail-dot" aria-hidden />}
      </button>
    );
  return (
    <UiIconButton
      icon={icon}
      label={label}
      tooltip={false}
      size={small ? "sm" : "md"}
      {...(failed ? { color: "danger", buttonStyle: "plain" } : {})}
      aria-pressed={active}
      count={badge}
      dot={dot}
      badgeColor={dot ? "primary" : "danger"}
      disabled={disabled}
      disabledMode="aria"
      className={className}
      onClick={onClick}
      {...tip}
    />
  );
}

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  /** 아이콘 자리에 둘 것(이모지·글자 배지 등). icon보다 먼저 */
  lead?: ReactNode;
  /** 고른 항목(워크스페이스 등): ✓ 대신 강조 모양 */
  checked?: boolean;
  /** checked 의 뜻: 무리 중 하나를 고름(radio, 기본 — 워크스페이스 전환) 또는 혼자 켜고 끔(checkbox — 폴더로 쓰기) */
  checkKind?: "radio" | "checkbox";
  keys?: string;
  run: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** 꺼진 까닭. 같은 항목을 버튼으로 그리는 자리의 툴팁에 나온다(크게 보기 창의 막대) */
  why?: string;
  /** 같은 항목을 버튼으로 그릴 때의 아이콘. 메뉴에는 나오지 않는다 */
  glyph?: LucideIcon;
}
export type MenuEntry = MenuItem | "-";

/** 메뉴 항목의 ARIA 역할: checked 가 없으면 menuitem, 있으면 checkKind 에 따라 menuitemradio·menuitemcheckbox */
export function menuItemRole(it: Pick<MenuItem, "checked" | "checkKind">): "menuitem" | "menuitemradio" | "menuitemcheckbox" {
  if (it.checked === undefined) return "menuitem";
  return it.checkKind === "checkbox" ? "menuitemcheckbox" : "menuitemradio";
}

const SELECTION = { menuitem: "none", menuitemradio: "single", menuitemcheckbox: "multiple" } as const;

/** 이어진 항목을 묶는다. 고르는 항목은 @develma/ui 의 묶음(MenuSection)이 표시를 그리므로, 같은 뜻으로 이어진 것끼리 한 묶음이다 */
function menuGroups(items: MenuEntry[]): ("-" | { kind: "none" | "single" | "multiple"; items: { it: MenuItem; id: number }[] })[] {
  const out: ReturnType<typeof menuGroups> = [];
  items.forEach((it, id) => {
    if (it === "-") return void out.push("-");
    const kind = SELECTION[menuItemRole(it)];
    const last = out.at(-1);
    if (last && last !== "-" && last.kind === kind) last.items.push({ it, id });
    else out.push({ kind, items: [{ it, id }] });
  });
  return out;
}

/** 띄우는 메뉴(⋯ 메뉴·오른쪽 클릭 메뉴). at: 화면 좌표. alignEnd 면 그 좌표가 메뉴의 오른쪽 위다(오른쪽 끝의 ⋯ 단추) */
export function Menu({
  at,
  items,
  onClose,
  label,
}: {
  at: { x: number; y: number; alignEnd?: boolean };
  items: MenuEntry[];
  onClose: () => void;
  label?: string;
}) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // 뒤로가기(터치)로 닫기
  useLayoutEffect(() => pushOverlay(() => closeRef.current()), []);
  useEffect(() => {
    const close = () => closeRef.current();
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, []);

  // 닫고 나서 한다. 메뉴가 떠 있는 동안은 바깥이 막혀(inert) 있어 그 일이 포커스를 옮기지 못한다.
  // onAfterClose 로 미루지 않는다 — 클립보드·파일 고르기·새 창은 누른 그 자리에서만 열린다
  const run = (it: MenuItem) => {
    flushSync(() => closeRef.current());
    it.run();
  };
  // 아이콘이 있는 메뉴에서는 없는 항목도 자리를 비워 글이 나란히 선다. 켜고 끄는 항목은 부품이 ✓ 의 자리를 비운다
  const hasIcons = items.some((it) => it !== "-" && (it.icon || it.lead));
  const blank = (it: MenuItem) => (hasIcons && menuItemRole(it) !== "menuitemcheckbox" ? <span className="menu-lead" /> : undefined);
  const row = ({ it, id }: { it: MenuItem; id: number }) => (
    <UiMenuItem
      key={id}
      id={id}
      textValue={it.label}
      icon={it.lead ? <span className="menu-lead">{it.lead}</span> : it.icon ? <Glyph of={it.icon} /> : blank(it)}
      // 휴대폰에는 누를 키가 없다
      shortcut={it.keys && !isTouch() ? formatCombo(it.keys) : undefined}
      color={it.danger ? "danger" : undefined}
      isDisabled={it.disabled}
      onAction={() => run(it)}
    >
      {it.label}
    </UiMenuItem>
  );

  const name = label ?? t("common.menu");
  return (
    <ContextMenuPopup at={at} onClose={() => closeRef.current()} label={name} placement={at.alignEnd ? "bottom end" : "bottom start"}>
      {menuGroups(items).map((g, i) =>
        g === "-" ? (
          <MenuSeparator key={`sep${i}`} />
        ) : g.kind === "none" ? (
          g.items.map(row)
        ) : (
          <MenuSection key={`group${i}`} aria-label={name} selectionMode={g.kind} selectedKeys={g.items.filter((x) => x.it.checked).map((x) => x.id)}>
            {g.items.map(row)}
          </MenuSection>
        ),
      )}
    </ContextMenuPopup>
  );
}

/** 여럿 중 하나(문서 보기·오른쪽 패널). title: 아이콘만 있는 칸의 이름과 단축키(툴팁) */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  equalWidth,
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  label: string;
  equalWidth?: boolean;
}) {
  return (
    <SegmentedControl size="sm" aria-label={label} value={value} equalWidth={equalWidth} onChange={(v) => onChange(v as T)}>
      {options.map((o) => {
        const segment = (
          <Segment key={o.value} value={o.value}>
            {o.label}
          </Segment>
        );
        return o.title ? (
          <Tooltip key={o.value} content={o.title} placement="bottom" delay={300}>
            {segment}
          </Tooltip>
        ) : (
          segment
        );
      })}
    </SegmentedControl>
  );
}

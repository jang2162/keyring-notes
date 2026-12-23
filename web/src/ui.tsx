import { Glyph } from "./Glyph";
import { ContextMenu, MenuItem as UiMenuItem, MenuSection, MenuSeparator, Segment, SegmentedControl, Tooltip } from "@develma/ui";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import type { LucideIcon } from "lucide-react";
import { t } from "./i18n";
import { formatCombo } from "./shortcuts";
import { tipProps } from "./Tooltip";
import { pushOverlay } from "./backStack";

/**
 * 아이콘 버튼. 이름·단축키·못 쓰는 이유는 앱 공통 툴팁(Tooltip.tsx)으로 보인다(접근성 이름은 aria-label).
 * 비활성이어도 툴팁이 뜨도록 disabled 대신 aria-disabled를 쓰고 누름을 막는다. why: 못 쓰는 이유(툴팁에 덧붙인다)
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
  className,
  size = 18,
  side,
  showLabel,
  shortLabel,
}: {
  icon: LucideIcon;
  label: string;
  keys?: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  active?: boolean;
  disabled?: boolean;
  why?: string;
  badge?: number | string;
  /** 아이콘 귀퉁이의 알림 점(주황, --notice)(새 버전이 있다 등). 무엇을 알리는지는 label 에 담는다 */
  dot?: boolean;
  className?: string;
  size?: number;
  /** 툴팁을 띄울 쪽(레일은 오른쪽) */
  side?: "right" | "bottom" | "top" | "left";
  /** 아이콘 옆에 이름도(레일 "아이콘 + 글자") */
  showLabel?: boolean;
  /** 보이는 이름이 길 때 레일에 쓸 짧은 이름(툴팁·접근성 이름은 label) */
  shortLabel?: string;
}) {
  return (
    <button
      type="button"
      className={`icon-btn${active ? " active" : ""}${showLabel ? " with-label" : ""}${className ? ` ${className}` : ""}`}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : active}
      aria-disabled={disabled || undefined}
      {...tipProps({ label, keys, why: disabled ? why : undefined, side })}
      onClick={(e) => {
        if (disabled) {
          e.preventDefault();
          return;
        }
        onClick(e);
      }}
    >
      <Icon size={size} strokeWidth={1.75} aria-hidden />
      {showLabel && <span className="icon-btn-label">{shortLabel ?? label}</span>}
      {badge !== undefined && badge !== 0 && badge !== "" && <span className="icon-badge">{badge}</span>}
      {dot && <span className="update-dot icon-dot" aria-hidden />}
    </button>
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

/**
 * 띄우는 메뉴(⋯ 메뉴·오른쪽 클릭 메뉴). at: 화면 좌표.
 * TODO(develma-ui): 좌표로 여는 메뉴가 생기면 anchor 와 dispatchEvent 를 지운다. 0.8.0 의 ContextMenu 는 감싼 영역의
 * contextmenu 이벤트로만 열려, 보이지 않는 영역을 두고 그 이벤트를 우리가 보낸다.
 */
export function Menu({ at, items, onClose, label }: { at: { x: number; y: number }; items: MenuEntry[]; onClose: () => void; label?: string }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // 뒤로가기(터치)로 닫기
  useLayoutEffect(() => pushOverlay(() => closeRef.current()), []);
  useEffect(() => {
    const blur = () => closeRef.current();
    // 메뉴가 바깥을 막고 있어 다른 줄의 오른쪽 클릭이 닿지 않는다. 누르는 순간 닫아, 뒤따르는 contextmenu 가 그 줄로 가게 한다
    const down = (e: MouseEvent) => {
      const secondary = e.button === 2 || (e.button === 0 && e.ctrlKey);
      if (secondary && !(e.target as Element).closest?.('[role="menu"]')) flushSync(() => closeRef.current());
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("blur", blur);
    window.addEventListener("resize", blur);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("blur", blur);
      window.removeEventListener("resize", blur);
    };
  }, []);

  // 닫고 나서 한다. 메뉴가 떠 있는 동안은 바깥이 막혀(inert) 있어 그 일이 포커스를 옮기지 못한다
  const run = (it: MenuItem) => {
    flushSync(() => closeRef.current());
    it.run();
  };
  // 아이콘이 있는 메뉴에서는 없는 항목도 자리를 비워 글이 나란히 선다
  const hasIcons = items.some((it) => it !== "-" && (it.icon || it.lead));
  const row = ({ it, id }: { it: MenuItem; id: number }) => (
    <UiMenuItem
      key={id}
      id={id}
      textValue={it.label}
      icon={it.lead ? <span className="menu-lead">{it.lead}</span> : it.icon ? <Glyph of={it.icon} /> : hasIcons ? <span className="menu-lead" /> : undefined}
      shortcut={it.keys && formatCombo(it.keys)}
      color={it.danger ? "danger" : undefined}
      isDisabled={it.disabled}
      onAction={() => run(it)}
    >
      {it.label}
    </UiMenuItem>
  );

  const anchor = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    anchor.current?.dispatchEvent(new MouseEvent("contextmenu", { clientX: at.x, clientY: at.y, bubbles: true, cancelable: true }));
  }, [at.x, at.y]);

  const name = label ?? t("common.menu");
  return createPortal(
    <ContextMenu
      label={name}
      triggerClassName="menu-anchor"
      onOpenChange={(open) => !open && closeRef.current()}
      items={menuGroups(items).map((g, i) =>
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
    >
      <span ref={anchor} />
    </ContextMenu>,
    document.body,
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

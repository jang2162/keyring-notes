import { TextInput } from "@develma/ui";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Modal } from "./Modal";
import { OpenMark } from "./OpenMark";
import { TitleMatcher } from "./titleMatch";
import { t } from "./i18n";
import { isTouch } from "./touch";

/** 빠른 전환(문서)·명령 팔레트 공용 항목 */
export interface PaletteItem {
  id: string;
  label: string;
  /** 보조 설명(폴더, 단축키 등) */
  detail?: string;
  /** 탭에 열려 있는 노트(OpenMark.tsx) */
  open?: boolean;
  /** 앞에 붙는 아이콘(문서 아이콘) */
  icon?: ReactNode;
  /** 이름 대신 보일 것(데일리 노트: 날짜 흐리게·제목 진하게). 검색은 label로 한다 */
  display?: ReactNode;
  /** Enter(또는 Ctrl/Cmd+Enter면 alt=true) */
  run: (alt: boolean) => void;
}

/**
 * 목록 키: ↑↓ 로 옮기고 Enter 로 고른다. numbered 면 1~9 가 그 번째 항목을 바로 고른다(10번째부터는 번호가 없다).
 * 처리하지 않는 키면 null
 */
export function paletteKey(key: string, sel: number, count: number, numbered: boolean): { sel: number } | { choose: number } | null {
  if (key === "ArrowDown") return { sel: Math.min(sel + 1, count - 1) };
  if (key === "ArrowUp") return { sel: Math.max(sel - 1, 0) };
  if (key === "Enter") return { choose: sel };
  if (numbered && /^[1-9]$/.test(key)) {
    const i = Number(key) - 1;
    return i < count ? { choose: i } : null;
  }
  return null;
}

/**
 * numbered: 짧은 고르기 목록(데일리 워크스페이스 등). 찾기 칸 없이 목록이 키를 받고, 앞 9개에 번호를 붙여 숫자로 고른다 —
 * 찾기 칸이 있으면 숫자가 칸에 들어가고 터치에서 키보드가 올라온다
 */
export function Palette({
  placeholder,
  items,
  onClose,
  hint,
  numbered = false,
}: {
  placeholder: string;
  items: PaletteItem[];
  onClose: () => void;
  hint?: string;
  numbered?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const matcher = useMemo(() => new TitleMatcher(items), [items]);
  const shown = useMemo(() => {
    if (!query.trim()) return items.slice(0, 200);
    return matcher
      .rank(query)
      .slice(0, 200)
      .map((x) => x.item);
  }, [items, matcher, query]);

  useEffect(() => setSel(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const choose = (i: number, alt: boolean) => {
    const it = shown[i];
    if (!it) return;
    onClose();
    it.run(alt);
  };

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    // 번호 목록은 수식키 조합(Alt+숫자 등 앱 단축키)을 가로채지 않는다
    if (numbered && (e.altKey || ((e.ctrlKey || e.metaKey) && e.key !== "Enter"))) return;
    const r = paletteKey(e.key, sel, shown.length, numbered);
    if (!r) return;
    e.preventDefault();
    if ("sel" in r) setSel(r.sel);
    else choose(r.choose, e.ctrlKey || e.metaKey);
  };

  return (
    <Modal title={placeholder} label={placeholder} size="palette" onClose={onClose} className="palette">
      {numbered ? (
        <p className="palette-title">{placeholder}</p>
      ) : (
        <TextInput
          className="palette-input"
          data-autofocus
          placeholder={placeholder}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKey}
          aria-label={placeholder}
          // 포커스는 칸에 남으므로 고른 줄을 낭독기에 알린다
          role="combobox"
          aria-expanded
          aria-autocomplete="list"
          aria-controls="palette-list"
          aria-activedescendant={shown[sel] ? `palette-opt-${sel}` : undefined}
        />
      )}
      <ul
        ref={listRef}
        id="palette-list"
        role="listbox"
        aria-label={placeholder}
        {...(numbered
          ? {
              tabIndex: 0,
              "data-autofocus": true,
              "aria-activedescendant": shown[sel] ? `palette-opt-${sel}` : undefined,
              onKeyDown: onKey,
            }
          : {})}
      >
        {shown.map((it, i) => (
          <li
            key={it.id}
            id={`palette-opt-${i}`}
            data-i={i}
            role="option"
            aria-selected={i === sel}
            className={i === sel ? "on" : ""}
            onMouseEnter={() => setSel(i)}
            onMouseDown={(e) => {
              e.preventDefault();
              choose(i, e.ctrlKey || e.metaKey);
            }}
          >
            <span className="palette-label">
              {numbered && <kbd className="palette-num">{i < 9 ? i + 1 : ""}</kbd>}
              {it.icon}
              {it.display ?? it.label}
            </span>
            {it.detail && <span className="palette-detail">{it.detail}</span>}
            {it.open && <OpenMark />}
          </li>
        ))}
        {shown.length === 0 && <li className="meta">{t("palette.none")}</li>}
      </ul>
      {hint && !isTouch() && <p className="meta palette-hint">{hint}</p>}
    </Modal>
  );
}

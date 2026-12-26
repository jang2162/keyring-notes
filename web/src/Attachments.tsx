import { contextMenuPoint, SearchInput, Text } from "@develma/ui";
import { File, FileImage, FileText, FileType, Plus, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import { choseongWords, foldTitle } from "@keyring-notes/core";
import { api } from "./api";
import { t } from "./i18n";
import { IMAGE_RE, vaultImage } from "./imageRef";
import { imageMenu } from "./images";
import { TitleMatcher } from "./titleMatch";
import { tipProps } from "./Tooltip";
import type { TreeActions } from "./Tree";
import { Menu, type MenuEntry } from "./ui";

/** 패널 메뉴가 쓰는 트리 동작(같은 함수를 받아 확인창·휴지통·되돌리기를 트리와 똑같이 탄다) */
export type AttachmentMenuActions = Pick<TreeActions, "openAttachment" | "replace" | "remove">;

/** 첨부 메뉴의 앞부분: 이미지면 이미지의 동작, 아니면 「열기」. 「파일」 패널과 트리가 함께 쓴다 */
export const openEntries = (path: string, open: () => void, inFiles: boolean): MenuEntry[] =>
  IMAGE_RE.test(path) ? imageMenu(vaultImage(path), { open, inFiles }) : [{ label: t("common.open"), run: open }];

/**
 * 「파일」 패널 항목의 오른쪽 클릭 메뉴. 트리의 파일 줄 메뉴와 같은 이름·순서에서 열기(이미지는 이미지 메뉴)·내용 바꾸기·삭제만 둔다
 * (이름 바꾸기·옮기기·경로 복사는 트리에서)
 */
export function attachmentMenu(path: string, a: AttachmentMenuActions): MenuEntry[] {
  return [
    ...openEntries(path, () => a.openAttachment(path), true),
    "-",
    { label: t("file.replace"), run: () => a.replace(path) },
    "-",
    { label: t("common.delete"), danger: true, run: () => a.remove(path, "file") },
  ];
}

function KindIcon({ path }: { path: string }) {
  const props = { size: 18, strokeWidth: 1.5, "aria-hidden": true } as const;
  if (/\.pdf$/i.test(path)) return <FileType {...props} />;
  if (/\.(txt|csv|json|html?)$/i.test(path)) return <FileText {...props} />;
  if (IMAGE_RE.test(path)) return <FileImage {...props} />;
  return <File {...props} />;
}

/**
 * 첨부 파일 보기(왼쪽 패널). 이미지는 작은 그림으로 보이고, 누르면 앱 안에서 열고,
 * 문서로 끌어다 놓으면 embed(이미지 `![[…]]`, 나머지 `[[…]]`)가 그 자리에 들어간다.
 * 아래 끌어 놓기 영역에 파일을 놓거나 눌러 고르면 첨부 폴더에 올린다.
 */
export function AttachmentList({
  paths,
  embedText,
  onOpen,
  onInsert,
  onUpload,
  actions,
  reveal,
}: {
  /** 보일 첨부 경로(범위는 부르는 쪽이 정한다) */
  paths: string[];
  /** 문서에 넣을 글(끌어 놓기·넣기 단추가 같이 쓴다) */
  embedText: (path: string) => string;
  onOpen: (path: string) => void;
  /** 지금 문서의 커서 자리에 넣기. 넣을 문서가 없으면 undefined */
  onInsert?: (path: string) => void;
  /** 파일을 첨부 폴더에 올리기. 올릴 워크스페이스가 없으면 undefined(영역을 숨긴다) */
  onUpload?: (files: File[]) => void;
  /** 항목 메뉴(오른쪽 클릭·메뉴 키)의 동작 — 트리의 actions 를 그대로 넘긴다. 없으면 메뉴를 띄우지 않는다 */
  actions?: AttachmentMenuActions;
  /** 이 첨부의 줄로 가서 포커스를 준다(이미지 메뉴의 「파일 목록에서 보기」). 부를 때마다 새 객체 */
  reveal?: { path: string } | null;
}) {
  const [q, setQ] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number; path: string } | null>(null);
  const [over, setOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // 목록의 첨부를 끌 때(글자만 실림)는 받지 않는다
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files");
  /** 오른쪽 클릭, 메뉴 키, Shift+F10 */
  const openMenu = (e: MouseEvent | KeyboardEvent, path: string) => {
    const at = actions && contextMenuPoint(e);
    if (at) setMenu({ ...at, path });
  };
  const shown = useMemo(() => {
    const words = foldTitle(q).split(/\s+/).filter(Boolean);
    const literal = paths.filter((p) => words.every((w) => foldTitle(p).includes(w))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (!choseongWords(q)) return literal;
    // 초성으로 맞은 파일 이름은 글자 그대로 맞은 것 뒤에
    const taken = new Set(literal);
    const rest = paths.filter((p) => !taken.has(p)).map((path) => ({ path, label: path.split("/").pop()! }));
    return [
      ...literal,
      ...new TitleMatcher(rest)
        .rank(q)
        .filter((x) => x.tier > 0)
        .map((x) => x.item.path),
    ];
  }, [paths, q]);

  const list = useRef<HTMLUListElement>(null);
  const [wanted, setWanted] = useState<string | null>(null);
  useEffect(() => {
    if (!reveal) return;
    setQ("");
    setWanted(reveal.path);
  }, [reveal]);
  // 거르던 글을 지워 줄이 그려진 뒤에 간다
  useEffect(() => {
    const at = wanted === null || q !== "" ? -1 : shown.indexOf(wanted);
    if (at < 0) return;
    setWanted(null);
    const row = list.current?.children[at]?.querySelector<HTMLElement>(".attachment-item");
    row?.scrollIntoView({ block: "center" });
    row?.focus({ preventScroll: true });
  }, [wanted, q, shown]);

  return (
    <div className="attachments-view">
      {paths.length > 0 && (
        <SearchInput
          size="sm"
          className="attachments-filter"
          clearLabel={t("search.clear")}
          placeholder={t("attach.filter")}
          aria-label={t("attach.filter")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      )}
      <ul className="attachments-list" ref={list}>
        {shown.map((p) => {
          const name = p.split("/").pop()!;
          const folder = p.slice(0, -name.length - 1);
          return (
            <li key={p}>
              <div
                className="attachment-item"
                role="button"
                tabIndex={0}
                draggable
                data-press-menu
                {...tipProps({ label: t("attach.itemTip", { name }) })}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "copy";
                  e.dataTransfer.setData("text/plain", embedText(p));
                }}
                onClick={() => onOpen(p)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") onOpen(p);
                  else openMenu(e, p);
                }}
                onContextMenu={(e) => openMenu(e, p)}
              >
                <span className="attachment-thumb">
                  {IMAGE_RE.test(p) ? <img src={api.rawUrl(p)} alt="" loading="lazy" draggable={false} /> : <KindIcon path={p} />}
                </span>
                <span className="attachment-text">
                  <span className="attachment-name">{name}</span>
                  {folder && <span className="attachment-folder">{folder}</span>}
                </span>
                {onInsert && (
                  <button
                    type="button"
                    className="attachment-insert"
                    {...tipProps({ label: t("attach.insert") })}
                    aria-label={t("attach.insertOf", { name })}
                    onClick={(e) => {
                      e.stopPropagation();
                      onInsert(p);
                    }}
                  >
                    <Plus size={14} strokeWidth={2} aria-hidden />
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {paths.length > 0 && shown.length === 0 && (
        <Text as="p" color="muted">
          {t("attach.noMatch")}
        </Text>
      )}
      {menu && actions && <Menu at={menu} items={attachmentMenu(menu.path, actions)} onClose={() => setMenu(null)} />}
      {onUpload && (
        <button
          type="button"
          className={`attachments-drop${over ? " over" : ""}${paths.length === 0 ? " empty" : ""}`}
          onClick={() => fileInput.current?.click()}
          onDragOver={(e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            setOver(true);
          }}
          onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
          onDrop={(e) => {
            setOver(false);
            if (!hasFiles(e)) return;
            e.preventDefault();
            onUpload(Array.from(e.dataTransfer.files));
          }}
        >
          <Upload size={14} strokeWidth={1.75} aria-hidden />
          {t("attach.drop")}
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) onUpload(Array.from(e.target.files));
              e.target.value = "";
            }}
          />
        </button>
      )}
    </div>
  );
}

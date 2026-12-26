import { Glyph } from "./Glyph";
import { Button, Text, ToggleButton } from "@develma/ui";
import type { TrashItem } from "@keyring-notes/core";
import { ChevronRight, File, FileText, FolderClosed, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, appMode } from "./api";
import { ErrorAlert } from "./forms";
import { fmtDateTime, t } from "./i18n";
import { IMAGE_RE } from "./imageRef";
import { markImages, zoomable } from "./images";
import { renderMarkdown, type LinkResolver } from "./markdown";
import { Modal } from "./Modal";
import { RenderBoundary } from "./RenderBoundary";
import { errorText, toast, toastError } from "./toast";
import { parentOf, stemOf } from "./Tree";
import { trashHeadName, trashOthers } from "./trashView";

const isNote = (p: string) => /\.md$/i.test(p);

/** 되살린 뒤 열 노트: 노드 노트, 없으면 처음 되살린 노트(만든 경로) */
function headTarget(item: TrashItem, restored: [string, string][]): [string, string] | null {
  const md = restored.filter(([from]) => /\.md$/i.test(from));
  return (item.node && md.find(([from]) => from === `${item.node}.md`)) || md[0] || null;
}

/** 지운 노트의 읽기 전용 미리보기. 그리다 던지면 감싼 RenderBoundary 가 받는다 — TrashPanel 이 직접 그리면 창이 통째로 내려간다 */
function TrashPreview({ content, path, resolver }: { content: string; path: string; resolver: LinkResolver }) {
  const { html } = useMemo(() => renderMarkdown(content, { resolver, docPath: path, docId: "trash" }), [content, resolver, path]);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => markImages(body.current!), [html]);
  return (
    <div
      ref={body}
      className="markdown-body trash-preview"
      aria-label={t("trash.preview")}
      // 읽기 전용: 미리보기 안의 링크로 다른 곳으로 가지 않는다
      onClickCapture={(e) => (e.target as HTMLElement).closest("a") && e.preventDefault()}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/**
 * 휴지통(docs/guides/ui.md 「휴지통」): 지운 노트를 묶음(한 번의 삭제)마다 한 줄로. 펼치면 지우기 직전 내용을 읽기 전용으로 보고,
 * 「되살리기」는 원래 자리에 만든다(자리에 파일이 생겼으면 " 2"). 영구 삭제는 없다(이력에 남아 있다).
 */
export function TrashPanel({
  folder,
  resolver,
  onClose,
  onChanged,
  onOpen,
}: {
  /** 워크스페이스(모든 워크스페이스면 undefined) */
  folder?: string;
  resolver: LinkResolver;
  onClose: () => void;
  onChanged: () => void;
  onOpen: (p: string) => void;
}) {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  // 불러오는 중에는 「더 보기」를 막는다(연타로 같은 쪽이 두 번 붙지 않게)
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; path: string } | null>(null);
  const [previews, setPreviews] = useState<Record<string, string | { error: string }>>({});

  const load = useCallback(
    async (cursor?: string) => {
      if (cursor && loadingRef.current) return;
      loadingRef.current = true;
      setLoading(true);
      let restart = false;
      try {
        const page = await api.trash(folder, cursor);
        // 이어 붙일 때 이미 있는 줄(id)은 거른다
        setItems((cur) => {
          if (!cursor || !cur) return page.items;
          const seen = new Set(cur.map((i) => i.id));
          return [...cur, ...page.items.filter((i) => !seen.has(i.id))];
        });
        setNext(page.next);
        setError(null);
      } catch (e) {
        // 이어 읽을 자리가 지금 이력에 없다(그 사이 백업을 복원함): 처음부터 다시 읽는다
        if (cursor && e instanceof ApiError && e.key === "rev_invalid") restart = true;
        else setError(errorText(e));
      } finally {
        loadingRef.current = false;
        setLoading(false);
      }
      if (restart) {
        toast(t("trash.reloaded"));
        await load();
      }
    },
    [folder],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const key = (id: string, path: string) => `${id}\0${path}`;
  const show = (id: string, path: string) => {
    if (open?.id === id && open.path === path) return setOpen(null);
    setOpen({ id, path });
    // 첨부는 글로 읽지 않는다(그림이면 바이트 주소로 그린다)
    if (!isNote(path) || previews[key(id, path)] !== undefined) return;
    api.trashPreview(id, path).then(
      (content) => setPreviews((p) => ({ ...p, [key(id, path)]: content })),
      (e) => setPreviews((p) => ({ ...p, [key(id, path)]: { error: errorText(e) } })),
    );
  };

  const restore = async (item: TrashItem) => {
    setBusy(item.id);
    try {
      const { restored, lost } = await api.restoreTrash(item.id, item.notes);
      setItems((cur) => cur?.filter((i) => i.id !== item.id) ?? null);
      onChanged();
      const head = headTarget(item, restored);
      const name = head ? stemOf(head[1]) : stemOf(restored[0]?.[1] ?? trashHeadName(item));
      const text = head && head[0] !== head[1] ? t("trash.restoredAs", { name }) : t("trash.restored", { name });
      toast(lost ? `${text} · ${t("trash.lost", { count: lost })}` : text, {
        kind: lost ? "warn" : "info",
        ...(head ? { action: { label: t("common.open"), run: () => onOpen(head[1]) } } : {}),
      });
    } catch (e) {
      toastError(e);
      void load();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal title={t("tool.trash")} size="md" onClose={onClose}>
      <div className="admin-body trash">
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {items === null && !error && (
          <Text as="p" color="muted">
            {t("common.loading")}
          </Text>
        )}
        {items?.length === 0 && next === null && (
          <Text as="p" color="muted">
            {t("trash.empty")}
          </Text>
        )}
        <ul className="trash-list">
          {items?.map((item) => {
            const head = trashHeadName(item);
            const children = item.node ? item.notes.filter((p) => p !== `${item.node}.md`).length : 0;
            const expanded = open?.id === item.id;
            // 첨부만 지운 줄(첨부 하나 삭제 등): 노트 대신 첨부를 고르고 그림이면 그린다
            const filesOnly = item.notes.length === 0;
            const shown = filesOnly ? item.attachments : item.notes;
            const many = shown.length > 1;
            const preview = open && expanded ? previews[key(open.id, open.path)] : undefined;
            const imageUrl = open && expanded && !isNote(open.path) && IMAGE_RE.test(open.path) ? api.trashRawUrl(item.id, open.path) : null;
            return (
              <li key={item.id} className={`trash-item${expanded ? " open" : ""}`}>
                <div className="trash-row">
                  <button type="button" className="trash-head" aria-expanded={expanded} onClick={() => (expanded ? setOpen(null) : show(item.id, shown[0]))}>
                    <ChevronRight size={14} className="trash-caret" aria-hidden />
                    {many ? <FolderClosed size={16} aria-hidden /> : filesOnly ? <File size={16} aria-hidden /> : <FileText size={16} aria-hidden />}
                    <span className="trash-title">{stemOf(head)}</span>
                    {parentOf(head) && <span className="meta trash-path">{parentOf(head)}</span>}
                  </button>
                  <Button size="sm" color="neutral" disabled={busy !== null} onClick={() => void restore(item)}>
                    <Glyph of={RotateCcw} /> {t("trash.restore")}
                  </Button>
                </div>
                <p className="meta trash-sub">
                  {[
                    fmtDateTime(item.date),
                    !appMode.local && item.author,
                    children > 0 && t("trash.children", { count: children }),
                    trashOthers(item) > 0 && t("trash.others", { count: trashOthers(item) }),
                    // 첨부만 지운 줄은 머리와 「외 N개」 가 이미 첨부를 센다
                    !filesOnly && item.attachments.length > 0 && t("trash.attachments", { count: item.attachments.length }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  {item.lost > 0 && <span className="trash-lost"> · {t("trash.lost", { count: item.lost })}</span>}
                </p>
                {expanded && (
                  <div className="trash-body">
                    {many && (
                      <div className="trash-notes" role="group" aria-label={t("trash.preview")}>
                        {shown.map((p) => (
                          <ToggleButton size="sm" key={p} isSelected={open?.path === p} onChange={() => show(item.id, p)}>
                            {p.startsWith(`${item.node}/`) ? p.slice(item.node!.length + 1).replace(/\.md$/i, "") : stemOf(p)}
                          </ToggleButton>
                        ))}
                      </div>
                    )}
                    {open && !isNote(open.path) ? (
                      imageUrl ? (
                        <img className="trash-image" src={imageUrl} alt={stemOf(open.path)} {...zoomable(stemOf(open.path))} />
                      ) : (
                        <Text as="p" color="muted">
                          {open.path}
                        </Text>
                      )
                    ) : preview === undefined ? (
                      <Text as="p" color="muted">
                        {t("common.loading")}
                      </Text>
                    ) : typeof preview === "object" ? (
                      <ErrorAlert>{preview.error}</ErrorAlert>
                    ) : (
                      <RenderBoundary resetKey={key(open!.id, open!.path)} source={preview}>
                        <TrashPreview content={preview} path={open!.path} resolver={resolver} />
                      </RenderBoundary>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {next !== null && (
          <Button color="neutral" loading={loading} onClick={() => void load(next)}>
            {t("trash.more")}
          </Button>
        )}
      </div>
    </Modal>
  );
}

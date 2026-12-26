import { Alert, Button, Checkbox, Heading, Text } from "@develma/ui";
import { ErrorAlert } from "./forms";
import { AttachmentUse, type UnusedAttachment, type UnusedReport } from "@keyring-notes/core";
import { File } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, appMode } from "./api";
import { confirmDialog } from "./dialog";
import { fmtBytes, fmtDate, t } from "./i18n";
import { IMAGE_RE } from "./imageRef";
import { zoomable } from "./images";
import { offline } from "./offline";
import { errorText, toast, toastError } from "./toast";
import { parentOf } from "./Tree";

/** 보이는 줄만 그림을 부른다 — 기기 볼트는 주소를 만들려고 파일을 통째로 읽는다 */
function Thumb({ path }: { path: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const image = IMAGE_RE.test(path);
  const [seen, setSeen] = useState(false);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!image || !ref.current) return;
    if (typeof IntersectionObserver === "undefined") return setSeen(true);
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && (setSeen(true), io.disconnect()), { rootMargin: "200px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [image]);
  useEffect(() => {
    if (!seen || !appMode.local) return;
    const on = () => redraw((n) => n + 1);
    window.addEventListener("keyring:asset-loaded", on);
    return () => window.removeEventListener("keyring:asset-loaded", on);
  }, [seen]);
  return (
    <span ref={ref} className="attachment-thumb unused-thumb">
      {image && seen ? <img src={api.rawUrl(path)} alt="" /> : <File size={18} strokeWidth={1.5} aria-hidden />}
    </span>
  );
}

/** 서버가 모르는 이 기기의 글(저장하지 않은 편집, 오프라인 저장 대기)이 쓰는 것을 뺀다 */
async function withoutLocalUse(items: UnusedAttachment[], unsaved: () => string[]): Promise<UnusedAttachment[]> {
  const queued = appMode.local ? [] : (await offline.pending()).map((x) => x.content);
  const texts = [...unsaved(), ...queued];
  if (!texts.length) return items;
  const use = new AttachmentUse(items.map((i) => i.path));
  for (const text of texts) use.add(text);
  return items.filter((i) => !use.has(i.path));
}

/** 정리 점검의 「사용하지 않는 첨부」(docs/guides/ui.md 「사용하지 않는 첨부」). 볼트 전체를 읽으므로 누를 때만 찾는다 */
export function UnusedAttachments({
  folder,
  unsaved,
  onOpen,
  onChanged,
}: {
  /** 보일 범위(""면 볼트 전체) */
  folder: string;
  /** 열어 둔 노트의 저장하지 않은 글 */
  unsaved: () => string[];
  onOpen: (path: string) => void;
  onChanged: () => void;
}) {
  const [report, setReport] = useState<UnusedReport | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<"find" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const scope = useRef(folder);

  // 범위를 바꾸면 앞 범위의 목록과 고른 것을 버린다
  useEffect(() => {
    scope.current = folder;
    setReport(null);
    setPicked(new Set());
    setError(null);
  }, [folder]);

  const find = async () => {
    setBusy("find");
    setError(null);
    try {
      const r = await api.unusedAttachments(folder || undefined);
      const items = await withoutLocalUse(r.items, unsaved);
      if (scope.current !== folder) return;
      setReport({ ...r, items });
      setPicked(new Set(items.filter((i) => i.restorable).map((i) => i.path)));
    } catch (e) {
      if (scope.current === folder) setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const items = report?.items ?? [];
  const chosen = items.filter((i) => picked.has(i.path));
  const size = (list: UnusedAttachment[]) => fmtBytes(list.reduce((n, i) => n + i.size, 0));

  const remove = async () => {
    const lost = chosen.filter((i) => !i.restorable).length;
    const ask = [t("unused.ask", { count: chosen.length, size: size(chosen) }), ""];
    if (lost === 0) ask.push(t("unused.askTrashAll"));
    else if (lost === chosen.length) ask.push(t("unused.askLostAll"));
    else ask.push(t("unused.askLost", { count: lost }), t("unused.askTrash"));
    if (!(await confirmDialog(ask.join("\n"), t("common.delete"), { danger: true }))) return;
    setBusy("delete");
    try {
      const still = await withoutLocalUse(chosen, unsaved);
      const { deleted } = still.length ? await api.deleteUnusedAttachments(still) : { deleted: [] };
      const asked = new Set(chosen.map((i) => i.path));
      setReport((r) => r && { ...r, items: r.items.filter((i) => !asked.has(i.path)) });
      setPicked(new Set());
      const kept = chosen.length - deleted.length;
      toast([t("unused.deleted", { count: deleted.length }), kept > 0 && t("unused.kept", { count: kept })].filter(Boolean).join(" · "), {
        kind: kept > 0 ? "warn" : "info",
        duration: kept > 0 ? 8000 : undefined,
      });
      if (deleted.length) onChanged();
    } catch (e) {
      toastError(e);
      // 나눠 지우다 끊겼으면 앞의 것은 이미 지워졌다
      setReport(null);
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  const toggle = (path: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  return (
    <section className="unused" aria-busy={busy !== null}>
      <div className="unused-head">
        <Heading level={3} size="title">
          {t("unused.title")}
        </Heading>
        <Button color="neutral" loading={busy === "find"} disabled={busy !== null} onClick={() => void find()}>
          {busy === "find" ? t("unused.finding") : t("unused.find")}
        </Button>
      </div>
      <Text as="p" color="muted">
        {t("unused.hint")}
      </Text>
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {report && report.unreadable.length > 0 && (
        <Alert color="danger" live="assertive" title={t("unused.unreadable")}>
          <ul>
            {report.unreadable.map((u) => (
              <li key={`${u.reason}:${u.path}`}>
                <span className="unused-unread">{u.path}</span>
                {" · "}
                {u.reason === "failed" && u.code ? t("unused.why.failedCode", { code: u.code }) : t(`unused.why.${u.reason}`)}
              </li>
            ))}
          </ul>
          {report.unreadable.some((u) => u.reason !== "trash") && <p>{t("unused.unreadableFix")}</p>}
          {report.unreadable.some((u) => u.reason === "trash") && <p>{t("unused.unreadableTrash")}</p>}
        </Alert>
      )}
      {report && report.unreadable.length === 0 && items.length === 0 && <Alert color="success">{t("unused.none")}</Alert>}
      {items.length > 0 && (
        <>
          <div className="unused-bar">
            <Checkbox
              isSelected={chosen.length === items.length}
              isIndeterminate={chosen.length > 0 && chosen.length < items.length}
              onChange={() => setPicked(chosen.length === items.length ? new Set() : new Set(items.map((i) => i.path)))}
            >
              {t("unused.selectAll")}
            </Checkbox>
            <Text color="muted" className="unused-found">
              {t("unused.found", { count: items.length, size: size(items) })}
            </Text>
            <Button color="danger" disabled={busy !== null || chosen.length === 0} onClick={() => void remove()}>
              {busy === "delete" ? t("unused.deleting") : t("unused.delete", { count: chosen.length })}
            </Button>
          </div>
          <ul className="unused-list">
            {items.map((i) => {
              const name = i.path.split("/").pop()!;
              const image = IMAGE_RE.test(i.path);
              return (
                <li key={i.path}>
                  <div className="unused-row">
                    <Checkbox aria-label={name} isSelected={picked.has(i.path)} isDisabled={busy !== null} onChange={() => toggle(i.path)}>
                      <Thumb path={i.path} />
                    </Checkbox>
                    <button
                      type="button"
                      className="unused-name"
                      aria-expanded={image ? preview === i.path : undefined}
                      onClick={() => (image ? setPreview(preview === i.path ? null : i.path) : onOpen(i.path))}
                    >
                      <span className="attachment-name">{name}</span>
                      <span className="attachment-folder">{parentOf(i.path)}</span>
                      <Text size="sm" color="muted">
                        {fmtBytes(i.size)} · {fmtDate(i.mtime)}
                        {!i.restorable && <span className="trash-lost"> · {t("unused.lost")}</span>}
                      </Text>
                    </button>
                  </div>
                  {preview === i.path && <img className="trash-image" src={api.rawUrl(i.path)} alt={name} {...zoomable(name)} />}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

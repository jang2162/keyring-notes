import { Accordion, AccordionItem, Alert, Button, Link, NativeSelect, Text } from "@develma/ui";
import { useCallback, useEffect, useState } from "react";
import { api, type LintKind, type LintReport } from "./api";
import { ErrorAlert } from "./forms";
import { fmtDateTime, t } from "./i18n";
import { Modal } from "./Modal";
import { errorText } from "./toast";
import { UnusedAttachments } from "./UnusedAttachments";

const LINT_KINDS: LintKind[] = ["broken_link", "broken_source", "missing_frontmatter", "no_sources", "orphan", "stale", "unprocessed_raw", "daily_mismatch"];

/** 정리 점검 설명: 종류와 끼워 넣을 값으로 화면 언어 글을 만든다 */
function lintDetail(i: LintReport["issues"][number]): string {
  const p = { ...i.params, target: i.target ?? "" };
  if (i.kind === "broken_source" && i.params?.anchor) return t(String(i.params.anchor).startsWith("^") ? "lint.d.brokenBlock" : "lint.d.brokenHeading", p);
  return t(`lint.d.${i.kind}`, p);
}

/** 구조적 정리(W7) 결과. */
/** initialFolder: 처음 점검할 범위(지금 워크스페이스, ""면 볼트 전체) */
export function LintPanel({
  folders,
  initialFolder = "",
  unsaved,
  onClose,
  onOpen,
  onChanged,
}: {
  folders: string[];
  initialFolder?: string;
  /** 열어 둔 노트의 저장하지 않은 글(안 쓰는 첨부의 판정이 함께 본다) */
  unsaved: () => string[];
  onClose: () => void;
  onOpen: (p: string) => void;
  onChanged: () => void;
}) {
  const [folder, setFolder] = useState(initialFolder);
  const [report, setReport] = useState<LintReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (f: string) => {
    setBusy(true);
    setError(null);
    try {
      setReport(await api.lint(f || undefined));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void run(initialFolder);
  }, [run, initialFolder]);
  const groups = report ? LINT_KINDS.map((k) => [k, report.issues.filter((i) => i.kind === k)] as const).filter(([, l]) => l.length) : [];
  return (
    <Modal
      title={t("tool.lint")}
      onClose={onClose}
      head={
        <>
          <NativeSelect value={folder} aria-label={t("lint.scope")} onChange={(e) => setFolder(e.target.value)}>
            <option value="">{t("lint.wholeVault")}</option>
            {folders
              .filter((f) => f.split("/").length <= 2)
              .map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
          </NativeSelect>
          <Button color="neutral" loading={busy} onClick={() => run(folder)}>
            {busy ? t("lint.running") : t("lint.run")}
          </Button>
        </>
      }
    >
      <div className="admin-body">
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {!report && !error && (
          <Text as="p" color="muted">
            {t("lint.running")}
          </Text>
        )}
        {report && (
          <>
            <Text as="p" color="muted">
              {t("lint.summary", { date: fmtDateTime(report.checkedAt), scope: report.folder ?? t("lint.wholeVault"), count: report.issues.length })}
            </Text>
            {groups.length === 0 && <Alert color="success">{t("lint.none")}</Alert>}
            {groups.length > 0 && (
              <Accordion key={report.checkedAt} allowsMultipleExpanded defaultExpandedKeys={groups.filter(([, l]) => l.length <= 20).map(([k]) => k)}>
                {groups.map(([k, issues]) => (
                  <AccordionItem key={k} id={k} title={t(`lint.k.${k}`)} count={issues.length}>
                    <ul className="lint-issues">
                      {issues.map((i, n) => (
                        <li key={n}>
                          <Link
                            href={`#/${encodeURIComponent(i.path)}`}
                            onClick={(e) => {
                              e.preventDefault();
                              onOpen(i.path);
                            }}
                          >
                            {i.path}
                          </Link>{" "}
                          <Text color="muted">{lintDetail(i)}</Text>
                        </li>
                      ))}
                    </ul>
                  </AccordionItem>
                ))}
              </Accordion>
            )}
          </>
        )}
        <UnusedAttachments folder={folder} unsaved={unsaved} onOpen={onOpen} onChanged={onChanged} />
      </div>
    </Modal>
  );
}

import { Glyph } from "./Glyph";
import {
  Accordion,
  AccordionItem,
  Alert,
  Badge,
  Button,
  Heading,
  Link,
  List,
  ListItem,
  NativeSelect,
  Segment,
  SegmentedControl,
  Text,
  Textarea,
} from "@develma/ui";
import { ArrowLeft } from "lucide-react";
import { ErrorAlert, NoteAlert } from "./forms";
import { useCallback, useEffect, useState } from "react";
import { api, review, type LintKind, type LintReport, type Proposal, type ProposalSummary } from "./api";
import { DiffView } from "./DiffView";
import { Modal, useCloseGuard } from "./Modal";
import { promptDialog } from "./dialog";
import { errorText } from "./toast";
import { fmtDateTime, t } from "./i18n";
import { UnusedAttachments } from "./UnusedAttachments";

const msg = errorText;

/** 변경 검토 대기열(W5): 에이전트 제안의 diff를 보고 승인·거절. */
export function ReviewPanel({ onClose, onChanged, onOpen }: { onClose: () => void; onChanged: () => void; onOpen: (p: string) => void }) {
  const [tab, setTab] = useState<"pending" | "done" | "settings">("pending");
  const [list, setList] = useState<ProposalSummary[]>([]);
  const [open, setOpen] = useState<Proposal | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [paths, setPaths] = useState("");
  const [savedPaths, setSavedPaths] = useState("");
  const pathsDirty = paths.trim() !== savedPaths.trim();

  const load = useCallback(async () => {
    try {
      const all = await review.list();
      setList(all);
    } catch (e) {
      setNote({ ok: false, text: msg(e) });
    }
  }, []);
  useEffect(() => {
    void load();
    review
      .settings()
      .then((s) => {
        setPaths(s.reviewPaths.join("\n"));
        setSavedPaths(s.reviewPaths.join("\n"));
      })
      .catch(() => undefined);
  }, [load]);

  const decide = async (p: ProposalSummary | Proposal, approve: boolean) => {
    try {
      if (approve) await review.approve(p.id);
      else {
        const reason = await promptDialog(t("review.rejectReason"), "", t("review.reject"));
        if (reason === null) return;
        await review.reject(p.id, reason);
      }
      setNote({ ok: true, text: approve ? t("review.approved", { message: p.message }) : t("review.rejected", { message: p.message }) });
      setOpen(null);
      await load();
      onChanged();
    } catch (e) {
      setNote({ ok: false, text: approve ? t("review.approveFailed", { message: msg(e) }) : msg(e) });
      await load();
    }
  };

  const pending = list.filter((p) => p.status === "pending");
  const done = list.filter((p) => p.status !== "pending");

  return (
    <Modal
      title={t("tool.review")}
      onClose={onClose}
      head={
        <SegmentedControl aria-label={t("tool.review")} value={tab} onChange={(v) => setTab(v as typeof tab)}>
          <Segment value="pending">{t("review.pending", { count: pending.length })}</Segment>
          <Segment value="done">{t("review.done")}</Segment>
          <Segment value="settings">{t("review.targets")}</Segment>
        </SegmentedControl>
      }
    >
      <PathsGuard dirty={pathsDirty} />
      <div className="admin-body">
        {note && <NoteAlert note={note} onClose={() => setNote(null)} />}
        {tab === "settings" && (
          <div>
            <Text as="p" color="muted">
              {t("review.targetsHint")}
            </Text>
            <Textarea
              className="paths-input"
              rows={6}
              value={paths}
              onChange={(e) => setPaths(e.target.value)}
              aria-label={t("review.targets")}
              placeholder={t("review.targetsPlaceholder")}
            />
            <div className="agent-actions">
              <Button
                onClick={async () => {
                  try {
                    const r = await review.saveSettings(
                      paths
                        .split("\n")
                        .map((s) => s.trim())
                        .filter(Boolean),
                    );
                    setPaths(r.reviewPaths.join("\n"));
                    setSavedPaths(r.reviewPaths.join("\n"));
                    setNote({ ok: true, text: r.reviewPaths.length ? t("review.targetsSaved", { list: r.reviewPaths.join(", ") }) : t("review.targetsNone") });
                  } catch (e) {
                    setNote({ ok: false, text: msg(e) });
                  }
                }}
              >
                {t("common.save")}
              </Button>
            </div>
          </div>
        )}
        {tab !== "settings" && !open && (
          <List divider wrap emptyState={<Text color="muted">{tab === "pending" ? t("review.noPending") : t("review.noDone")}</Text>}>
            {(tab === "pending" ? pending : done).map((p) => (
              <ListItem
                key={p.id}
                onClick={async () => setOpen(await review.get(p.id))}
                title={
                  <>
                    {p.message}{" "}
                    {p.stale && (
                      <Badge className="name-badge" color="warn">
                        {t("review.stale")}
                      </Badge>
                    )}
                    {p.status !== "pending" && (
                      <Badge className="name-badge" color={p.status === "approved" ? "success" : undefined}>
                        {p.status === "approved" ? t("review.statusApproved") : t("review.statusRejected")}
                      </Badge>
                    )}
                  </>
                }
              >
                {p.agent} · {fmtDateTime(p.createdAt)} · {p.files.map((f) => `${t(`review.change.${f.change}`)} ${f.path.split("/").pop()}`).join(", ")}
                {p.reason && ` · ${t("review.reason", { reason: p.reason })}`}
              </ListItem>
            ))}
          </List>
        )}
        {open && (
          <div>
            <div className="agent-actions">
              <Button color="neutral" onClick={() => setOpen(null)}>
                <Glyph of={ArrowLeft} /> {t("review.list")}
              </Button>
              <span className="spacer" />
              {open.status === "pending" && (
                <>
                  <Button onClick={() => decide(open, true)}>{t("review.approve")}</Button>
                  <Button color="danger" onClick={() => decide(open, false)}>
                    {t("review.reject")}
                  </Button>
                </>
              )}
            </div>
            <Heading level={3} size="title">
              {open.message}
            </Heading>
            <Text as="p" color="muted">
              {open.agent} · {fmtDateTime(open.createdAt)}
              {open.status !== "pending" &&
                ` · ${open.status === "approved" ? t("review.statusApproved") : t("review.statusRejected")}: ${open.decidedBy} ${fmtDateTime(open.decidedAt!)}`}
            </Text>
            {open.preview.map((f) => (
              <section key={f.path} className="diff-file">
                <div className="diff-head">
                  <Link
                    href={`#/${encodeURIComponent(f.path)}`}
                    onClick={(e) => {
                      e.preventDefault();
                      if (f.beforeHash !== null) onOpen(f.path);
                    }}
                  >
                    {f.path}
                  </Link>{" "}
                  <Text color="muted">
                    {f.beforeHash === null ? t("review.newFile") : f.afterHash === null ? t("review.change.delete") : t("review.change.modify")}
                  </Text>
                </div>
                {f.binary ? (
                  <Text as="p" color="muted">
                    {t("review.binary")}
                  </Text>
                ) : (
                  <DiffView before={f.before} after={f.after} />
                )}
              </section>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

function PathsGuard({ dirty }: { dirty: boolean }) {
  useCloseGuard(dirty ? { kind: "confirm", reason: t("review.targetsUnsaved") } : null);
  return null;
}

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
      setError(msg(e));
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
        <UnusedAttachments folder={folder} unsaved={unsaved} onOpen={onOpen} onChanged={onChanged} />
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {report && (
          <>
            <Text as="p" color="muted">
              {t("lint.summary", { date: fmtDateTime(report.checkedAt), scope: report.folder ?? t("lint.wholeVault"), count: report.issues.length })}
            </Text>
            {groups.length === 0 && <Alert color="success">{t("lint.none")}</Alert>}
            {groups.length > 0 && (
              <Accordion key={report.checkedAt} allowsMultipleExpanded defaultExpandedKeys={groups.filter(([, l]) => l.length <= 20).map(([k]) => k)}>
                {groups.map(([k, issues]) => (
                  <AccordionItem key={k} id={k} title={`${t(`lint.k.${k}`)} ${issues.length}`}>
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
      </div>
    </Modal>
  );
}

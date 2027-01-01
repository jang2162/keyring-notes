import { Button, Field, Heading, Kbd, List, ListItem, RelativeTime, Text, TextInput } from "@develma/ui";
import { flattenNodes, type VaultNode } from "@keyring-notes/core";
import { FolderOpen, House, RefreshCw, Trash2 } from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import type { ProposalSummary } from "./api";
import { isGeneratedNote } from "./childSortUi";
import { Glyph } from "./Glyph";
import { t } from "./i18n";
import { LogoMark } from "./Logo";
import { OpenMark } from "./OpenMark";
import { placeLabel } from "./pathLabel";
import { changeSummary, filesName } from "./Review";
import { formatCombo } from "./shortcuts";
import { errorText, toastError } from "./toast";
import { isTouch } from "./touch";
import { stemOf } from "./Tree";
import { useViewedVersion, viewedSnapshot } from "./viewed";
import { DRAG_SELF } from "./windowChrome";

const PROPOSALS = 5;
const OPENED = 8;
const CHANGED = 6;

/** 최근에 바뀐 차례의 노트. 워크스페이스의 노트와, 다른 노트가 바뀔 때마다 저절로 바뀌는 위키의 목차는 뺀다 */
export function changedNotes(nodes: VaultNode[], workspace: string | null): { path: string; at: number }[] {
  return flattenNodes(nodes)
    .filter((n) => n.note && n.edited !== undefined && n.path.includes("/") && (!workspace || n.path.startsWith(`${workspace}/`)) && !isGeneratedNote(n.note))
    .map((n) => ({ path: n.note!, at: n.edited! }))
    .sort((a, b) => b.at - a.at);
}

interface HomeProps {
  workspace: string | null;
  wsIcon: string | null;
  recent: string[];
  /** 고정한 노드(노트 경로가 아니라 노드 경로) */
  pinned: string[];
  nodes: VaultNode[];
  tabs: string[];
  /** 사람을 기다리는 제안 */
  proposals: ProposalSummary[];
  /** 노트 목록을 받았다. 받기 전에는 워크스페이스가 없는지 모른다 */
  ready: boolean;
  hasWorkspace: boolean;
  local: boolean;
  keyOf: (id: string) => string | undefined;
  /** 좁은 화면에서는 탭 줄도 문서 머리도 없어 창을 끌 곳이 없다 — 홈의 빈 바탕을 끌게 한다 */
  dragWindow: boolean;
  onOpen: (p: string) => void;
  onOpenNode: (node: string) => void;
  onNew: () => void;
  onQuick: () => void;
  /** 그 제안부터 변경 검토를 연다. null 이면 목록만 */
  onReview: (id: string | null) => void;
  onTrash: () => void;
  /** 워크스페이스를 만들고 첫 노트를 연다 */
  onStart: (name: string) => Promise<void>;
  onSync: () => void;
  /** 맥 앱에서 다른 볼트 폴더를 고른다 */
  onFolder?: () => void | Promise<void>;
}

/** 보고 있는 노트가 없을 때의 화면 */
export function Home(p: HomeProps) {
  return (
    <div className="home" {...(p.dragWindow ? DRAG_SELF : {})}>
      <div className="home-inner">
        <Heading level={1} size="sm">
          {p.workspace ? (
            <>
              {p.wsIcon ? (
                <span className="doc-icon" aria-hidden>
                  {p.wsIcon}
                </span>
              ) : (
                <House size={22} aria-hidden />
              )}{" "}
              {p.workspace}
            </>
          ) : (
            <>
              <LogoMark size={24} /> Keyring Notes
            </>
          )}
        </Heading>
        {p.hasWorkspace ? <Lists {...p} /> : p.ready && <FirstRun {...p} />}
        {p.local && (
          <Text as="p" color="muted">
            {t("home.localHint")}
          </Text>
        )}
      </div>
    </div>
  );
}

function Lists({ workspace, recent, pinned, nodes, tabs, proposals, keyOf, onOpen, onOpenNode, onNew, onQuick, onReview, onTrash }: HomeProps) {
  const k = (id: string) => (keyOf(id) && !isTouch() ? <Kbd size="sm">{formatCombo(keyOf(id))}</Kbd> : undefined);
  useViewedVersion();
  const viewedAt = viewedSnapshot();
  const opened = recent.slice(0, OPENED);
  const changed = useMemo(() => changedNotes(nodes, workspace), [nodes, workspace]).filter((n) => !opened.includes(n.path));
  const note = (path: string, at: number | undefined, open: () => void) => (
    <Row key={path} title={stemOf(path)} open={tabs.includes(path)} at={at} onClick={open}>
      {placeLabel(path)}
    </Row>
  );
  return (
    <>
      <div className="home-actions">
        <Button endIcon={k("new")} onClick={onNew}>
          {t("tree.newNote")}
        </Button>
        <Button color="neutral" endIcon={k("quick-open")} onClick={onQuick}>
          {t("home.quick")}
        </Button>
      </div>
      {proposals.length > 0 && (
        <Section title={t("home.review", { count: proposals.length })}>
          <List flush>
            {proposals.slice(0, PROPOSALS).map((p) => (
              <Row key={p.id} title={filesName(p.files)} at={p.createdAt} onClick={() => onReview(p.id)}>
                {[p.agent, changeSummary(p.files), p.files.length === 1 ? placeLabel(p.files[0]!.path) : ""].filter(Boolean).join(" · ")}
              </Row>
            ))}
          </List>
          {proposals.length > PROPOSALS && (
            <Button size="sm" color="neutral" buttonStyle="plain" onClick={() => onReview(null)}>
              {t("home.reviewAll")}
            </Button>
          )}
        </Section>
      )}
      {pinned.length > 0 && (
        <Section title={t("home.pinned")}>
          <List flush>{pinned.map((n) => note(`${n}.md`, undefined, () => onOpenNode(n)))}</List>
        </Section>
      )}
      {opened.length > 0 && (
        <Section title={t("home.recent")}>
          <List flush>{opened.map((p) => note(p, viewedAt(p), () => onOpen(p)))}</List>
        </Section>
      )}
      {changed.length > 0 && (
        <Section title={t("home.changed")}>
          <List flush>{changed.slice(0, CHANGED).map((n) => note(n.path, n.at, () => onOpen(n.path)))}</List>
        </Section>
      )}
      <Button color="neutral" buttonStyle="plain" className="home-trash" startIcon={<Glyph of={Trash2} />} onClick={onTrash}>
        {t("tool.trash")}
      </Button>
    </>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <Heading level={2} size="title">
      {title}
    </Heading>
    {children}
  </section>
);

function Row({
  title,
  open,
  at,
  onClick,
  children,
}: {
  title: string;
  open?: boolean;
  at: number | string | undefined;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <ListItem
      title={
        <>
          {title}
          {open && <OpenMark />}
        </>
      }
      action={
        at !== undefined && (
          <Text color="muted" size="sm">
            <RelativeTime value={at} />
          </Text>
        )
      }
      onClick={onClick}
    >
      {children}
    </ListItem>
  );
}

/** 워크스페이스가 하나도 없을 때. 이름만 정하면 첫 노트에서 시작한다 */
function FirstRun({ local, onStart, onSync, onFolder }: HomeProps) {
  const [name, setName] = useState(() => t("home.firstDefault"));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await onStart(name.trim());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Text as="p">{t("home.firstHint")}</Text>
      <form className="first-run" onSubmit={(e) => void submit(e)}>
        <Field label={t("home.firstName")} isInvalid={!!error} errorMessage={error}>
          <TextInput value={name} onChange={(e) => setName(e.target.value)} autoFocus={!isTouch()} />
        </Field>
        <Button type="submit" loading={busy}>
          {t("home.firstStart")}
        </Button>
      </form>
      {local && (
        <Section title={t("home.firstHave")}>
          <div className="home-actions">
            <Button color="neutral" startIcon={<Glyph of={RefreshCw} />} onClick={onSync}>
              {t("home.firstSync")}
            </Button>
            {onFolder && (
              <Button color="neutral" startIcon={<Glyph of={FolderOpen} />} onClick={() => void Promise.resolve(onFolder()).catch(toastError)}>
                {t("home.firstFolder")}
              </Button>
            )}
          </div>
        </Section>
      )}
    </>
  );
}

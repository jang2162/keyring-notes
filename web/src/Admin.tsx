import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  Cell,
  Checkbox,
  Code,
  CodeBlock,
  Column,
  CopyField,
  DescriptionItem,
  DescriptionList,
  Field,
  FileTrigger,
  Grid,
  Heading,
  IconButton,
  Link,
  List,
  ListItem,
  NativeSelect,
  Row,
  SettingsGroup,
  SettingsRow,
  Stat,
  Switch,
  Table,
  TableBody,
  TableHeader,
  Text,
  TextInput,
} from "@develma/ui";
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Activity, Archive, Bot, Download, MonitorSmartphone, Shield, Workflow, X, Share2 } from "lucide-react";
import {
  admin,
  automation,
  passkeySupported,
  type AdminStatus,
  type AgentInfo,
  type BackupInfo,
  type BackupSettings,
  type DeliveryInfo,
  type DeviceInfo,
  type JobInfo,
  type Level,
  type PasskeyInfo,
  type RemoteBackupInfo,
  type UpdateInfo,
  type WebhookInfo,
} from "./api";
import { agentGroups, issuedNames, unconfirmedRemoved } from "./agentGroups";
import { fmtBytes, fmtDate, fmtDateTime, fmtNumber, t } from "./i18n";
import { chooseDialog, confirmDialog } from "./dialog";
import { ErrorAlert, NoteAlert, Password } from "./forms";
import { SharesView } from "./Share";
import { useCloseGuard } from "./Modal";
import { errorText } from "./toast";

const LEVELS: Level[] = ["hidden", "read", "append", "write", "delete", "issue"];

function levelLabel(l: Level): string {
  switch (l) {
    case "hidden":
      return t("admin.agents.level.hidden");
    case "read":
      return t("admin.agents.level.read");
    case "append":
      return t("admin.agents.level.append");
    case "write":
      return t("admin.agents.level.write");
    case "delete":
      return t("admin.agents.level.delete");
    case "issue":
      return t("admin.agents.level.issue");
  }
}

function kindLabel(k: BackupInfo["kind"]): string {
  switch (k) {
    case "auto":
      return t("admin.backup.kind.auto");
    case "manual":
      return t("admin.backup.kind.manual");
    case "pre-restore":
      return t("admin.backup.kind.preRestore");
  }
}

function when(iso: string | null | undefined): string {
  if (!iso) return "-";
  return fmtDateTime(iso);
}

function duration(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d ? t("admin.status.uptimeDays", { d, h }) : h ? t("admin.status.uptimeHours", { h, m }) : t("admin.status.uptimeMinutes", { m });
}

/** 메시지의 {이름} 자리에 코드 조각(<code>)을 끼운다. 메시지에는 HTML을 넣지 않는다 */
function withCode(text: string, codes: Record<string, string>): ReactNode {
  return text.split(/\{(\w+)\}/).map((part, i) => (i % 2 ? <Code key={i}>{codes[part] ?? part}</Code> : part));
}

/** 설정 모달의 "서버" 묶음(소유자만, 로컬 모드에서는 숨김). keywords: 설정 검색이 이 묶음을 찾는 말 */
/** 설정 모달의 "서버" 묶음(이름·검색 낱말은 메시지 키) */
export const SERVER_SECTIONS = [
  { id: "server-status", label: "server.section.status", icon: Activity, keywords: "server.section.statusKeywords" },
  { id: "server-agents", label: "server.section.agents", icon: Bot, keywords: "server.section.agentsKeywords" },
  { id: "server-shares", label: "server.section.shares", icon: Share2, keywords: "server.section.sharesKeywords" },
  { id: "server-devices", label: "server.section.devices", icon: MonitorSmartphone, keywords: "server.section.devicesKeywords" },
  { id: "server-backups", label: "server.section.backups", icon: Archive, keywords: "server.section.backupsKeywords" },
  { id: "server-automation", label: "server.section.automation", icon: Workflow, keywords: "server.section.automationKeywords" },
  { id: "server-update", label: "server.section.update", icon: Download, keywords: "server.section.updateKeywords" },
  { id: "server-security", label: "server.section.security", icon: Shield, keywords: "server.section.securityKeywords" },
] as const;
export type ServerSection = (typeof SERVER_SECTIONS)[number]["id"];

export function ServerSettings({ section, folders, onOpen }: { section: ServerSection; folders: string[]; onOpen?: (path: string) => void }) {
  switch (section) {
    case "server-status":
      return <StatusView />;
    case "server-agents":
      return <AgentsView folders={folders} />;
    case "server-shares":
      return <SharesView onOpen={onOpen} />;
    case "server-devices":
      return <DevicesView />;
    case "server-backups":
      return <BackupsView />;
    case "server-automation":
      return <AutomationView />;
    case "server-update":
      return <UpdateView />;
    case "server-security":
      return <SecurityView />;
  }
}

function StatusView() {
  const [s, setS] = useState<AdminStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      admin
        .status()
        .then(setS)
        .catch((e) => setError(errorText(e))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const again = () => {
    setError(null);
    void load();
  };
  if (error) return <ErrorAlert action={<Button size="sm" color="neutral" label={t("common.retry")} onClick={again} />}>{error}</ErrorAlert>;
  if (!s)
    return (
      <Text as="p" color="muted">
        {t("common.loading")}
      </Text>
    );
  const diskUsed = s.disk ? 1 - s.disk.freeBytes / s.disk.totalBytes : null;
  const warnings: string[] = [];
  if (!s.security.https && !["localhost", "127.0.0.1"].includes(location.hostname)) warnings.push(t("admin.status.warnHttp"));
  if (location.hostname !== "localhost" && location.hostname !== "127.0.0.1" && !s.security.allowedHosts?.length) warnings.push(t("admin.status.warnHosts"));
  if (s.backups.lastError) warnings.push(t("admin.status.warnBackupFailed", { error: s.backups.lastError }));
  if (s.storage?.remoteBackups?.lastError) warnings.push(t("admin.status.warnS3Upload", { error: s.storage.remoteBackups.lastError }));
  if (s.storage?.blobs?.pending)
    warnings.push(t("admin.status.warnBlobsPending", { count: s.storage.blobs.pending, error: s.storage.blobs.lastError ?? "" }).trim());
  if (!s.backups.last) warnings.push(t("admin.status.warnNoBackup"));
  if (diskUsed !== null && diskUsed > 0.9) warnings.push(t("admin.status.warnDisk", { percent: Math.round(diskUsed * 100) }));
  return (
    <div>
      {warnings.length > 0 && (
        <Alert color="warn">
          {warnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </Alert>
      )}
      <Grid minColWidth="md" gap="sm">
        {s.app && (
          <StatCard
            label={t("admin.status.version")}
            value={s.app.version}
            sub={t("admin.status.versionSub", { node: s.app.node, uptime: duration(s.app.uptimeSec), memory: s.app.memoryMb })}
          />
        )}
        <StatCard
          label={t("admin.status.notes")}
          value={fmtNumber(s.vault.documents)}
          sub={[
            t("admin.status.files", { count: s.vault.files }),
            fmtBytes(s.vault.bytes),
            t("admin.status.topics", { count: s.vault.topics, wiki: s.vault.wikiTopics.length }),
          ].join(" · ")}
        />
        <StatCard
          label={t("admin.status.history")}
          value={t("admin.status.commits", { count: s.history.commits })}
          sub={s.history.last ? t("admin.status.lastCommit", { author: s.history.last.author, date: when(s.history.last.date) }) : "-"}
        />
        <StatCard
          label={t("admin.status.disk")}
          value={s.disk ? t("admin.status.free", { size: fmtBytes(s.disk.freeBytes) }) : "-"}
          sub={
            s.disk
              ? t("admin.status.diskSub", { total: fmtBytes(s.disk.totalBytes), history: fmtBytes(s.history.bytes), index: fmtBytes(s.index.bytes) })
              : undefined
          }
        />
        <StatCard
          label={t("admin.status.backups")}
          value={s.backups.last ? when(s.backups.last.createdAt) : t("common.none")}
          sub={[
            t("admin.status.backupCount", { count: s.backups.count }),
            s.backups.settings.enabled
              ? t("admin.status.autoEvery", { hours: s.backups.settings.intervalHours, next: when(s.backups.next) })
              : t("admin.status.autoOff"),
          ].join(" · ")}
        />
        {s.storage?.s3 && (
          <StatCard
            label="S3"
            value={s.storage.blobs ? t("admin.status.attachments", { count: s.storage.blobs.count }) : t("admin.status.remoteBackup")}
            sub={[
              s.storage.s3,
              s.storage.remoteBackups?.encrypted ? t("admin.status.encrypted") : t("admin.status.notEncrypted"),
              s.storage.blobs
                ? [
                    fmtBytes(s.storage.blobs.bytes),
                    t("admin.status.minSize", { size: fmtBytes(s.storage.blobs.minBytes) }),
                    s.storage.blobs.pending ? t("admin.status.pendingUpload", { count: s.storage.blobs.pending }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : null,
              s.storage.remoteBackups?.lastUpload ? t("admin.status.lastUpload", { date: when(s.storage.remoteBackups.lastUpload) }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        )}
        <StatCard
          label={t("admin.status.agents")}
          value={t("admin.status.agentCount", { count: s.agents.length })}
          sub={s.agents.map((a) => `${a.name}${a.lastUsed ? ` (${when(a.lastUsed)})` : ""}`).join(", ") || "-"}
        />
      </Grid>
      <DescriptionList size="sm">
        {s.vault.path && (
          <DescriptionItem term={t("admin.status.vault")}>
            <Code>{s.vault.path}</Code>
          </DescriptionItem>
        )}
        {s.backups.dir && (
          <DescriptionItem term={t("admin.status.backupFolder")}>
            <Code>{s.backups.dir}</Code>
          </DescriptionItem>
        )}
        <DescriptionItem term={t("admin.status.publicUrl")}>{s.security.publicUrl ?? "-"}</DescriptionItem>
        <DescriptionItem term={t("admin.status.connection")}>{s.security.https ? "HTTPS" : "HTTP"}</DescriptionItem>
      </DescriptionList>
      <Button color="neutral" onClick={() => void load()}>
        {t("admin.status.refresh")}
      </Button>
    </div>
  );
}

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card>
      <CardBody>
        <Stat label={label} value={value} size="sm">
          {sub}
        </Stat>
      </CardBody>
    </Card>
  );
}

function TokenNotice({ name, token, onClose }: { name: string; token: string; onClose: () => void }) {
  const url = `${location.origin}/mcp`;
  const snippet = JSON.stringify({ mcpServers: { keyring: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
  return (
    <Alert color="warn" onClose={onClose} closeLabel={t("common.close")}>
      <div className="admin-stack">
        <div>
          {t("admin.token.intro", { name })} <strong>{t("admin.token.onlyNow")}</strong> {t("admin.token.pasteNow")}
        </div>
        <Copyable value={token} label={t("admin.token.copy")} />
        <div>{t("admin.token.example")}</div>
        <Copyable value={snippet} rows={snippet.split("\n").length} label={t("admin.token.copyConfig")} />
      </div>
    </Alert>
  );
}

function Copyable({ value, label, rows }: { value: string; label: string; rows?: number }) {
  return <CopyField value={value} rows={rows} aria-label={label} copyLabel={label} copiedLabel={t("common.copied")} failedLabel={t("common.copyFailed")} />;
}

/** 데스크톱·모바일 앱 기기. 앱에서 서버 주소와 비밀번호로 연결하면 여기에 생긴다. */
function DevicesView() {
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      admin
        .devices()
        .then(setDevices)
        .catch((e) => setError(errorText(e))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const remove = async (d: DeviceInfo) => {
    if (!(await confirmDialog(t("admin.devices.confirmRemove", { name: d.name }), t("admin.devices.disconnect"), { danger: true }))) return;
    try {
      await admin.removeDevice(d.id);
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <div>
      <Text as="p" color="muted">
        {t("admin.devices.intro")}
      </Text>
      {error && <ErrorAlert onClose={() => setError(null)}>{error}</ErrorAlert>}
      {devices.length === 0 && (
        <Text as="p" color="muted">
          {t("admin.devices.empty")}
        </Text>
      )}
      {devices.length > 0 && (
        <Table narrow="stack" aria-label={t("server.section.devices")}>
          <TableHeader>
            <Column isRowHeader>{t("admin.devices.device")}</Column>
            <Column>{t("admin.devices.registered")}</Column>
            <Column>{t("admin.devices.lastAccess")}</Column>
            <Column align="end">{t("admin.actions")}</Column>
          </TableHeader>
          <TableBody>
            {devices.map((d) => (
              <Row key={d.id} id={d.id}>
                <Cell>{d.name}</Cell>
                <Cell nowrap>{d.createdAt ? fmtDateTime(d.createdAt) : "-"}</Cell>
                <Cell nowrap>{d.lastUsed ? fmtDateTime(d.lastUsed) : "-"}</Cell>
                <Cell align="end">
                  <Button size="sm" color="danger" onClick={() => void remove(d)}>
                    {t("admin.devices.disconnect")}
                  </Button>
                </Cell>
              </Row>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

function AgentsView({ folders }: { folders: string[] }) {
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<{ name: string; token: string } | null>(null);
  // 토큰은 지금만 볼 수 있다: 모르고 닫지 않게
  useCloseGuard(token ? { kind: "confirm", reason: t("admin.agents.tokenGuard", { name: token.name }) } : null);
  const load = useCallback(
    () =>
      admin
        .agents()
        .then(setAgents)
        .catch((e) => setError(errorText(e))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => agentGroups(agents), [agents]);

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem("name") as HTMLInputElement;
    try {
      setToken(await admin.createAgent(input.value.trim()));
      input.value = "";
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div>
      <Text as="p" color="muted">
        {t("admin.agents.intro")}
      </Text>
      {error && <ErrorAlert onClose={() => setError(null)}>{error}</ErrorAlert>}
      {token && <TokenNotice {...token} onClose={() => setToken(null)} />}
      <form className="inline-form" onSubmit={create}>
        <TextInput
          name="name"
          aria-label={t("admin.agents.namePlaceholder")}
          placeholder={t("admin.agents.namePlaceholder")}
          pattern="[a-z0-9][a-z0-9_\-]{0,63}"
          required
        />
        <Button color="neutral" type="submit">
          {t("common.create")}
        </Button>
      </form>
      <datalist id="folder-list">
        <option value="/" />
        {folders.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      {agents.length === 0 && (
        <Text as="p" color="muted">
          {t("admin.agents.empty")}
        </Text>
      )}
      {groups.map(({ agent, children }) => (
        <div key={agent.name}>
          <AgentCard agent={agent} childNames={children.map((c) => c.name)} onToken={setToken} onChanged={load} onError={setError} />
          {children.length > 0 && (
            <div className="agent-children">
              {children.map((c) => (
                <AgentCard key={c.name} agent={c} childNames={[]} onToken={setToken} onChanged={load} onError={setError} />
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function AgentCard({
  agent,
  childNames,
  onToken,
  onChanged,
  onError,
}: {
  agent: AgentInfo;
  /** 이 에이전트가 발급한 하위 토큰 이름(재발급 안내용. 삭제 확인은 직전에 새로 불러온 목록을 쓴다) */
  childNames: string[];
  onToken: (t: { name: string; token: string }) => void;
  onChanged: () => void;
  onError: (e: string) => void;
}) {
  const isChild = !!agent.issuedBy;
  const initial = useMemo(() => Object.entries(agent.rules).map(([path, level]) => ({ path, level })), [agent.rules]);
  const [rows, setRows] = useState(initial);
  const [saved, setSaved] = useState(true);
  useCloseGuard(saved ? null : { kind: "confirm", reason: t("admin.agents.unsaved", { name: agent.name }) });
  useEffect(() => {
    setRows(initial);
    setSaved(true);
  }, [initial]);

  const update = (i: number, patch: Partial<{ path: string; level: Level }>) => {
    setRows((r) => r.map((row, j) => (j === i ? { ...row, ...patch } : row)));
    setSaved(false);
  };

  const save = async () => {
    const rules: Record<string, Level> = {};
    for (const r of rows) if (r.path.trim()) rules[r.path.trim()] = r.level;
    try {
      await admin.setRules(agent.name, rules);
      setSaved(true);
      onChanged();
    } catch (e) {
      onError(errorText(e));
    }
  };

  return (
    <Card className="agent-card">
      <CardBody>
        <div className="agent-head">
          <strong>{agent.name}</strong>
          {agent.issuedBy && <Text color="muted">{t("admin.agents.issuedBy", { name: agent.issuedBy })}</Text>}
          <Text color="muted">
            {t("admin.agents.meta", {
              created: agent.createdAt ? fmtDate(agent.createdAt) : "-",
              last: agent.lastUsed ? when(agent.lastUsed) : t("admin.agents.noAccess"),
            })}
          </Text>
          <span className="spacer" />
          <Button
            color="neutral"
            onClick={async () => {
              const ask =
                childNames.length > 0 ? t("admin.agents.confirmRotateIssuer", { name: agent.name }) : t("admin.agents.confirmRotate", { name: agent.name });
              if (!(await confirmDialog(ask, t("admin.agents.rotate"), { danger: true }))) return;
              try {
                onToken(await admin.rotate(agent.name));
              } catch (e) {
                onError(errorText(e));
              }
            }}
          >
            {t("admin.agents.rotate")}
          </Button>
          <Button
            color="danger"
            onClick={async () => {
              // 화면을 연 뒤 발급자가 하위 토큰을 더 만들었을 수 있으니 확인 직전에 새로 불러온다. 못 불러오면 지우지 않는다
              let children: string[];
              try {
                children = issuedNames(await admin.agents(), agent.name);
              } catch (e) {
                onError(errorText(e));
                return;
              }
              const ask =
                children.length > 0
                  ? t("admin.agents.confirmRemoveWithChildren", { name: agent.name, children: children.join(", ") })
                  : t("admin.agents.confirmDelete", { name: agent.name });
              if (!(await confirmDialog(ask, t("common.delete"), { danger: true }))) return;
              try {
                const { removed } = await admin.removeAgent(agent.name);
                onChanged();
                // 확인과 삭제 사이에 발급된 것까지 서버가 함께 지웠으면 알린다
                const extra = unconfirmedRemoved(removed, children);
                if (extra.length > 0) onError(t("admin.agents.removedUnconfirmed", { children: extra.join(", ") }));
              } catch (e) {
                onError(errorText(e));
              }
            }}
          >
            {t("common.delete")}
          </Button>
        </div>
        {rows.length === 0 ? (
          <Text as="p" color="muted">
            {t("admin.agents.noRules")}
          </Text>
        ) : (
          <div className="rules" role="group" aria-label={t("admin.agents.permission")}>
            {rows.map((r, i) => (
              <div key={i} className="rule">
                <TextInput
                  className="rule-path"
                  list="folder-list"
                  aria-label={t("admin.agents.path")}
                  value={r.path}
                  placeholder={t("admin.agents.pathPlaceholder")}
                  onChange={(e) => update(i, { path: e.target.value })}
                />
                <NativeSelect
                  className="rule-level"
                  aria-label={t("admin.agents.permission")}
                  value={r.level}
                  onChange={(e) => update(i, { level: e.target.value as Level })}
                >
                  {LEVELS.map((l) => (
                    // 하위 토큰은 issue 를 가질 수 없다(서버도 child_cannot_issue 로 막는다)
                    <option key={l} value={l} disabled={isChild && l === "issue"}>
                      {levelLabel(l)}
                    </option>
                  ))}
                </NativeSelect>
                <IconButton
                  label={t("admin.agents.removeRule")}
                  icon={<X size={16} aria-hidden />}
                  onClick={() => {
                    setRows((rs) => rs.filter((_, j) => j !== i));
                    setSaved(false);
                  }}
                />
              </div>
            ))}
          </div>
        )}
        <div className="agent-actions">
          <Button
            color="neutral"
            onClick={() => {
              setRows((r) => [...r, { path: "", level: "read" }]);
              setSaved(false);
            }}
          >
            {t("admin.agents.addRule")}
          </Button>
          <Button disabled={saved} onClick={save}>
            {saved ? t("admin.agents.saved") : t("common.save")}
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

function BackupsView() {
  // null: 아직 받지 못했다. 빈 목록과 가른다 — 실패를 「백업이 없습니다」 로 보이면 백업이 사라진 줄 안다
  const [list, setList] = useState<BackupInfo[] | null>(null);
  const [settings, setSettings] = useState<BackupSettings | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useCloseGuard(
    busy
      ? {
          kind: "block",
          reason: busy === "restore" ? t("admin.backup.busyRestore") : busy === "upload" ? t("admin.backup.busyUpload") : t("admin.backup.busy"),
        }
      : null,
  );
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [remote, setRemote] = useState<{ configured: boolean; location?: string | null; backups: RemoteBackupInfo[]; lastError?: string | null } | null>(null);
  const load = useCallback(
    () =>
      Promise.all([
        admin.backups().then((r) => {
          setList(r.backups);
          setSettings(r.settings);
        }),
        admin.remoteBackups().then(setRemote),
      ]).catch((e) => setNote({ ok: false, text: errorText(e) })),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (label: string, fn: () => Promise<string>) => {
    setBusy(label);
    setNote(null);
    try {
      setNote({ ok: true, text: await fn() });
      await load();
    } catch (e) {
      setNote({ ok: false, text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };

  const upload = ([file]: File[]) => void run("upload", async () => t("admin.backup.uploaded", { name: (await admin.upload(file)).name }));

  const saveSettings = (patch: Partial<BackupSettings>) =>
    run("settings", async () => {
      const r = await admin.backupSettings(patch);
      setSettings(r.settings);
      return t("admin.backup.settingsSaved");
    });

  const remove = async (b: BackupInfo) => {
    if (!(await confirmDialog(t("admin.backup.confirmDelete", { name: b.name }), t("common.delete"), { danger: true }))) return;
    await run("remove", async () => (await admin.removeBackup(b.name), t("admin.backup.deleted")));
  };

  const restore = async (b: BackupInfo) => {
    const scope = b.includesConfig
      ? await chooseDialog(t("admin.backup.confirmConfig"), { value: "config", label: t("admin.backup.withConfig") }, [
          { value: "notes", label: t("admin.backup.notesOnly") },
        ])
      : "notes";
    if (scope === null) return;
    const withConfig = scope === "config";
    if (!(await confirmDialog(t("admin.backup.confirmRestore", { date: when(b.createdAt) }), t("admin.backup.restore"), { danger: true }))) return;
    void run("restore", async () => {
      const r = await admin.restore(b.name, withConfig);
      const a = r.attachments;
      const parts = [t("admin.backup.restored", { head: r.restoredHead.slice(0, 7) })];
      if (a) {
        parts.push(
          a.missing.length
            ? t("admin.backup.restoreAttachmentsMissing", {
                downloaded: a.downloaded.length,
                removed: a.removed.length,
                missing: a.missing.length,
                names: `${a.missing.slice(0, 3).join(", ")}${a.missing.length > 3 ? " …" : ""}`,
              })
            : t("admin.backup.restoreAttachments", { downloaded: a.downloaded.length, removed: a.removed.length }),
        );
      }
      if (r.preRestoreBackup) parts.push(t("admin.backup.restoredUndo", { name: r.preRestoreBackup }));
      if (r.configRestored) parts.push(t("admin.backup.restoredConfig"));
      return parts.join(" ");
    });
  };

  return (
    <div>
      <Text as="p" color="muted">
        {t("admin.backup.intro")}
      </Text>
      {settings && (
        <SettingsGroup
          title={
            <Heading level={3} size="title">
              {t("admin.backup.auto")}
            </Heading>
          }
          description={t("admin.backup.autoHint")}
        >
          <SettingsRow label={t("admin.enable")} isDisabled={busy !== null}>
            <Switch isSelected={settings.enabled} onChange={(v) => void saveSettings({ enabled: v })} />
          </SettingsRow>
          <SettingsRow label={t("admin.backup.interval")} isDisabled={busy !== null}>
            <CountInput value={settings.intervalHours} max={720} onCommit={(v) => void saveSettings({ intervalHours: v })} />
          </SettingsRow>
          <SettingsRow label={t("admin.backup.keep")} isDisabled={busy !== null}>
            <CountInput value={settings.keep} max={365} onCommit={(v) => void saveSettings({ keep: v })} />
          </SettingsRow>
          <SettingsRow label={t("admin.backup.includeConfig")} isDisabled={busy !== null}>
            <Switch isSelected={settings.includeConfig} onChange={(v) => void saveSettings({ includeConfig: v })} />
          </SettingsRow>
          {remote?.configured && (
            <SettingsRow label={t("admin.backup.remote")} isDisabled={busy !== null}>
              <Switch isSelected={settings.remote} onChange={(v) => void saveSettings({ remote: v })} />
            </SettingsRow>
          )}
          {remote?.configured && (
            <SettingsRow label={t("admin.backup.remoteKeep")} isDisabled={busy !== null}>
              <CountInput value={settings.remoteKeep} max={3650} onCommit={(v) => void saveSettings({ remoteKeep: v })} />
            </SettingsRow>
          )}
        </SettingsGroup>
      )}
      <div className="agent-actions">
        <Button disabled={busy !== null} onClick={() => run("create", async () => t("admin.backup.created", { name: (await admin.createBackup()).name }))}>
          {busy === "create" ? t("admin.backup.running") : t("admin.backup.now")}
        </Button>
        <FileTrigger acceptedFileTypes={[".gz", ".tgz", "application/gzip"]} onSelect={upload} onReject={upload}>
          <Button color="neutral" disabled={busy !== null}>
            {t("admin.backup.upload")}
          </Button>
        </FileTrigger>
      </div>
      {busy === "restore" && (
        <Text as="p" color="muted">
          {t("admin.backup.restoring")}
        </Text>
      )}
      {note && <NoteAlert note={note} />}
      {!list && !note && (
        <Text as="p" color="muted">
          {t("common.loading")}
        </Text>
      )}
      {list && (
        <Table narrow="stack" aria-label={t("server.section.backups")}>
          <TableHeader>
            <Column isRowHeader>{t("admin.backup.createdAt")}</Column>
            <Column>{t("admin.backup.type")}</Column>
            <Column align="end">{t("admin.backup.size")}</Column>
            <Column align="end">{t("admin.backup.commits")}</Column>
            <Column>{t("admin.backup.config")}</Column>
            <Column align="end">{t("admin.actions")}</Column>
          </TableHeader>
          <TableBody dependencies={[busy]} renderEmptyState={() => t("admin.backup.empty")}>
            {list.map((b) => (
              <Row key={b.name} id={b.name}>
                <Cell nowrap>
                  <span title={b.name}>{when(b.createdAt)}</span>
                </Cell>
                <Cell nowrap>{kindLabel(b.kind)}</Cell>
                <Cell align="end" nowrap>
                  {fmtBytes(b.size)}
                </Cell>
                <Cell align="end" nowrap>
                  {fmtNumber(b.commits)} <Text color="muted">{b.head?.slice(0, 7)}</Text>
                </Cell>
                <Cell nowrap>{b.includesConfig ? t("admin.backup.included") : "-"}</Cell>
                <Cell align="end">
                  <span className="row-actions">
                    <Button size="sm" color="neutral" href={admin.downloadUrl(b.name)} download={b.name}>
                      {t("admin.backup.download")}
                    </Button>
                    <Button size="sm" color="neutral" disabled={busy !== null} onClick={() => void restore(b)}>
                      {t("admin.backup.restore")}
                    </Button>
                    <Button size="sm" color="danger" disabled={busy !== null} onClick={() => void remove(b)}>
                      {t("common.delete")}
                    </Button>
                  </span>
                </Cell>
              </Row>
            ))}
          </TableBody>
        </Table>
      )}

      {remote && (
        <Heading level={3} size="title">
          {t("admin.backup.s3Title")}
        </Heading>
      )}
      {!remote ? null : !remote.configured ? (
        <Text as="p" color="muted">
          {t("admin.backup.s3Setup")}
        </Text>
      ) : (
        <>
          <Text as="p" color="muted">
            {t("admin.backup.s3Hint", { location: remote.location ?? "S3" })}
          </Text>
          {remote.lastError && <ErrorAlert>{remote.lastError}</ErrorAlert>}
          <Table narrow="stack" aria-label={t("admin.backup.s3Title")}>
            <TableHeader>
              <Column isRowHeader>{t("admin.backup.backup")}</Column>
              <Column>{t("admin.backup.type")}</Column>
              <Column align="end">{t("admin.backup.size")}</Column>
              <Column>{t("admin.backup.uploadedAt")}</Column>
              <Column align="end">{t("admin.actions")}</Column>
            </TableHeader>
            <TableBody dependencies={[busy]} renderEmptyState={() => t("admin.backup.s3Empty")}>
              {remote.backups.map((b) => (
                <Row key={b.name} id={b.name}>
                  <Cell>{b.name}</Cell>
                  <Cell nowrap>{kindLabel(b.kind)}</Cell>
                  <Cell align="end" nowrap>
                    {fmtBytes(b.size)}
                  </Cell>
                  <Cell nowrap>{b.uploadedAt ? when(b.uploadedAt) : "-"}</Cell>
                  <Cell align="end">
                    {b.local ? (
                      <Text color="muted">{t("admin.backup.alsoLocal")}</Text>
                    ) : (
                      <Button
                        size="sm"
                        color="neutral"
                        disabled={busy !== null}
                        onClick={() => void run("fetch", async () => t("admin.backup.fetched", { name: (await admin.fetchRemote(b.name)).name }))}
                      >
                        {t("admin.backup.fetch")}
                      </Button>
                    )}
                  </Cell>
                </Row>
              ))}
            </TableBody>
          </Table>
          {list?.some((b) => !remote.backups.some((r) => r.name === b.name)) && (
            <Text as="p" color="muted">
              {t("admin.backup.notOnS3")}{" "}
              {list
                .filter((b) => !remote.backups.some((r) => r.name === b.name))
                .map((b) => (
                  <Button
                    color="neutral"
                    key={b.name}
                    disabled={busy !== null}
                    onClick={() => void run("push", async () => (await admin.pushRemote(b.name), t("admin.backup.pushed", { name: b.name })))}
                  >
                    {t("admin.backup.pushOne", { date: when(b.createdAt) })}
                  </Button>
                ))}
            </Text>
          )}
        </>
      )}
    </div>
  );
}

/** 칸을 떠날 때 저장하는 수. 저장한 값이 바뀌면 그 값으로 다시 그린다 */
function CountInput({ value, max, onCommit }: { value: number; max: number; onCommit: (v: number) => void }) {
  return (
    <TextInput
      key={value}
      type="number"
      className="count-input"
      min={1}
      max={max}
      defaultValue={value}
      onBlur={(e) => Number(e.target.value) !== value && onCommit(Number(e.target.value))}
    />
  );
}

function UpdateView() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const check = useCallback(async (force: boolean) => {
    setBusy(true);
    try {
      setInfo(await admin.update(force));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    void check(false);
  }, [check]);
  if (!info)
    return (
      <Text as="p" color="muted">
        {t("admin.update.checking")}
      </Text>
    );
  return (
    <div>
      <DescriptionList size="sm">
        <DescriptionItem term={t("admin.update.current")}>{info.current}</DescriptionItem>
        <DescriptionItem term={t("admin.update.latest")}>
          {info.latest ?? "-"}{" "}
          {info.updateAvailable && (
            <Badge className="name-badge" color="primary">
              {t("admin.update.available")}
            </Badge>
          )}
          {info.checked && !info.updateAvailable && <Text color="muted">({t("admin.update.upToDate")})</Text>}
          {info.url && (
            <>
              {" "}
              <Link href={info.url} target="_blank" rel="noreferrer">
                {t("admin.update.changes")}
              </Link>
            </>
          )}
        </DescriptionItem>
      </DescriptionList>
      {info.error && (
        <Text as="p" color="muted">
          {info.error}
        </Text>
      )}
      <Button color="neutral" disabled={busy} onClick={() => check(true)}>
        {busy ? t("admin.update.checkingShort") : t("admin.update.recheck")}
      </Button>
      <Heading level={3} size="title">
        {t("admin.update.howTo")}
      </Heading>
      <Text as="p" color="muted">
        {t("admin.update.howToHint")}
      </Text>
      <Text as="p">Docker Compose</Text>
      <CodeBlock>{info.instructions.docker}</CodeBlock>
      <Text as="p">{t("admin.update.fromSource")}</Text>
      <CodeBlock>{info.instructions.source}</CodeBlock>
    </div>
  );
}

/** 소유자 패스키: 등록한 주소(rpID)에서만 쓸 수 있다 */
function PasskeysView() {
  const [list, setList] = useState<{ passkeys: PasskeyInfo[]; here: string | null } | null>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () =>
      admin
        .passkeys()
        .then(setList)
        .catch((e) => setNote({ ok: false, text: errorText(e) })),
    [],
  );
  useEffect(() => void load(), [load]);

  const register = async () => {
    setBusy(true);
    setNote(null);
    try {
      const k = await admin.registerPasskey(name.trim() || navigator.platform || t("admin.passkeys.defaultName"));
      setName("");
      setNote({ ok: true, text: t("admin.passkeys.registered", { name: k.name }) });
      await load();
    } catch (e) {
      if (!(e instanceof Error && e.name === "NotAllowedError")) setNote({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  const remove = async (k: PasskeyInfo) => {
    if (!(await confirmDialog(t("admin.passkeys.confirmRemove", { name: k.name }), t("admin.passkeys.remove"), { danger: true }))) return;
    try {
      await admin.removePasskey(k.id);
      await load();
    } catch (e) {
      setNote({ ok: false, text: errorText(e) });
    }
  };

  return (
    <div className="passkeys">
      <Heading level={3} size="title">
        {t("admin.passkeys.title")}
      </Heading>
      <Text as="p" color="muted">
        {list?.here ? t("admin.passkeys.introHere", { here: list.here }) : t("admin.passkeys.intro")}
      </Text>
      {list && list.passkeys.length > 0 && (
        <List as="ul" wrap divider aria-label={t("admin.passkeys.title")}>
          {list.passkeys.map((k) => (
            <ListItem
              key={k.id}
              title={k.name}
              action={
                <Button size="sm" color="danger" onClick={() => void remove(k)}>
                  {t("admin.passkeys.remove")}
                </Button>
              }
            >
              {[
                k.rpID,
                t("admin.passkeys.registeredAt", { date: when(k.createdAt) }),
                k.lastUsedAt ? t("admin.passkeys.lastUsed", { date: when(k.lastUsedAt) }) : t("admin.passkeys.neverUsed"),
              ].join(" · ")}
            </ListItem>
          ))}
        </List>
      )}
      {passkeySupported() ? (
        <div className="passkey-add">
          <TextInput
            placeholder={t("admin.passkeys.namePlaceholder")}
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            aria-label={t("admin.passkeys.nameLabel")}
          />
          <Button color="neutral" disabled={busy} onClick={() => void register()}>
            {busy ? t("admin.passkeys.waiting") : t("admin.passkeys.register")}
          </Button>
        </div>
      ) : (
        <Text as="p" color="muted">
          {t("admin.passkeys.unsupported")}
        </Text>
      )}
      {note && <NoteAlert note={note} />}
    </div>
  );
}

function SecurityView() {
  const [mismatch, setMismatch] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget;
    const get = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
    const differs = get("next") !== get("again");
    setMismatch(differs);
    if (differs) return setNote(null);
    try {
      await admin.password(get("current"), get("next"));
      f.reset();
      setNote({ ok: true, text: t("admin.security.changed") });
    } catch (err) {
      setNote({ ok: false, text: errorText(err) });
    }
  };
  return (
    <div>
      <form className="password-form" onSubmit={submit}>
        <Heading level={3} size="title">
          {t("admin.security.changePassword")}
        </Heading>
        <Field label={t("admin.security.currentPassword")}>
          <Password name="current" autoComplete="current-password" required />
        </Field>
        <Field label={t("admin.security.newPassword")}>
          <Password name="next" autoComplete="new-password" minLength={8} required />
        </Field>
        <Field label={t("admin.security.confirmPassword")} isInvalid={mismatch} errorMessage={t("admin.security.mismatch")}>
          <Password name="again" autoComplete="new-password" minLength={8} required />
        </Field>
        <Button color="neutral" type="submit">
          {t("common.change")}
        </Button>
        {note && <NoteAlert note={note} />}
      </form>
      <PasskeysView />
      <Heading level={3} size="title">
        {t("admin.security.remote")}
      </Heading>
      <ul className="meta">
        <li>{t("admin.security.tipProxy")}</li>
        <li>{withCode(t("admin.security.tipPublicUrl"), { code: "PUBLIC_URL" })}</li>
        <li>{t("admin.security.tipToken")}</li>
      </ul>
    </div>
  );
}

function eventLabel(ev: string): string {
  switch (ev) {
    case "raw.added":
      return t("admin.auto.event.rawAdded");
    case "doc.changed":
      return t("admin.auto.event.docChanged");
    case "proposal.created":
      return t("admin.auto.event.proposalCreated");
    case "schedule":
      return t("admin.auto.event.schedule");
    case "ping":
      return t("admin.auto.event.ping");
    default:
      return ev;
  }
}

/** 고칠 수 있는 칸만(정기 작업의 다음·마지막 실행 같은 상태 값은 빼고) 비교용 글로 */
const editable = (list: object[]) =>
  JSON.stringify(list.map((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !["next", "lastRun", "lastResult", "error"].includes(k)))));

/** 웹훅·정기 작업(W8). */
function AutomationView() {
  const [events, setEvents] = useState<string[]>([]);
  const [hooks, setHooks] = useState<WebhookInfo[]>([]);
  const [jobs, setJobs] = useState<JobInfo[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryInfo[]>([]);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  // 저장한 상태(고친 것이 있는지 보려고)
  const [savedHooks, setSavedHooks] = useState("[]");
  const [savedJobs, setSavedJobs] = useState("[]");
  const dirty = editable(hooks) !== savedHooks || editable(jobs) !== savedJobs;
  useCloseGuard(
    Object.keys(secrets).length
      ? { kind: "confirm", reason: t("admin.auto.secretGuard") }
      : dirty
        ? { kind: "confirm", reason: t("admin.auto.unsaved") }
        : null,
  );
  const load = useCallback(async () => {
    try {
      const r = await automation.get();
      setEvents(r.events);
      setHooks(r.webhooks);
      setJobs(r.jobs);
      setSavedHooks(editable(r.webhooks));
      setSavedJobs(editable(r.jobs));
      setDeliveries(r.deliveries);
    } catch (e) {
      setNote({ ok: false, text: errorText(e) });
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const patchHook = (i: number, p: Partial<WebhookInfo>) => setHooks((hs) => hs.map((h, j) => (j === i ? { ...h, ...p } : h)));
  const patchJob = (i: number, p: Partial<JobInfo>) => setJobs((js) => js.map((h, j) => (j === i ? { ...h, ...p } : h)));
  const act = async (fn: () => Promise<string>) => {
    try {
      setNote({ ok: true, text: await fn() });
    } catch (e) {
      setNote({ ok: false, text: errorText(e) });
    }
    await load();
  };

  return (
    <div>
      <Text as="p" color="muted">
        {withCode(t("admin.auto.intro"), { header: "X-Keyring-Signature: sha256=…" })}
      </Text>
      {note && <NoteAlert note={note} onClose={() => setNote(null)} />}
      <Heading level={3} size="title">
        {t("admin.auto.webhooks")}
      </Heading>
      {hooks.map((h, i) => (
        <Card key={i} className="agent-card">
          <CardBody>
            <div className="hook-grid">
              <Field label="id">
                <TextInput value={h.id} disabled={!!h.secret} onChange={(e) => patchHook(i, { id: e.target.value })} placeholder="wiki-agent" />
              </Field>
              <Field label={t("admin.auto.name")}>
                <TextInput value={h.name} onChange={(e) => patchHook(i, { name: e.target.value })} />
              </Field>
              <Field className="wide" label={t("admin.auto.url")}>
                <TextInput value={h.url} onChange={(e) => patchHook(i, { url: e.target.value })} placeholder="https://agent.example.com/hooks/keyring" />
              </Field>
              <Field className="wide" label={t("admin.auto.topics")}>
                <TextInput
                  value={h.topics.join(", ")}
                  onChange={(e) =>
                    patchHook(i, {
                      topics: e.target.value
                        .split(",")
                        .map((x) => x.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </Field>
            </div>
            <div className="event-checks">
              {events
                .filter((ev) => ev !== "ping")
                .map((ev) => (
                  <Checkbox
                    key={ev}
                    isSelected={h.events.includes(ev)}
                    onChange={(on) => patchHook(i, { events: on ? [...h.events, ev] : h.events.filter((x) => x !== ev) })}
                  >
                    {eventLabel(ev)}
                  </Checkbox>
                ))}
            </div>
            <div className="event-checks">
              <Checkbox isSelected={h.enabled} onChange={(enabled) => patchHook(i, { enabled })}>
                {t("admin.enable")}
              </Checkbox>
            </div>
            {secrets[h.id] && (
              <Alert
                color="warn"
                closeLabel={t("admin.auto.hideSecret")}
                onClose={() =>
                  setSecrets((x) => {
                    const next = { ...x };
                    delete next[h.id];
                    return next;
                  })
                }
              >
                <div className="admin-stack">
                  <div>{t("admin.auto.secretOnce")}</div>
                  <Copyable value={secrets[h.id]!} label={t("common.copy")} />
                </div>
              </Alert>
            )}
            <div className="agent-actions">
              <Text color="muted">{h.secret ? `secret ${h.secret}` : t("admin.auto.noSecret")}</Text>
              <span className="spacer" />
              {h.secret && (
                <Button
                  color="neutral"
                  onClick={() =>
                    act(async () => {
                      const d = await automation.test(h.id);
                      return d.status === "ok"
                        ? t("admin.auto.testOk", { status: String(d.httpStatus) })
                        : t("admin.auto.testFailed", { error: String(d.error) });
                    })
                  }
                >
                  {t("admin.auto.test")}
                </Button>
              )}
              <Button color="danger" onClick={() => setHooks((hs) => hs.filter((_, j) => j !== i))}>
                {t("common.delete")}
              </Button>
            </div>
          </CardBody>
        </Card>
      ))}
      <div className="agent-actions">
        <Button
          color="neutral"
          onClick={() => setHooks((hs) => [...hs, { id: "", name: "", url: "", secret: "", events: ["raw.added"], topics: [], enabled: true }])}
        >
          {t("admin.auto.addWebhook")}
        </Button>
        <Button
          onClick={() =>
            act(async () => {
              const r = await automation.saveWebhooks(hooks);
              setSecrets((s) => ({ ...s, ...r.newSecrets }));
              const saved = t("admin.auto.webhooksSaved", { count: r.webhooks.length });
              return Object.keys(r.newSecrets).length ? `${saved} ${t("admin.auto.addNewSecrets")}` : saved;
            })
          }
        >
          {t("admin.auto.saveWebhooks")}
        </Button>
      </div>

      <Heading level={3} size="title">
        {t("admin.auto.jobs")}
      </Heading>
      <Text as="p" color="muted">
        {withCode(t("admin.auto.jobsIntro"), { weekly: "0 9 * * 1", every30: "*/30 * * * *", event: "schedule" })}
      </Text>
      {jobs.map((j, i) => (
        <Card key={i} className="agent-card">
          <CardBody>
            <div className="hook-grid">
              <Field label="id">
                <TextInput value={j.id} onChange={(e) => patchJob(i, { id: e.target.value })} placeholder="weekly-lint" />
              </Field>
              <Field label={t("admin.auto.name")}>
                <TextInput value={j.name} onChange={(e) => patchJob(i, { name: e.target.value })} />
              </Field>
              <Field label="cron">
                <TextInput value={j.cron} onChange={(e) => patchJob(i, { cron: e.target.value })} placeholder="0 9 * * 1" />
              </Field>
              <Field label={t("admin.auto.webhook")}>
                <NativeSelect value={j.webhook} onChange={(e) => patchJob(i, { webhook: e.target.value })}>
                  <option value="">{t("admin.auto.pick")}</option>
                  {hooks
                    .filter((h) => h.secret)
                    .map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name}
                      </option>
                    ))}
                </NativeSelect>
              </Field>
              <Field label={t("admin.auto.topic")}>
                <TextInput value={j.topic ?? ""} onChange={(e) => patchJob(i, { topic: e.target.value || null })} placeholder={t("admin.auto.allTopics")} />
              </Field>
              <Field className="wide" label={t("admin.auto.instructions")}>
                <TextInput
                  value={j.instructions ?? ""}
                  onChange={(e) => patchJob(i, { instructions: e.target.value || null })}
                  placeholder={t("admin.auto.instructionsPlaceholder")}
                />
              </Field>
            </div>
            <div className="event-checks">
              <Checkbox isSelected={j.lint} onChange={(lint) => patchJob(i, { lint })}>
                {t("admin.auto.lint")}
              </Checkbox>
              <Checkbox isSelected={j.enabled} onChange={(enabled) => patchJob(i, { enabled })}>
                {t("admin.enable")}
              </Checkbox>
            </div>
            <div className="agent-actions">
              <Text color="muted">
                {j.error
                  ? `⚠ ${j.error}`
                  : `${t("admin.auto.jobStatus", { next: when(j.next), last: when(j.lastRun) })}${j.lastResult ? ` (${j.lastResult})` : ""}`}
              </Text>
              <span className="spacer" />
              {j.next !== undefined && (
                <Button
                  color="neutral"
                  onClick={() =>
                    act(async () => {
                      const r = await automation.run(j.id);
                      return r.job.lastResult ?? t("admin.auto.ran");
                    })
                  }
                >
                  {t("admin.auto.runNow")}
                </Button>
              )}
              <Button color="danger" onClick={() => setJobs((js) => js.filter((_, k) => k !== i))}>
                {t("common.delete")}
              </Button>
            </div>
          </CardBody>
        </Card>
      ))}
      <div className="agent-actions">
        <Button
          color="neutral"
          onClick={() =>
            setJobs((js) => [
              ...js,
              {
                id: "",
                name: "",
                cron: "0 9 * * 1",
                webhook: hooks.find((h) => h.secret)?.id ?? "",
                topic: null,
                lint: true,
                instructions: null,
                enabled: true,
              },
            ])
          }
        >
          {t("admin.auto.addJob")}
        </Button>
        <Button onClick={() => act(async () => t("admin.auto.jobsSaved", { count: (await automation.saveJobs(jobs)).jobs.length }))}>
          {t("admin.auto.saveJobs")}
        </Button>
      </div>

      <Heading level={3} size="title">
        {t("admin.auto.deliveries")}
      </Heading>
      <Table narrow="stack" aria-label={t("admin.auto.deliveries")}>
        <TableHeader>
          <Column isRowHeader>{t("admin.auto.time")}</Column>
          <Column>{t("admin.auto.webhook")}</Column>
          <Column>{t("admin.auto.eventCol")}</Column>
          <Column>{t("admin.auto.result")}</Column>
        </TableHeader>
        <TableBody renderEmptyState={() => t("admin.auto.noDeliveries")}>
          {deliveries.map((d) => (
            <Row key={d.id} id={d.id}>
              <Cell nowrap>{when(d.time)}</Cell>
              <Cell nowrap>{d.webhook}</Cell>
              <Cell nowrap>{eventLabel(d.event)}</Cell>
              <Cell wide>
                <Text color={d.status === "failed" ? "danger" : "default"}>
                  {d.status === "ok"
                    ? t("admin.auto.deliveryOk", { status: String(d.httpStatus) })
                    : d.status === "pending"
                      ? t("admin.auto.deliverySending")
                      : t("admin.auto.deliveryFailed", { error: String(d.error) })}
                </Text>{" "}
                {d.attempts > 1 && <Text color="muted">{t("admin.auto.attempts", { count: d.attempts })}</Text>}
              </Cell>
            </Row>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardFooter,
  Checkbox,
  Chip,
  Code,
  Field,
  FileTrigger,
  Heading,
  IconButton,
  Kbd,
  List,
  ListItem,
  NativeSelect,
  SearchInput,
  SettingsGroup,
  SettingsRow,
  ShortcutInput,
  Slider,
  Switch,
  Text,
  TextInput,
  ToggleButton,
} from "@develma/ui";
import { Glyph } from "./Glyph";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  Download,
  Folder,
  Info,
  Keyboard,
  Languages,
  LayoutGrid,
  Plus,
  PenLine,
  RefreshCw,
  Store,
  SlidersHorizontal,
  Trash2,
  Upload,
  type LucideIcon,
} from "lucide-react";
import {
  DAILY_PRESETS,
  dailyFormatProblem,
  dailyNotePath,
  officialLangOf,
  OFFICIAL_LANGS,
  OFFICIAL_MESSAGES,
  OFFICIAL_NAMES,
  packTemplate,
  parsePack,
  mergePacks,
  baseKey,
  shiftDays,
  translate,
  VAULT_SETTINGS_PATH,
  workspaceSettings,
  ymd,
  APP_VERSION,
  CONTRAST_MIN,
  contrastLabel,
  displayText,
  themeContrast,
  type FormatProblem,
  type LanguagePack,
  type OfficialLang,
  type PackReport,
  type SettingPath,
  type VaultSettings,
} from "@keyring-notes/core";
import { DEFAULT_PREFS, isLocalOverride, resetSharedPrefs, setLocalOverride, setPrefs, sharedPref, usePrefs, type Prefs, type SyncedKey } from "./prefs";
import { comboKeys, commandKey, formatCombo, inApp, isMac, keyCapture, normalizeCombo, pressCombo, type Command } from "./shortcuts";
import { isTouch } from "./touch";
import { Modal, useModalControl, useCompact } from "./Modal";
import { ErrorAlert } from "./forms";
import { LazyReorderList, loadReorderList } from "./LazyReorderList";
import { resetDevice } from "./askFirst";
import { useShares } from "./shareList";
import { SERVER_SECTIONS, ServerSettings, type ServerSection } from "./Admin";
import { SyncSettings } from "./Sync";
import { localContext } from "./local/boot";
import { updateVaultSetting, useVaultSettings, vaultLang } from "./vaultSettings";
import { IconPicker } from "./IconPicker";
import { LicensesDialog } from "./Licenses";
import { toast, toastError } from "./toast";
import { getPack, languages, PSEUDO, putPack, removePack, systemLanguage, t, useLang } from "./i18n";
import { confirmDialog, promptDialog } from "./dialog";
import { tipProps } from "./Tooltip";
import { admin } from "./api";
import { market } from "./market/start";
import { MarketSettings } from "./MarketSettings";
import type { InstalledPackage } from "./market/state";
import { useAppliedTheme, useThemePackages } from "./theme/apply";
import { themeModes } from "./theme/resolve";
import { available, checkForUpdate, showUpdate, updateErrorText, updatesSupported, useAvailableUpdate } from "./update";

export type SettingsSection = "general" | "language" | "marketplace" | "editor" | "files" | "workspaces" | "keys" | "device" | "about" | ServerSection;

/** 모바일(좁은 터치 화면)에서는 단축키 화면을 숨긴다(단축키는 데스크톱·웹만 따라간다) */
const isMobile = () => typeof window !== "undefined" && (window.matchMedia?.("(pointer: coarse)").matches ?? false) && window.innerWidth < 900;

/** 묶음(이름·검색 낱말은 메시지 키) */
const SECTIONS: {
  id: SettingsSection;
  label: string;
  icon: LucideIcon;
  local?: boolean;
  server?: boolean;
  keywords?: string;
  group?: string;
  mobileHidden?: boolean;
}[] = [
  { id: "general", label: "settings.general", icon: SlidersHorizontal },
  { id: "language", label: "settings.language", icon: Languages, keywords: "settings.languageKeywords" },
  // 모든 모드에 보인다 — 받을 수 없는 곳(브라우저 기기 볼트, 동기화 없음)은 화면 안에서 market.unavailable
  { id: "marketplace", label: "settings.marketplace", icon: Store, keywords: "settings.marketplaceKeywords" },
  { id: "editor", label: "settings.editor", icon: PenLine },
  { id: "files", label: "settings.files", icon: Folder },
  { id: "workspaces", label: "settings.workspaces", icon: LayoutGrid, keywords: "settings.workspacesKeywords" },
  { id: "keys", label: "settings.keys", icon: Keyboard, keywords: "settings.keysKeywords", mobileHidden: true },
  { id: "device", label: "settings.device", icon: RefreshCw, local: true, keywords: "settings.deviceKeywords" },
  { id: "about", label: "settings.about", icon: Info },
  ...SERVER_SECTIONS.map((s) => ({ ...s, server: true, group: "settings.server" })),
];

/** 모든 기기에 걸리는 값과 이 기기의 값이 섞인 묶음 */
const SHARED_SECTIONS: SettingsSection[] = ["general", "language", "editor", "files"];

export function sectionLabel(id: SettingsSection): string {
  const key = SECTIONS.find((s) => s.id === id)?.label;
  return key ? t(key) : id;
}

/** 검색: 지금 언어와 영어 둘 다로 찾는다 */
const both = (key: string) => `${t(key)} ${translate("en", key)}`.toLowerCase();

/**
 * 설정 한 줄: 검색에 걸리도록 이름·설명(메시지 키)을 같이 둔다.
 * scope: "vault"(모든 기기 공통 설정 파일), "device"(이 기기), 따라가는 화면 설정이면 synced(키)를 준다.
 */
function Row({
  label,
  hint,
  keywords,
  hintNode,
  children,
  query,
  scope,
  synced,
  sharedText,
}: {
  label: string;
  hint?: string;
  /** 이름과 설명에 없지만 사람이 찾는 말(메시지 키) */
  keywords?: string;
  hintNode?: ReactNode;
  children: ReactNode;
  query: string;
  scope?: "vault" | "device";
  synced?: SyncedKey;
  /** 이 기기에서만 다르게 쓰는 중일 때 흐리게 보일 공통 값 */
  sharedText?: string;
}) {
  useLang();
  const q = query.trim().toLowerCase();
  if (q && !`${both(label)} ${hint ? both(hint) : ""} ${keywords ? both(keywords) : ""}`.includes(q)) return null;
  const local = synced ? isLocalOverride(synced) : false;
  return (
    <SettingsRow
      className="setting-row"
      label={
        <span className="setting-label">
          {t(label)}
          {local ? <DeviceBadge tip={t("settings.scope.deviceOnlyTip")} /> : scope === "device" && <DeviceBadge tip={t("settings.scope.deviceTip")} />}
        </span>
      }
      description={
        <>
          {(hint || hintNode) && <div>{hintNode ?? t(hint!)}</div>}
          {synced && local && sharedText !== undefined && <div>{t("settings.scope.sharedValue", { value: sharedText })}</div>}
        </>
      }
    >
      <div className="setting-control">
        {children}
        {synced && (
          // 줄의 라벨은 값의 것이다. Field 로 감싸 확인란이 같은 id 를 받지 않게 한다
          <Field className="device-only">
            <span {...tipProps({ label: t("settings.scope.overrideTip") })}>
              <Checkbox isSelected={local} onChange={(v) => setLocalOverride(synced, v)}>
                {t("settings.scope.override")}
              </Checkbox>
            </span>
          </Field>
        )}
      </div>
    </SettingsRow>
  );
}

/** 이 기기에만 걸리는 값에만 붙는다. 표시가 없으면 모든 기기에 걸린다(settings.scope.note) */
function DeviceBadge({ tip }: { tip?: string }) {
  return (
    <Badge className="name-badge" color="primary" {...(tip ? tipProps({ label: tip }) : {})}>
      {t("settings.scope.device")}
    </Badge>
  );
}

function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return <Switch isSelected={value} onChange={onChange} />;
}

function Choice<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <NativeSelect aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </NativeSelect>
  );
}

/** 마켓 상태의 한 패키지(설치·받기·오류 바뀜을 따라간다). 마켓을 시작하지 않은 화면에서는 null */
function useMarketPackage(id: string | null): InstalledPackage | null {
  const [, force] = useState(0);
  useEffect(() => {
    try {
      return market().onPackagesChange(() => force((n) => n + 1));
    } catch {
      return undefined;
    }
  }, []);
  if (!id) return null;
  try {
    return (
      market()
        .installedPackages()
        .find((p) => p.id === id) ?? null
    );
  } catch {
    return null;
  }
}

/**
 * 일반 → 테마 줄과 「기본 테마로 돌아가기」 줄. 고르기는 「시스템·밝게·어둡게」 와 이 기기에 있는 받은 테마 중 하나(select —
 * 받은 테마가 늘면 단추 묶음은 좁은 화면에서 넘친다). 돌아가기 단추는 늘 보인다 — 받은 테마로 화면을 읽기 어려워도 찾을 수 있게.
 */
function ThemeRows({ query }: { query: string }) {
  const prefs = usePrefs();
  const lang = useLang();
  const pkgs = useThemePackages();
  const applied = useAppliedTheme();
  const nameOf = (id: string) => displayText(pkgs.find((p) => p.id === id)?.name, lang) ?? id;
  const label = (v: Prefs["theme"]) => (v === "system" || v === "light" || v === "dark" ? t(`theme.${v}`) : t("theme.package", { name: nameOf(v) }));
  const sorted = [...pkgs].sort((a, b) => (displayText(a.name, lang) ?? a.id).localeCompare(displayText(b.name, lang) ?? b.id, lang));
  const options: { value: Prefs["theme"]; label: string }[] = (["system", "light", "dark"] as const).map((v) => ({ value: v, label: label(v) }));
  for (const p of sorted) {
    const modes = themeModes(p);
    const only = modes.length === 1 ? ` · ${t(modes[0] === "light" ? "theme.onlyLight" : "theme.onlyDark")}` : "";
    options.push({ value: p.id as Prefs["theme"], label: `${label(p.id as Prefs["theme"])}${only}` });
  }
  const isPackage = !["system", "light", "dark"].includes(prefs.theme);
  // 고른 것이 이 기기에 없으면 그 값도 한 줄로 — 목록에서 사라져 다른 값이 골라진 것처럼 보이지 않게
  if (isPackage && !pkgs.some((p) => p.id === prefs.theme)) options.push({ value: prefs.theme, label: t("theme.packageAbsent", { name: prefs.theme }) });
  const chosen = isPackage ? (pkgs.find((p) => p.id === prefs.theme) ?? null) : null;
  const status = useMarketPackage(applied.missing);
  const notes: { text: string; warn: boolean }[] = [];
  if (chosen)
    for (const mode of themeModes(chosen)) {
      const ratio = themeContrast(chosen.colors, mode);
      if (ratio === null) notes.push({ text: `${t(`theme.${mode}`)}: ${t("theme.contrastUnknown")}`, warn: true });
      else if (ratio < CONTRAST_MIN) notes.push({ text: `${t(`theme.${mode}`)}: ${t("theme.contrastLow", { ratio: contrastLabel(ratio) })}`, warn: true });
    }
  if (applied.missing) {
    notes.push({ text: t("theme.packageMissing", { name: nameOf(applied.missing) }), warn: false });
    if (status) notes.push({ text: t(`market.status.${status.status}`), warn: status.status !== "ready" });
  }
  const shared = sharedPref("theme");
  return (
    <>
      <Row
        label="settings.theme"
        keywords="settings.themeKeywords"
        hintNode={
          notes.length > 0 && (
            <span className="theme-notes" role="status">
              {notes.map((n) => (
                <span key={n.text} className={n.warn ? "theme-note warn" : "theme-note"}>
                  {n.text}
                </span>
              ))}
            </span>
          )
        }
        query={query}
        synced="theme"
        sharedText={label(shared)}
      >
        <Choice label={t("settings.theme")} value={prefs.theme} onChange={(v) => setPrefs({ theme: v })} options={options} />
      </Row>
      <Row label="theme.reset" hint="theme.resetHint" query={query}>
        <Button color="neutral" disabled={!isPackage} onClick={() => setPrefs({ theme: "system" })}>
          {t("common.change")}
        </Button>
      </Row>
    </>
  );
}

/** 공통 설정 파일에 쓰는 글자 칸: Enter·포커스 이탈 때 저장(입력마다 쓰지 않는다). check가 이유를 돌려주면 저장하지 않는다 */
function SharedText({
  value,
  label,
  placeholder,
  check,
  onSave,
}: {
  value: string;
  label: string;
  placeholder?: string;
  check?: (v: string) => string | null;
  onSave: (v: string) => Promise<void>;
}) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const err = v.trim() === value ? null : (check?.(v.trim()) ?? null);
  const commit = () => {
    const x = v.trim();
    if (x === value || err) return;
    void onSave(x).catch((e) => {
      toastError(e);
      setV(value);
    });
  };
  return (
    <Field className="shared-text" isInvalid={!!err} errorMessage={err && <span role="alert">{err}</span>}>
      <TextInput
        value={v}
        placeholder={placeholder}
        aria-label={label}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            commit();
          }
        }}
      />
    </Field>
  );
}

const saveShared = (path: SettingPath) => (v: unknown) => updateVaultSetting(path, v).catch(toastError);

/** 언어팩 파일 */
const PACK_FILES = ["application/json", ".json"];

/** 형식 문제 → 글 */
export function formatProblemText(p: FormatProblem): string {
  return t(`daily.problem.${p.code}`, { segment: p.segment ?? "" });
}

/** 워크스페이스 관리(Workspace.tsx가 준다) */
export interface WorkspaceOps {
  names: string[];
  current: string;
  iconOf: (name: string) => string | null;
  create: (name: string) => Promise<void>;
  rename: (from: string, to: string) => Promise<void>;
  reorder: (names: string[]) => Promise<void>;
  /** 확인을 받고 지운다(취소하면 아무것도 하지 않는다) */
  remove: (name: string) => Promise<void>;
  pickIcon: (name: string, at: { x: number; y: number }) => void;
}

export function SettingsModal({
  section,
  onSection,
  onClose,
  commands,
  local,
  folders,
  workspaces,
  dailyWorkspace,
  onOpen,
  onMigrateDaily,
}: {
  section: SettingsSection;
  onSection: (s: SettingsSection) => void;
  onClose: () => void;
  commands: Command[];
  local: boolean;
  folders: string[];
  workspaces: WorkspaceOps;
  dailyWorkspace: string;
  onOpen: (p: string) => void;
  onMigrateDaily: (workspace: string) => void;
}) {
  useLang();
  // 워크스페이스 묶음으로 옮겨 가기 전에 받아 둔다. 실패는 그 묶음이 다시 불러 보고 다룬다
  useEffect(() => void loadReorderList().catch(() => {}), []);
  const [query, setQuery] = useState("");
  const mobile = isMobile();
  // 앱에서도 공유한 노트를 모아 보고 중지한다
  const appShares = useShares().on && !!localContext?.shares;
  const sections = SECTIONS.filter(
    (s) => (s.local ? local : s.server ? !local || (appShares && s.id === "server-shares") : true) && !(s.mobileHidden && mobile),
  );
  const current = sections.some((s) => s.id === section) ? section : "general";
  const q = query.trim().toLowerCase();
  // 검색 중에는 맞는 묶음을 한 화면에: 줄(Row)로 된 묶음은 맞는 줄만, 낱말이 있는 묶음은 이름·낱말이 맞을 때
  const shown = q ? sections.filter((s) => !s.keywords || `${both(s.label)} ${both(s.keywords)}`.includes(q)).map((s) => s.id) : [current];

  return (
    <Modal
      title={t("settings.title")}
      onClose={onClose}
      backClose={false}
      bodyClassName="settings-body"
      nav={
        <SettingsNav
          sections={sections}
          current={q ? null : current}
          query={query}
          onQuery={setQuery}
          onSection={(s) => {
            setQuery("");
            onSection(s);
          }}
        />
      }
    >
      {shown.map((id) => (
        <section key={id} className={`settings-section${sections.find((s) => s.id === id)?.keywords ? " keep" : ""}`}>
          <Heading level={2}>{sectionLabel(id)}</Heading>
          {!q && SHARED_SECTIONS.includes(id) && (
            <Text as="p" color="muted" className="settings-scope-note">
              {t("settings.scope.note")}
            </Text>
          )}
          <SectionBody
            id={id}
            query={query}
            commands={commands}
            folders={folders}
            workspaces={workspaces}
            dailyWorkspace={dailyWorkspace}
            onOpen={onOpen}
            onMigrateDaily={onMigrateDaily}
            local={local}
          />
        </section>
      ))}
      {q && (
        <Text as="p" color="muted" className="settings-noresult">
          {t("settings.noResult")}
        </Text>
      )}
    </Modal>
  );
}

function SettingsNav({
  sections,
  current,
  query,
  onQuery,
  onSection,
}: {
  sections: typeof SECTIONS;
  current: SettingsSection | null;
  query: string;
  onQuery: (q: string) => void;
  onSection: (s: SettingsSection) => void;
}) {
  const ctl = useModalControl();
  const update = useAvailableUpdate();
  const groups = [...new Set(sections.flatMap((s) => s.group ?? []))];
  const compact = useCompact();
  const go = async (id: SettingsSection) => {
    if (id === current) return;
    // 토큰을 보여 주는 중이거나 저장 안 한 입력이 있으면 묻는다
    if (ctl && !(await ctl.confirmLeave())) return;
    onSection(id);
  };
  const row = useRef<HTMLElement>(null);
  useEffect(() => {
    if (compact) row.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [compact, current]);
  // 좁은 화면에서는 세로 목록이 화면을 다 차지하므로 칩으로 늘어놓는다. 터치에서는 한 줄이라(app.css) 지금 묶음이 보이게 민다
  const chip = (s: (typeof SECTIONS)[number]) => (
    <Chip key={s.id} isSelected={current === s.id} aria-current={current === s.id || undefined} onPress={() => void go(s.id)}>
      <Glyph of={s.icon} /> {t(s.label)}
      {s.id === "about" && update && <span className="update-dot" role="img" aria-label={t("update.availableShort", { version: update.version })} />}
    </Chip>
  );
  const list = (part: typeof sections, label?: string) => (
    <List key={label} aria-label={label}>
      {part.map((s) => (
        <ListItem
          key={s.id}
          icon={<Glyph of={s.icon} />}
          title={t(s.label)}
          isCurrent={current === s.id}
          action={s.id === "about" && update && <span className="update-dot" role="img" aria-label={t("update.availableShort", { version: update.version })} />}
          onClick={() => void go(s.id)}
        />
      ))}
    </List>
  );
  const search = (
    <SearchInput
      className="settings-search"
      placeholder={t("settings.search")}
      aria-label={t("settings.search")}
      clearLabel={t("settings.searchClear")}
      value={query}
      onChange={(e) => onQuery(e.target.value)}
      onClear={() => onQuery("")}
    />
  );
  if (compact)
    return (
      <>
        {search}
        <nav ref={row} className="settings-chips" aria-label={t("settings.title")}>
          {sections.filter((s) => !s.group).map(chip)}
          {groups.map((g) => (
            <Fragment key={g}>
              <Text size="sm" color="muted" className="settings-chips-group">
                {t(g)}
              </Text>
              {sections.filter((s) => s.group === g).map(chip)}
            </Fragment>
          ))}
        </nav>
      </>
    );
  return (
    <>
      {search}
      <nav className="settings-nav" aria-label={t("settings.title")}>
        {list(sections.filter((s) => !s.group))}
        {groups.map((g) => (
          <Fragment key={g}>
            <Text as="p" size="sm" color="muted" className="settings-nav-group">
              {t(g)}
            </Text>
            {list(
              sections.filter((s) => s.group === g),
              t(g),
            )}
          </Fragment>
        ))}
      </nav>
    </>
  );
}

function SectionBody({
  id,
  query,
  commands,
  folders,
  workspaces,
  dailyWorkspace,
  onOpen,
  onMigrateDaily,
  local,
}: {
  id: SettingsSection;
  query: string;
  commands: Command[];
  folders: string[];
  workspaces: WorkspaceOps;
  dailyWorkspace: string;
  onOpen: (p: string) => void;
  onMigrateDaily: (workspace: string) => void;
  local: boolean;
}) {
  const prefs = usePrefs();
  const shared = useVaultSettings();
  const set =
    <K extends keyof Prefs>(k: K) =>
    (v: Prefs[K]) =>
      setPrefs({ [k]: v } as Partial<Prefs>);
  const onOff = (v: boolean) => (v ? t("common.on") : t("common.off"));
  switch (id) {
    case "general":
      return (
        <SettingsGroup>
          <ThemeRows query={query} />
          <Row label="settings.showIcons" query={query} synced="showIcons" sharedText={onOff(sharedPref("showIcons"))}>
            <Toggle value={prefs.showIcons} onChange={set("showIcons")} />
          </Row>
          <Row label="settings.railLabels" query={query} synced="railLabels" sharedText={onOff(sharedPref("railLabels"))}>
            <Toggle value={prefs.railLabels} onChange={set("railLabels")} />
          </Row>
          <Row
            label="settings.sharedFile"
            hintNode={t("settings.sharedFileHint", { file: VAULT_SETTINGS_PATH })}
            hint="settings.sharedFileHint"
            query={query}
            scope="vault"
          >
            <Button color="neutral" onClick={() => onOpen(VAULT_SETTINGS_PATH)}>
              {t("settings.openRaw")}
            </Button>
          </Row>
          <Row label="settings.resetDevice" hint="settings.resetDeviceHint" query={query} scope="device">
            <Button color="neutral" onClick={() => void resetDevice()}>
              {t("common.reset")}
            </Button>
          </Row>
          <Row label="settings.resetShared" hint="settings.resetSharedHint" query={query} scope="vault">
            <Button
              color="neutral"
              onClick={() => void confirmDialog(t("settings.resetSharedAsk"), t("common.reset"), { danger: true }).then((ok) => ok && resetSharedPrefs())}
            >
              {t("common.reset")}
            </Button>
          </Row>
        </SettingsGroup>
      );
    case "language":
      return <LanguageSettings query={query} shared={shared} local={local} />;
    case "marketplace":
      return <MarketSettings />;
    case "editor":
      return (
        <SettingsGroup>
          <Row label="settings.autosave" hint="settings.autosaveHint" query={query} synced="autosave" sharedText={onOff(sharedPref("autosave"))}>
            <Toggle value={prefs.autosave} onChange={set("autosave")} />
          </Row>
          <Row
            label="settings.autosaveDelay"
            hint="settings.autosaveDelayHint"
            query={query}
            synced="autosaveDelay"
            sharedText={t("settings.seconds", { n: sharedPref("autosaveDelay") / 1000 })}
          >
            <Choice
              label={t("settings.autosaveDelay")}
              value={String(prefs.autosaveDelay)}
              onChange={(v) => setPrefs({ autosaveDelay: Number(v) })}
              options={[800, 1500, 3000, 10000].map((ms) => ({ value: String(ms), label: t("settings.seconds", { n: ms / 1000 }) }))}
            />
          </Row>
          <Row label="settings.live" hint="settings.liveHint" query={query} synced="live" sharedText={onOff(sharedPref("live"))}>
            <Toggle value={prefs.live} onChange={set("live")} />
          </Row>
          <Row label="settings.font" keywords="settings.fontKeywords" query={query} synced="editorFont" sharedText={t(`font.${sharedPref("editorFont")}`)}>
            <Choice
              label={t("settings.font")}
              value={prefs.editorFont}
              onChange={set("editorFont")}
              options={(["sans", "serif", "mono"] as const).map((v) => ({ value: v, label: t(`font.${v}`) }))}
            />
          </Row>
          <Row label="settings.fontSize" query={query} synced="editorSize" sharedText={`${sharedPref("editorSize")}px`}>
            <FontSize value={prefs.editorSize} onChange={(v) => setPrefs({ editorSize: v })} />
          </Row>
          <Row label="settings.readable" hint="settings.readableHint" query={query} synced="readableWidth" sharedText={onOff(sharedPref("readableWidth"))}>
            <Toggle value={prefs.readableWidth} onChange={set("readableWidth")} />
          </Row>
          <Row label="settings.lineNumbers" query={query} synced="lineNumbers" sharedText={onOff(sharedPref("lineNumbers"))}>
            <Toggle value={prefs.lineNumbers} onChange={set("lineNumbers")} />
          </Row>
          <Row label="settings.typewriter" hint="settings.typewriterHint" query={query} synced="typewriter" sharedText={onOff(sharedPref("typewriter"))}>
            <Toggle value={prefs.typewriter} onChange={set("typewriter")} />
          </Row>
          <Row
            label="settings.paragraphFocus"
            hint="settings.paragraphFocusHint"
            query={query}
            synced="paragraphFocus"
            sharedText={onOff(sharedPref("paragraphFocus"))}
          >
            <Toggle value={prefs.paragraphFocus} onChange={set("paragraphFocus")} />
          </Row>
          <Row label="settings.propsInDoc" query={query} synced="propsInDoc" sharedText={onOff(sharedPref("propsInDoc"))}>
            <Toggle value={prefs.propsInDoc} onChange={set("propsInDoc")} />
          </Row>
        </SettingsGroup>
      );
    case "files":
      return (
        <SettingsGroup>
          <Row label="settings.linkFormat" hint="settings.linkFormatHint" query={query} scope="vault">
            <Choice
              label={t("settings.linkFormat")}
              value={shared.linkFormat}
              onChange={(v) => void saveShared(["vault", "linkFormat"])(v)}
              options={[
                { value: "shortest", label: t("settings.linkShortest") },
                { value: "full", label: t("settings.linkFull") },
              ]}
            />
          </Row>
          <Row
            label="settings.treeAttachments"
            hint="settings.treeAttachmentsHint"
            query={query}
            synced="treeAttachments"
            sharedText={t(`settings.attach.${sharedPref("treeAttachments")}`)}
          >
            <Choice
              label={t("settings.treeAttachments")}
              value={prefs.treeAttachments}
              onChange={set("treeAttachments")}
              options={(["show", "hide"] as const).map((v) => ({ value: v, label: t(`settings.attach.${v}`) }))}
            />
          </Row>
          <Row label="settings.backlinksInDoc" query={query} synced="backlinksInDoc" sharedText={onOff(sharedPref("backlinksInDoc"))}>
            <Toggle value={prefs.backlinksInDoc} onChange={set("backlinksInDoc")} />
          </Row>
          <Row
            label="settings.dailyFriendly"
            hint="settings.dailyFriendlyHint"
            query={query}
            synced="dailyFriendly"
            sharedText={onOff(sharedPref("dailyFriendly"))}
          >
            <Toggle value={prefs.dailyFriendly} onChange={set("dailyFriendly")} />
          </Row>
          <Row label="settings.dailySortDesc" query={query} synced="dailySortDesc" sharedText={onOff(sharedPref("dailySortDesc"))}>
            <Toggle value={prefs.dailySortDesc} onChange={set("dailySortDesc")} />
          </Row>
        </SettingsGroup>
      );
    case "workspaces":
      return <WorkspaceSettings query={query} shared={shared} ops={workspaces} initial={dailyWorkspace} onMigrate={onMigrateDaily} />;
    case "keys":
      return <KeySettings commands={commands} query={query} />;
    case "device":
      return localContext ? <SyncSettings ctx={localContext} onOpen={onOpen} /> : null;
    case "about":
      return <AboutSettings query={query} />;
    default:
      return <ServerSettings section={id} folders={folders} onOpen={onOpen} />;
  }
}

/** 오픈 소스 라이선스: 이 판에 든 제3자 소프트웨어의 고지를 연다 */
function LicensesRow({ query }: { query: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Row label="settings.licenses" query={query}>
      <Button color="neutral" onClick={() => setOpen(true)}>
        {t("common.open")}
      </Button>
      {open && <LicensesDialog onClose={() => setOpen(false)} />}
    </Row>
  );
}

/** 정보: 지금 버전, 데스크톱 앱 업데이트(새 버전 알림·지금 확인·실행 때 자동 확인), 오픈 소스 라이선스. 검색은 줄마다 거른다 */
function AboutSettings({ query }: { query: string }) {
  const prefs = usePrefs();
  const update = useAvailableUpdate();
  const [busy, setBusy] = useState(false);
  // 사람이 누른 확인은 찾으면 바로 대화상자를 띄우고, 새 버전이 있다는 상태(알림 점)도 함께 바꾼다
  const checkNow = async () => {
    setBusy(true);
    try {
      const u = await checkForUpdate();
      available.set(u);
      if (u) showUpdate(u);
      else toast(t("update.latest", { version: APP_VERSION }), { kind: "success" });
    } catch (e) {
      toast(t("update.checkFailed", { message: updateErrorText(e) }), { kind: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsGroup>
      <Row label="settings.version" query={query}>
        <Text color="muted">{APP_VERSION}</Text>
      </Row>
      {updatesSupported() && (
        <>
          {update && (
            <div className="update-available">
              <Row
                label="update.title"
                hint="settings.updateAvailableHint"
                hintNode={t("settings.updateAvailableHint", { version: update.version, current: update.currentVersion })}
                query={query}
              >
                <Button onClick={() => showUpdate(update)}>{t("settings.updateOpen")}</Button>
              </Row>
            </div>
          )}
          <Row label="settings.updateNow" query={query}>
            <Button color="neutral" onClick={() => void checkNow()} disabled={busy}>
              {busy ? t("update.checking") : t("settings.updateNow")}
            </Button>
          </Row>
          <Row label="settings.updateCheck" hint="settings.updateCheckHint" query={query} scope="device">
            <Toggle value={prefs.updateCheck} onChange={(v) => setPrefs({ updateCheck: v })} />
          </Row>
          <Row label="settings.updateChannel" hint="settings.updateChannelHint" query={query} scope="device">
            <Choice
              label={t("settings.updateChannel")}
              value={prefs.updateChannel}
              onChange={(v) => setPrefs({ updateChannel: v })}
              options={[
                { value: "stable", label: t("settings.updateChannelStable") },
                { value: "preview", label: t("settings.updateChannelPreview") },
              ]}
            />
          </Row>
        </>
      )}
      <LicensesRow query={query} />
    </SettingsGroup>
  );
}

/** 글자 크기: 끌어 바꾸는 슬라이더(멈춘 뒤 한 번만 공통 설정에 쓴다 — prefs.ts) */
function FontSize({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <span className="font-size">
      <Slider minValue={12} maxValue={24} step={1} value={value} onChange={onChange} className="font-size-slider" />
      <Text color="muted">{value}px</Text>
    </span>
  );
}

const WEEK = ["monday", "sunday"] as const;

/** 워크스페이스: 만들기·이름·아이콘·순서, 워크스페이스별 데일리·템플릿·첨부 폴더(공통 설정 파일) */
function WorkspaceSettings({
  query,
  shared,
  ops,
  initial,
  onMigrate,
}: {
  query: string;
  shared: VaultSettings;
  ops: WorkspaceOps;
  initial: string;
  onMigrate: (ws: string) => void;
}) {
  const [sel, setSel] = useState(ops.names.includes(initial) ? initial : (ops.names[0] ?? ""));
  useEffect(() => {
    if (!ops.names.includes(sel)) setSel(ops.names.includes(initial) ? initial : (ops.names[0] ?? ""));
  }, [ops.names, sel, initial]);
  const lang = officialLangOf(useLang());
  const busy = useRef(false);
  const run = (fn: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    void fn()
      .catch(toastError)
      .finally(() => (busy.current = false));
  };
  const move = (i: number, d: -1 | 1) => {
    const list = [...ops.names];
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    run(() => ops.reorder(list));
  };
  const q = query.trim().toLowerCase();
  const ws = sel;
  const w = ws ? workspaceSettings(shared, ws, lang) : null;
  const path = (...k: string[]): SettingPath => ["workspaces", ws, ...k];
  const preset = w ? (DAILY_PRESETS.find((p) => p.format === w.daily.format)?.id ?? "custom") : "flat";
  const [custom, setCustom] = useState(false);
  const isCustom = custom || preset === "custom";
  const [picker, setPicker] = useState<{ x: number; y: number } | null>(null);
  const check = (format: string) => {
    const p = w ? dailyFormatProblem(w.daily.folder, format, vaultLang()) : null;
    return p ? formatProblemText(p) : null;
  };
  const nameCheck = (v: string) => (!v ? t("name.empty") : /(^|\/)\.|\.\.|[\\:*?"<>|]/.test(v) ? t("settings.badFolder") : null);
  return (
    <>
      {(!q || both("settings.workspaces").includes(q) || both("settings.workspacesKeywords").includes(q)) && (
        <SettingsGroup description={t("ws.hint")}>
          <LazyReorderList label={t("settings.workspaces")} items={ops.names} onReorder={(names) => run(() => ops.reorder(names))}>
            {(name, draggable) => (
              <div className="ws-item">
                <IconButton
                  label={t("icon.of", { name })}
                  icon={<span className="ws-emoji">{ops.iconOf(name) ?? [...name][0]}</span>}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    ops.pickIcon(name, { x: r.left, y: r.bottom + 4 });
                  }}
                />
                <ToggleButton className="ws-name" isSelected={name === sel} onChange={() => setSel(name)}>
                  {name}
                  {name === ops.current && ` · ${t("ws.currentShort")}`}
                </ToggleButton>
                <span className="ws-tools">
                  {/* 손가락으로는 손잡이가 끌리지 않는 기기가 있다 */}
                  {(isTouch() || !draggable) && <MoveButtons name={name} at={ops.names.indexOf(name)} last={ops.names.length - 1} move={move} />}
                  <Button
                    size="sm"
                    color="neutral"
                    onClick={() =>
                      void promptDialog(t("ws.renamePrompt", { name }), name, t("common.rename")).then((to) => {
                        if (to && to.trim() !== name) run(() => ops.rename(name, to.trim()));
                      })
                    }
                  >
                    {t("common.rename")}
                  </Button>
                  <Button size="sm" color="danger" aria-label={t("ws.delete", { name })} onClick={() => run(() => ops.remove(name))}>
                    {t("common.delete")}
                  </Button>
                </span>
              </div>
            )}
          </LazyReorderList>
          <div className="ws-item">
            <Button
              color="neutral"
              startIcon={<Plus size={14} aria-hidden />}
              onClick={() =>
                void promptDialog(t("ws.createPrompt"), "", t("common.create")).then((name) => {
                  if (name?.trim()) run(() => ops.create(name.trim()));
                })
              }
            >
              {t("ws.create")}
            </Button>
          </div>
        </SettingsGroup>
      )}
      {ws && w && (
        <SettingsGroup
          title={
            <Heading level={3} size="title">
              {t("ws.settingsOf", { name: ws })}
            </Heading>
          }
        >
          <Row label="settings.dailyEnabled" hint="settings.dailyEnabledHint" query={query} scope="vault">
            <Toggle value={w.daily.enabled} onChange={(v) => void saveShared(path("daily", "enabled"))(v)} />
          </Row>
          {w.daily.enabled && (
            <>
              <Row label="settings.dailyFolder" hint="settings.dailyFolderHint" query={query} scope="vault">
                <SharedText
                  label={t("settings.dailyFolder")}
                  value={w.daily.folder}
                  check={(v) =>
                    nameCheck(v) ??
                    (dailyFormatProblem(v, w.daily.format, vaultLang()) ? formatProblemText(dailyFormatProblem(v, w.daily.format, vaultLang())!) : null)
                  }
                  onSave={(v) => updateVaultSetting(path("daily", "folder"), v.replace(/^\/+|\/+$/g, ""))}
                />
              </Row>
              <Row label="settings.dailyGrouping" hintNode={isCustom && t("settings.dailyTokens")} hint="settings.dailyTokens" query={query} scope="vault">
                <NativeSelect
                  aria-label={t("settings.dailyGrouping")}
                  value={isCustom ? "custom" : preset}
                  onChange={(e) => {
                    if (e.target.value === "custom") return setCustom(true);
                    setCustom(false);
                    void saveShared(path("daily", "format"))(DAILY_PRESETS.find((p) => p.id === e.target.value)!.format);
                  }}
                >
                  {DAILY_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {t(`daily.preset.${p.id}`)} ({p.format})
                    </option>
                  ))}
                  <option value="custom">{t("daily.preset.custom")}</option>
                </NativeSelect>
                {isCustom && (
                  <SharedText
                    label={t("settings.dailyFormat")}
                    value={w.daily.format}
                    placeholder="YYYY-MM-DD"
                    check={check}
                    onSave={(v) => updateVaultSetting(path("daily", "format"), v)}
                  />
                )}
              </Row>
              <Row
                label="settings.weekStart"
                hint={w.daily.weekStart === "sunday" ? "settings.weekStartSundayHint" : "settings.weekStartMondayHint"}
                query={query}
                scope="vault"
              >
                <Choice
                  label={t("settings.weekStart")}
                  value={w.daily.weekStart}
                  onChange={(v) => void saveShared(path("daily", "weekStart"))(v)}
                  options={WEEK.map((v) => ({ value: v, label: t(`settings.week.${v}`) }))}
                />
              </Row>
              {!query && <DailyPreview folder={`${ws}/${w.daily.folder}`} format={w.daily.format} weekStart={w.daily.weekStart} />}
              <Row label="settings.dailyTemplate" hint="settings.dailyTemplateHint" query={query} scope="vault">
                <SharedText
                  label={t("settings.dailyTemplate")}
                  value={w.daily.template}
                  onSave={(v) => updateVaultSetting(path("daily", "template"), v.replace(/^\/+/, ""))}
                />
              </Row>
              <Row label="settings.dailyIcon" hint="settings.dailyIconHint" query={query} scope="vault">
                <Button
                  color="neutral"
                  aria-label={t("settings.dailyIconPick")}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setPicker({ x: r.left, y: r.bottom + 4 });
                  }}
                >
                  {w.daily.icon || t("common.none")}
                </Button>
              </Row>
              <Row label="settings.dailyMigrate" hint="settings.dailyMigrateHint" query={query}>
                <Button color="neutral" onClick={() => onMigrate(ws)}>
                  {t("settings.dailyMigrateRun")}
                </Button>
              </Row>
            </>
          )}
          <Row label="settings.templateFolder" hint="settings.templateFolderHint" query={query} scope="vault">
            <SharedText
              label={t("settings.templateFolder")}
              value={w.templateFolder}
              onSave={(v) => updateVaultSetting(path("templateFolder"), v.replace(/^\/+|\/+$/g, ""))}
            />
          </Row>
          <Row label="settings.attachmentFolder" hint="settings.attachmentFolderHint" query={query} scope="vault">
            <SharedText
              label={t("settings.attachmentFolder")}
              value={w.attachmentFolder}
              check={nameCheck}
              onSave={(v) => updateVaultSetting(path("attachmentFolder"), v.replace(/^\/+|\/+$/g, ""))}
            />
          </Row>
          <Row label="settings.wsDefaults" hint="settings.wsDefaultsHint" query={query} scope="vault">
            <Button
              color="neutral"
              onClick={() =>
                void confirmDialog(t("settings.wsDefaultsAsk", { name: ws }), t("common.reset"), { danger: true }).then((ok) =>
                  ok ? saveShared(["workspaces", ws])(null) : undefined,
                )
              }
            >
              {t("settings.wsDefaultsRun")}
            </Button>
          </Row>
          {picker && (
            <IconPicker
              at={picker}
              value={w.daily.icon}
              title={t("settings.dailyIcon")}
              onClose={() => setPicker(null)}
              onPick={(icon) => void saveShared(path("daily", "icon"))(icon ?? "")}
            />
          )}
        </SettingsGroup>
      )}
    </>
  );
}

/** 오늘·어제·내일·연말 경계 경로 미리 보기: 주차 묶음에서 연말 날짜가 어느 폴더로 가는지 */
function DailyPreview({ folder, format, weekStart }: { folder: string; format: string; weekStart: "monday" | "sunday" }) {
  useLang();
  const rows = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const y = today.getFullYear();
    const list: [string, Date][] = [
      ["daily.preview.today", today],
      ["daily.preview.yesterday", shiftDays(today, -1)],
      ["daily.preview.tomorrow", shiftDays(today, 1)],
      ["daily.preview.yearEnd", new Date(y, 11, 31)],
      ["daily.preview.newYear", new Date(y + 1, 0, 1)],
      ["daily.preview.firstMonday", new Date(y + 1, 0, 4)],
    ];
    return list.map(([label, d]) => ({ label, day: ymd(d), path: dailyNotePath(folder, format, d, { weekStart, lang: vaultLang() }) }));
  }, [folder, format, weekStart]);
  return (
    <div className="daily-preview" aria-label={t("daily.preview.label")}>
      <table>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <th>{t(r.label)}</th>
              <td className="muted">{r.day}</td>
              <td>
                <code>{r.path}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── 언어 ──

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 언어팩에 없는 키(복수형 범주를 뗀 키) */
function missingKeys(pack: LanguagePack): string[] {
  const have = new Set(Object.keys(pack.messages).map(baseKey));
  return [...new Set(Object.keys(OFFICIAL_MESSAGES[pack.meta.base]).map(baseKey))].filter((k) => !have.has(k)).sort();
}

function LanguageSettings({ query, shared, local }: { query: string; shared: VaultSettings; local: boolean }) {
  const prefs = usePrefs();
  const lang = useLang();
  const [report, setReport] = useState<{ pack: LanguagePack; report: PackReport; merge: boolean } | { error: string } | null>(null);
  const [base, setBase] = useState<OfficialLang>(officialLangOf(lang));
  const list = languages();
  const devicePacks = list.filter((l) => l.source === "device");
  const nameOf = (id: string) =>
    id === ""
      ? t("lang.system", { name: list.find((l) => l.id === systemLanguage())?.name ?? systemLanguage() })
      : id === PSEUDO
        ? t("lang.pseudo")
        : (list.find((l) => l.id === id)?.name ?? id);
  const sharedLang = sharedPref("language");

  /** mergeInto: 이 언어팩의 「업데이트」 로 골랐다 */
  const onFile = async ([file]: File[], mergeInto?: string) => {
    const text = await file.text().catch(() => "");
    const r = parsePack(text);
    if ("error" in r) setReport({ error: t(`lang.pack.error.${r.error}`) });
    else setReport({ ...r, merge: mergeInto === r.pack.meta.id });
  };

  return (
    <>
      <SettingsGroup>
        <Row label="settings.uiLanguage" query={query} synced="language" sharedText={nameOf(sharedLang)}>
          <NativeSelect aria-label={t("settings.uiLanguage")} value={prefs.language} onChange={(e) => setPrefs({ language: e.target.value })}>
            <option value="">{nameOf("")}</option>
            {list.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
                {l.source === "official" ? "" : l.source === "market" ? ` (${t("lang.market")})` : ` (${t("lang.unofficial")})`}
              </option>
            ))}
            <option value={PSEUDO}>{nameOf(PSEUDO)}</option>
          </NativeSelect>
        </Row>
        <Row label="settings.vaultLanguage" hint="settings.vaultLanguageHint" query={query} scope="vault">
          <Choice
            label={t("settings.vaultLanguage")}
            value={shared.language ?? vaultLang()}
            onChange={(v) => void saveShared(["vault", "language"])(v)}
            options={OFFICIAL_LANGS.map((l) => ({ value: l, label: OFFICIAL_NAMES[l] }))}
          />
        </Row>
        {!local && <ServerLanguages query={query} />}
        <Row label="lang.pack.download" hint="lang.pack.downloadHint" query={query} scope="device">
          <span className="row-inline">
            <Choice label={t("lang.pack.base")} value={base} onChange={setBase} options={OFFICIAL_LANGS.map((l) => ({ value: l, label: OFFICIAL_NAMES[l] }))} />
            <Button
              color="neutral"
              startIcon={<Download size={14} aria-hidden />}
              onClick={() => download(`keyring-${base}.json`, JSON.stringify(packTemplate(base, { id: "xx", name: "New language" }), null, 1))}
            >
              {t("lang.pack.downloadRun")}
            </Button>
          </span>
        </Row>
        <Row label="lang.pack.import" hint="lang.pack.importHint" query={query} scope="device">
          {/* 형식이 다른 파일도 읽어 보고 까닭을 보인다 */}
          <FileTrigger acceptedFileTypes={PACK_FILES} onSelect={(f) => void onFile(f)} onReject={(f) => void onFile(f)}>
            <Button color="neutral" startIcon={<Upload size={14} aria-hidden />}>
              {t("lang.pack.importRun")}
            </Button>
          </FileTrigger>
        </Row>
      </SettingsGroup>
      {report && <PackReportView state={report} onClose={() => setReport(null)} />}
      {devicePacks.length > 0 && (
        <SettingsGroup>
          {devicePacks.map((l) => {
            const pack = getPack(l.id)!;
            const missing = missingKeys(pack);
            return (
              <SettingsRow
                key={l.id}
                className="setting-row"
                label={
                  <span className="setting-label">
                    {pack.meta.name} <Code size="sm">{pack.meta.id}</Code>
                    <DeviceBadge />
                  </span>
                }
                description={
                  <>
                    {t("lang.pack.info", { base: OFFICIAL_NAMES[pack.meta.base], version: pack.meta.appVersion || "?", author: pack.meta.author || "-" })}
                    {missing.length > 0 && <> · {t("lang.pack.missing", { count: missing.length })}</>}
                    {l.shadows && <> · {t("lang.shadowed", { id: l.shadows })}</>}
                  </>
                }
              >
                <div className="setting-control">
                  {missing.length > 0 && (
                    <Button
                      color="neutral"
                      onClick={() =>
                        download(`keyring-${pack.meta.id}-missing.json`, JSON.stringify(packTemplate(pack.meta.base, { ...pack.meta }, missing), null, 1))
                      }
                    >
                      {t("lang.pack.downloadMissing")}
                    </Button>
                  )}
                  <FileTrigger acceptedFileTypes={PACK_FILES} onSelect={(f) => void onFile(f, pack.meta.id)} onReject={(f) => void onFile(f, pack.meta.id)}>
                    <Button color="neutral">{t("lang.pack.update")}</Button>
                  </FileTrigger>
                  <Button color="neutral" onClick={() => download(`keyring-${pack.meta.id}.json`, JSON.stringify(pack, null, 1))}>
                    {t("lang.pack.export")}
                  </Button>
                  <Button
                    color="danger"
                    aria-label={t("lang.pack.remove", { name: pack.meta.name })}
                    {...tipProps({ label: t("lang.pack.remove", { name: pack.meta.name }) })}
                    onClick={() =>
                      void confirmDialog(t("lang.pack.removeAsk", { name: pack.meta.name }), t("common.delete"), { danger: true }).then(
                        (ok) => ok && removePack(pack.meta.id),
                      )
                    }
                  >
                    <Trash2 size={14} aria-hidden />
                  </Button>
                </div>
              </SettingsRow>
            );
          })}
        </SettingsGroup>
      )}
    </>
  );
}

/** 불러온 언어팩 검사 결과. 확인하면 이 기기에 더한다(같은 id면 합치거나 바꾼다) */
function PackReportView({ state, onClose }: { state: { pack: LanguagePack; report: PackReport; merge: boolean } | { error: string }; onClose: () => void }) {
  if ("error" in state) return <ErrorAlert onClose={onClose}>{state.error}</ErrorAlert>;
  const { pack, report, merge } = state;
  const existing = getPack(pack.meta.id);
  const add = () => {
    try {
      putPack(existing && merge ? mergePacks(existing, pack) : pack);
      toast(t("lang.pack.added", { name: pack.meta.name }), { kind: "success" });
      onClose();
    } catch (e) {
      toastError(e);
    }
  };
  const sample = (list: string[]) => (list.length ? `${list.slice(0, 5).join(", ")}${list.length > 5 ? " …" : ""}` : "");
  return (
    <Card className="pack-report" role="status">
      <CardBody>
        <p>
          <strong>{pack.meta.name}</strong> <Code>{pack.meta.id}</Code> · {t("lang.pack.baseIs", { base: OFFICIAL_NAMES[pack.meta.base] })}
        </p>
        <ul>
          <li>{t("lang.pack.r.translated", { count: Object.keys(pack.messages).length })}</li>
          {report.missing.length > 0 && <li>{t("lang.pack.r.missing", { count: report.missing.length })}</li>}
          {report.unknown.length > 0 && <li>{t("lang.pack.r.unknown", { count: report.unknown.length, keys: sample(report.unknown) })}</li>}
          {report.placeholderMismatch.length > 0 && (
            <li className="warn">{t("lang.pack.r.placeholders", { count: report.placeholderMismatch.length, keys: sample(report.placeholderMismatch) })}</li>
          )}
          {report.notString.length > 0 && (
            <li className="warn">{t("lang.pack.r.notString", { count: report.notString.length, keys: sample(report.notString) })}</li>
          )}
          {report.htmlLike.length > 0 && <li className="warn">{t("lang.pack.r.html", { count: report.htmlLike.length, keys: sample(report.htmlLike) })}</li>}
        </ul>
        {existing && <p className="muted">{merge ? t("lang.pack.willMerge") : t("lang.pack.willReplace")}</p>}
      </CardBody>
      <CardFooter className="form-actions">
        <Button color="neutral" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button onClick={add}>{existing ? (merge ? t("lang.pack.merge") : t("lang.pack.replace")) : t("lang.pack.add")}</Button>
      </CardFooter>
    </Card>
  );
}

/** 서버 설정의 언어(소유자): 에이전트 언어(MCP 설명·오류, 기본 영어)와 서버·CLI 언어 */
function ServerLanguages({ query }: { query: string }) {
  const [v, setV] = useState<{ language: string | null; agentLanguage: string } | null>(null);
  useEffect(() => {
    admin
      .language()
      .then(setV)
      .catch(() => setV(null));
  }, []);
  if (!v) return null;
  const save = (patch: Partial<{ language: string | null; agentLanguage: string }>) => admin.setLanguage(patch).then(setV).catch(toastError);
  return (
    <>
      <Row label="settings.agentLanguage" hint="settings.agentLanguageHint" query={query}>
        <Choice
          label={t("settings.agentLanguage")}
          value={v.agentLanguage}
          onChange={(x) => void save({ agentLanguage: x })}
          options={OFFICIAL_LANGS.map((l) => ({ value: l, label: OFFICIAL_NAMES[l] }))}
        />
      </Row>
      <Row label="settings.serverLanguage" hint="settings.serverLanguageHint" query={query}>
        <Choice
          label={t("settings.serverLanguage")}
          value={v.language ?? ""}
          onChange={(x) => void save({ language: x || null })}
          options={[{ value: "", label: t("settings.serverLanguageEnv") }, ...OFFICIAL_LANGS.map((l) => ({ value: l, label: OFFICIAL_NAMES[l] }))]}
        />
      </Row>
    </>
  );
}

function MoveButtons({ name, at, last, move }: { name: string; at: number; last: number; move: (i: number, d: -1 | 1) => void }) {
  return (
    <>
      <IconButton
        size="sm"
        label={t("ws.up", { name })}
        tooltip={t("ws.upShort")}
        icon={<ArrowUp size={14} aria-hidden />}
        disabled={at === 0}
        disabledMode="aria"
        onClick={() => move(at, -1)}
      />
      <IconButton
        size="sm"
        label={t("ws.down", { name })}
        tooltip={t("ws.downShort")}
        icon={<ArrowDown size={14} aria-hidden />}
        disabled={at === last}
        disabledMode="aria"
        onClick={() => move(at, 1)}
      />
    </>
  );
}

/** 단축키 목록·바꾸기. 웹에서는 브라우저가 가로채는 키 대신 대체 키를 씁니다 */
export function KeySettings({ commands, query, readOnly = false }: { commands: Command[]; query: string; readOnly?: boolean }) {
  const prefs = usePrefs();
  const [warn, setWarn] = useState<string | null>(null);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const seen = new Set<string>();
    return commands.filter((c) => {
      if (seen.has(c.id) || (c.hidden && !c.keys)) return false;
      // 읽기 전용 목록(단축키 창)에는 키가 있는 것만
      if (readOnly && !commandKey(c, prefs.keys)) return false;
      seen.add(c.id);
      return !q || `${c.label} ${c.group} ${formatCombo(commandKey(c, prefs.keys))}`.toLowerCase().includes(q);
    });
  }, [commands, query, prefs.keys, readOnly]);

  const change = (id: string, combo: string) => {
    const clash = commands.find((c) => c.id !== id && normalizeCombo(commandKey(c, prefs.keys) ?? "") === combo);
    setWarn(clash ? t("keys.clash", { key: formatCombo(combo), name: clash.label }) : null);
    setPrefs((p) => ({ keys: { ...p.keys, [id]: combo, ...(clash ? { [clash.id]: "" } : {}) } }));
  };

  const groups = [...new Set(list.map((c) => c.group))];
  return (
    <div className="key-settings">
      {!readOnly && (
        <Row
          label="settings.keysSynced"
          hint="settings.keysSyncedHint"
          query=""
          synced="keys"
          sharedText={t("keys.changedCount", { count: Object.keys(sharedPref("keys")).length })}
        >
          <span />
        </Row>
      )}
      {!inApp && !readOnly && (
        <Text as="p" color="muted">
          {t("keys.webNote")}
        </Text>
      )}
      {warn && (
        <Alert color="info" live="polite">
          {warn}
        </Alert>
      )}
      {groups.map((gr) => (
        <div key={gr} className="key-group">
          <Heading level={3} size="title" color="muted">
            {gr}
          </Heading>
          <table className="key-table">
            <tbody>
              {list
                .filter((c) => c.group === gr)
                .map((c) => {
                  const k = commandKey(c, prefs.keys);
                  const changed = c.id in prefs.keys;
                  return (
                    <tr key={c.id}>
                      <td>{c.label}</td>
                      <td className="key-cell">
                        {!readOnly ? (
                          <ShortcutInput
                            size="sm"
                            aria-label={c.label}
                            value={k ?? null}
                            onChange={(combo) => combo && change(c.id, combo)}
                            read={pressCombo}
                            keysOf={comboKeys}
                            isMac={isMac}
                            isClearable={false}
                            onRecordingChange={(on) => (keyCapture.active = on)}
                            emptyLabel={t("common.none")}
                            recordingLabel={t("keys.pressNew")}
                          />
                        ) : (
                          <Kbd>{formatCombo(k)}</Kbd>
                        )}
                      </td>
                      {!readOnly && (
                        <td className="key-actions">
                          {changed && (
                            <Button
                              size="sm"
                              color="neutral"
                              onClick={() =>
                                setPrefs((p) => {
                                  const keys = { ...p.keys };
                                  delete keys[c.id];
                                  return { keys };
                                })
                              }
                            >
                              {t("common.default")}
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      ))}
      {!readOnly && Object.keys(prefs.keys).length > 0 && (
        <Button color="neutral" onClick={() => setPrefs({ keys: DEFAULT_PREFS.keys })}>
          {t("keys.resetAll")}
        </Button>
      )}
    </div>
  );
}

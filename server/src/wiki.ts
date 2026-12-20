import { readdir, stat, mkdir, access, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import { SYSTEM_AUTHOR } from "./git.js";
import { generatedKind, renderWikiIndex, renderWikiLog, schemaTopic, topicCandidate, type LinkRow } from "@keyring-notes/core";
import type { NoteIndex } from "./noteindex.js";
import { replaceFile } from "./replaceFile.js";
import type { Vault } from "./vault.js";

/**
 * LLM Wiki 토픽(구조는 core의 wiki.ts 참고). index·log는 읽는 사람의 권한에 따라 내용이 달라지므로(숨김 문서 제외),
 * 디스크에는 소유자용을 쓰고 에이전트에게는 요청할 때 다시 만들어 준다. Git·검색 인덱스에는 넣지 않는다.
 */
export class Wiki {
  readonly topics = new Set<string>();

  constructor(
    private vault: Vault,
    private index: NoteIndex,
  ) {}

  /**
   * vault.init() 전에 부른다: 위키 토픽을 찾고 자동 생성 문서를 Git 제외 목록에 올려,
   * 시작할 때의 "서버 밖에서 생긴 변경" 커밋에 index·log가 섞이지 않게 한다. Git 명령은 쓰지 않는다.
   */
  async prepare(): Promise<void> {
    this.topics.clear();
    // 토픽 = 워크스페이스 바로 아래 노드(<워크스페이스>/<토픽>/SCHEMA.md)
    const entries = await readdir(this.vault.root, { withFileTypes: true }).catch(() => []);
    for (const ws of entries) {
      if (!ws.isDirectory() || ws.name.startsWith(".")) continue;
      const subs = await readdir(path.join(this.vault.root, ws.name), { withFileTypes: true }).catch(() => []);
      for (const e of subs) {
        if (!e.isDirectory() || e.name.startsWith(".")) continue;
        try {
          await access(path.join(this.vault.root, ws.name, e.name, "SCHEMA.md"));
          this.topics.add(`${ws.name}/${e.name}`);
        } catch {
          /* 일반 노드 */
        }
      }
    }
    this.index.skip = (rel) => this.isGenerated(rel);
    this.vault.readOnly = (rel) => this.isGenerated(rel);
    this.vault.git.presetExcludes("wiki", this.generatedPaths());
  }

  /** vault.init() 뒤에 부른다: 예전에 추적되던 자동 생성 문서가 있으면 이력에서 빼고, 모두 다시 만든다. */
  async init(): Promise<void> {
    await this.updateExcludes();
    for (const t of this.topics) await this.regenerate(t);
  }

  /**
   * 백업 복원처럼 볼트 전체가 바뀐 뒤: 토픽을 다시 찾고, 사라진 토픽에 남은 자동 생성 문서를 지우고,
   * 검색 인덱스를 맞춘 뒤 index·log를 다시 만든다.
   */
  async resync(): Promise<void> {
    const before = new Set(this.topics);
    await this.prepare();
    for (const t of before) if (!this.topics.has(t)) await this.dropGenerated(t);
    await this.updateExcludes();
    await this.index.sync(this.vault);
    for (const t of this.topics) await this.regenerate(t);
  }

  /**
   * 사라진 토픽의 자동 생성 문서(index·log)를 디스크에서 지우고 비게 된 폴더를 걷는다.
   * 남기면 토픽이 아니게 된 순간 일반 문서로 보여 트리에 유령으로 남고, Git 제외에서도 빠져 다음 커밋에 섞인다.
   */
  private async dropGenerated(topic: string): Promise<void> {
    for (const f of ["index.md", "log.md"]) await rm(path.join(this.vault.root, topic, "wiki", f), { force: true });
    const ws = topic.split("/")[0];
    for (const d of [path.join(this.vault.root, topic, "wiki"), path.join(this.vault.root, topic), path.join(this.vault.root, ws)])
      await rmdir(d).catch(() => undefined);
  }

  private generatedPaths(): string[] {
    return [...this.topics].flatMap((t) => [`${t}/wiki/index.md`, `${t}/wiki/log.md`]);
  }

  /**
   * 경로가 가리키는 생성 문서(index·log)의 경로(토픽을 디스크의 철자로 적은 것), 아니면 null. 유니코드 정규화만 다른 철자도 같은
   * 문서다 — 볼트는 그 철자를 같은 파일로 열어 주므로(Vault.spelledAsOnDisk), 글자로만 견주면 생성 문서 보호를 비켜 간다
   */
  generatedPath(rel: string): string | null {
    const g = generatedKind(rel);
    if (g === null) return null;
    if (this.topics.has(g.topic)) return rel;
    const composed = g.topic.normalize("NFC");
    for (const topic of this.topics) if (topic.normalize("NFC") === composed) return `${topic}/wiki/${g.kind}.md`;
    return null;
  }

  isGenerated(rel: string): boolean {
    return this.generatedPath(rel) !== null;
  }

  topicOf(rel: string): string | null {
    const t = topicCandidate(rel);
    return t !== null && this.topics.has(t) ? t : null;
  }

  private async updateExcludes() {
    await this.vault.git.setExcludes("wiki", this.generatedPaths());
    await this.vault.git.commitStaged(this.vault.text().commit.excludeGenerated, SYSTEM_AUTHOR);
  }

  /** Vault.onChange에서 부른다(인덱스 갱신 뒤). */
  async onChange(paths: string[]): Promise<void> {
    let topicsChanged = false;
    const dropped: string[] = [];
    for (const p of paths) {
      const topic = schemaTopic(p);
      if (!topic) continue;
      const exists = await stat(path.join(this.vault.root, p)).then(
        () => true,
        () => false,
      );
      if (exists && !this.topics.has(topic)) {
        this.topics.add(topic);
        topicsChanged = true;
      } else if (!exists && this.topics.delete(topic)) {
        topicsChanged = true;
        dropped.push(topic);
      }
    }
    // 토픽 노드를 지우거나 옮기면 SCHEMA.md 가 사라진다. Git 제외를 고치기 전에 생성 문서부터 지운다
    for (const t of dropped) await this.dropGenerated(t);
    if (topicsChanged) {
      await this.updateExcludes();
      // 새로 위키가 된 토픽의 index·log가 검색 인덱스에 들어 있었다면 뺀다.
      await this.index.refresh(
        this.vault.root,
        [...this.topics].flatMap((t) => [`${t}/wiki/index.md`, `${t}/wiki/log.md`]),
      );
    }
    const touched = new Set(paths.map((p) => this.topicOf(p)).filter((t): t is string => t !== null));
    for (const t of touched) await this.regenerate(t);
  }

  /** 디스크에 소유자용 index·log를 쓴다(다른 에디터에서 열었을 때 보이는 내용). */
  async regenerate(topic: string): Promise<void> {
    const dir = path.join(this.vault.root, topic, "wiki");
    await mkdir(dir, { recursive: true });
    const { root } = this.vault;
    await replaceFile(
      root,
      path.join(dir, "index.md"),
      this.renderIndex(topic, () => true),
    );
    await replaceFile(root, path.join(dir, "log.md"), await this.renderLog(topic, () => true));
  }

  render(rel: string, canRead: (p: string) => boolean): Promise<string> | string {
    const g = generatedKind(rel)!;
    return g.kind === "index" ? this.renderIndex(g.topic, canRead) : this.renderLog(g.topic, canRead);
  }

  renderIndex(topic: string, canRead: (p: string) => boolean): string {
    const docs = this.index.docs().filter((d) => d.path.startsWith(topic + "/") && canRead(d.path) && !this.isGenerated(d.path));
    const links = this.index.db
      .prepare("SELECT src, target, kind FROM links WHERE src LIKE ? ESCAPE '\\'")
      .all(`${topic.replace(/[\\%_]/g, (c) => "\\" + c)}/wiki/%`) as unknown as LinkRow[];
    return renderWikiIndex(topic, docs, this.index.allPaths(), links, { lang: this.vault.language() });
  }

  async renderLog(topic: string, canRead: (p: string) => boolean): Promise<string> {
    return renderWikiLog(topic, await this.vault.git.logWithFiles(topic), canRead, { lang: this.vault.language() });
  }
}

export { isSchemaPath, schemaTemplate } from "@keyring-notes/core";

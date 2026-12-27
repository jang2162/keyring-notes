import { Worker } from "node:worker_threads";
import type { DailySource, Ref, Rendered, RenderJob, Reply, Request } from "./worker.js";

/** 노트 하나를 그리는 데 이보다 걸리면 그만둔다 */
export const RENDER_TIMEOUT_MS = 10_000;
/** 이보다 긴 노트는 그리지 않는다(글자 수) */
export const MAX_NOTE = 2_000_000;

type Body = Request extends infer R ? (R extends Request ? Omit<R, "id"> : never) : never;
type ContentOf = (path: string) => Promise<string | null>;

export class RenderTimeout extends Error {}

/**
 * 그리는 스레드(worker.ts) 하나와 그 앞의 줄. 한 번에 하나씩 그린다. 오래 걸리면 스레드를 끝내고 새로 띄운다 —
 * 스레드 안의 계산은 밖에서 멈출 방법이 그것뿐이다.
 */
export class Renderer {
  private worker: Worker | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private seq = 0;
  /** 스레드가 갖고 있는 경로 목록. 새로 띄우면 다시 보낸다 */
  private known: { paths: Set<string>; daily: DailySource } | null = null;
  private fresh = true;

  constructor(private timeoutMs = RENDER_TIMEOUT_MS) {}

  /** 볼트의 파일 목록이 바뀌었다 */
  setPaths(paths: Set<string>, daily: DailySource, change?: { add: string[]; remove: string[] }): void {
    const reset = this.known === null || change === undefined;
    this.known = { paths, daily };
    if (reset) {
      this.fresh = true;
      return;
    }
    // 스레드가 아직 전체를 받지 않았으면 받을 때 이것까지 담긴다
    if (!this.fresh) void this.run({ type: "paths", reset: false, daily, ...change }).catch(() => (this.fresh = true));
  }

  render(job: RenderJob, content: ContentOf): Promise<Rendered> {
    return this.run({ type: "render", job }, content) as Promise<Rendered>;
  }

  /** 링크가 가리키는 곳이 달라진 노트 */
  check(notes: [string, Ref[]][]): Promise<string[]> {
    return this.run({ type: "check", notes }) as Promise<string[]>;
  }

  private run(body: Body, content?: ContentOf): Promise<unknown> {
    const turn = this.queue.then(async () => {
      if (this.fresh && this.known) {
        const { paths, daily } = this.known;
        this.fresh = false;
        await this.send({ type: "paths", reset: true, add: [...paths], remove: [], daily });
        // 방금 보낸 것에 이 변경도 담겨 있다
        if (body.type === "paths") return null;
      }
      return this.send(body, content);
    });
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  private send(body: Body, content?: ContentOf): Promise<unknown> {
    const worker = (this.worker ??= this.start());
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const done = (end: () => void) => {
        clearTimeout(timer);
        worker.off("message", onMessage);
        worker.off("error", onError);
        worker.off("exit", onExit);
        worker.unref();
        end();
      };
      const fail = (e: Error) => done(() => (this.drop(worker), reject(e)));
      const timer = setTimeout(() => fail(new RenderTimeout("share render timed out")), this.timeoutMs);
      const onError = (e: unknown) => fail(e instanceof Error ? e : new Error(String(e)));
      const onExit = () => fail(new Error("share render worker exited"));
      const onMessage = (m: Reply) => {
        if ("need" in m) {
          if (m.job !== id) return;
          const answer = (text: string | null) => worker.postMessage({ answer: m.need, text });
          (content?.(m.path) ?? Promise.resolve(null)).then(answer, () => answer(null));
        } else if (m.id === id) done(() => ("error" in m ? reject(new Error(m.error)) : resolve(m.ok)));
      };
      worker.on("message", onMessage);
      worker.on("error", onError);
      worker.on("exit", onExit);
      worker.ref();
      worker.postMessage({ id, ...body });
    });
  }

  private start(): Worker {
    // 개발 실행과 시험은 TypeScript 원본으로 돈다. 스레드는 부모의 로더를 물려받지 않는다
    const source = import.meta.filename.endsWith(".ts");
    const worker = new Worker(new URL(source ? "./worker.ts" : "./worker.js", import.meta.url), {
      execArgv: source ? ["--conditions=keyring-source", "--import", "tsx"] : [],
      // 서버의 비밀을 넘기지 않는다
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    worker.on("error", () => undefined);
    worker.unref();
    return worker;
  }

  private drop(worker: Worker): void {
    if (this.worker === worker) this.worker = null;
    this.fresh = true;
    void worker.terminate();
  }

  async close(): Promise<void> {
    const worker = this.worker;
    this.worker = null;
    await worker?.terminate();
  }
}

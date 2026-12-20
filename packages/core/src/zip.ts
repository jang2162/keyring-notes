/**
 * ZIP 만들기(서버와 앱이 함께 쓴다). 조각을 차례로 내보내므로 큰 파일도 메모리에 다 올리지 않는다.
 *
 * - 압축하지 않고 담는다(STORE). 크기와 CRC 를 머리에 바로 적을 수 있어, 뒤에 크기를 적는 꼴을 못 읽는 도구에서도 열린다.
 *   그래서 흘려 읽는 파일은 두 번 읽는다(CRC, 내용).
 * - 이름은 NFC 로 바꿔 UTF-8 표시와 함께 적는다. macOS 의 NFD 이름을 그대로 담으면 Windows 에서 자모가 풀려 보인다.
 * - 4GB 를 넘는 파일·전체 크기와 65,535 개를 넘는 파일 수는 ZIP64 로 적는다.
 */

export interface ZipSource {
  size: number;
  /** 처음부터 읽는다. 여러 번 부를 수 있고 늘 같은 내용이어야 한다 */
  read(): AsyncIterable<Uint8Array>;
}

export interface ZipEntry {
  /** `/` 로 나눈 상대 경로 */
  path: string;
  /** 고친 시각(ms). 모르면 뺀다 */
  mtime?: number;
  data: Uint8Array | ZipSource;
}

const U32 = 0xffffffff;
const U16 = 0xffff;
/** 이름이 UTF-8 이라는 표시 */
const UTF8_FLAG = 0x0800;
const VERSION = 20;
const VERSION_ZIP64 = 45;
/** 만든 곳 Unix(3). 풀었을 때의 권한을 external attributes 로 준다 */
const MADE_BY_UNIX = 3 << 8;
const FILE_MODE = 0o100644;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

/** 이어서 셀 때는 앞 결과를 crc 로 준다 */
export function crc32(data: Uint8Array, crc = 0): number {
  let c = ~crc;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

/** 작은 끝(little-endian) 수를 [바이트 수, 값] 으로 늘어놓는다 */
function fields(...parts: [1 | 2 | 4 | 8, number][]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, [size]) => n + size, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [size, v] of parts) {
    if (size === 1) view.setUint8(at, v);
    else if (size === 2) view.setUint16(at, v, true);
    else if (size === 4) view.setUint32(at, v, true);
    else view.setBigUint64(at, BigInt(v), true);
    at += size;
  }
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** 담을 이름. 풀 때 밖으로 나갈 수 있는 경로(`..`, 절대 경로, 드라이브, `\`)는 거부한다 */
export function zipPath(path: string): string {
  const p = path.normalize("NFC");
  if (!p || /[\\\0]/.test(p) || /^[a-z]:/i.test(p) || p.split("/").some((s) => s === "" || s === "." || s === "..")) {
    throw new Error(`unsafe zip path: ${JSON.stringify(path)}`);
  }
  return p;
}

/** 같은 이름이 이미 있으면 확장자 앞에 번호를 붙인다(정규화만 다른 두 파일이 NFC 로 같아질 때) */
function unusedName(name: string, used: Set<string>): string {
  if (!used.has(name)) return name;
  const base = name.lastIndexOf("/") + 1;
  const dot = name.lastIndexOf(".");
  const cut = dot > base ? dot : name.length;
  for (let n = 2; ; n++) {
    const next = `${name.slice(0, cut)} (${n})${name.slice(cut)}`;
    if (!used.has(next)) return next;
  }
}

export interface ZipRecord {
  name: Uint8Array;
  mtime?: number;
  crc: number;
  size: number;
  /** 로컬 머리의 자리 */
  offset: number;
}

/** [시각, 날짜] MS-DOS 꼴(2초 단위, 1980~2107년, 이 기기의 시간대) */
function dosTime(ms: number | undefined): [number, number] {
  const d = new Date(ms ?? Number.NaN);
  const year = d.getFullYear();
  if (!(year >= 1980 && year <= 2107)) return [0, (1 << 5) | 1];
  return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
}

/** UTC 초 시각(0x5455). MS-DOS 시각은 만든 서버의 시간대라 다른 시간대에서 풀면 어긋난다 */
function timeExtra(ms: number | undefined): Uint8Array {
  const s = Math.floor((ms ?? -1) / 1000);
  return s >= 0 && s <= 0x7fffffff ? fields([2, 0x5455], [2, 5], [1, 1], [4, s]) : new Uint8Array();
}

export function localHeader(r: ZipRecord): Uint8Array {
  const big = r.size >= U32;
  const extra = concat(big ? fields([2, 1], [2, 16], [8, r.size], [8, r.size]) : new Uint8Array(), timeExtra(r.mtime));
  const [time, date] = dosTime(r.mtime);
  const size = big ? U32 : r.size;
  return concat(
    fields(
      [4, 0x04034b50],
      [2, big ? VERSION_ZIP64 : VERSION],
      [2, UTF8_FLAG],
      [2, 0],
      [2, time],
      [2, date],
      [4, r.crc],
      [4, size],
      [4, size],
      [2, r.name.length],
      [2, extra.length],
    ),
    r.name,
    extra,
  );
}

export function centralHeader(r: ZipRecord): Uint8Array {
  const bigSize = r.size >= U32;
  const bigOffset = r.offset >= U32;
  const wide: [8, number][] = [
    ...(bigSize
      ? ([
          [8, r.size],
          [8, r.size],
        ] as [8, number][])
      : []),
    ...(bigOffset ? ([[8, r.offset]] as [8, number][]) : []),
  ];
  const extra = concat(wide.length ? fields([2, 1], [2, wide.length * 8], ...wide) : new Uint8Array(), timeExtra(r.mtime));
  const version = wide.length ? VERSION_ZIP64 : VERSION;
  const [time, date] = dosTime(r.mtime);
  const size = bigSize ? U32 : r.size;
  return concat(
    fields(
      [4, 0x02014b50],
      [2, MADE_BY_UNIX | version],
      [2, version],
      [2, UTF8_FLAG],
      [2, 0],
      [2, time],
      [2, date],
      [4, r.crc],
      [4, size],
      [4, size],
      [2, r.name.length],
      [2, extra.length],
      [2, 0],
      [2, 0],
      [2, 0],
      [4, FILE_MODE * 0x10000],
      [4, bigOffset ? U32 : r.offset],
    ),
    r.name,
    extra,
  );
}

/** 맺음 기록. start: 중앙 목록의 자리, size: 중앙 목록의 크기 */
export function endRecords(count: number, start: number, size: number): Uint8Array {
  const big = count >= U16 || start >= U32 || size >= U32;
  const zip64 = big
    ? concat(
        fields([4, 0x06064b50], [8, 44], [2, MADE_BY_UNIX | VERSION_ZIP64], [2, VERSION_ZIP64], [4, 0], [4, 0], [8, count], [8, count], [8, size], [8, start]),
        fields([4, 0x07064b50], [4, 0], [8, start + size], [4, 1]),
      )
    : new Uint8Array();
  const n = Math.min(count, U16);
  return concat(zip64, fields([4, 0x06054b50], [2, 0], [2, 0], [2, n], [2, n], [4, Math.min(size, U32)], [4, Math.min(start, U32)], [2, 0]));
}

/** 흘려 읽는 동안 크기나 내용이 바뀌면 던진다 — 머리에 적은 값과 다른 파일을 온전한 ZIP 처럼 내보내지 않게 */
async function* checked(source: ZipSource, path: string, stop?: AbortSignal, crc?: number): AsyncGenerator<Uint8Array, number> {
  let size = 0;
  let sum = 0;
  for await (const chunk of source.read()) {
    stop?.throwIfAborted();
    size += chunk.length;
    sum = crc32(chunk, sum);
    yield chunk;
  }
  if (size !== source.size || (crc !== undefined && sum !== crc)) throw new Error(`file changed while zipping: ${path}`);
  return sum;
}

export async function* zipChunks(entries: Iterable<ZipEntry> | AsyncIterable<ZipEntry>, stop?: AbortSignal): AsyncGenerator<Uint8Array, void> {
  const encoder = new TextEncoder();
  const used = new Set<string>();
  const central: Uint8Array[] = [];
  let offset = 0;
  for await (const e of entries) {
    const name = unusedName(zipPath(e.path), used);
    used.add(name);
    const source = e.data instanceof Uint8Array ? null : e.data;
    let crc = 0;
    if (source) {
      const pass = checked(source, e.path, stop);
      let step = await pass.next();
      while (!step.done) step = await pass.next();
      crc = step.value;
    } else crc = crc32(e.data as Uint8Array);
    const record: ZipRecord = { name: encoder.encode(name), mtime: e.mtime, crc, size: source ? source.size : (e.data as Uint8Array).length, offset };
    const head = localHeader(record);
    yield head;
    if (source) yield* checked(source, e.path, stop, crc);
    else if (record.size) yield e.data as Uint8Array;
    offset += head.length + record.size;
    central.push(centralHeader(record));
  }
  let size = 0;
  for (const c of central) {
    size += c.length;
    yield c;
  }
  yield endRecords(central.length, offset, size);
}

import { describe, expect, it } from "vitest";
import { centralHeader, crc32, endRecords, localHeader, zipChunks, zipPath, type ZipEntry } from "../src/zip.js";
import { collect, readZip } from "./readZip.js";

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const zip = (entries: ZipEntry[]) => collect(zipChunks(entries));

describe("zipChunks", () => {
  it("담은 것을 이름·내용 그대로 꺼낼 수 있고 CRC 가 맞다", async () => {
    expect(crc32(bytes("123456789"))).toBe(0xcbf43926);
    const files = readZip(
      await zip([
        { path: "업무/메모.md", data: bytes("# 메모"), mtime: 0 },
        { path: "업무/빈 파일.txt", data: new Uint8Array() },
      ]),
    );
    expect(files.map((f) => [f.name, text(f.data)])).toEqual([
      ["업무/메모.md", "# 메모"],
      ["업무/빈 파일.txt", ""],
    ]);
    expect(files[0].crc).toBe(crc32(bytes("# 메모")));
  });

  it("빈 ZIP 도 맺음 기록이 있다", async () => {
    expect(readZip(await zip([]))).toEqual([]);
  });

  it("이름은 NFC 와 UTF-8 표시로 적고, 정규화만 다른 두 파일은 이름을 가른다", async () => {
    const files = readZip(
      await zip([
        { path: "업무/그림.png".normalize("NFC"), data: bytes("1") },
        { path: "업무/그림.png".normalize("NFD"), data: bytes("2") },
        { path: "업무.v1/그림".normalize("NFC"), data: bytes("3") },
        { path: "업무.v1/그림".normalize("NFD"), data: bytes("4") },
      ]),
    );
    expect(files.map((f) => [f.name, text(f.data)])).toEqual([
      ["업무/그림.png".normalize("NFC"), "1"],
      ["업무/그림 (2).png".normalize("NFC"), "2"],
      ["업무.v1/그림".normalize("NFC"), "3"],
      ["업무.v1/그림 (2)".normalize("NFC"), "4"],
    ]);
    expect(files.every((f) => f.utf8)).toBe(true);
  });

  it("풀 때 밖으로 나가는 경로는 거부한다", async () => {
    for (const p of ["../a", "a/../../b", "/etc/a", "a//b", "./a", "a/.", "C:/a", "c:a", "a\\..\\b", "a\0", ""]) {
      expect(() => zipPath(p), p).toThrow();
      await expect(zip([{ path: p, data: bytes("x") }]), p).rejects.toThrow();
    }
    expect(zipPath("업무/..메모 v1..md")).toBe("업무/..메모 v1..md");
  });

  it("흘려 읽는 파일은 조각 그대로 내보낸다(모아 두지 않는다)", async () => {
    let held = 0;
    const source = {
      size: 3000,
      async *read() {
        for (let i = 0; i < 3; i++) {
          held++;
          yield new Uint8Array(1000).fill(i);
        }
      },
    };
    const gen = zipChunks([{ path: "a.bin", data: source }]);
    await gen.next(); // 머리(CRC 를 세려고 한 번 다 읽었다)
    expect(held).toBe(3);
    expect((await gen.next()).value).toHaveLength(1000);
    expect(held).toBe(4);
    await gen.return();
    const [file] = readZip(await zip([{ path: "a.bin", data: source }]));
    expect(file.data).toHaveLength(3000);
    expect(file.crc).toBe(crc32(file.data));
  });

  it("받는 쪽이 끊으면 CRC 를 세는 중이어도 다음 조각에서 멈추고 파일을 닫는다", async () => {
    const stop = new AbortController();
    let read = 0;
    let closed = false;
    const source = {
      size: 1000,
      async *read() {
        try {
          for (; read < 1000; read++) {
            if (read === 3) stop.abort();
            yield new Uint8Array(1);
          }
        } finally {
          closed = true;
        }
      },
    };
    await expect(zipChunks([{ path: "a.bin", data: source }], stop.signal).next()).rejects.toThrow();
    expect([read, closed]).toEqual([3, true]);
  });

  it("두 번 읽는 사이 파일이 바뀌면 멈춘다", async () => {
    const changing = (first: string, second: string) => {
      let n = 0;
      return {
        size: first.length,
        async *read() {
          yield bytes(n++ ? second : first);
        },
      };
    };
    await expect(zip([{ path: "a", data: changing("aaa", "aab") }])).rejects.toThrow(/changed/);
    await expect(zip([{ path: "a", data: changing("aaa", "aa") }])).rejects.toThrow(/changed/);
    await expect(zip([{ path: "a", data: { size: 5, read: changing("aaa", "aaa").read } }])).rejects.toThrow(/changed/);
  });
});

describe("ZIP64", () => {
  const GB5 = 5 * 1024 ** 3;
  const record = (size: number, offset: number) => ({ name: bytes("a"), crc: 1, size, offset });
  const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

  it("4GB 이상인 파일은 로컬·중앙 머리에 8바이트 크기를 적는다", () => {
    const local = view(localHeader(record(GB5, 0)));
    expect([local.getUint16(4, true), local.getUint32(18, true), local.getUint32(22, true)]).toEqual([45, 0xffffffff, 0xffffffff]);
    expect([local.getUint16(31, true), local.getUint16(33, true), Number(local.getBigUint64(35, true)), Number(local.getBigUint64(43, true))]).toEqual([
      1,
      16,
      GB5,
      GB5,
    ]);
    const central = view(centralHeader(record(GB5, GB5 + 7)));
    expect([central.getUint32(20, true), central.getUint32(24, true), central.getUint32(42, true)]).toEqual([0xffffffff, 0xffffffff, 0xffffffff]);
    expect([47, 49].map((at) => central.getUint16(at, true))).toEqual([1, 24]);
    expect([51, 59, 67].map((at) => Number(central.getBigUint64(at, true)))).toEqual([GB5, GB5, GB5 + 7]);
  });

  it("자리만 4GB 를 넘으면 중앙 머리에 자리만 8바이트로 적는다", () => {
    const central = view(centralHeader(record(3, GB5)));
    expect([central.getUint32(24, true), central.getUint32(42, true), central.getUint16(49, true), Number(central.getBigUint64(51, true))]).toEqual([
      3,
      0xffffffff,
      8,
      GB5,
    ]);
    expect(view(centralHeader(record(3, 9))).getUint16(30, true)).toBe(0);
  });

  it("파일 수·자리가 작은 칸을 넘을 때만 ZIP64 맺음 기록을 더한다", () => {
    expect(endRecords(65534, 10, 10)).toHaveLength(22);
    for (const b of [endRecords(65535, 10, 10), endRecords(1, GB5, 10)]) expect(b).toHaveLength(56 + 20 + 22);
    const v = view(endRecords(70000, GB5, 10));
    expect([Number(v.getBigUint64(32, true)), Number(v.getBigUint64(48, true)), Number(v.getBigUint64(64, true))]).toEqual([70000, GB5, GB5 + 10]);
    expect([v.getUint16(76 + 10, true), v.getUint32(76 + 16, true)]).toEqual([0xffff, 0xffffffff]);
  });

  it("65,535 개를 넘는 파일을 담고 꺼낸다", async () => {
    const files = readZip(await zip(Array.from({ length: 65_600 }, (_, i) => ({ path: `n/${i}.md`, data: bytes(String(i)) }))));
    expect(files).toHaveLength(65_600);
    expect([files[65_599].name, text(files[65_599].data)]).toEqual(["n/65599.md", "65599"]);
  });
});

/** 시험용 ZIP 읽기(압축하지 않은 것만). 중앙 목록을 따라가며 로컬 머리와 어긋나지 않는지도 본다 */
export function readZip(zip: Uint8Array): { name: string; data: Uint8Array; crc: number; utf8: boolean }[] {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const u64 = (at: number) => Number(v.getBigUint64(at, true));
  const end = zip.length - 22;
  if (v.getUint32(end, true) !== 0x06054b50) throw new Error("no end record");
  let count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) {
    const wide = u64(end - 20 + 8);
    if (v.getUint32(end - 20, true) !== 0x07064b50 || v.getUint32(wide, true) !== 0x06064b50) throw new Error("no zip64 end record");
    count = u64(wide + 32);
    at = u64(wide + 48);
  }
  const out = [];
  for (let i = 0; i < count; i++) {
    if (v.getUint32(at, true) !== 0x02014b50) throw new Error(`no central header at ${at}`);
    const crc = v.getUint32(at + 16, true);
    const size = v.getUint32(at + 24, true);
    const nameLength = v.getUint16(at + 28, true);
    const name = zip.subarray(at + 46, at + 46 + nameLength);
    const local = v.getUint32(at + 42, true);
    if (v.getUint32(local, true) !== 0x04034b50 || v.getUint32(local + 14, true) !== crc || v.getUint32(local + 22, true) !== size)
      throw new Error("local header differs");
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    out.push({ name: new TextDecoder().decode(name), data: zip.subarray(start, start + size), crc, utf8: (v.getUint16(at + 8, true) & 0x0800) !== 0 });
    at += 46 + nameLength + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return out;
}

export async function collect(chunks: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const c of chunks) parts.push(c);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

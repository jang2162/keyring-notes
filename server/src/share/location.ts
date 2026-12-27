/**
 * 사진과 영상에 촬영 위치가 들었는지. 공유 창이 알려 주는 데만 쓴다 — 없다고 답해도 위치가 없다는 보장은 아니다.
 *
 * 파일 형식(JPEG, PNG, WebP, HEIC)마다 담는 상자가 다르지만 안의 EXIF 는 같은 TIFF 다. 상자를 따라가지 않고 표식을 찾아 그 뒤를 읽는다.
 */
const GPS_IFD = 0x8825;
const MARKS: [mark: string, skip: number][] = [
  ["Exif\0\0", 6],
  ["eXIf", 4],
  ["EXIF", 8],
];
/** XMP 와 퀵타임(mov, mp4)은 글자로 적는다 */
const TEXT_MARKS = ["exif:GPSLatitude", "com.apple.quicktime.location.ISO6709", "\u00a9xyz"].map((m) => Buffer.from(m, "latin1"));

export function hasLocation(name: string, data: Uint8Array): boolean {
  if (!/\.(jpe?g|png|webp|hei[cf]|avif|tiff?|mov|mp4|m4v)$/i.test(name)) return false;
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (TEXT_MARKS.some((m) => b.includes(m))) return true;
  if (gpsAt(b, 0)) return true;
  for (const [mark, skip] of MARKS) {
    for (let at = b.indexOf(mark, 0, "latin1"); at >= 0; at = b.indexOf(mark, at + 1, "latin1")) if (gpsAt(b, at + skip)) return true;
  }
  return false;
}

/** at 에서 시작하는 TIFF 의 첫 목차에 위도가 든 GPS 목차가 있는가. 깨진 것은 없는 것으로 본다 */
function gpsAt(b: Buffer, at: number): boolean {
  const order = b.toString("latin1", at, at + 2);
  if (order !== "II" && order !== "MM") return false;
  const u16 = (o: number) => (at + o + 2 > b.length ? -1 : order === "II" ? b.readUInt16LE(at + o) : b.readUInt16BE(at + o));
  const u32 = (o: number) => (at + o + 4 > b.length ? -1 : order === "II" ? b.readUInt32LE(at + o) : b.readUInt32BE(at + o));
  if (u16(2) !== 42) return false;
  /** 목차에서 그 표의 값(자리)을 찾는다 */
  const find = (ifd: number, tag: number): number | null => {
    if (ifd <= 0) return null;
    const count = u16(ifd);
    for (let i = 0; i < count; i++) {
      const entry = ifd + 2 + i * 12;
      const found = u16(entry);
      if (found < 0) return null;
      if (found === tag) return u32(entry + 8);
    }
    return null;
  };
  const gps = find(u32(4), GPS_IFD);
  return gps !== null && find(gps, 2) !== null;
}

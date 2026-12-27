import { describe, expect, it } from "vitest";
import { hasLocation } from "../src/share/location.js";

/** 첫 목차에 GPS 를 가리키는 줄이 있고, GPS 목차에 tag 하나가 든 TIFF */
function tiff(order: "II" | "MM", tag = 2): Buffer {
  const b = Buffer.alloc(8 + 2 + 12 + 4 + 2 + 12 + 4);
  const u16 = (v: number, o: number) => (order === "II" ? b.writeUInt16LE(v, o) : b.writeUInt16BE(v, o));
  const u32 = (v: number, o: number) => (order === "II" ? b.writeUInt32LE(v, o) : b.writeUInt32BE(v, o));
  b.write(order, 0, "latin1");
  u16(42, 2);
  u32(8, 4);
  u16(1, 8);
  u16(0x8825, 10);
  u16(4, 12);
  u32(1, 14);
  u32(26, 18);
  u16(1, 26);
  u16(tag, 28);
  return b;
}
const text = (s: string) => Buffer.from(s, "latin1");

describe("hasLocation", () => {
  it.each(["II", "MM"] as const)("%s 순서의 EXIF 를 상자마다 찾는다", (order) => {
    const t = tiff(order);
    expect(hasLocation("a.JPG", Buffer.concat([text("\xff\xd8\xff\xe1\0\x40Exif\0\0"), t]))).toBe(true);
    expect(hasLocation("a.png", Buffer.concat([text("\x89PNG\r\n\x1a\n\0\0\0\x30eXIf"), t]))).toBe(true);
    expect(hasLocation("a.webp", Buffer.concat([text("RIFF....WEBPEXIF\0\0\0\0"), t]))).toBe(true);
    expect(hasLocation("a.heic", Buffer.concat([text("....ftypheic....\0\0\0\x06Exif\0\0"), t]))).toBe(true);
  });

  it("글자로 적은 위치도 찾는다", () => {
    expect(hasLocation("a.jpg", text('<x:xmpmeta exif:GPSLatitude="37,33N"/>'))).toBe(true);
    expect(hasLocation("a.mov", text("....\xa9xyz\0\x12+37.5+127.0/"))).toBe(true);
  });

  it("위치가 없거나 깨졌거나 사진이 아니면 아니다", () => {
    expect(hasLocation("a.jpg", Buffer.concat([text("Exif\0\0"), tiff("II", 29)]))).toBe(false);
    expect(hasLocation("a.jpg", Buffer.concat([text("Exif\0\0"), tiff("II").subarray(0, 20)]))).toBe(false);
    expect(hasLocation("a.jpg", text("Exif\0\0II"))).toBe(false);
    expect(hasLocation("a.jpg", Buffer.alloc(0))).toBe(false);
    expect(hasLocation("a.txt", text("exif:GPSLatitude"))).toBe(false);
  });
});

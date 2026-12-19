// assets/logo 의 SVG 에서 웹·앱·README 아이콘을 모두 다시 만든다: pnpm --filter @keyring-notes/app icons
// `tauri icon` 은 원본을 하나만 받는데 자리마다 원본이 다르다(macOS 는 여백, 작은 칸은 작은 크기 전용 마크, iOS·Android 는 모서리까지 찬 판).
// 그래서 원본마다 임시 폴더에 돌리고 필요한 것만 가져온다.
import { execFile } from "node:child_process";
import { copyFile, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const app = path.resolve(import.meta.dirname, "..");
const root = path.resolve(app, "..");
const logo = path.join(root, "assets/logo");
const web = path.join(root, "web/public");
const icons = path.join(app, "src-tauri/icons");
const run = promisify(execFile);

const tmp = await mkdtemp(path.join(tmpdir(), "keyring-icons-"));
const out = (...p) => path.join(tmp, ...p);
const tauriIcon = (input, dir, ...args) => run("pnpm", ["exec", "tauri", "icon", input, "-o", out(dir), ...args], { cwd: app });

/** 원본에서 조각을 떼어 낸다. 원본의 꼴이 바뀌어 못 찾으면 빈 그림을 만들지 않고 멈춘다 */
function pick(svg, re, what) {
  const m = svg.match(re);
  if (!m) throw new Error(`${what} 을 찾지 못했다`);
  return m[0];
}

/** .icns: 4바이트 이름 + 4바이트 길이(머리 8바이트 포함)로 이어진 칸들 */
function icnsChunks(buf) {
  const chunks = [];
  for (let i = 8; i < buf.length; i += buf.readUInt32BE(i + 4)) {
    chunks.push({ type: buf.toString("latin1", i, i + 4), data: buf.subarray(i, i + buf.readUInt32BE(i + 4)) });
  }
  return chunks;
}

/**
 * 1x 16·32pt 칸(is32·s8mk, il32·l8mk)을 빼고, 레티나 16pt 칸(ic11 = 32px)만 small 의 것으로 바꾼 .icns.
 * 1x 16·32pt 칸이 있으면 macOS 27 이 여백과 상관없이 꼴이 다른 아이콘으로 보고 줄여서 회색 판에 얹는다. 없으면 큰 칸을 줄여 판 없이 그린다.
 * 다시 보는 법: 이 .icns 를 넣은 번들의 `NSWorkspace.icon(forFile:)` 을 16·32pt, 1x·2x 로 그린다
 */
function mergeIcns(large, small) {
  const dropped = new Set(["is32", "s8mk", "il32", "l8mk"]);
  const retina16 = icnsChunks(small).find((c) => c.type === "ic11");
  // tauri 는 칸을 돌릴 때마다 다른 순서로 쓴다. 이름 순으로 두어 원본이 같으면 파일도 같게 한다
  const chunks = icnsChunks(large)
    .filter((c) => !dropped.has(c.type))
    .sort((a, b) => (a.type < b.type ? -1 : 1));
  const body = Buffer.concat(chunks.map((c) => (c.type === "ic11" ? retina16.data : c.data)));
  const head = Buffer.from("icns\0\0\0\0", "latin1");
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

/** .ico 의 칸들. 폭 0 은 256 이다 */
function icoEntries(buf) {
  return Array.from({ length: buf.readUInt16LE(4) }, (_, i) => {
    const entry = buf.subarray(6 + i * 16, 22 + i * 16);
    const at = entry.readUInt32LE(12);
    return { size: entry[0] || 256, entry, data: buf.subarray(at, at + entry.readUInt32LE(8)) };
  });
}

/** 32px 이하 칸만 small 의 것으로 바꾼 .ico */
function mergeIco(large, small) {
  const from = new Map(icoEntries(small).map((e) => [e.size, e]));
  const entries = icoEntries(large).map((e) => (e.size <= 32 ? from.get(e.size) : e));
  let at = 6 + entries.length * 16;
  const heads = entries.map((e) => {
    const head = Buffer.from(e.entry);
    head.writeUInt32LE(at, 12);
    at += e.data.length;
    return head;
  });
  return Buffer.concat([large.subarray(0, 6), ...heads, ...entries.map((e) => e.data)]);
}

try {
  const src = (name) => path.join(logo, `${name}.svg`);
  const [macos, maskable, favicon] = await Promise.all(["app-icon-macos", "app-icon-maskable", "favicon"].map((n) => readFile(src(n), "utf8")));

  // macOS 의 레티나 16pt 칸: 작은 크기 전용 마크를 app-icon-macos.svg 와 같은 여백 안에 둔다 — 꽉 차게 넣으면 여기에도 회색 판이 깔린다
  const place = pick(macos, /<g transform="translate\(100 100\)[^>]*>/, "app-icon-macos.svg 의 여백");
  const inner = (svg) => svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  await writeFile(out("small-macos.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${place}${inner(favicon)}</g></svg>`);

  // Android 적응형 아이콘: 런처가 원형으로도 깎으므로 마크가 안전 원 안에 드는 app-icon-maskable.svg 를 쓴다. 108 칸 중 가운데 72 만 보이므로 판과 마크를 떼어 96 격자가 그 72 에 오게 둘레를 24 씩 넓힌다.
  // 그라데이션은 넓힌 판에 맞춰 늘어나지 않게 96 격자의 좌표로 고정한다
  const gradient = pick(
    maskable,
    /<linearGradient id="bg" x1="0" y1="-0.8" x2="0.5" y2="1.8">.*?<\/linearGradient>/,
    "app-icon-maskable.svg 의 그라데이션",
  ).replace('x1="0" y1="-0.8" x2="0.5" y2="1.8"', 'gradientUnits="userSpaceOnUse" x1="0" y1="-76.8" x2="48" y2="172.8"');
  const mark = pick(maskable, /<g transform=.*<\/g>/, "app-icon-maskable.svg 의 마크");
  const adaptive = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-24 -24 144 144">${body}</svg>`;
  await writeFile(out("android-bg.svg"), adaptive(`<defs>${gradient}</defs><rect x="-24" y="-24" width="144" height="144" fill="url(#bg)"/>`));
  await writeFile(out("android-fg.svg"), adaptive(mark));
  await copyFile(src("app-icon-square"), out("square.svg"));
  await writeFile(
    out("mobile.json"),
    JSON.stringify({ default: "square.svg", android_bg: "android-bg.svg", android_fg: "android-fg.svg", android_fg_scale: 100 }),
  );

  await Promise.all([
    tauriIcon(src("app-icon"), "base"),
    tauriIcon(src("app-icon-macos"), "macos"),
    tauriIcon(src("favicon"), "small"),
    tauriIcon(out("small-macos.svg"), "small-macos"),
    tauriIcon(out("mobile.json"), "mobile"),
    tauriIcon(src("app-icon-square"), "mobile-legacy"),
    tauriIcon(src("app-icon-maskable"), "mobile-round"),
    tauriIcon(src("app-icon"), "web", "-p", "192", "-p", "512"),
    tauriIcon(src("app-icon-square"), "web-square", "-p", "180"),
    tauriIcon(src("app-icon-maskable"), "web-maskable", "-p", "192", "-p", "512"),
    tauriIcon(src("favicon"), "web-small", "-p", "32"),
    tauriIcon(src("app-icon"), "readme", "-p", "240"),
  ]);

  await rm(out("base/android"), { recursive: true });
  await rm(out("base/ios"), { recursive: true });
  await rm(icons, { recursive: true });
  await cp(out("base"), icons, { recursive: true });
  for (const dir of ["android", "ios"]) await cp(out("mobile", dir), path.join(icons, dir), { recursive: true });
  // 적응형 아이콘을 모르는 옛 Android 의 ic_launcher(_round).png: tauri 는 앞그림을 따로 주면 이 둘에서 앞그림을 확대해 고리가 잘린다
  for (const density of ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"]) {
    for (const [name, from] of [
      ["ic_launcher.png", "mobile-legacy"],
      ["ic_launcher_round.png", "mobile-round"],
    ]) {
      const file = path.join("android", `mipmap-${density}`, name);
      await copyFile(out(from, file), path.join(icons, file));
    }
  }
  for (const name of ["32x32.png", "Square30x30Logo.png"]) await copyFile(out("small", name), path.join(icons, name));
  const built = (name, ...dirs) => Promise.all(dirs.map((dir) => readFile(out(dir, name))));
  await writeFile(path.join(icons, "icon.icns"), mergeIcns(...(await built("icon.icns", "macos", "small-macos"))));
  await writeFile(path.join(icons, "icon.ico"), mergeIco(...(await built("icon.ico", "base", "small"))));

  await copyFile(src("favicon"), path.join(web, "favicon.svg"));
  await copyFile(src("app-icon"), path.join(web, "icon.svg"));
  await copyFile(out("web-small/32x32.png"), path.join(web, "favicon-32.png"));
  for (const n of [192, 512]) {
    await copyFile(out(`web/${n}x${n}.png`), path.join(web, `icon-${n}.png`));
    await copyFile(out(`web-maskable/${n}x${n}.png`), path.join(web, `icon-maskable-${n}.png`));
  }
  await copyFile(out("web-square/180x180.png"), path.join(web, "apple-touch-icon.png"));
  await copyFile(out("readme/240x240.png"), path.join(root, "docs/manual/images/logo.png"));
} finally {
  await rm(tmp, { recursive: true });
}

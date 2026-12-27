// 공유 화면이 쓰는 mermaid 를 dist 에 넣는다. 묶음 하나(약 3MB)만 쓰는데 패키지로 두면 이미지에 딸린 패키지까지 150MB 가 든다
import { copyFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const from = path.join(path.dirname(createRequire(import.meta.url).resolve("mermaid")), "mermaid.min.js");
copyFileSync(from, path.join(import.meta.dirname, "../dist/share/mermaid.min.js"));

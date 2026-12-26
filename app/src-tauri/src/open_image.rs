//! 볼트의 이미지를 이 컴퓨터의 기본 앱으로 연다(web/src/imageActions.ts 의 openInApp).
//! 노트와 첨부는 남이 쓴 것일 수 있다. 화면이 넘긴 경로를 믿지 않고, 이미지인 파일만 연다.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;

use tauri_plugin_fs::FsExt;

/// 확장자와 내용의 첫머리가 함께 맞아야 이미지다. SVG 는 넣지 않는다 — 기본 앱이 브라우저일 때가 많아 안의 스크립트가 돈다
fn is_image(ext: &str, head: &[u8]) -> bool {
    match ext {
        "png" => head.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpg" | "jpeg" => head.starts_with(b"\xff\xd8\xff"),
        "gif" => head.starts_with(b"GIF87a") || head.starts_with(b"GIF89a"),
        "webp" => head.starts_with(b"RIFF") && head.get(8..12) == Some(b"WEBP"),
        "bmp" => head.starts_with(b"BM"),
        "avif" => matches!(head.get(4..12), Some(b"ftypavif" | b"ftypavis")),
        _ => false,
    }
}

/// 열어도 되는 파일의 실제 경로. 링크는 가리키는 파일로 푼 뒤에 본다
fn openable(path: &Path) -> Result<PathBuf, &'static str> {
    let real = path.canonicalize().map_err(|_| "not_found")?;
    if !real.is_file() {
        return Err("not_a_file");
    }
    let ext = real
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let mut head = Vec::new();
    std::fs::File::open(&real)
        .and_then(|f| f.take(16).read_to_end(&mut head))
        .map_err(|_| "unreadable")?;
    if is_image(&ext, &head) {
        Ok(real)
    } else {
        Err("not_an_image")
    }
}

/// 셸을 거치지 않는다. 경로는 늘 절대 경로라 옵션으로 읽히지 않는다
fn opener(path: &Path) -> Command {
    let mut command = Command::new(if cfg!(target_os = "macos") {
        "/usr/bin/open"
    } else if cfg!(windows) {
        "explorer.exe"
    } else {
        "xdg-open"
    });
    command.arg(path);
    command
}

#[tauri::command]
pub fn open_image(app: tauri::AppHandle, path: PathBuf) -> Result<(), &'static str> {
    let real = openable(&path)?;
    // 웹뷰가 읽을 수 있는 폴더 밖의 것은 열지 않는다
    if !app.fs_scope().is_allowed(&real) {
        return Err("out_of_scope");
    }
    let mut child = opener(&real).spawn().map_err(|_| "no_opener")?;
    // 끝난 프로세스를 거둔다
    std::thread::spawn(move || child.wait());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("kn-open-image-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn opens_only_files_that_are_images_inside_and_out() {
        let dir = folder("kinds");
        let put = |name: &str, bytes: &[u8]| {
            let p = dir.join(name);
            std::fs::write(&p, bytes).unwrap();
            openable(&p).map(|_| ())
        };
        assert_eq!(put("a.PNG", PNG), Ok(()));
        assert_eq!(put("b.jpg", b"\xff\xd8\xff\xe0"), Ok(()));
        assert_eq!(put("c.png", b"#!/bin/sh\n"), Err("not_an_image"));
        assert_eq!(put("d.command", PNG), Err("not_an_image"));
        assert_eq!(put("e.svg", b"<svg/>"), Err("not_an_image"));
        assert_eq!(put("f", PNG), Err("not_an_image"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn refuses_folders_and_missing_files() {
        let dir = folder("app.png");
        assert_eq!(openable(&dir), Err("not_a_file"));
        assert_eq!(openable(&dir.join("없음.png")), Err("not_found"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn judges_the_target_of_a_link() {
        let dir = folder("links");
        std::fs::write(dir.join("run.sh"), "#!/bin/sh\n").unwrap();
        let link = dir.join("photo.png");
        std::os::unix::fs::symlink(dir.join("run.sh"), &link).unwrap();
        assert_eq!(openable(&link), Err("not_an_image"));
        std::fs::remove_dir_all(dir).unwrap();
    }
}

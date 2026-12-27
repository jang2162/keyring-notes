//! 연결한 서버의 화면을 기본 브라우저로 연다(web/src/shareLink.ts): 앱의 요청을 허용하는 화면과 공유 창.
//! 노트는 남이 쓴 것일 수 있다. 화면이 넘긴 주소를 믿지 않고, 그 두 모양의 주소만 연다.

use std::process::Command;

use tauri::Url;

/// `http(s)://<서버>/?approve` 와 `http(s)://<서버>/?share#/<노트>` 만 받는다
fn server_page(raw: &str) -> Option<String> {
    let url = Url::parse(raw).ok()?;
    let ours = matches!(url.scheme(), "http" | "https")
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none()
        && url.path() == "/"
        && match url.query() {
            Some("approve") => url.fragment().is_none(),
            Some("share") => url.fragment().is_some_and(|f| f.starts_with('/')),
            _ => false,
        };
    ours.then(|| url.to_string())
}

/// 셸을 거치지 않는다. 주소는 늘 http 로 시작해 옵션으로 읽히지 않는다
#[tauri::command]
pub fn open_server_page(url: String) -> Result<(), &'static str> {
    let url = server_page(&url).ok_or("not_a_server_page")?;
    let mut child = Command::new(if cfg!(target_os = "macos") {
        "/usr/bin/open"
    } else if cfg!(windows) {
        "explorer.exe"
    } else {
        "xdg-open"
    })
    .arg(url)
    .spawn()
    .map_err(|_| "no_opener")?;
    // 끝난 프로세스를 거둔다
    std::thread::spawn(move || child.wait());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::server_page;

    #[test]
    fn opens_only_the_two_pages_of_a_server() {
        let ok = |s: &str| assert_eq!(server_page(s).as_deref(), Some(s));
        ok("https://notes.example.com/?share#/W%2F%EA%B0%80.md");
        ok("http://127.0.0.1:8787/?share#/W%2Fa.md");
        ok("https://notes.example.com/?approve");
        ok("http://127.0.0.1:8787/?approve");
        for bad in [
            "https://notes.example.com/?approve#/a",
            "https://notes.example.com/?approve=1",
            "https://notes.example.com/?approve&next=https://evil.example",
            "https://user:pw@notes.example.com/?approve",
            "file:///?approve",
            "file:///Applications/Calculator.app/?share#/a",
            "javascript:alert(1)//?share#/a",
            "https://user:pw@notes.example.com/?share#/a",
            "https://notes.example.com/api/?share#/a",
            "https://notes.example.com/?share=1#/a",
            "https://notes.example.com/?share",
            "https://notes.example.com/#/a",
            "-a Calculator",
            "",
        ] {
            assert_eq!(server_page(bad), None, "{bad}");
        }
    }
}

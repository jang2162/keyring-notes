//! 연결한 서버의 공유 창을 기본 브라우저로 연다(web/src/shareLink.ts). 앱은 서버에 기기 토큰으로 들어가 공유를 할 수 없다.
//! 노트는 남이 쓴 것일 수 있다. 화면이 넘긴 주소를 믿지 않고, 그 모양의 주소만 연다.

use std::process::Command;

use tauri::Url;

/// `http(s)://<서버>/?share#/<노트>` 만 받는다
fn share_url(raw: &str) -> Option<String> {
    let url = Url::parse(raw).ok()?;
    let ours = matches!(url.scheme(), "http" | "https")
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none()
        && url.path() == "/"
        && url.query() == Some("share")
        && url.fragment().is_some_and(|f| f.starts_with('/'));
    ours.then(|| url.to_string())
}

/// 셸을 거치지 않는다. 주소는 늘 http 로 시작해 옵션으로 읽히지 않는다
#[tauri::command]
pub fn open_share(url: String) -> Result<(), &'static str> {
    let url = share_url(&url).ok_or("not_a_share_url")?;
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
    use super::share_url;

    #[test]
    fn opens_only_the_share_window_of_a_server() {
        let ok = |s: &str| assert_eq!(share_url(s).as_deref(), Some(s));
        ok("https://notes.example.com/?share#/W%2F%EA%B0%80.md");
        ok("http://127.0.0.1:8787/?share#/W%2Fa.md");
        for bad in [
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
            assert_eq!(share_url(bad), None, "{bad}");
        }
    }
}

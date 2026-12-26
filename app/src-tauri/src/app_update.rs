//! 데스크톱 앱 업데이트의 확인과 설치. 언제 확인하고 무엇을 묻는지는 화면이 정한다(web/src/update.tsx).
//!
//! 웹뷰에는 업데이터 플러그인의 권한을 주지 않는다. 어느 주소에서 찾을지를 여기서만 정하므로, 화면은 채널의 이름만 넘긴다.
//! - 정식(stable): tauri.conf.json 의 endpoints 그대로. GitHub 는 `releases/latest` 를 prerelease 가 아닌 최신 릴리스로 보낸다.
//! - 시험(preview): 릴리스 목록에서 latest.json 을 가진 가장 높은 버전(정식 포함)의 그 파일.
//!   GitHub API 는 로그인하지 않으면 IP 마다 시간당 60회다. 넘으면 그 확인만 실패한다.
//!
//! 앱의 버전은 내리지 않는다: 플러그인의 기본 비교(더 높을 때만)를 바꾸지 않는다. 낮은 버전은 새 자료를 열지 못할 수 있다.

use std::time::Duration;

use semver::Version;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{Manager, Resource, ResourceId, Url, Webview};
use tauri_plugin_updater::{Update, UpdaterExt};

const MANIFEST: &str = "latest.json";
/// 빌드할 때만 바꿀 수 있다(로컬 업데이트 시험, docs/guides/release-macos.md 「업데이트를 로컬에서 시험하기」)
const RELEASES_API: &str = match option_env!("KEYRING_APP_RELEASES_API") {
    Some(url) => url,
    None => "https://api.github.com/repos/jang2162/keyring-notes/releases?per_page=30",
};
/// 업데이터는 기본으로 시간 제한이 없다. 응답이 없는 망에서 확인이 끝나지 않게 둔다
const CHECK_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Clone, Copy, Debug, PartialEq)]
enum UpdateChannel {
    Stable,
    Preview,
}

impl UpdateChannel {
    /// 없거나 모르는 값은 정식이다. 고른 적 없는 사람에게 시험 버전이 가지 않게
    fn of(name: Option<&str>) -> Self {
        match name {
            Some("preview") => Self::Preview,
            _ => Self::Stable,
        }
    }
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

/// 시험 채널이 볼 latest.json. 초안, 버전으로 읽히지 않는 태그, 정보 파일이 없는 것(올리는 중)은 건너뛴다
fn newest_manifest(releases: &[Release]) -> Option<&str> {
    releases
        .iter()
        .filter(|r| !r.draft)
        .filter_map(|r| {
            let version = Version::parse(r.tag_name.strip_prefix('v')?).ok()?;
            let asset = r.assets.iter().find(|a| a.name == MANIFEST)?;
            Some((version, asset.browser_download_url.as_str()))
        })
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, url)| url)
}

async fn preview_manifest(api: &str) -> Result<Option<Url>, String> {
    let response = reqwest::Client::builder()
        .user_agent(concat!("keyring-notes/", env!("CARGO_PKG_VERSION")))
        .timeout(CHECK_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?
        .get(api)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    // 화면이 이 글로 까닭을 가른다(web/src/updateCheck.ts 의 updateErrorKey)
    if !response.status().is_success() {
        return Err(format!("release list answered {}", response.status()));
    }
    let body = response.bytes().await.map_err(|e| e.to_string())?;
    let releases: Vec<Release> =
        serde_json::from_slice(&body).map_err(|e| format!("release list: {e}"))?;
    newest_manifest(&releases)
        .map(|url| Url::parse(url).map_err(|e| format!("release list: {e}")))
        .transpose()
}

/// 화면이 `new Update(…)` 에 넘기는 값(@tauri-apps/plugin-updater 의 생성자가 읽는 이름)
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    rid: ResourceId,
    current_version: String,
    version: String,
    body: Option<String>,
    raw_json: serde_json::Value,
}

/// 새 창(solo-*)은 확인하지 않는다. 디버그 빌드에는 플러그인이 없다(lib.rs)
fn allowed(webview: &Webview) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Err("updates are off in development builds".into());
    }
    if webview.label() != "main" {
        return Err("updates belong to the main window".into());
    }
    Ok(())
}

/// 채널에 새 버전이 있는지 본다. 받지 않는다. 없으면 null
#[tauri::command]
pub async fn update_check(
    webview: Webview,
    channel: Option<String>,
) -> Result<Option<Found>, String> {
    allowed(&webview)?;
    let mut builder = webview.updater_builder().timeout(CHECK_TIMEOUT);
    if UpdateChannel::of(channel.as_deref()) == UpdateChannel::Preview {
        let Some(url) = preview_manifest(RELEASES_API).await? else {
            return Ok(None);
        };
        builder = builder.endpoints(vec![url]).map_err(|e| e.to_string())?;
    }
    let updater = builder.build().map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| e.to_string())?;
    Ok(update.map(|u| Found {
        current_version: u.current_version.clone(),
        version: u.version.clone(),
        body: u.body.clone(),
        raw_json: u.raw_json.clone(),
        rid: webview.resources_table().add(u),
    }))
}

/// 플러그인의 DownloadEvent 와 같은 모양(플러그인이 밖에 내지 않는다)
#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data")]
pub enum InstallEvent {
    #[serde(rename_all = "camelCase")]
    Started {
        content_length: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    Progress {
        chunk_length: usize,
    },
    Finished,
}

/// 받아서 서명을 확인한 묶음. 설치하기 전에 화면이 채널을 다시 견주는 동안 들고 있는다
struct Downloaded {
    update: Update,
    bytes: Vec<u8>,
}
impl Resource for Downloaded {}

/// update_check 가 찾은 것을 받아 서명을 확인한다. 설치하지 않는다. 돌려준 것은 update_install 에 넘기거나, 버릴 때 화면이 놓는다(close)
#[tauri::command]
pub async fn update_download(
    webview: Webview,
    rid: ResourceId,
    on_event: Channel<InstallEvent>,
    timeout: u64,
) -> Result<ResourceId, String> {
    allowed(&webview)?;
    let found = webview
        .resources_table()
        .get::<Update>(rid)
        .map_err(|e| e.to_string())?;
    let mut update = (*found).clone();
    update.timeout = Some(Duration::from_millis(timeout));
    let mut started = false;
    let bytes = update
        .download(
            |chunk_length, content_length| {
                if !started {
                    started = true;
                    let _ = on_event.send(InstallEvent::Started { content_length });
                }
                let _ = on_event.send(InstallEvent::Progress { chunk_length });
            },
            || {
                let _ = on_event.send(InstallEvent::Finished);
            },
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(webview.resources_table().add(Downloaded { update, bytes }))
}

/// 받아 둔 것을 설치한다. 다시 시작은 화면이 따로 부른다(close_guard 의 restart_after_closing)
#[tauri::command]
pub async fn update_install(webview: Webview, rid: ResourceId) -> Result<(), String> {
    allowed(&webview)?;
    // 실패해도 다시 쓰지 않는다. 다시 시도하면 새로 받는다
    let downloaded = webview
        .resources_table()
        .take::<Downloaded>(rid)
        .map_err(|e| e.to_string())?;
    downloaded
        .update
        .install(&downloaded.bytes)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(items: &[(&str, bool, &[&str])]) -> Vec<Release> {
        let json: Vec<_> = items
            .iter()
            .map(|(tag, draft, assets)| {
                serde_json::json!({
                    "tag_name": tag,
                    "draft": draft,
                    "assets": assets.iter().map(|a| serde_json::json!({ "name": a, "browser_download_url": format!("https://x/{tag}/{a}") })).collect::<Vec<_>>(),
                })
            })
            .collect();
        serde_json::from_value(json.into()).unwrap()
    }
    const FULL: &[&str] = &["app.tar.gz", "latest.json"];

    #[test]
    fn 없거나_모르는_채널은_정식이다() {
        assert_eq!(UpdateChannel::of(None), UpdateChannel::Stable);
        assert_eq!(UpdateChannel::of(Some("stable")), UpdateChannel::Stable);
        assert_eq!(UpdateChannel::of(Some("Preview")), UpdateChannel::Stable);
        assert_eq!(UpdateChannel::of(Some("nightly")), UpdateChannel::Stable);
        assert_eq!(UpdateChannel::of(Some("preview")), UpdateChannel::Preview);
    }

    #[test]
    fn 시험은_목록_순서가_아니라_버전으로_고른다() {
        let l = list(&[
            ("v0.16.0-preview.9", false, FULL),
            ("v0.16.0-preview.10", false, FULL),
            ("v0.15.1", false, FULL),
        ]);
        assert_eq!(
            newest_manifest(&l),
            Some("https://x/v0.16.0-preview.10/latest.json")
        );
    }

    #[test]
    fn 정식이_더_높으면_정식을_고른다() {
        let l = list(&[
            ("v0.16.0-preview.2", false, FULL),
            ("v0.16.0", false, FULL),
            ("v0.15.1", false, FULL),
        ]);
        assert_eq!(newest_manifest(&l), Some("https://x/v0.16.0/latest.json"));
    }

    #[test]
    fn 초안과_정보_파일이_없는_것과_버전이_아닌_태그는_건너뛴다() {
        let l = list(&[
            ("v0.18.0", true, FULL),
            ("v0.17.0-preview.1", false, &["app.tar.gz"]),
            ("nightly", false, FULL),
            ("0.19.0", false, FULL),
            ("v0.16.0", false, FULL),
        ]);
        assert_eq!(newest_manifest(&l), Some("https://x/v0.16.0/latest.json"));
        assert_eq!(newest_manifest(&list(&[("v1.0.0", true, FULL)])), None);
    }

    #[test]
    fn 목록을_받지_못하면_상태를_말한다() {
        use std::io::{Read, Write};
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let api = format!("http://{}/releases", server.local_addr().unwrap());
        let answer = std::thread::spawn(move || {
            let (mut s, _) = server.accept().unwrap();
            let mut head = [0; 2048];
            let n = s.read(&mut head).unwrap();
            s.write_all(
                b"HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\nconnection: close\r\n\r\n",
            )
            .unwrap();
            String::from_utf8_lossy(&head[..n]).to_lowercase()
        });
        let e = tauri::async_runtime::block_on(preview_manifest(&api)).unwrap_err();
        assert!(e.contains("403"), "{e}");
        // GitHub 는 User-Agent 가 없는 요청을 거절한다
        assert!(answer
            .join()
            .unwrap()
            .contains("user-agent: keyring-notes/"));
    }
}

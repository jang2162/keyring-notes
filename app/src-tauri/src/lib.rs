//! Keyring Notes 앱 셸. 화면(web)과 로컬 볼트·동기화(packages/core)는 모두 TypeScript이고,
//! 여기서는 파일·폴더 선택·HTTP 플러그인과 데스크톱 업데이터, 창 닫기 지킴, macOS 메뉴, 마켓 네이티브 받기(market.rs), 이미지를 기본 앱으로 열기(open_image.rs)만 등록한다.
//! 권한 범위는 capabilities/default.json. 업데이터는 웹뷰에 권한을 주지 않고 앱 명령으로만 연다(app_update.rs).

#[cfg(desktop)]
mod app_update;
#[cfg(desktop)]
mod close_guard;
#[cfg(target_os = "macos")]
mod macos_language;
mod market;
#[cfg(desktop)]
mod open_image;
#[cfg(desktop)]
mod server_page;

/// 개발 실행(devUrl 을 여는 빌드)의 프로세스 이름. 번들이 아닌 실행은 macOS 가 웹뷰 저장소를 식별자가 아니라 이 이름으로 둔다
/// (`~/Library/WebKit/<이름>`). 배포 앱이나 사람이 쓰던 저장소와 섞이면 시험으로 띄운 앱이 사람의 볼트를 열고 사람의 서버에 동기화한다.
/// 창마다 `data_store_identifier` 를 주는 길은 쓰지 않는다 — tauri 2.12 는 창 설정에 적은 값을 버린다
#[cfg(target_os = "macos")]
const DEV_PROCESS_NAME: &str = "keyring-notes-dev";

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 웹뷰가 하나라도 생기기 전에 바꿔야 한다
    #[cfg(target_os = "macos")]
    if tauri::is_dev() {
        objc2_foundation::NSProcessInfo::processInfo()
            .setProcessName(&objc2_foundation::NSString::from_str(DEV_PROCESS_NAME));
    }
    // 프로세스 이름을 정한 뒤(설정의 자리가 그 이름이다), 앱을 만들기 전이다
    #[cfg(target_os = "macos")]
    macos_language::apply();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init());
    // persisted-scope 는 fs 플러그인 다음에 등록해야 한다.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_persisted_scope::init());
    // 확인과 설치는 app_update.rs 가 하고, 설치는 화면에서 사람이 고른 뒤에만 부른다(web/src/update.tsx).
    // 디버그 빌드에는 달지 않는다: 번들이 아닌 실행에서 설치하면 플러그인이 실행 파일이 든 폴더(target/debug)를 새 앱으로 바꾼다
    #[cfg(all(desktop, not(debug_assertions)))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(desktop)]
    let builder = close_guard::install(builder);
    // 모바일에는 close_guard 가 없다 — 앱 명령의 invoke_handler 를 여기서 하나만 건다(데스크톱은 close_guard 의 목록)
    #[cfg(mobile)]
    let builder = builder.invoke_handler(tauri::generate_handler![market::market_fetch]);
    #[cfg(target_os = "macos")]
    let builder = macos_menu::install(builder);
    builder
        .run(tauri::generate_context!())
        .expect("Keyring Notes를 시작하지 못했습니다");
}

/// macOS 메뉴. 처음에는 영어로 만들고, 화면이 뜨면 화면 언어의 글을 받아 다시 만든다(web/src/appMenu.ts). Tauri 의 기본 메뉴(tauri::menu::Menu::default)와 같은 구성에서 둘만 바꾼다. 둘 다 저장 안 한 변경을 묻지 않고
/// 창을 닫던 길이다 — 창은 닫기 요청(CloseRequested)을 거쳐야 화면이 묻는다(web/src/closeWindow.ts).
/// - Close Window: 기본은 Cmd+W(performClose:)라, 웹뷰가 키를 흘려보낼 때(대화상자가 떠 있을 때) 「탭 닫기」 대신 창이 닫혔다.
///   화면의 「창 닫기」 명령과 같은 Cmd+Shift+W 로 바꾼다. 웹뷰가 그 키를 먼저 받아 처리하면 메뉴는 돌지 않는다.
/// - Quit: 기본은 terminate: 인데 tao 가 applicationShouldTerminate 를 두지 않아 창에 닫기 요청 없이 곧바로 끝났다.
///   창을 하나씩 닫기 요청한다(close_guard 의 차례 닫기: 지금 창 먼저, 어느 창이든 닫지 않기로 하면 멈춘다).
///   마지막 창이 사라지면 Tauri 가 앱을 끝낸다. 새 버전이 있으면 그 전에 업데이트를 묻는다(close_guard::quit).
///   Dock 의 Quit·로그아웃은 여전히 terminate: 라 묻지 않는다(docs/guides/ui.md 「저장하지 않은 변경은」).
#[cfg(target_os = "macos")]
mod macos_menu {
    use std::sync::Mutex;

    use crate::close_guard;
    use tauri::menu::{
        AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID,
        WINDOW_SUBMENU_ID,
    };
    use tauri::{AppHandle, Builder, Manager, Runtime, State, Wry};

    const CLOSE_WINDOW: &str = "close-window";
    const QUIT: &str = "quit";

    /// 메뉴의 글. 이름은 화면의 메시지 키(`appMenu.*`)와 같다
    #[derive(Clone, PartialEq, serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Labels {
        about: String,
        services: String,
        hide: String,
        hide_others: String,
        quit: String,
        file: String,
        close_window: String,
        edit: String,
        undo: String,
        redo: String,
        cut: String,
        copy: String,
        paste: String,
        select_all: String,
        view: String,
        fullscreen: String,
        window: String,
        minimize: String,
        zoom: String,
        help: String,
    }

    impl Default for Labels {
        fn default() -> Self {
            Self {
                about: "About Keyring Notes".into(),
                services: "Services".into(),
                hide: "Hide Keyring Notes".into(),
                hide_others: "Hide Others".into(),
                quit: "Quit Keyring Notes".into(),
                file: "File".into(),
                close_window: "Close Window".into(),
                edit: "Edit".into(),
                undo: "Undo".into(),
                redo: "Redo".into(),
                cut: "Cut".into(),
                copy: "Copy".into(),
                paste: "Paste".into(),
                select_all: "Select All".into(),
                view: "View".into(),
                fullscreen: "Toggle Full Screen".into(),
                window: "Window".into(),
                minimize: "Minimize".into(),
                zoom: "Zoom".into(),
                help: "Help".into(),
            }
        }
    }

    /// 지금 메뉴의 글
    #[derive(Default)]
    pub struct Shown(Mutex<Labels>);

    /// 화면 언어의 글로 메뉴를 다시 만든다. language 는 다음에 켤 때 macOS 가 넣는 항목의 언어다(macos_language). 창마다 알리므로 글이 같으면 그대로 둔다 — 다시 만들면 열어 둔 메뉴가 닫힌다
    #[tauri::command]
    pub fn set_menu_labels(
        app: AppHandle,
        shown: State<'_, Shown>,
        labels: Labels,
        language: Option<String>,
    ) -> Result<(), String> {
        crate::macos_language::save(language.as_deref());
        let mut now = shown.0.lock().unwrap();
        if *now == labels {
            return Ok(());
        }
        let next = menu(&app, &labels).map_err(|e| e.to_string())?;
        app.set_menu(next).map_err(|e| e.to_string())?;
        *now = labels;
        Ok(())
    }

    pub fn install(builder: Builder<Wry>) -> Builder<Wry> {
        builder
            .manage(Shown::default())
            .menu(|app| menu(app, &Labels::default()))
            .on_menu_event(|app, e| match e.id().as_ref() {
                CLOSE_WINDOW => {
                    if let Some(w) = app
                        .webview_windows()
                        .into_values()
                        .find(|w| w.is_focused().unwrap_or(false))
                    {
                        let _ = w.close();
                    }
                }
                QUIT => close_guard::quit(app),
                _ => {}
            })
    }

    fn menu<R: Runtime>(app: &AppHandle<R>, t: &Labels) -> tauri::Result<Menu<R>> {
        let pkg = app.package_info();
        let config = app.config();
        let about = AboutMetadata {
            name: Some(pkg.name.clone()),
            version: Some(pkg.version.to_string()),
            copyright: config.bundle.copyright.clone(),
            authors: config.bundle.publisher.clone().map(|p| vec![p]),
            ..Default::default()
        };
        let close_window = MenuItem::with_id(
            app,
            CLOSE_WINDOW,
            &t.close_window,
            true,
            Some("CmdOrCtrl+Shift+W"),
        )?;
        let quit = MenuItem::with_id(app, QUIT, &t.quit, true, Some("CmdOrCtrl+Q"))?;
        let window_menu = Submenu::with_id_and_items(
            app,
            WINDOW_SUBMENU_ID,
            &t.window,
            true,
            &[
                &PredefinedMenuItem::minimize(app, Some(&t.minimize))?,
                &PredefinedMenuItem::maximize(app, Some(&t.zoom))?,
                &PredefinedMenuItem::separator(app)?,
                &close_window,
            ],
        )?;
        let help_menu = Submenu::with_id_and_items(app, HELP_SUBMENU_ID, &t.help, true, &[])?;
        Menu::with_items(
            app,
            &[
                &Submenu::with_items(
                    app,
                    pkg.name.clone(),
                    true,
                    &[
                        &PredefinedMenuItem::about(app, Some(&t.about), Some(about))?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::services(app, Some(&t.services))?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::hide(app, Some(&t.hide))?,
                        &PredefinedMenuItem::hide_others(app, Some(&t.hide_others))?,
                        &PredefinedMenuItem::separator(app)?,
                        &quit,
                    ],
                )?,
                &Submenu::with_items(app, &t.file, true, &[&close_window])?,
                &Submenu::with_items(
                    app,
                    &t.edit,
                    true,
                    &[
                        &PredefinedMenuItem::undo(app, Some(&t.undo))?,
                        &PredefinedMenuItem::redo(app, Some(&t.redo))?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::cut(app, Some(&t.cut))?,
                        &PredefinedMenuItem::copy(app, Some(&t.copy))?,
                        &PredefinedMenuItem::paste(app, Some(&t.paste))?,
                        &PredefinedMenuItem::select_all(app, Some(&t.select_all))?,
                    ],
                )?,
                &Submenu::with_items(
                    app,
                    &t.view,
                    true,
                    &[&PredefinedMenuItem::fullscreen(app, Some(&t.fullscreen))?],
                )?,
                &window_menu,
                &help_menu,
            ],
        )
    }
}

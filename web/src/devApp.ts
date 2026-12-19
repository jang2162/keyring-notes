/**
 * 처음 켰을 때 여는 볼트 폴더 이름(문서 폴더 아래). 개발 실행(`pnpm app:dev`)은 사람의 볼트를 열지 않게 따로 둔다.
 * 식별자는 app/src-tauri/tauri.dev.conf.json, 웹뷰 저장소는 app/src-tauri/src/lib.rs 의 DEV_PROCESS_NAME 이 가른다
 */
export const vaultFolderName = (dev: boolean) => (dev ? "Keyring Notes Dev" : "Keyring Notes");

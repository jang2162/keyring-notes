# Changelog

All notable user-facing changes to Keyring Notes are listed here. The server and the desktop app share one version.

## [Unreleased]

## [0.19.0] - 2027-01-02

### Upgrade notes

- The server and the desktop app can be updated in any order. The desktop app works with a 0.18.0 server.
- If you run a server, we recommend updating it: approval applies only to the changes shown on the screen. No settings change from 0.18.0, and there is no database migration.
- If your monitoring reads `app_migrations` from `/ready`, read `migrations` instead. The status codes are the same.

### Added

- **Home** on the rail, one click away from any note. Your tabs stay open. On a phone it is at the top of **More**.
- The home screen lists the proposals waiting for your review and the notes changed last, by you or by an agent. A new device no longer starts with an almost empty screen.
- The first time you open Keyring Notes, name a workspace on the home screen and start writing. Settings is no longer needed for that. In the desktop app you can also connect to a server or open another folder there.
- **New agent** sets the name, the folders, what the agent may do in each, and whether its changes wait for your approval, all in one window. Folders are chosen from a list. Approval starts on, except in folders where another agent can already write: there it starts off and the window names that agent. [Issue a token](docs/manual/en/how-to/connect-agents.md#issue-a-token)
- **Compare and choose** for a note changed in two places at once. Each place that differs shows both texts side by side, and you keep the server version, your changes or both. [When a note changes elsewhere](docs/manual/en/how-to/edit-notes.md#when-someone-else-changed-the-note)
- **Insert** above the note adds a kanban board, table, cards, list or tasks at the cursor. Choose the folder and the column property from lists and see a preview with your notes. Nothing has to be typed from memory. D-day counters, drawings and templates are in the same menu. [Add a widget](docs/manual/en/how-to/use-widgets.md#add-a-widget)
- A note that an agent's proposal would change shows a notice with a button that opens the proposal.

### Changed

- **Review** lists proposals by note and shows the changes right away. After you approve or reject one, the next one is shown. **Approve** works after one second, and only for the changes shown on the screen.
- Choosing a past version shows how it differs from the current note, and what restoring would bring back and remove. Turn off **Changes** to read the version itself. The version list is grouped by day.
- **Agents & permissions** lists each agent's permissions on one line. Click **Edit permissions** to change them.
- Home shows the last 8 notes you opened instead of 12, each with the time. On a phone, **Tabs** also lists them.
- Your text in a note with an unresolved conflict survives a page reload.
- Right panel: the selected tab shows its name. Backlinks show the folder on the line below the name.
- The list of places to move a note to shows the name first and the folder on the right. You can still search by the whole path.
- **Structure check** shows its results first and **Unused attachments** below them.
- **Stop sharing** is on the other side of the window from **Close**.
- Kanban boards, tables and other `widget` blocks are drawn while you edit, not only in the preview. You can move cards there. **Edit** changes the board in a window and **Source** shows its text.
- Kanban boards fill the width of the note.
- Phone: menus no longer show keyboard shortcuts, the column picker on kanban cards is easier to tap, and agent permission rules show the whole path.
- Server: `/ready` reports the app's own migrations under `migrations`. The separate `app_migrations` entry is gone. The status codes are the same.
- Server: `keyring grant-app-login` says what to do when the login does not exist.
- Korean: the description of the update channel setting uses the same word for the current version as the rest of the app.
- If you made a language pack: 138 messages are new and three (`admin.agents.namePlaceholder`, `admin.agents.saved`, `ws.firstHint`) were removed. Until you translate the new ones they show in the pack's base language, then in English. In Settings → **Language**, use **Download missing keys only**, translate the file and import it into the pack.

### Fixed

- Server: the log no longer shows note paths or other stored values when the database refuses a write, or the database address when it cannot connect. Error codes, constraint names and stack traces are still there.
- Server: `/favicon.ico` returned a web page instead of an icon.
- Focus mode uses the full width of the window again. The status bar stayed visible and pushed the note to the left.
- Phone: after you choose a past version, the panel closes so that you can see it. With **Changes** on, **Restore this version** no longer moves off the screen.
- Phone: with reduced motion turned on, tapping **Search** puts the cursor in the search field.
- Settings search finds the theme by "dark" or "light", the body font by "typeface", and the shortcuts by "keyboard".
- A note address you enter while the app is still loading the note list now opens the note. The address was dropped.
- Desktop app: the status bar shows the date of the last sync when it was not today. It showed only the time.
- Screen readers read the name of each task checkbox, and read key names in the shortcut settings in the display language.

## [0.18.0] - 2026-12-27

### Upgrade notes

- Server: this version adds the first tables of its own to PostgreSQL. With the bundled Compose file they are created when you update. With your own PostgreSQL, run `keyring migrate` first. No settings change from 0.16.0 or later.
- If your reverse proxy asks for its own login, exclude `/s/` so that shared links open. [Details](docs/manual/en/how-to/deploy-with-docker.md#let-shared-links-through-the-proxy)
- The server and the desktop app can be updated in any order. To share from the app, update both.

### Added

- Share a note with a link. People without an account can read it in a browser. Choose whether to pin the current version, which sub-notes to include, whether to ask for a password, and for how long. The window lists everything readers will see before you start. Settings → **Shared notes** lists what you share and stops it. [Share notes with a link](docs/manual/en/how-to/share-notes.md)
- Desktop app: share a note from the app when it syncs with a server. Confirm once in your browser by checking that both show the same number. The app doesn't ask again until you quit it, for up to 12 hours. With a server older than 0.18.0, the menu says **Share in browser** instead. [Share from the desktop app](docs/manual/en/how-to/share-notes.md#share-from-the-desktop-app)
- While a note is shared and not pinned, agent changes to it and to the attachments it shows wait for your approval.
- Server: `KEYRING_SHARING=0` turns sharing off for the whole server.

### Changed

- Quick open (`Ctrl/Cmd+O`) lists the notes you opened most recently first. Open tabs no longer come first. They have a light background and a bar on the left instead, here and on the home screen.
- Desktop app: renaming or moving a note is synced as a move, not as a delete and a new note. A shared note keeps its address.
- If you made a language pack: 142 messages are new and one (`home.inTab`) was removed. Until you translate the new ones they show in the pack's base language, then in English. In Settings → **Language**, use **Download missing keys only**, translate the file and import it into the pack.

### Fixed

- Desktop app: if the app quits while it is moving or renaming a note, the note is no longer lost. The new file is written before the old one is removed, so at worst you see both. If the move fails, for example because the disk is full, everything stays where it was.
- Desktop app: if the app quits unexpectedly while it is saving, sync keeps sending your changes the next time you open it. Deleted notes no longer come back, and edited notes no longer get needless conflict copies.
- Desktop app: on disks that ignore case, such as the macOS default, two server notes whose names differ only in case no longer overwrite each other. The app keeps one and skips the other.
- Desktop app: if you change the update channel while an update is downloading, the version from the earlier channel is no longer installed. The app checks the new channel instead.
- Server: moves and batch writes also write the new files before removing the old ones.
- Reloading with split panes no longer counts the restored notes as just opened, except the one in the address. This keeps the order of recent notes and of **Last opened** in the tree.

## [0.17.1] - 2026-12-27

The desktop app is the same as 0.17.0. The change is in the server.

### Security

- Server: password login now compares at most 10 wrong passwords in 15 minutes, and then answers how long to wait. Browsers that have logged in before are counted separately. Passkeys, open sessions, connected apps and agent tokens are not affected. Changing the password and the first-run setup code have their own limits. Updating is recommended for servers reachable from the internet. [If password login is blocked](docs/manual/en/how-to/manage-the-server.md#if-password-login-is-blocked)

## [0.17.0] - 2026-12-27

### Added

- Click an image to view it full size, zoom, and move through the note's images. While editing, use the button on the image.
- Buttons at the bottom of the full-size view and a menu on every image: copy the image, copy its Markdown, download it, show it in Files, or open it in the default app (desktop). Right-click, or press and hold on a phone. [Details](docs/manual/en/how-to/edit-notes.md#enlarge-copy-or-download-an-image)

### Fixed

- Server: a proposed change can be approved after its note was moved away and back. Only the `edited` time had changed, but approving was refused as a conflict.
- Live Preview no longer shows images and embedded notes as links after the page is reloaded.
- In a browser vault without a server, images in Live Preview no longer stay blank until the note is redrawn.
- The keyboard focus ring is no longer cut off at the edges of the Files panel, search results, tabs and the bottom bar. Task checkboxes now show it too.

## [0.16.0] - 2026-12-26

### Before you update a server

The server now needs PostgreSQL. Docker Compose starts it for you, and your notes stay in the same files. Change `.env` once, before you update:

| In `.env` now | Change to |
| --- | --- |
| (new) | `POSTGRES_PASSWORD=` a long random value |
| `KEYRING_PUBLIC_URL` | `PUBLIC_URL` |

If you set them yourself outside `.env`: `KEYRING_HOST` is now `HOST`, `KEYRING_PORT` is now `PORT`, and `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_REGION` are now `KEYRING_S3_ACCESS_KEY_ID`, `KEYRING_S3_SECRET_ACCESS_KEY` and `KEYRING_S3_REGION`. The old names are not accepted. Every browser has to log in again. [All steps, and how to go back](docs/manual/en/how-to/deploy-with-docker.md#upgrade-from-0151-or-earlier).

### Security

- Backups no longer contain the key that signs login cookies. A copy of an older backup can't be used to log in anymore.

### Added

- New API addresses under `/api/v1/orgs/default/`, with standard error bodies and one list format. The [reference](docs/manual/en/reference.md#rest-api) lists each one next to its earlier address. The addresses up to 0.15.1 work unchanged until 1.0.0.
- `/ready` reports whether the server can reach its database, vault and index.
- `keyring data relocate` moves the data folders to a new layout for organizations, or back. Existing servers don't have to move anything.
- Secrets can be read from a file by adding `_FILE` to the variable name.
- Desktop app: **Update channel** in Settings → About. Choose **Preview** to also get versions before they are released.

### Changed

- The server checks its settings when it starts. If one is wrong, it says what to fix and stops before it opens the vault.
- A second server can't open a vault that is already in use.
- The desktop app 0.15.1 syncs with the new server, and the new app syncs with a 0.15.1 server.
- Running from source needs Node.js 24 and PostgreSQL.
- Buttons, fields, dialogs, menus and notifications have a new, consistent look. Installed themes keep their own colors, and dialogs, menus and form controls now follow them too.
- Dialogs that ask about something you can't undo, or about installing a package that needs a notice, start on **Cancel**, so pressing `Enter` right away no longer confirms. Clicking outside doesn't close them. Actions that can't be undone have a red button.
- Error notifications stay until you close them.
- Password fields have a button that shows what you typed.
- Change the order of workspaces in Settings by dragging them. On touch screens the up and down buttons stay.
- The wording of the whole app is shorter and consistent, in English and Korean. Server error messages changed too, and they also appear in the REST API, MCP and the command line. Error codes and exit codes are the same, so check the code, not the message.
- The home screen has two buttons, **New note** and **Quick open**. Today's note and search are in the menu.
- Settings mark only what applies to this device. Everything else applies to all devices.
- The menu bar of the macOS app follows the display language.
- **Restore defaults** for a workspace asks before it changes anything.
- History entries that the server and the app write for you use the new wording. Existing entries stay as they are.
- If you made a language pack: 17 messages were removed and 26 are new (20 of them, `appMenu.*`, are the macOS menu bar). `node.deleteAskChildren` is now `node.deleteAskInside` with one placeholder, `{inside}`, and `ws.deleteAsk` uses `{notes}` and `{files}`. Until you translate the new ones they show in the pack's base language, then in English. Many English and Korean messages changed as well. In Settings → **Language**, use **Download missing keys only**, translate the file and import it into the pack.
- To change a shortcut, click its keys in Settings and press the new ones.
- `Shift+F10` opens the menu of the selected note or file, as the menu key does.
- Tables in Settings no longer run off the side of narrow screens.
- With thousands of notes, opening folders, moving with the arrow keys and opening menus in the tree are faster.

### Fixed

- When the list of backups can't be loaded, the page no longer says that there are no backups.
- In a narrow window, a tooltip no longer appears by itself when a dialog opens under the pointer.
- English messages use the singular for one note, link or attachment.
- In Automation, a webhook's **Enabled** checkbox is no longer in the same row as its events.
- macOS app: the menu items that macOS adds, such as Start Dictation and the window layouts, are in the app's language. After you change the display language, they follow the next time you open the app.
- macOS app: large dialogs such as Settings no longer reach under the close, minimize and zoom buttons.
- The time in a conflict copy's name is in your time zone, not UTC. Copies of notes saved offline in a browser still use UTC.
- The time in a pasted image's name is in your time zone, not UTC.
- The `wiki` folder of a wiki topic can no longer be moved or renamed on its own. Moving it left a second `wiki` folder behind, blocked moving it back, and made pending changes fail to be approved. If you already moved one, drag it back onto its topic. If the topic's own `wiki` folder has new pages by then, move the pages one by one instead.
- After you drag a note in Safari, the rows you passed no longer stay highlighted.
- Rejecting an agent's proposal now takes a click on **Reject**. Pressing Enter in the reason field no longer rejects it, and the dialog says that a rejected proposal can't be approved later.
- The file area in **Import** is a button that you can reach with the Tab key.
- On a phone, every item in a long menu can be reached. The last ones, such as **Delete** in the note menu, were outside the menu.
- On a phone, the list of sections in Settings is one row that you swipe, so more of the section is visible.
- On an iPhone, tapping a property, a tag filter or another small field no longer zooms the page.
- On a phone, the button that removes a value from a list property is larger, and the start page no longer shows keyboard shortcuts.
- Korean text on the start page and in dialogs no longer breaks in the middle of a word.

## [0.15.1] - 2026-12-25

### Security

- Restoring a backup now checks its contents first and refuses a backup that could change files outside the notes or run commands on the server. Only the owner can restore backups, so this matters if you restore a file you did not make, or if someone else can write to your backup bucket. Update before you restore such a backup.
- Settings restored from a backup are checked before anything changes.
- Backups that contain symbolic links or Git submodules are refused. If you put a link in the vault yourself, replace it with the real files and make a new backup.
- The server no longer passes its own secrets to Git, and Git hooks and file monitors set up in the vault's history no longer run.

### Added

- `KEYRING_WEBHOOK_ALLOW_PRIVATE=0` keeps webhooks from being sent to private and internal addresses. They are still allowed by default.

### Changed

- Webhooks no longer follow redirects. A redirect counts as a failed delivery, so enter the final URL.

## [0.15.0] - 2026-12-21

### Added

- Focus mode (`Ctrl/Cmd+.`) hides the panels, tabs, status bar and bottom bar and leaves only the note. Save problems and conflicts in any open note, and the offline state, still show.
- Typewriter mode keeps the line you are writing in the middle of the editor, and paragraph focus dims everything except the current paragraph. Both are off by default in Settings → Editor.
- Quick open, moving a note, `[[` suggestions and the file list now find Korean names by initial consonants, such as `ㅎㅇㄹ` for "회의록".
- A paragraph with only `[TOC]` now shows a table of contents of the note's headings, in the preview and Live Preview. Click a heading to go to it. Up to 10 are drawn per note.
- Mermaid diagrams have an **Enlarge** button that opens them in a window where you can zoom and move them.
- Agents can change part of a note without sending the whole note: the new MCP tool `edit_document` (REST `POST /api/edit`, and the `edit` operation in `batch_write` and `/api/batch`) replaces text that appears exactly once, or replaces, extends, inserts around or deletes a section. It returns the new hash and the changed line ranges.
- Structure check can now find attachments that nothing uses. Preview them, choose which to delete, and on a server restore them from the trash. Files added or changed in the last 24 hours and wiki sources under `raw/` are left out, and files that can't be restored are marked and not selected.
- **Print / Save as PDF** in the note menu and the command palette prints the preview in light colors with folded content open, after images, formulas, diagrams and widgets have loaded.
- **Export as ZIP** in the tree menu, the note menu and the command palette downloads a note, its child notes and the attachments they use, at their vault paths. It waits for unsaved changes first, and says so instead of exporting old content when something can't be saved or sent. The REST API has it as `GET /api/node/zip?path=`, limited to what the caller can read.
- Notes now open where you last read them, in editing, Live Preview and preview, and after a restart. Switching between editing and preview keeps the same line at the top. The position is kept on this device.
- The History tab can show what changed in a past version, or compare that version with the note as it is now. The REST API has the version before a given one as `GET /api/revision/previous`, or 404 `rev_missing` for a revision that is not in the note's history.
- Lock a note to keep agents, and yourself, from changing it by accident. The lock covers the note and everything under it, and only people can lock and unlock. Choose **Lock** in the tree's right-click menu or the note menu.
- Agents that write to a locked note get `403` with `code` `locked`. They can't add, change or remove the `locked` field (`lock_person_only`).
- Files under a locked note are left out of **Unused attachments**. If a note is locked after the search, its files are kept and the rest are deleted.
- A note you have open now updates by itself when it changes elsewhere: in another tab or window, through an agent, or through app sync. Text you have not saved is never replaced, and your cursor, undo history and reading position stay in place. The editor also follows when the note is locked or unlocked. (server vaults)
- If an open note is moved elsewhere, its tab follows it and you can keep typing where you were. If it is deleted, the tab stays open with a notice and you can save your text as a copy.
- With many windows open side by side, up to four windows per browser receive changes as they happen. The others catch up when you return to them, so saving is never held up. (server vaults)
- `GET /api/events` (Server-Sent Events) and `POST /api/file/state` for the owner and devices.
- After a rename or move, a notice names the notes that still link to the old name and stays until you close it. The API and `move_document` return them as `linksLeft`, including notes you can read but not write.

### Changed

- New logo: a note hanging from a key ring. It replaces the old icon in the browser tab, the installed web app and the desktop and mobile apps, and now also appears on the login screen and on the home screen before you create a workspace. An already installed web app may keep the old icon until the browser updates it or you install it again.
- The accent color is now the orange of the logo, in both the light and the dark theme: links, buttons, the selected row, the focus ring, checkboxes, text selected in the editor and single-series charts. Error and warning colors moved to crimson and yellow so they stay distinct from it. Colors you picked in your notes, callouts and highlights are unchanged.
- Themes: a theme that sets `--accent` but not `--active` or `--focus-ring` now gets both from its `--accent`, so the selected row and the focus ring match the theme.
- Releases now include a `SHA256SUMS` file, so you can check a download.
- Renaming a note changes only the link targets in the notes that link to it. A link that can't be written safely with the new name keeps the old one. In locked notes, only letters, numbers, emoji, spaces and a few punctuation marks are written.
- **Use as folder** can be undone with `Ctrl/Cmd+Z` in the note you have open, and it now works when that note has unsaved text. The text is saved with it.

### Fixed

- Links to a heading or block no longer stop at an earlier link to the same heading or block in the preview.
- Deleting a note right after typing in it no longer fails with a message to save first. The app now waits for the save to finish.
- Opening another note in the same tab no longer starts at the previous note's scroll position.
- Change review no longer marks the last line as changed when only the line break at the end of the file differs.
- Change review no longer freezes on very different long notes. It shows the whole old text as removed and the whole new text as added, and says so.
- Desktop app: a failed update now says why and what to do, for example to move the app to the Applications folder, instead of showing the raw error.
- The server no longer fails to start when it cannot create or read the marketplace package folder (`KEYRING_PACKAGES_DIR`). Notes work as usual, only marketplace packages are unavailable, and the log says why.
- Agents that are given only the server address now find the usage guide: the root page points to `/llms.txt`, and requests that prefer Markdown or plain text over HTML get the guide directly.
- Renaming or moving an open note no longer resets the cursor and undo history.
- **Undo** works after you rename or move a note or an attachment. It used to fail with "already exists".
- The reading position no longer shifts when lines are added or removed above it, including in a second pane showing the same note.
- When the last note of a workspace is deleted elsewhere, the note you are reading or writing stays on screen.
- Opening a link to a note in a browser you have not used before now shows the note instead of the home screen.
- Text you saved offline is no longer dropped when the same note changes elsewhere before it is sent. (server vaults)
- Two windows that reconnect together no longer create two copies of the same offline conflict. (server vaults)
- Editing the last property of a note while it is saved elsewhere no longer reports a conflict.
- **Save my changes as a copy** keeps what you type while the copy is being saved, and **Load server version** now works.
- Text typed at the moment a tab switches to another note, or a note is moved, is no longer lost.
- A note or wiki index read while the server is writing it is no longer empty.
- If a note with entirely different text takes the place of the one you are writing in, your text is no longer merged into it.
- Links to names in right-to-left scripts no longer reorder the text around them, including in the table of contents, outline, search results, backlinks and widgets.
- Images whose address contains `%23`, `%24` or `%26` open.
- Renaming a note is much faster in large vaults, and very long lines no longer stall renames or `edit_document`.
- Deleting a note, a workspace or an attachment, **Change icon** and **Use as folder** apply only to what was there when you chose them. If it changed or moved in the meantime, nothing is done and a notice tells you.
- When you click two notes quickly, the first one no longer appears late and takes over the tab. A note that arrives while you open its place is no longer shown as empty.
- Undoing a deletion no longer replaces a tab that has unsaved text. The restored note opens in a new tab.

## [0.14.1] - 2026-12-10

### Fixed

- Edits made in the mobile app could take a long time to show up on other devices. In the desktop and mobile apps, changes waiting to be sent now go out as soon as you hide the window or switch to another app, instead of 10 seconds later. Returning to the app syncs again unless a sync is still running or finished in the last 15 seconds (before, at most once a minute).
- Sync no longer runs twice at the same time, which could overwrite the device's sync state.
- A sync request that never finished, for example after the system paused the app, could stop all later syncs until the app restarted. Requests now give up after 60 seconds without a response (longer for large uploads), and the next sync tries again. Downloads keep going as long as data keeps arriving. The new message is "The server did not respond in time."
- Turning off automatic sync now also cancels a sync that was waiting to run after a save.

### Changed

- The automatic sync setting now lists when sync runs: on open, after saving, when you leave or return, and every 5 minutes.

## [0.14.0] - 2026-11-24

### Added

- A new permission level, `issue`, above `delete`. An agent with `issue` on a path can issue tokens for other agents under that path with the MCP tools `issue_token`, `list_issued_tokens`, `rotate_issued_token` and `revoke_issued_token`, or REST `/api/tokens`. An issued token is named `<issuer>-<name>`, gets `delete` or lower, and can never have more than its issuer has now: if you narrow or delete the issuer, its issued tokens narrow or are deleted too. **Agents & permissions** and `agent list` show issued tokens under their issuer. Deleting an issuer lists the issued tokens deleted with it.

### Changed

- Approving a proposal in **Review** checks the agent's current permission again, for every agent. A proposal whose agent lost the needed permission, or no longer exists, can no longer be approved, only rejected.

### Fixed

- Daily notes with a title now show their date as a friendly date too (for example `Wed, November 11 Meeting`) in the tree, tabs and quick open when **Show daily note dates as friendly dates** is on. Hover the date to see the original one.

## [0.13.2] - 2026-11-18

### Fixed

- The fold arrow of long code blocks in the preview was cut off and could not be clicked. It now shows next to the block, like the arrows for headings and lists.

### Changed

- Better contrast and focus: secondary text is darker in the light theme, accent-colored text on light accent backgrounds is darker, placeholders and the status bar's secondary items use the secondary text color, and the keyboard focus ring is solid. In the dark theme, text on accent-colored buttons is dark instead of white.
- When the system asks to reduce motion, the remaining short transitions and animations are turned off too.
- Unavailable buttons show gray text instead of fading the whole button, including red **Delete** menu items and checked menu items. Icon-only buttons still fade.
- The sign-in and first-install screens show a visible label above each field, and the main button is filled with the accent color.
- Larger click and touch areas for tab close buttons, the tree's add buttons, table row and column handles, and the fold arrows in the preview. On touch screens, to-do checkboxes, settings tabs and command palette rows are bigger too, and the bottom bar's labels are larger. Table row handles could not be clicked where they overlapped the editor's fold column; they now can.
- On narrow screens, the **Tabs** count has a dashed outline while no note is open, and the path above the note fades at its left edge while its start is scrolled out of view.
- Toggle switches that are off are easier to see against the page in both themes. On narrow screens the preview's fold arrows for headings, tables and top-level lists now sit inside the screen edge. The red count badges use dark text in the dark theme.
- In the dark theme, error messages (sign-in, forms, widgets, import log, broken backlinks) use a lighter red that is easier to read.
- Themes: two new color tokens, `--accent-text` and `--on-accent`. A theme that sets `--accent` but not these gets them from its `--accent`, so existing themes look the same as before, except that text on accent-colored buttons picks white or dark, whichever is easier to read.

## [0.13.1] - 2026-11-18

### Added

- Right-click an attachment in the **Files** panel to open it, replace its contents or delete it. It works the same as in the tree: **Delete** lists the notes that link to the attachment first, and a deleted attachment goes to the trash on a server, or can be undone from the notice in the desktop and mobile app.

### Changed

- The folded frontmatter at the top of a note opens only when you click **Show source**. Selecting upward from the body, jumping to the top, going to a line, find and replace, and undo no longer open it. Selections stop at the start of the body, so copied text no longer includes the frontmatter.

## [0.13.0] - 2026-11-17

### Added

- Marketplace: install widgets, themes and languages from marketplace repositories. Open Settings → **Marketplace**, or run **Open marketplace** from the command palette. **Browse** lists the packages of every repository, **Installed** shows what you installed with **Update** and **Remove**, and **Repositories** lists repositories in priority order, starting with the official one. You can add your own. Installed packages are recorded in the vault's shared settings, so every device uses the same version of the same files, and packages already on a device keep working offline. Updates never happen on their own. On a server the server downloads the packages; the desktop app without a server downloads them itself.
- Themes from the marketplace change the app's colors. **Theme** in **General** lists them next to **System**, **Light** and **Dark**, and warns when text and background are too close (below 4.5:1). If a theme makes the screen hard to read, click **Back to the default theme** below the theme list, run it from the command palette, or open the app address with `?theme=default`.
- Languages from the marketplace appear in **Display language**, marked **(marketplace)**. A language pack loaded on this device with the same language id is used instead.
- Widgets from the marketplace appear in **Insert widget** once installed. They always run in an isolated frame and cannot read the app or your other notes. Installing a widget first asks you to confirm a notice that it can still communicate with the outside (WebRTC). A block whose widget is not installed shows **Install**, which opens the marketplace with only that widget.
- Note widgets: small apps inside a note that keep their state in a `keyring-widget` block. **Insert widget** in the command palette adds the built-in **D-day** widget. Click a widget to edit it in Live Preview or the preview, click outside to apply, or press `Esc` to discard. One undo reverts the change.
- Excalidraw sketches inside notes. **Insert widget** → **Excalidraw sketch** creates a drawing file in the note's attachment folder and draws it in place, with full screen, autosave on the note's schedule and conflict copies instead of overwriting.
- Switch workspaces from the keyboard: `Ctrl+1` … `Ctrl+9` on macOS, `Alt+Shift+1` … `Alt+Shift+9` on Windows and Linux, in the switcher's order. `Ctrl+0` (macOS) or `Alt+Shift+0` shows all workspaces. The keys can be changed in Settings → **Shortcuts**.
- In **All workspaces**, opening today's note first asks which workspace to use when more than one has daily notes turned on. Use ↑↓ and Enter, or press its number (1–9). Yesterday's and tomorrow's note ask the same way.
- **Use as folder** in a note's right-click menu in the tree, or in its **Note menu** (⋯), makes clicking the note in the tree expand or collapse it instead of opening it. `Ctrl/Cmd`+click, middle-click, `Ctrl/Cmd+Enter` and **Open in this tab** still open it. The note shows a folder icon, and the choice is saved in the note's `folder` field, so every device shows the same.
- Replace or delete an attachment by right-clicking it in a node's "N files" row in the tree. **Replace contents…** puts a file of the same type at the same path, so links and embeds keep working, and open previews show the new content. **Delete** first lists the notes that link to the attachment. On a server, a deleted attachment goes to the trash (attachments kept in S3 too), where an image shows as a preview and **Restore** brings it back byte for byte. In the desktop and mobile app, **Undo** on the notice brings the old content back, and sync sends a changed attachment to the server only when the server still has the version both sides last agreed on.
- Live Preview draws horizontal rules, quotes, bullets, to-dos, code blocks, images between words (`![text](url)`) and HTML blocks. Click a to-do's checkbox to check it without moving the cursor. Code blocks hide their fence lines, show the language and a **Copy** button, and keep the code editable in place.
- Tables in Live Preview are edited in place. Click a cell to edit its Markdown with `[[` autocomplete and formatting shortcuts, move between cells with `Tab`, `Enter` and the arrow keys, and use the row and column handles to insert, move, delete, align and sort, or drag to move. Only the cells and rows you change are rewritten in the file, and undo works across cells and the note. **Edit as Markdown** in the table's **⋯** menu shows the table as source.
- Code blocks are colored by language in the editor and the preview, with the same colors in the light and dark themes. Short language names such as `py`, `sh`, `yml`, `rs` and `kt` work too.
- Server: `KEYRING_PACKAGES_DIR` sets where downloaded marketplace packages are cached. `KEYRING_MARKET_ALLOW_HTTP` and `KEYRING_MARKET_ALLOW_PRIVATE` let the server download repositories over plain `http:` or from private addresses, and Docker Compose passes them from `.env`. The REST API has `PUT /api/attachment` to replace an attachment, `/api/trash/raw` for deleted attachments, and `/api/market/index`, `/api/market/ensure`, `/api/market/file` and `/api/market/status`.

### Changed

- The rail button for the attachments panel is now **Files**, and the button for the note tree is now **Notes**, on the rail and the bottom bar. The panel title, its filter, the **Files in the tree** setting and the "N files" row under each note in the tree use the new name too.
- The button at the top right of the right panel now collapses the panel, with a panel icon instead of ✕.
- In the editor, `**bold**`, `*italic*` and `~~strikethrough~~` text now look bold, italic and struck through, and `[ ]` markers, code fence language names and HTML tags are colored.
- Lists in the preview and Live Preview are indented by a wider step at each level, the bullet changes with the level (•, ◦, ▪, then again), and a long item that wraps lines up with its text instead of the bullet.
- Fold arrows in the editor and the preview sit in the vertical middle of the line, including on headings.
- Headings in Live Preview are the same size as in the preview.
- The note tree has larger icons and slightly taller rows. The **Pinned** list matches it.
- `Ctrl/Cmd+A` in the editor selects only the note body, without the frontmatter, with Live Preview on or off. In the preview, including the preview side of **Side by side**, it selects only the note body, without the title or the side panels, also right after you open a note from the tree or a tab. To select the frontmatter too, click **Show source** first and press `Ctrl/Cmd+A` there.
- On a volume that keeps `secret/` and `Secret/` as separate folders, a `hidden` rule on either one now hides both from that agent. A rule that grants access still applies only to the name spelled as in the rule.
- In **Side by side**, the preview now updates when you pause typing, not after every key. If you add or remove lines and click the preview right away, that click is ignored while the preview catches up, so a checkbox never changes the wrong line. The same happens when your click is what saves a widget you were editing. Click again. A click after a widget has finished saving works the first time.

### Fixed

- A note whose text made the preview fail no longer blanks the whole app. A relative link with a malformed percent-encoded anchor, such as `[x](page.md#caf%E9)`, was enough. It also happened in **Edit** with Live Preview when the link was inside a callout or a table cell, and the app stayed blank after a reload.
- When a note cannot be drawn, the preview shows a notice, the text of the note and a **Try again** button. The editor, the other tabs and the sidebar keep working. The Trash preview does the same, and in Live Preview a callout, table cell or formula that cannot be drawn stays as plain text.
- An address whose hash is not valid percent-encoding, such as `#%E9`, no longer leaves the app blank on load.
- Editing a note's properties no longer pushes the properties below out of the front matter when a value ends with `...` or `---`, such as `title: Thinking...`. Setting an icon, reordering notes and changing vault settings were affected in the same way.
- A heading line with a very long run of spaces no longer freezes the server while it indexes the note.
- A line with thousands of unclosed `[[` or `[` (for example from a bad paste) no longer freezes the server while it indexes the note, renames or moves notes, or looks for unlinked mentions. A note made of tens of thousands of headings no longer does either.
- The PDF viewer no longer freezes on a companion note that has an annotation line with a very long run of spaces.
- The preview, the property count and icon in the tab, and Live Preview now agree with the Properties panel on where front matter ends. A note that starts with empty front matter no longer shows as two horizontal rules, and a file saved with a byte order mark no longer shows its front matter as text in the preview.
- A note that starts with empty front matter (`---` directly followed by `---`) is read as having no properties, instead of treating everything up to the next horizontal rule as front matter. Its title, summary and outline now come from the text below. A new note whose only content is those two lines counts as empty and is removed when you close it.
- With autosave off, moving a note up or down, **Sort sub-notes**, **Use as folder**, renaming or deleting a workspace and deleting a note no longer discard unsaved text. A notice asks you to save the note first.
- Logging out now asks first when any note or drawing has unsaved changes (not only the note in view) or when saves made offline are still waiting, and says how many. Logging out without a connection no longer deletes them.
- A save the server refuses no longer blocks later offline saves from being sent. The refused save stays on the device and a notice names the note and the reason.
- Desktop and mobile app: a failed write to the device vault while the network is down is now reported as a failed save instead of showing as saved.
- Text typed while a note was being reloaded, renamed or reordered is no longer replaced by the server's version.
- Writing a note whose name contains glob characters (`*.md`, `:(exclude)x.md`) no longer pulls other pending changes into the same commit.
- A batch that creates two paths differing only in letter case (`New/x.md` and `new/y.md`) is now rejected. On volumes that ignore case, the second file was written but left out of history.
- Two writes that arrive together under different letter cases of the same new folder no longer end up in one folder.
- Writing a wiki topic's generated index or log through a differently normalized path now answers `generated_readonly` instead of a server error.
- Typing in a large note no longer lags, especially in notes with many code blocks or widgets. With only the editor shown, the hidden preview is no longer redrawn on every key, and Live Preview does less work per key.
- In **Side by side**, typing in a large note no longer lags in the macOS desktop app and in Safari.
- In browsers without popover support, a widget in full screen, such as an Excalidraw sketch, is no longer covered by the preview, the bottom bar or status bar items.
- In the macOS desktop app and in Safari, `Esc` right after clicking **Full screen** above a widget, such as an Excalidraw sketch, now closes full screen. Before, it did nothing until you clicked inside the drawing. `Esc` also closes full screen after you close the command palette on top of it.
- Reopening a long note keeps its folded sections. Only the folds in roughly the first 3,000 characters came back, and the rest were forgotten for good. In very long notes, folds further down come back once the editor reaches them, for example when you scroll there. **Fold all**, **Show only headings of this level** and folding from the outline now reach the end of a long note right after it opens.
- In **All workspaces**, the tree and the list of places to move a note to show workspaces in the switcher's order (Settings → **Workspaces**) instead of by name.
- Backlinks of an attachment, such as an image or a PDF, now list the notes that link to or embed it. They always showed none, in the server and in the app.
- Sync no longer drops a shared setting that another device added when this device had removed the whole group, such as all of its custom shortcuts.
- macOS desktop app: rows at the top left of the window no longer sit under the window buttons. That covers the PDF viewer, whose file name was hidden, maximized dialogs, dialogs and the command palette in a window 640 px wide or less, the narrow layout and the right drawer in a narrow window. You can drag the window by their empty space.

### Security

- Updated PDF.js to 6.5 in the app, and to 6.4 in the server's PDF text extraction. Both fix a flaw that let a malicious PDF run its own script when opened.
- Updated DOMPurify, markdown-it, Hono, Zod and other dependencies to versions that fix known vulnerabilities.
- A rule that restricts an agent now applies whatever the letter case or Unicode normalization of the name. A `hidden` rule on `Secret` could be bypassed by reading `secret/x.md` on volumes that ignore case, by a folder that was created as `secret/` first, or by a name stored in decomposed (NFD) form. Such folders also showed up in the agent's lists and search. A different letter case never widens access.
- A path that differs from the name on disk only in letter case is now a missing path, even on volumes that ignore case (the macOS default). An agent could create files inside a folder through a different spelling.
- Writing to a hidden path answers the same whether or not the folder exists, under any letter case.
- Agents can no longer create `keyring-settings.md` or a topic's `SCHEMA.md` under a name that differs only in letter case.
- `/api/history` takes the path literally. Glob and magic pathspecs (`Privat[e]/a*`, `:(exclude)…`) exposed commits of hidden notes.
- `/api/revision` returns only files from commits in the current history. A folder path returned the names of hidden children.
- A review target now covers the node's own note (`Work/Wiki` covers `Work/Wiki.md`) and applies whatever the letter case. Agent writes to that note, or to `Work/wiki/…`, skipped review.
- A wiki topic's generated index and log no longer list hidden pages when requested with a differently normalized path.
- URL collection in an LLM Wiki checks the address it actually connects to. A host name that resolves to a private or loopback address only on the second lookup (DNS rebinding), and IPv4-mapped IPv6 loopback addresses such as `[::ffff:7f00:1]`, are now blocked unless `KEYRING_FETCH_ALLOW_PRIVATE=1` is set. Redirects are checked at every hop. URL collection and marketplace downloads connect directly and ignore HTTP proxy settings, so they don't work on a server that reaches the internet only through a proxy.

## [0.12.0] - 2026-11-02

### Added

- A new note you close without giving it a title, text or properties is deleted. Notes that have sub-notes or files, or that you pinned, are kept. Daily notes and notes made from a template are not affected.
- Choose **Ascending** or **Descending** to reverse a note's sub-note order by **Name**, **Last modified** or **Last opened**.
- On narrow screens the path above the note stays on one line. Swipe it sideways to see the parent notes.

### Changed

- On touch screens, tapping a note that has sub-notes in the tree expands or collapses it. The arrow button at the right end of its row opens it.
- On touch screens, opening a note no longer brings up the on-screen keyboard. A note you create with **New note** still puts the cursor in its title.
- On touch screens, the back button closes what is open on top, one thing at a time: dialogs, menus, sheets and drawers.
- The property count badge at the top of a note is gone.

### Fixed

- Deleting a wiki topic from the tree no longer fails. Its generated index and log go away with it, and undoing the delete rebuilds them.
- A title you typed into a new note is kept when you close the tab before confirming it.
- Emoji icons in the tree, the tabs and the pinned list line up with the other icons.

## [0.11.0] - 2026-11-01

### Added

- On narrow screens such as a phone, a bottom bar holds **Files**, **Search**, **New note**, **Tabs** and **More**. Press and hold **New note** to open today's note. **More** opens a sheet at the bottom of the screen with the rest of the rail, and shows a number or a dot when something needs your attention, such as being offline, changes waiting to be sent, or unsaved changes while autosave is off.
- When the server is updated while the web app is open, a notice offers **Reload**. Unsaved notes are saved first, and with autosave off you are asked whether to save. Until you reload, parts of the app you haven't opened yet still load.

### Changed

- The installed web app colors the system status bar and bottom area with the app's background color instead of blue, following the light or dark theme.
- On narrow screens the row of tabs, the tab count button, the note list button (☰) and the status bar are gone. Their jobs moved to the bottom bar, and the rail no longer appears in the left drawer.

## [0.10.0] - 2026-10-31

### Added

- Choose how each note sorts the notes directly under it: **Name**, **Last modified**, **Last opened** or **Custom**. Right-click a note and choose **Sort sub-notes**, or choose **Sort notes** in the tree's display options for the top of a workspace. With **Custom**, drag a note to the edge of another row, use **Move up** / **Move down**, or press `Alt+Shift+↑` / `Alt+Shift+↓`. The order is saved in the notes and shared by every device, except **Last opened**, which each device keeps on its own. Notes changed through Keyring Notes now get an `edited` time in their frontmatter.
- With line numbers on, clicking a line number selects that line without its line break. Dragging over line numbers selects whole lines, Shift-click extends the selection to a line, and clicking a folded line selects everything folded under it.
- Desktop app: `Ctrl/Cmd+Shift+W` closes the current window, like its close button. On macOS the **Close Window** menu item now uses the same shortcut, so `Cmd+W` always closes the tab.
- Desktop app: while a new version is waiting, `Cmd+Q` asks first: **Install and quit** installs it and quits without restarting, so the next start runs the new version. **Just quit** and **Cancel** are there too.
- **Settings** → **About** shows the version, app updates and open source licenses. Each Settings group has an icon in the side bar.

### Changed

- Desktop app: a new version found at startup no longer opens a dialog. An orange dot on the Settings gear and on **Settings** → **About** shows it instead, until the update is installed. Update settings moved from **This device & sync** to **About**.
- The web app installed to the home screen now keeps the whole vault on the device and syncs it with the server, so notes you never opened also open offline. While the device vault is empty and not connected, it opens sync settings with the server address filled in. A mode you chose with `?local` or `?local=0` still wins, and saves still waiting from the server mode are sent first.
- To keep using the server mode in the installed web app, open `https://<server>/?local=0` once in a tab of the same browser. Choosing `?local=0` before this release was not remembered.
- On a device vault in the browser, and when saving offline in the server mode, the app asks the browser to keep its storage. **This device & sync** says whether it does.
- The tabs now share the top row with the window buttons. In the macOS desktop app the separate title bar is gone, and the left part of that row holds the app name and the left panel button.
- The workspace switcher moved to the top of the left panel, where it fills the space beside the tree buttons. The workspace name no longer repeats at the top of the rail, in the tree header and at the start of the path above the note. With the left panel closed, a small switcher appears at the start of that path instead. With **All workspaces** on, the path still starts with the workspace.
- Workspace notes (`<workspace>.md` at the vault root) no longer open in the app. Links and addresses show a notice instead, and Quick open, search results and backlinks no longer list them. The file stays in the vault and still holds the workspace icon.

### Fixed

- Search in the server mode said "No results" without a connection. It now says it can't search without the server.
- Desktop app: on a slow connection, installing an update failed when the download took longer than 15 seconds.
- Desktop app on macOS: the first click on a window behind another app only brought the window forward, so you had to click again. That click now also reaches the button or field you clicked. Deleting a PDF annotation, deleting a property and **Reset this device** in Settings now ask you to confirm, since a single click can reach them.
- Desktop app: closing a window with its close button, quitting with `Cmd+Q`, or restarting after installing an update discarded unsaved changes without asking. Now, whenever a window with unsaved changes closes, you are asked to **Save and close**, **Close without saving** or cancel, even with autosave on. With several windows open, `Cmd+Q` and the update restart ask in each window in turn, and canceling stops them. If the window isn't responding, the app asks with a system dialog instead.

## [0.9.0] - 2026-10-26

### Added

- Trash: open **Trash** from the command palette or the link on Home to see deleted notes, grouped by delete, preview them and restore them. A restore never overwrites: if the path is taken, the note comes back with ` 2` added to its name. The server restores attachments too; the desktop app's local vault cannot. The REST API has `/api/trash`, `/api/trash/preview` and `/api/trash/restore` (owner only).
- Pin notes from the tree menu, the note menu (⋯) or the command palette. Pinned notes show above recent notes on Home and in a collapsible **Pinned** group above the tree. Pins are kept on this device only.
- Search can be narrowed to a folder and to tags. Tag chips combine, so a note must have every chosen tag. Each result shows up to three matching lines, and **N more lines** shows up to ten; clicking a line opens the note at that line. `/api/search` takes `tag` (repeatable) and `lines`.
- **Settings** → **General** → **Open source licenses** lists the third-party software included in the server and the app with its licenses. The server also serves it at `/licenses.txt`.

### Changed

- The icon picker offers the full emoji set (up to Emoji 14.0), grouped by category with tabs at the top, and finds emoji by English or Korean name.

### Fixed

- Recently used icons are no longer cut off at the top of the icon picker.
- A pasted emoji with a trailing variation selector, such as `⭐️`, is saved the same as `⭐`.
- Clicking a search result now selects the match even when the query has several words or a `#tag`.

## [0.8.6] - 2026-10-20

### Added

- Find inside a note with `Ctrl/Cmd+F` now opens a find bar above the editor. It shows the match count, has case, whole-word and regular-expression toggles, and opens replace with `Ctrl/Cmd+Alt+F`.

### Fixed

- Docker Compose now passes `KEYRING_EMBED_URL`, `KEYRING_EMBED_MODEL`, `KEYRING_EMBED_KEY`, `KEYRING_SCHEDULER`, `KEYRING_BACKUP_SCHEDULER`, `KEYRING_S3_ENCRYPTION_KEY_FILE`, `KEYRING_UPDATE_URL` and `KEYRING_LANG` from `.env` to the container.

## [0.8.5] - 2026-10-20

### Fixed

- Section headings in Settings no longer sit flush against the divider above them.

## [0.8.4] - 2026-10-19

### Added

- Delete a workspace from Settings → Workspaces. The confirmation shows how many notes and attachments go with it, and the notice right after offers **Undo**.
- Desktop app: drag a tab outside the window to open it in a new window.
- The Attachments panel has a drop area for adding files.

### Changed

- Empty states and hints are shorter, and hints that repeated another element on the screen are gone.

## [0.8.3] - 2026-10-19

### Fixed

- Desktop app: HTML drag and drop works again, so tabs can be dragged between panes.

## [0.8.2] - 2026-10-19

### Added

- Split the editor area left/right or top/bottom as many times as you like. Drag a tab to the edge of a pane to split there.
- Desktop app: open a tab in a new window.

### Fixed

- In the desktop app, a window no longer overwrites a note that another window saved first.

## [0.8.1] - 2026-10-18

### Fixed

- Dark theme: selected text in the editor is readable.
- The side bar scrolls instead of overflowing when the window is short.
- Spacing of labelled side bar buttons.

## [0.8.0] - 2026-10-18

### Added

- The macOS desktop app is signed, notarized and published on GitHub Releases.
- The desktop app checks for updates at startup and asks before installing. Turn the check off in Settings → This device & sync → App updates.
- `GET /llms.txt` serves a short guide for LLM agents without authentication.
- Open a note in a new tab from the tree, split by dragging a tab to a pane edge, and open a note in a new window.
- On narrow screens, a tab count button opens the list of open tabs.

### Changed

- Docker images are built from the repository on your server. There is no registry image.
- New daily notes get no icon. The daily folder shows the icon in the tree instead.

### Fixed

- Dark theme: the caret at the start of a line is no longer hidden.
- Creating several new notes in a row no longer renames the new note with the previous title.

## [0.7.0] - 2026-10-14

First tagged release.

### Added

- Plain Markdown vault with Git history, edited in the browser.
- Agent tokens with per-folder permissions, an MCP server and a REST API.
- Search, backlinks, tags, unlinked mentions and widgets (list, table, cards, kanban, tasks, chart, plugins).
- LLM Wiki topics: source collection from files, URLs and a web clipper, with an index and log kept up to date.
- Admin console, backup and restore, Docker deployment and HTTPS remote access.
- Change review queue, source links, structure check, webhooks and scheduled jobs.
- Graph view and semantic search.
- Offline editing as an installable web app.
- Desktop and mobile apps that work without a server, with optional sync.
- S3-compatible storage for remote backups and large attachments, with optional encryption.
- Three-way merge for concurrent edits, sync and offline saves.
- Links update automatically when you rename or move a note.
- Live Preview, quick switcher, command palette, outline, tabs, daily notes, templates, property editor, PDF annotations and passkey login.
- Notes and folders form one tree of nodes, grouped into workspaces.
- English and Korean interface.

[Unreleased]: https://github.com/jang2162/keyring-notes/compare/v0.19.0...HEAD
[0.19.0]: https://github.com/jang2162/keyring-notes/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/jang2162/keyring-notes/compare/v0.17.1...v0.18.0
[0.17.1]: https://github.com/jang2162/keyring-notes/compare/v0.17.0...v0.17.1
[0.17.0]: https://github.com/jang2162/keyring-notes/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/jang2162/keyring-notes/compare/v0.15.1...v0.16.0
[0.15.1]: https://github.com/jang2162/keyring-notes/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/jang2162/keyring-notes/compare/v0.14.1...v0.15.0
[0.14.1]: https://github.com/jang2162/keyring-notes/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/jang2162/keyring-notes/compare/v0.13.2...v0.14.0
[0.13.2]: https://github.com/jang2162/keyring-notes/compare/v0.13.1...v0.13.2
[0.13.1]: https://github.com/jang2162/keyring-notes/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/jang2162/keyring-notes/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/jang2162/keyring-notes/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/jang2162/keyring-notes/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/jang2162/keyring-notes/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/jang2162/keyring-notes/compare/v0.8.6...v0.9.0
[0.8.6]: https://github.com/jang2162/keyring-notes/compare/v0.8.5...v0.8.6
[0.8.5]: https://github.com/jang2162/keyring-notes/compare/v0.8.4...v0.8.5
[0.8.4]: https://github.com/jang2162/keyring-notes/compare/v0.8.3...v0.8.4
[0.8.3]: https://github.com/jang2162/keyring-notes/compare/v0.8.2...v0.8.3
[0.8.2]: https://github.com/jang2162/keyring-notes/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/jang2162/keyring-notes/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/jang2162/keyring-notes/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/jang2162/keyring-notes/tree/v0.7.0

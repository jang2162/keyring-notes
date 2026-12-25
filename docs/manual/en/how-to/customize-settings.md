# Customize settings

This guide explains the Settings window, which settings follow you across devices, and how languages work.

It is for everyone who wants Keyring Notes to look and behave their way.

## Open Settings

Click the gear at the bottom of the rail, press `Ctrl/Cmd+,`, or go to `#/:settings/<group>`. Settings opens over the note.

| Group | What it holds |
| --- | --- |
| **General** | Theme, show icons, labels on the side bar, reset |
| **Language** | Display language, vault language, language packs. On a server also agent language and server language |
| **Marketplace** | Installed packages, browse and install themes and languages, repositories, see [Install packages](install-packages.md) |
| **Editor** | Autosave, Live Preview, font and size, readable width, line numbers, typewriter mode, paragraph focus, properties above the document |
| **Files & links** | New link format, files in the tree, backlinks at the end of the document, daily display |
| **Workspaces** | Workspaces and their daily, template and attachment folders |
| **Shortcuts** | Keyboard shortcuts (desktop and web only) |
| **This device & sync** | Sync (app only) |
| **About** | Version, app updates (desktop app only), open source licenses |
| Server group | The admin console (server only, owner only), see [Manage the server](manage-the-server.md) |

Search settings with the box at the top left, in the current language or in English. Server items such as "backup" and "token" are found too. Close Settings with X, Esc, a click on the backdrop or the browser's back button. The first Esc inside an input only leaves the field.

## Settings that follow you

In **General**, **Language**, **Editor** and **Files & links**, settings without a **This device** label are stored in the vault's shared settings file and used by every device, web and app. So are the settings of each workspace. They cover appearance: theme, display language, show icons, side bar labels, files in the tree, sorting and daily display. They cover the editor: font and size, line numbers, Live Preview, readable width, typewriter mode, paragraph focus, autosave and shortcuts. They also cover properties above the document and backlinks at the end of the document.

- Turn on **Different on this device only** for an item to keep its value on this device only. The item then gets a **This device** label and stops following the shared value, which is shown dimmed next to it.
- The value used is: this device's override, then the shared value, then the default.
- Changes from other tabs or sync apply right away.

These stay on this device only: panel widths and open state, the left view and right tab, folded sections, open tabs and tree expansion. The last note, the position you last read in each note, recent emoji and unofficial language packs stay on this device too.

## Theme

**Theme** in **General** offers **System**, **Light**, **Dark** and the themes installed from the marketplace. Installed themes, contrast warnings and **Use the default theme** are described in [Install packages](install-packages.md#pick-a-theme).

## Typewriter mode and paragraph focus

Two settings in **Editor** help you keep your eyes on the text. Both are off by default. You can also turn them on and off in the command palette.

- **Typewriter mode** keeps the line with the cursor in the middle of the editor. The page moves when you type or move the cursor with the keyboard. It does not move when you click or select with the mouse. Near the top of a note there is nothing to scroll, so the line stays where it is.
- **Paragraph focus** dims everything except the paragraph with the cursor. If a selection covers several paragraphs, they all stay clear. Each list item counts as its own paragraph. The note looks normal again when the cursor leaves the editor.

To hide everything around the note as well, see [Focus mode](arrange-tabs-and-panes.md#focus-mode).

## The shared settings file

Shared settings live in the frontmatter of `keyring-settings.md` at the top of the vault. It is Markdown, so app sync keeps it in step, and the server also uses it to resolve `[[date]]` links and recognize daily notes.

- It does not appear in the tree, quick open, search, graph, widgets or property suggestions, and it is not a workspace. Open it with **Open source** in Settings → **General**.
- Each edit re-reads the file and rewrites only the value that changed, so values changed by other devices are kept.
- Agents can only read this file, whatever their permissions.

The file format is in [Reference](../reference.md#shared-settings-file).

## Languages

The official languages are English (the base) and Korean.

- **Display language** follows you across devices. It starts as your system or browser language and switches without a reload. In the macOS app, the menu items that macOS adds itself follow the next time you open the app.
- **Vault language** decides the text saved into the vault: "Untitled", conflict copies, default folder names, the wiki index, log and `SCHEMA.md`, month and weekday names in daily formats, and commit messages. It is separate from the display language.
- **Agent language** (server only) decides the language of MCP tool descriptions and errors. English by default.
- **Server language** (server only) decides server errors, logs and the CLI. `KEYRING_LANG` or `LANG` is used until you set it.

### Add an unofficial language

1. In Settings → **Language**, download an official language as a language pack JSON (`meta` and `messages`).
2. Translate the values.
3. Add it with **Import language pack**.

On import you see a check report. It lists unknown keys, the number of missing keys, messages whose `{name}` placeholders differ, non-string values, and values that look like HTML. Problem messages are dropped, and missing keys fall back to the base language. Values are always shown as plain text, and a pack can be up to 1 MB.

Language packs stay on this device. After an app update, keys for text that changed may be missing. You can also download only the missing keys, import an update (merge), export and delete. If another device chose a language whose pack is not on this device, the base language is shown with a notice.

## Shortcuts

Press `Ctrl/Cmd+/` for the list of shortcuts, and change them in Settings → **Shortcuts**: click the keys next to a command and press the new ones. `Esc` cancels. The defaults are in [Reference](../reference.md#keyboard-shortcuts).

## Next steps

- [Organize notes](organize-notes.md)
- [Install packages](install-packages.md)
- [Manage the server](manage-the-server.md)

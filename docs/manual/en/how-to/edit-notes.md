# Edit notes

This guide covers writing in the editor: saving, links, formatting, properties, templates, past versions and offline editing.

It is for everyone who writes in Keyring Notes.

## Saving

- Notes save 1.5 seconds after you stop typing, and when you switch tabs or the window loses focus. Turn autosave off or change the delay in Settings → **Editor**.
- `Ctrl/Cmd+S` saves right away, as a separate commit.
- With autosave off, an action that would replace or remove a note's unsaved text does not run. A notice asks you to save that note first. This applies to moving a note up or down, **Sort sub-notes**, renaming or deleting a workspace, and deleting a note. The same applies while a save has failed or is in conflict.
- On the server, consecutive autosaves of the same note by the same person are grouped into one commit for 10 minutes. Another commit or a backup in between starts a new commit. Agent writes are never grouped.

## When someone else changed the note

A note you have open can change elsewhere: in another tab or window, through an agent, or through app sync. If you have no unsaved text, the new content appears by itself, usually within a second. Your cursor, undo history and reading position stay where they were.

- Unsaved text is never replaced. Text you saved offline that has not been sent yet counts as unsaved. The note also waits while you are composing a character, editing a widget or a property, or viewing a past version.
- If the note was moved, your tab follows it to the new place. If you have unsaved text both in the moved note and in a note already open at the new place, the tab stays and a notice appears. Save or discard one of them first, or save your text as a copy.
- If the note was deleted, the tab stays open with a notice. You can save the text as a copy. The tab then shows the copy.
- Deleting, locking, unlocking, **Change icon** and **Use as folder** apply only to the note as it was when you opened the menu or pressed the key. If it changed or moved in the meantime, nothing is done and a notice asks you to try again.
- In the note you have open, **Change icon** and **Use as folder** are written into the note as if you had typed them. `Ctrl/Cmd+Z` undoes them, and they also work when the note has unsaved text. With autosave off, an icon is saved when you save the note. If the note's properties (YAML) contain an error, the error is shown and nothing is written.
- Updates arrive while the tab is visible. When you return to a hidden tab, open notes are checked once. With five or more windows visible in one browser, the four most recently connected ones receive updates, and the others catch up when you click them. If nothing arrives, see [Changes from other places do not appear by themselves](../troubleshooting.md#changes-from-other-places-do-not-appear-by-themselves).

If you have unsaved text, Keyring Notes merges when you save. It merges your changes with theirs against the version you started from. Changes to different parts are combined and saved automatically.

If the note at that path was replaced by a different note while you were typing, your text is not merged into it. You choose what to do, as with a conflict.

Otherwise, only when the same line was changed differently are you asked what to do. Autosave pauses until you choose. The same applies when saves made offline are sent after reconnecting.

- **Compare and choose** shows each place that differs with both texts side by side. Choose **Server version**, **My changes** or **Both** in each place, then press **Save what I chose**. **Both** puts the server's text first. A property keeps one of the two. Places that only one side changed are already chosen, and you can change them.
  - Nothing changes until you save. If the note changes again while you are choosing, nothing is overwritten and the window shows the new text.
  - After saving, `Ctrl/Cmd+Z` in the editor brings your text back.
- **Save my changes as a copy** also keeps what you type while the copy is being saved.
- **Load server version** asks first, then discards your unsaved text in that note.

If you reload the page before you choose, your text comes back in the same tab. Closing the tab discards it.

## Live Preview

Live Preview is on by default. Turn it off from the status bar or in Settings → **Editor**.

- Lines without the cursor hide Markdown markup (`#`, `**`, `~~`, `==`, backticks, `[text](url)`, `[[target|alias]]`) and show only the formatting.
- Horizontal rules, quotes, bullets and to-dos are drawn. `---` becomes a line, `>` becomes a bar on the left, `-`, `*` and `+` become a dot, and `- [ ]` becomes a checkbox. The dot changes with the nesting level (•, ◦, ▪, then again).
- Each list level is indented by the same step as in the preview. A long item wraps to line up with its text, not with the dot.
- Click a checkbox to check or uncheck the to-do. The cursor stays where it was. In a read-only note the checkbox can't be clicked.
- Code blocks hide their fence lines and show the language and a **Copy** button. **Copy** copies only the code inside. The code stays as text, so you edit it in place. Move the cursor into the block to see the fences.
- Code is colored by language, with the same colors in the editor and the preview. Short names such as ` ```py `, ` ```sh `, and ` ```yml ` work too.
- Embeds, callouts, math, Mermaid diagrams, tables of contents, footnotes, images between words (`![text](url)`) and HTML blocks are drawn as in the preview. Comments `%%…%%` and block IDs `^id` are hidden.
- Move the cursor to a line, or click a drawn block, to see its source. Tables stay drawn and are edited in place. See [Edit tables](#edit-tables).
- Leading frontmatter folds into one line, "N properties · Show source". It opens only when you click **Show source**, and folds again when the cursor moves back into the body. While it is folded, selecting upward, jumping to the top of the note and going to a line stop at the start of the body. Text you select this way doesn't include it. Find skips matches inside it, and **Replace** and **Replace all** leave it unchanged, including its `---` lines. Undo can still change it, but it stays folded. `Ctrl/Cmd+A` selects the body only, without the frontmatter. It works the same with Live Preview off. In the preview, including the preview side of **Side by side**, it selects the note body without the title or the side panels. This also works right after you open a note from the tree or a tab. To select the frontmatter too, click **Show source** first and press `Ctrl/Cmd+A` there.

`Ctrl/Cmd+E` switches between editing and preview. The supported syntax is listed in [Reference](../reference.md#markdown-syntax).

In **Side by side**, the preview updates when you pause typing. If you add or remove lines and click the preview right away, that click is ignored while the preview catches up. The same happens when your click is what saves a widget you were editing. Click again.

## Pick up where you left off

A note opens where you last read it, also after you restart the app. This works in editing, Live Preview, preview and **Side by side**. Switching between these views keeps the same line at the top.

- The position is a line of the note, not a distance in pixels. It stays right when the window width or font size changes. If the note got shorter and the line is gone, the note opens at the end.
- When a note is open in two panes, each pane keeps its own position.
- A link to a heading or block, or a search result, goes to its own place instead.
- The position follows the note when you move or rename it in this app, and when lines are added or removed above it. A new note opens at the top.
- Positions of the 300 notes you read most recently are kept on this device, separately for each vault. The note file is unchanged.

## Edit tables

In Live Preview, tables are drawn even when the cursor is in them, and you edit them in place. Tables inside quotes, lists and callouts stay as source.

- Click a cell to edit it. The cell you edit shows its Markdown source, such as `**bold**` or `[[target|alias]]`. It has the same `[[` autocomplete and formatting shortcuts as the rest of the note. Other cells stay drawn.
- In a cell, type `|` as it is (typing `\|` also works). Either way it's saved as `\|`, and the cell isn't split. A cell can't hold a line break, so `Shift+Enter` inserts `<br>`, and pasted lines are joined with `<br>`.
- Typing in an empty cell at the end of a short row adds the missing cells to that row.
- Undo and redo (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`) work across cells and the rest of the note in one history.
- Only the cells and rows you change are rewritten in the file. The spacing between `|` is left as it was.

| Key | In a cell |
| --- | --- |
| `Tab` / `Shift+Tab` | Next / previous cell. `Tab` in the last cell adds a row |
| `Enter` | Cell below. In the last row, adds a row |
| `←` `→` | At the start or end of the cell's text, the cell to the left or right |
| `↑` `↓` | Cell above or below. Past the first or last row, the line before or after the table |
| `Esc` | Stop editing and move to the line after the table |

From the line just above or below a table, `↓` or `↑` moves into the table. `→` at the end of the line above moves into the first cell. `←` at the start of the line below moves into the last cell. Clicking the empty space beside a table opens the nearest cell in that row. While an input method (IME) is composing text, `Tab` and `Enter` only finish the text. Press them again to move.

Point at a row or column to show its handle, to the left of the row or above the column. On a touch screen, the handles of the cell you edit stay shown.

- Click a row handle to insert a row above or below, move the row up or down, or delete it. The header row can only get a row below.
- Click a column handle to insert, move or delete the column, set its alignment, or sort the rows by it. Sorting compares numbers as numbers (`1,000`, `2%`) and puts them before text. Empty cells go last. It changes the order of rows in the file.
- Drag a handle to move the row or column. A line shows where it lands. Press Esc to cancel.
- Each change is undone with one `Ctrl/Cmd+Z`.

The **⋯** button at the table's top right has **Edit as Markdown**. It shows that table as source until the cursor leaves it, so you can fix a table whose shape is broken.

When the find bar or a search result goes to text in a table, that cell opens with the text selected. Matches in other cells aren't highlighted until you go to them.

## Links and embeds

Type `[[` to autocomplete note and attachment names. When names repeat, paths tell them apart. Write `[[Note#Heading|alias]]` to link to a heading with your own text, and `![[image.png|300]]` to embed an image 300 pixels wide.

A note embed such as `![[Note]]` shows the note's content only when it is alone in its paragraph. An embed of the note itself, or one nested more than 3 levels deep, is shown as a link. A missing or inaccessible note is shown as a broken link.

## Add a table of contents

Write `[TOC]` alone in its own paragraph. The preview and Live Preview show the note's headings there as a list. Click a heading to go to it.

- The list follows the headings as you edit. The file keeps only `[TOC]`.
- Headings inside quotes, lists and callouts are not listed. In a note with no headings, `[TOC]` stays as text.
- In an embedded note, `[TOC]` lists the headings of that note. When only part of a note is embedded, a heading outside that part opens the note.
- To show the text `[TOC]` itself, write `\[TOC]`.

## Enlarge, copy or download an image

Click an image in the preview to open it in a window. While you edit, clicking an image shows its source, so use the button in the image's top right corner instead. An image inside a link opens the link; use the menu to enlarge it.

- Zoom with the wheel, a pinch or `+` and `-`. `0` fits the image to the window and `1` shows it at its actual size.
- Drag to move around. Use `Page Up` and `Page Down`, or `←` and `→` while the image fits, to go through the note's images.

The buttons at the bottom of the window copy, download or locate the image. On a narrow screen they show only icons. Point at a button that is off, or press and hold it, to see why.

You can do the same without opening the window. Right-click an image for its menu, also in the Files panel and the tree. On a phone, press and hold. With the keyboard, press `Shift+F10`.

- **Copy image** always copies a PNG. For an animated image it is the first frame, and an SVG is drawn at twice its size.
- **Download** saves the original file. The desktop app asks where to save it.
- **Show in Files** goes to the image in the Files panel.
- **Open in default app** is in the desktop app. It isn't offered for SVG files, which can contain scripts.
- **Open original** is in the web app. It opens the file in a new tab. It isn't offered for SVG files either.
- **Copy image** and **Download** are off for images from other websites. Use **Copy image address**. Copying also needs HTTPS or `localhost`.

## Enlarge a diagram

Click **Enlarge** above a Mermaid diagram to open it in a window.

- Zoom with the mouse wheel, a two-finger pinch, the toolbar buttons or the `+` and `-` keys.
- Drag or use the arrow keys to move the diagram.
- Click **Fit to window** or press `0` to see all of it again.
- Press Esc to close the window. On a touch screen, you can also go back.

## Find and replace in a note

Press `Ctrl/Cmd+F` to open the find bar above the editor. It searches as you type and shows the match count, such as `3/12`.

- Toggle **Match case**, **Match whole word** and **Use regular expression**.
- Go to the next or previous match with Enter and Shift+Enter, or `Ctrl/Cmd+G` and `Ctrl/Cmd+Shift+G`.
- Press `Ctrl/Cmd+Alt+F` to show the replace row.
- Press Esc to close the bar and return to the editor.

## Fold sections

You can fold headings, list items with children, callouts, code blocks of 6 or more lines, and tables. A heading folds up to the next heading of the same or higher level.

- In the editor, use ▸/▾ left of the line (shown on hover). In the preview, use the button left of the block. In the Outline panel, use the button next to the heading. All three share the same state.
- Commands: fold or unfold here, fold or unfold all, and show only headings of this level. Change their shortcuts in Settings → **Shortcuts**.
- Folded state is remembered per note on this device. The file is unchanged.
- Jumping to a heading or block from search or a link unfolds it.

## Tasks

Write `- [ ] task`. Click a checkbox in the preview to tick it in the source, or press `Ctrl/Cmd+Enter` in the editor.

## Properties

The right panel's **Properties** tab shows frontmatter fields as inputs that match their type: text, number, checkbox, date, date and time, list. Open it from the properties button in the note header or the folded frontmatter line.

- Rename, change type (values are converted), delete and add fields. Names and values are suggested from the ones used in the vault.
- Deleting a field with its **×** button asks you to confirm first.
- Edits go into the draft, so they apply when you save and can be undone. Other fields keep their order, comments and `[a, b]` style.
- If the YAML is broken, you are asked to fix it in the source.

## Templates

- **Insert template** inserts a note from the current workspace's template folder at the cursor.
- **New note from template** asks for a title and creates a new note under the current note.

Template variables are listed in [Reference](../reference.md#template-variables).

## See what changed in a past version

Open the **Version history** tab in the right panel and pick a version. You see how it differs from the note as it is now. Lines marked `-` are only in that version, and restoring brings them back. Lines marked `+` are only in the current note, and restoring removes them. Turn off **Changes** above the note to read that version instead.

- **Changed in this version** compares it with the version right before it. If the note was renamed in that version, the earlier path is shown. The first version is shown as all added.
- **Compare with now** compares it with the note as it is now, including text you have not saved yet.
- If the two versions differ too much to compare in time, the whole old text is shown as removed and the whole new text as added. A message says so.
- Autosave can merge the version you picked into a newer one. When that happens, pick a version from **Version history** again.
- The `edited` time that the app writes on each save is left out of the comparison.
- **Restore this version** brings the old content back as a new version.

## Print or save as PDF

Choose **Print / Save as PDF** in the **Note menu** (⋯) at the top of a note, or in the command palette. To get a PDF, pick the PDF option in your system's print dialog.

- The preview is printed, even while you are in the editor. Unsaved text is included. If you are viewing an old version, that version is printed.
- The page is always printed in light colors. Folded headings, lists and callouts are printed open.
- Printing starts after images, formulas, diagrams and widgets have loaded, for up to 20 seconds. If something did not load in time, a notice tells you and the note is printed without it.
- Long code lines wrap, and wide tables and formulas are fitted to the page.
- The mobile app has no printing. Open the note in a browser instead.

## Edit offline

The web app can be installed to your home screen. The installed app keeps the whole vault on the device and syncs it with the server. Every note opens and search works without a connection. On its first launch it opens **Settings** → **This device & sync** with the server address filled in. It keeps opening there while the vault on the device is empty and not connected. Enter the server password to download the vault. If the app started at a note, closing Settings opens that note. The **Vault on this device** section says whether the browser keeps this storage. If it doesn't, the browser may delete the notes on this device when space runs low, including changes not yet synced.

The installed app starts this way unless you chose a mode yourself. To keep it in the server mode below, open `https://<server>/?local=0` once in a tab of the same browser. Open `https://<server>/?local` to use the device vault in browser tabs too. A note opened in a new window uses the same mode as the window that opened it. If saves made offline in the server mode are still waiting, the installed app starts in the server mode once more. That way they are sent first.

In the server mode (a browser tab, or after `?local=0`), notes you opened once open without a connection. Saves made offline are kept on the device and sent when you reconnect. Notes changed on the server in the meantime are not overwritten; your version is kept as an offline conflict copy. Search needs the server; without a connection the search panel says so.

If the server refuses one of the saves made offline, the other saves are still sent. The refused save stays on the device, and a notice names the note and the reason. Open the note to see the kept text. The status bar keeps counting it until it is sent.

Logging out deletes the copies on this device, including saves made offline that were not sent yet. If notes have unsaved changes or saves are still waiting, the app says how many and asks before it logs out. Without a connection you cannot log out, and nothing on the device is deleted.

When the server is updated while the web app is open, a notice says **A new version is available.** Press **Reload** to switch to it. Unsaved notes are saved first, and if a save fails the app does not reload. With autosave off, the app asks whether to save before it reloads. The app checks for a new version when you come back to it, if 30 minutes have passed since the last check.

Math (KaTeX) and Mermaid diagrams load from the server only when a note uses them, never from a CDN. The installed web app downloads them in the background after the first open, so they render offline too.

## Next steps

- [Find notes](find-notes.md)
- [Use widgets](use-widgets.md)

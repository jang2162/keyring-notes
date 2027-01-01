# Organize notes

This guide explains how notes, folders and workspaces fit together, and how to create, move, rename and delete them.

It is for everyone who writes in Keyring Notes.

## Nodes: a note and its folder

A note `A` is the file `A.md`, and its children live in the sibling folder `A/`. This is the same shape as Obsidian's "folder notes", so other editors show the files as they are.

- The tree shows `A.md` and `A/` as one note.
- A folder without a note shows in the tree too. Click it to open a blank note with the message **This folder has no note yet.** Typing creates `A.md`.
- Non-Markdown files (images, PDFs and so on) in that folder collapse into one "N files" row under the note.

## Workspaces

The top-level folders of the vault are workspaces, for example `Work` and `Personal`. Notes cannot be created at the top of the vault.

- Switch workspaces with the switcher at the top of the left panel. When the left panel is collapsed, the switcher sits at the start of the path above the note. The tree, quick open, search, tags, graph, home and today's note then cover that workspace only. Choose **All workspaces** to widen them again.
- The path above a note starts below the workspace, because the switcher already shows it. In **All workspaces** the path starts with the workspace.
- Open tabs, tree expansion and the last note are remembered per workspace.
- Opening a note in another workspace switches to that workspace.
- The app doesn't open a workspace's own note, such as `Work.md`. The file marks that the workspace exists and holds its icon. Change the icon in Settings → **Workspaces**. A link or address that points to the file shows a notice instead.
- A link `[[name]]` looks in the same workspace first, and searches the whole vault only if nothing is found there.

Manage workspaces in Settings → **Workspaces**: create, rename, set icons and order, and choose each workspace's daily, template and attachment folders. To change the order, drag a workspace by its handle. With the keyboard, press Enter on the handle, move with the arrow keys and press Enter again. On touch screens, use the up and down buttons. The switcher and the tree in **All workspaces** list workspaces in this order. These settings are shared by all devices. Deleting a workspace removes its notes and attachments, its settings and its place in the order. The notice right after offers **Undo**.

## Create a note

Press `Alt+N` (`Ctrl/Cmd+N` in the desktop app), click ＋ on the tab bar, or choose **New child note** in the tree menu. An "Untitled" note opens with the cursor in the title field. **New child note** creates it under the note you chose the menu on. The other two create it next to the current note, in the same folder.

If you close a new note without giving it a title, text or properties, it is deleted. This applies to its last open tab, or to switching that tab to another note. A title you typed and then canceled with Esc does not count. Daily notes, notes made from a template and notes that already existed are kept. A deleted new note can be restored from the trash.

The big title field at the top of a note is the file name. Edit it and press Enter, or click elsewhere, to rename the file and update links. Closing the tab or opening another note in the same tab also applies a name you typed but did not confirm. If the name cannot be used (for example, another note already has it), the name you typed stays in the field. Until you change it or press Esc to cancel the edit, the tab does not close or switch to another note. Characters that file names cannot hold are flagged while you type: `/ \ : * ? " < > |`, a leading `.`, and `# ^ [ ]`, which clash with links. The frontmatter `title` is edited in the Properties tab instead.

## Use the note tree

- Click a note to open it in a new tab, or go to its tab if it is already open. A note used as a folder expands or collapses instead (see [Use a note as a folder](#use-a-note-as-a-folder)).
- Drag and drop to move. Hovering over a collapsed note expands it.
- Keyboard: ↑↓ move, ←→ collapse and expand, Enter open (`Ctrl/Cmd+Enter` also opens a note used as a folder), F2 rename, Delete delete.
- The right-click menu has **New child note**, rename, move to another note, duplicate, pin, **Export as ZIP**, and delete (with children). You can also open in a new tab or the other pane, copy the path or link, and change the icon. For the order and role of sub-notes it has **Sort sub-notes**, **Use as folder**, **Move up** and **Move down**.
- The toolbar above the tree has **New note**, **Reveal current note**, **Collapse all** and display options (show or hide the "N files" rows, **Sort notes**).
- The workspace's attachment folder is hidden from the tree.
- Notes sort by name unless you choose another order (see [Sort child notes](#sort-child-notes)). Inside the daily folder, the newest comes first (configurable) until you choose an order for it. Its sort menu shows this as **Name** and **Descending**.

Renaming, moving or deleting a note handles `A.md` and everything in `A/` in one go. It is one commit on the server and one journal entry in the app.

## Use a note as a folder

Some notes only hold other notes. Right-click such a note in the tree, or open the note and click **Note menu** (⋯) above it, and choose **Use as folder**. A check mark shows it is on. Choose it again to turn it off.

- Clicking the note's name, or pressing Enter on it, expands or collapses it like the arrow, instead of opening it. This works the same on touch screens.
- To open the note, choose **Open in this tab** or **Open in a new tab** in its menu. You can also `Ctrl/Cmd`+click it, middle-click it, or press `Ctrl/Cmd+Enter`. On touch screens, tap the arrow button at the right end of its row.
- A note with nothing to expand (no sub-notes, and no "N files" row shown) opens when you click it.
- The note shows a folder icon. An icon you picked for the note takes its place.
- Search, the command palette, links and the path above a note still open it.

The choice is saved in the note (the `folder` field), so every device that uses the vault shows the same thing. Turning it on or off saves the note right away, even with autosave off. Unsaved text in the note you have open is saved with it. Turning it on for a folder without a note creates the note.

## Lock a note

Lock a note to keep agents, and yourself, from changing it by accident. Right-click it in the tree, or open it and click **Note menu** (⋯) above it, and choose **Lock**. The tree shows a lock next to its name.

- The lock covers the note and everything under it: child notes and the files in its folder. Files in the workspace's attachments folder are not covered. To cover those too, lock the whole workspace: turn on **All workspaces** and right-click the workspace in the tree.
- You can't edit, rename, move or delete anything that is locked, check off its tasks, or add notes or files there. You also can't move or delete a note that has a locked note under it.
- You can still read, search, copy, duplicate and pin locked notes, and view their history.
- To unlock, click **Unlock** in the bar above the note, or choose **Unlock** in the menus. If a note above holds the lock, the bar names it and unlocks that one.
- If the note changes or moves while the menu is open, it is neither locked nor unlocked, and a notice tells you. Open the menu again and retry.
- Agents can't lock or unlock. Their writes to a locked note are refused, whatever their permission.
- If a note you have open is locked or unlocked elsewhere, the bar appears or disappears by itself, usually within a second. If you were typing, your text stays in the editor. Unlock the note to save it, or click **Save my changes as a copy**.
- When another note is renamed or moved, links to it are still updated inside locked notes. If the new name has characters other than letters, numbers, emoji, spaces, `/ . _ - ,` and matching `( )`, a wikilink or source in a locked note keeps the old name, and a notice names the note.
- Restoring a backup also replaces locked notes.

The lock is saved in the note (the `locked` field), so it applies on every device that uses the vault. Locking a folder without a note creates the note.

> [!WARNING]
> The lock works inside Keyring Notes. It can't stop another editor or program from changing the files directly, and it doesn't encrypt or hide anything.

## Sort child notes

Each note chooses the order of the notes directly under it. Right-click a note in the tree, choose **Sort sub-notes**, and pick one:

- **Name**: alphabetical order. This is the default.
- **Last modified**: the most recently changed note comes first. Editing, renaming, moving and changing properties such as the icon all count as changes.
- **Last opened**: the note you opened most recently on this device comes first. Notes you never opened follow, by name.
- **Custom**: the order you set by hand.

Below them, choose **Ascending** or **Descending** to reverse the order of **Name**, **Last modified** or **Last opened**. Picking another order starts with its usual direction: A to Z for **Name**, newest first for the other two. Inside the daily folder, **Name** starts newest first, which is the folder's default. With **Last modified** and **Last opened**, folders without a note stay at the end, by name, in both directions. With **Last opened**, so do notes you never opened. **Custom** has no direction.

To sort the notes at the top of a workspace, click the display options (⋯) above the tree and choose **Sort notes**. With **All workspaces** on, a workspace row's menu has **Sort sub-notes** too.

The order applies only to the notes directly under that note. Their own child notes keep their own order. Choosing an order on a folder without a note creates the note.

The choice is saved in the note, so every device that uses the vault shows the same order. **Last opened** is the exception. Each device remembers what you opened on it, and opening a note never changes the vault.

### Set a custom order

When a note uses **Custom**, change the order of its child notes in one of these ways:

- Drag a note to the top or bottom edge of another child note. A line shows where it goes. Dropping it on the middle of a note still moves it into that note. On an expanded note, the bottom edge counts as the middle.
- Right-click a note and choose **Move up** or **Move down**.
- Select a note in the tree and press `Alt+Shift+↑` or `Alt+Shift+↓`. When the tree doesn't have focus, these keys move the current note. They don't work while the cursor is in the editor or a text field.

The first time you choose **Custom**, the order you see is kept. If you switch to another order later, the custom order is kept and returns when you choose **Custom** again.

When you move a note into another note in the app, it goes to the end of that note's custom order. Dragging a note from another parent to the edge of a row works the same way: the parent is highlighted instead of a line. A note moved by an agent or through the REST API keeps its old position key, so it can land anywhere in the new order.

The index and log notes of a wiki topic are generated, so they can't be reordered. They stay after the notes you ordered.

Usually only the moved note changes, so two devices can reorder different notes at the same time without conflicts.

### Fields the app writes

The app keeps the sort, **Use as folder** and **Lock** in these frontmatter fields. The Properties tab hides them.

- `edited`: when the note last changed through Keyring Notes, in UTC. The app writes it when it saves, renames or moves a note, and when an agent writes through MCP or the REST API. Changes made in another editor don't update it.
- `sort`: how the note sorts its child notes: `modified`, `viewed` or `custom`, or `name-desc`, `modified-asc` or `viewed-asc` for the reverse direction. Choosing **Name** ascending removes the field. Inside the daily folder, which shows newest first by default, it writes `name` instead.
- `rank`: the note's place in its parent's custom order.
- `folder`: `true` when the note is used as a folder (see [Use a note as a folder](#use-a-note-as-a-folder)). Turning it off removes the field.
- `locked`: `true` when the note is locked (see [Lock a note](#lock-a-note)). Unlocking removes the field. If you type it by hand, `yes`, `on`, `y` and `1` also lock the note.

A note without `edited` sorts by its file time. In the desktop and mobile app, that time can differ between devices until the note changes in the app.

## Pin notes

Pin the notes you open often to keep them at hand.

- Choose **Pin** in the tree's right-click menu, in the **Note menu** (⋯) at the top of a note, or in the command palette. **Unpin** in the same places removes it.
- Pinned notes appear under **Pinned** at the top of the left panel and on the home screen, above recent notes. The list is hidden when nothing is pinned.
- Click the **Pinned** heading in the left panel to collapse the list. The button next to a pinned note unpins it.
- New pins go to the end of the list.
- Each workspace has its own pins. With **All workspaces** on, you see every pin. Workspace notes themselves can't be pinned.
- A pin follows its note when you rename or move the note, or rename its workspace, on this device.
- A deleted note disappears from the list. It comes back if you undo the delete, or restore it from the trash at its original path.
- Deleting a workspace removes its pins. **Undo** on the notice brings them back.

Pins are saved on this device only and are not written to the vault, so agents never see them. Another browser or device keeps its own list. If a note is moved or renamed on another device and synced, it disappears from this device's list. Pin it again at its new path.

## Move and rename without breaking links

When you move or rename a note, links pointing to it are updated in the same commit, and a notice says how many were fixed. These are updated:

- Body wikilinks and embeds (`[[…]]`, `![[…]]`).
- `[[…]]` and path values in the frontmatter `sources` and `source`.
- Relative Markdown links and images (`[x](../a.md)`), including the moved note's own relative links.

`#heading`, `#^block` and `|alias` are kept. Links that used the full path keep the full path; links that used only the name get the shortest name that still resolves. Code blocks and inline code are left untouched. The moved note can become a shallower note with the same name and would then capture other links. Those links are rewritten to keep their original targets.

Only the link target changes. If the new name has characters that would change the text around a link, such as `]]`, `|` or `%%`, that link keeps the old name and no longer works. The notice names the notes that still have such links and stays until you close it. Markdown links percent-encode such characters, so they keep working in most cases.

When an agent moves a note, only paths the agent can see are used, and only notes it can write are updated. Links are written with full paths.

A delete removes only what was there when the app asked you to confirm. If a note or an attachment in it changes or moves before you confirm, nothing is deleted and a notice tells you. Look at the note and delete again.

## Undo a delete or move

After a delete, **Undo** on the notice brings the content back at the same path, with child notes and attachments, and history continues unbroken. Moves and renames can be undone from the notice too.

## Restore deleted notes

Deleted notes stay in history, so you can restore them after the notice is gone. Choose **Trash** in the command palette, or the **Trash** link on the home screen.

Each line is one delete, newest first. It shows the name of the note, where it was, when it was deleted and, on a server, who deleted it. A note deleted with its child notes is one line with the number of its child notes. Click a line to read the content as it was just before the delete.

**Restore** recreates the note at its original path, with its child notes, in one commit. **Open** on the notice opens it.

- If a file appeared at that path in the meantime, it is not overwritten. The restored note gets ` 2` appended, and its child notes go under the new name.
- A note you move or rename is not in the trash where you made the change, because it still exists at its new path. That is the server for the web screen and agents, and the app for the desktop and mobile app. A deleted note is not listed while another note uses its path.
- A move made somewhere else can arrive as a delete and a new file. Then the old path shows up in the trash. Restoring it only makes a copy, and nothing is lost. This happens in these cases:
  - On a server: moves and renames made in the app and synced.
  - In the app: renames received by sync or made in another program (Finder, another editor). This applies when the content changed at the same time or the note is empty.
  - On a server: renames made in another program, when more than half of the content changed at the same time.
- On a server, a note deleted in the app with its child notes shows up after sync as one line per file. Restore each line on its own.
- In the app, a deleted note is not listed if a new file with the same content appeared at the same time. An example is a copy of a template. The same time means the same sync, or the same check for changes made in another program. The content is still in the new file.
- The trash shows the current workspace, or every workspace when **All workspaces** is on. Load older deletes with **Load more**.
- On a server, attachments deleted with a note come back too, including attachments kept in S3. An attachment deleted on its own is a line of its own. The desktop and mobile app does not keep attachment content in its history. There, the line says how many attachments can't be restored, and only the notes come back. An attachment deleted on its own in the app is not listed.
- There is no permanent delete. Agents can't use the trash.

## Give a note an icon

Click the spot left of the title field (it appears on hover when there is no icon), or choose **Change icon…** in the tree menu. Pick an emoji, search, clear it or paste your own.

The picker lists Unicode emoji up to Emoji 14.0. The groups are smileys and emotion, people and body, animals and nature, food, travel and places, activities, objects, symbols and flags. Your recent emoji come first. Click a category button at the top to jump to that group.

Search matches English and Korean names and keywords. Results show without groups, and **Enter** picks the first one. Skin tone variants and newer emoji are not listed. Paste one into the search field and press **Enter** to use it.

The icon is stored as the note's frontmatter `icon: 📘`, so other editors and agents can read it and it moves with the note. A workspace's icon is its note's `icon` too. Icons show in the tree, tabs, note header, quick open, search results and widget lists.

## Add attachments

Paste or drop images and files into the editor. They are uploaded to the current workspace's attachment folder (`_attachments` by default, `_첨부` when the vault language is Korean), and a link is inserted: `![[image]]` for images, `[[file]]` for other files, or a path when the link format is **Full path**. Pasted images are named `Pasted image <date-time>.png`. If a name is taken, ` 2`, ` 3` and so on is appended.

The Files panel on the rail also has a drop area for adding files.

## Replace or delete attachments

Right-click an attachment in a note's "N files" row in the tree, or in the Files panel on the rail. The Files panel menu has **Open**, **Replace contents…** and **Delete**. For an image, [the image menu](edit-notes.md#enlarge-copy-or-download-an-image) replaces **Open**. Rename and move an attachment from the tree.

- **Replace contents…** swaps in a new file at the same path, so every link and embed keeps working. Pick a file of the same type: a different extension is refused. On a server, the old content stays in history. **Undo** on the notice puts the old content back. Open previews, Live Preview images and PDF viewers in this window show the new content.
- **Delete** first lists the notes that link to the attachment (wikilinks, Markdown links and embeds), because those links break. On a server, the deleted attachment goes to the trash. So do attachments kept in S3, while S3 is on. There an image shows as a preview, and **Restore** brings it back byte for byte.
- If another window or device changed the attachment after you chose the action, nothing is changed and you are asked to try again.
- In the desktop and mobile app, both work too, but the app does not keep attachment content in its history. Only **Undo** on the notice brings back the old content. If the app syncs with a server, the change reaches the server at the next sync. The server keeps the old content in its history and trash.

## Export notes as a ZIP file

Choose **Export as ZIP** in the tree's right-click menu, in the **Note menu** (⋯) at the top of a note, or in the command palette. You get the note, its child notes and their attachments. To export a whole workspace, use the menu of the workspace in the tree.

- Files keep their paths in the vault, so the ZIP file starts at the workspace folder.
- Attachments elsewhere in the vault, such as the workspace's attachment folder, are included when one of these notes links to or embeds them. This includes attachments named only in a code example. Linked notes outside the exported note are not included.
- Notes are saved first, and changes you made offline are sent to the server. If a note can't be saved or sent, nothing is exported and a notice names the note.
- On a server, exporting needs a connection. The desktop app asks where to save the file.

## Clean up unused attachments

1. Open **Structure check** (the broom) on the rail and pick a scope.
2. Under **Unused attachments**, select **Find**. The whole vault is read each time, so it only runs when you ask.
3. Check the list, which starts with the largest files. Click an image to preview it, or another file to open it.
4. Clear the files you want to keep, then select **Delete**.

On a server, deleted files go to the trash.

A file counts as used when its name appears anywhere in a note, in a text file such as a drawing or a web page, in a deleted note that is still in the trash, or in a change waiting for review. Code blocks and comments count too. If a link gives only a file name, every file with that name counts as used. The scope only limits what is listed: a note in another workspace still keeps a file in use.

- A file that only an older version of a note used is listed.
- Files added or changed in the last 24 hours are left out, because unsaved text on another device may use them. So are wiki sources under `raw/`.
- Files under a [locked note](#lock-a-note) are left out, because they can't be deleted. Unlock the note to list them.
- In the desktop and mobile app, a file copied into the vault folder while the app was closed is judged by its own modified time. An old file copied in that way can be listed right away. It is not selected at first.
- Unsaved text in another window or on another device is not seen. Save it first.
- **Can't be restored** marks a file whose content is not in history. These are not selected at first. In the desktop and mobile app this is every attachment, because the app does not keep attachment content in its history.
- Files are checked again just before they are deleted. Any that are now in use, locked or changed are kept, and a notice says how many.
- If a file can't be read, nothing is listed, because what it uses is unknown. The file's name and the reason are shown. Make the file readable or move it out of the vault, then select **Find** again.

Agents can't clean up attachments.

## Next steps

- [Edit notes](edit-notes.md)
- [Arrange tabs and panes](arrange-tabs-and-panes.md)
- [Use daily notes](use-daily-notes.md)

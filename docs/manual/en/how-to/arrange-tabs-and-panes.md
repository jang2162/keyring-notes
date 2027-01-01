# Arrange tabs and panes

This guide explains the screen layout, tabs, split panes and opening a note in its own window.

It is for everyone who works with several notes at once.

## The screen

- **Top row**: the app name and the left panel button (`Ctrl/Cmd+Shift+E`) on the left, then the tabs. In the macOS app the window buttons sit at the start of this row, and you drag the row's empty space to move the window.
- **Rail** on the left: Home, Notes, Search, Tags, Files, Today's note, Graph, Import, Review and Structure check. At the bottom are Sync (app), Shortcuts, Settings and Log out (server). Settings → **General** can show names next to the icons.
- **Left panel** next to the rail. At the top of the left panel are the workspace switcher and the tree buttons.
- **Tabs and the note** in the middle, and the **right panel** with Outline, Links, Properties and History.
- **Status bar** at the bottom: save state, offline, changes waiting to be sent, waiting reviews and character count.

Icon-only buttons show their name and shortcut on hover, or the reason when they are unavailable. Drag a panel's edge to resize it (double-click for the default width), or collapse it. Collapsing the left panel keeps the rail, and the workspace switcher moves to the start of the path above the note. On narrow screens both panels become drawers, and a bottom bar takes over from the tabs, the rail and the status bar (see [Narrow screens](#narrow-screens)). If docking both panels would leave the middle narrower than 440px, the right panel floats over the note instead. It closes when you click outside it.

## Narrow screens

Narrow screens are 800px wide or less, such as a phone. There a bar at the bottom replaces the row of tabs, the rail and the status bar. The note's header (path and **⋯**) is at the top. A long path scrolls sideways, and its left edge fades while the start is hidden. The bar has five buttons:

- **Notes** and **Search** open the left drawer in that view. Press the same button again to close the drawer.
- **New note** creates a note next to the note you are reading. Press and hold it to open today's note. When daily notes are off in the workspace, holding it creates a new note, just like a short press.
- **Tabs** shows how many tabs are open and opens the list of open tabs. It is unavailable while no note is open, and its count then has a dashed outline.
- **More** opens a sheet at the bottom of the screen with the rest of the rail: Home, Today's note, Tags, Files, Graph view, Import, Review, Structure check, Sync (app), Settings and Log out (server).

What the status bar would warn you about appears on **More**. A number counts changes waiting to be sent and waiting reviews. A dot means one of these: you are offline, a save failed or conflicts, sync failed, or a desktop app update is available. With autosave off, it also means a note has unsaved changes. The top of the **More** list says what it is. Some lines act when you press them, for example **Send 1 now** or **Unsaved**, which saves the note. The bar hides while the on-screen keyboard is open.

The path above the note stays on one line. When it is too long, swipe it sideways to see the parent notes. It starts scrolled to the current note.

## Touch screens

On a touch screen, such as a phone or a tablet, a few things work differently. With a mouse, nothing changes, whatever the window width.

- In the tree, tap a note that has sub-notes to expand or collapse it. To open that note, tap the arrow button at the right end of its row. A note without sub-notes opens when you tap it. A note used as a folder works the same way.
- Opening a note doesn't bring up the on-screen keyboard. Tap the text to start typing. A note you create with **New note** puts the cursor in its title.
- The back button closes what is open on top, one thing at a time. That covers dialogs, menus, sheets and windows such as **More**, **Tabs** and the graph, and the drawers. In a dialog, back works like **Cancel**.
- Back doesn't move between notes. When nothing is open on top, back works as usual in your browser or app. In Settings, back closes Settings and asks first if something would be lost.

## Open notes quickly

- `Ctrl/Cmd+O` opens a note by name. Partial matches work. The note you opened last on this device comes first, and notes you never opened follow by name. Notes that are open in a tab have a light background and a bar on the left, here and on the home screen. Korean names can be found by [initial consonants](find-notes.md#find-korean-names-by-initial-consonants). `Ctrl+Enter` opens the result in a new tab.
- `Ctrl/Cmd+P` opens the command palette, with every command and its shortcut.
- **Home** on the rail shows the home screen and keeps your tabs. It lists the agent proposals waiting for your review, pinned notes, the notes you opened last on this device, and the notes changed last, by you or by an agent. Click a proposal to see its changes.
- On a phone, **Tabs** also lists the notes you opened last.

## Tabs

- Opening a note that is already in a tab jumps to that tab. A plain open replaces the current tab. `Ctrl/Cmd+click` or a middle click opens a new tab.
- On wide screens the tab bar is always visible. The list of open tabs is remembered on this device.
- On narrow screens (800px or less) the **Tabs** button in the bottom bar replaces the row of tabs. It shows how many tabs are open and opens the list of open tabs, where you can switch, close tabs or create a note.

## Split panes

Split the middle area left/right or top/bottom, and split the new panes again as often as you like. Each pane has its own tabs, title, editor and view mode (Edit, Side by side, Preview).

- `Ctrl/Cmd+\` splits to the right and `Ctrl/Cmd+Shift+\` splits down. The current note opens in the new pane too.
- Drag a tab to the top, bottom, left or right edge of a pane to split there. Drag it onto the middle of a pane (or its tab bar) to move it into that pane. A split that would make a pane narrower than 280px or lower than 240px is not offered.
- `Ctrl/Cmd+click` on a link opens it in another pane.
- Drag the border between panes to resize them. Double-click it for equal halves.
- Closing a pane's last tab removes the pane. **Merge all panes** in the command palette joins them back.
- The layout and sizes are remembered per workspace on this device.

The same note open in several panes has one draft. What you type in one pane shows in the others right away, and the note is saved once.

On narrow screens (800px or less) only the focused pane shows, and the layout comes back when the window is wider. **Side by side** is not offered there.

Keyboard shortcuts for moving between panes are in [Reference](../reference.md#keyboard-shortcuts).

## Focus mode

Focus mode hides the panels, the tabs, the note's header, the status bar and the bottom bar, so that only the note is left.

1. Press `Ctrl/Cmd+.`, or choose **Focus mode** in the command palette or the note's **⋯** menu.
2. To leave, press the same shortcut or Esc, or click the button at the top right. On a touch screen the back button works too.

- Esc first closes what is open on top, such as a dialog, the find bar or a suggestion list. With text selected in the editor, the first Esc clears the selection.
- Save problems, conflicts, offline state and sync failures still show at the top.
- If another open note has a conflict or could not be saved, its name shows at the top too. Click it to go to that note.
- Split panes stay split. Opening a side panel with a shortcut leaves focus mode and shows that panel.
- Focus mode is not remembered. It is off when you open the app again.

Combine it with [typewriter mode and paragraph focus](customize-settings.md#typewriter-mode-and-paragraph-focus).

## Open a note in its own window

Choose **Open in new window** in a tab's right-click menu to edit that note alone in a new window. It is a browser window on the web and an app window in the desktop app. In the desktop app you can also drag a tab outside the window.

If two windows save the same note in local mode, changes to different parts are merged and changes to the same part show a conflict.

## Next steps

- [Find notes](find-notes.md)
- [Customize settings](customize-settings.md)

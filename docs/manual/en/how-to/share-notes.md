# Share notes with a link

This guide shows how to let people without an account read a note, and how to stop.

You can share from a browser signed in to the server, or from the desktop app that syncs with it. A vault that isn't connected to a server can't share notes.

## Share a note

1. Open the note and choose **Share** in its `…` menu.
2. Choose the options:

   | Option | What it does |
   | --- | --- |
   | **Pin to current version** | On: readers keep seeing the content from this moment, even if you edit or delete the note. Off: edits show right away, including autosave |
   | **Include sub-notes** | Pick the sub-notes to share along with the note |
   | **Who can view** | Anyone with the link, or anyone with the password |
   | **Share for** | Until you stop, or 1, 7, or 30 days |

3. Check **What is shared**. It lists every note and attachment that readers will see, and what is left out.
4. Click **Start sharing** and copy the address.

If you set a password, copy it before you close the window. The server keeps only a hash and can't show it again.

The address works for people who can reach your server. If the server is on a private network, only people on that network can open the link.

## What readers see

Readers get a plain reading page in light or dark mode, with a list of the shared notes, math, diagrams, code, and images.

These are never shared:

- properties, `%%comments%%`, HTML comments, authors, backlinks, and history
- links to notes you didn't share. Only the text you wrote as the link's alias is shown. Without an alias, readers see "Note not shared"
- embeds of notes you didn't share, and widgets
- external images, which become links so that opening the page doesn't contact other sites

Photos can contain the location where they were taken. The window warns you when it finds one, but it can't recognize every format.

> [!WARNING]
> Anyone who can open the page can save it or pass the link on. Stopping doesn't take back what someone already saved. The address also appears in the access log of a reverse proxy. Use a password for content that matters.

## While a note is shared

- **New sub-notes aren't shared.** This includes notes you move there. The window tells you how many there are, so you can add them.
- **Agent changes wait for your approval.** This applies to shared notes that aren't pinned and to attachments they show. See [Review agent changes](review-agent-changes.md).
- **Renaming or moving a note keeps the address**, in the browser and in the app. A sub-note that you move out from under the shared note is no longer shared. Renaming the file outside Keyring Notes, or in an app older than 0.18.0-preview.3, stops sharing.
- **The desktop app can't tell when a file is swapped outside Keyring Notes.** If you put a different file at the path of a shared note, the app treats it as an edit, and the link shows the new file. If you move the note in the app and then put an identical copy back at the old path before the app syncs, the link can stay with the copy. Stop sharing first, or make the change in the app.
- **Any device that syncs can change a note that isn't pinned.** A program on that computer that can read the app's files can do the same. Pin the note if its content must not change.
- **Deleting a note stops sharing.** Restoring it doesn't reopen the link. Pinned content stays until you stop.
- **Restoring a backup pauses sharing.** Check the content, open **Share**, and choose **Share again**. The address stays the same. Pinned content isn't affected.

If pinned content differs from the current note, the window says so. **Pin current version** updates it at the same address.

## Change or stop sharing

Click **Shared** at the top of the note to change the options. To see everything you share, open Settings → **Shared notes**.

**Stop sharing** closes the link right away. Sharing the note again creates a new address, and the old one never opens again.

## Password limits

A shared note accepts 10 wrong passwords in 15 minutes. After that, everyone has to wait, including people who know the password, because the server can't tell them apart. Anyone who has the link can cause this. People who already entered the password keep access for 12 hours from when they entered it. If you change the password, everyone has to enter the new one.

These limits are separate from the ones for signing in to the app.

## Share from the desktop app

Choose **Share** in the note's menu. The app syncs first, so readers see what you see. If sync fails or your changes conflict with the server, the app says so and doesn't share.

When you start sharing or change a share, the app asks you to confirm in your browser:

1. Your default browser opens your server. Sign in if asked.
2. Check that the browser and the app show the same number, then click **Allow**.
3. The app continues with the options you chose.

If you didn't request it, or the numbers differ, click **Deny**. The app doesn't ask again until you quit it, for up to 12 hours. A request ends after 10 minutes. Stopping doesn't need confirmation.

If another request from the same device is already waiting, deny it in the browser first. This can happen when the app quits while it is waiting.

The menu says **Share in browser** when the server is older than 0.18.0-preview.3. It opens the window on your server in your default browser.

## Turn sharing off for the whole server

Set [`KEYRING_SHARING=0`](../configuration.md) and restart. Every link closes and the menu disappears.

## Next steps

- [Review agent changes](review-agent-changes.md)
- [Back up and restore](back-up-and-restore.md#shared-notes)
- [Deploy with Docker](deploy-with-docker.md#let-shared-links-through-the-proxy)

# Share notes with a link

This guide shows how to let people without an account read a note, and how to stop.

It is for people who sign in to the server in a browser. A vault that isn't connected to a server can't share notes.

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
- **Renaming or moving a note in the browser keeps the address.** A sub-note that you move out from under the shared note is no longer shared.
- **Renaming or moving a note in a synced app stops sharing**, because sync sends it as a delete and a new note. Rename shared notes in the browser instead.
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

Choose **Share in browser** in the note's menu. The app syncs, then opens the window on your server in your default browser. Sign in there if asked.

## Turn sharing off for the whole server

Set [`KEYRING_SHARING=0`](../configuration.md) and restart. Every link closes and the menu disappears.

## Next steps

- [Review agent changes](review-agent-changes.md)
- [Back up and restore](back-up-and-restore.md#shared-notes)
- [Deploy with Docker](deploy-with-docker.md#let-shared-links-through-the-proxy)

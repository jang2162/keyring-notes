# Review agent changes

This guide makes agent writes in chosen folders wait for your approval before they reach the vault.

It is for people who want to check what an agent changes before it lands.

## Choose the folders to review

Click **Review** on the rail (✔) and list folders under **Review targets**. Use `/` for the whole vault. A review target covers the folder and the note of the same name: `Work/Wiki` covers `Work/Wiki/…` and `Work/Wiki.md`. An agent write to a path that differs from a review target only in letter case is queued too.

From then on, changes that **agents** write under those folders are not applied right away. They queue up as proposals. Writes by people always apply immediately.

Notes that you [share with a link](share-notes.md) are review targets while they are shared, unless they are pinned. So are the attachments they show.

## Approve or reject a proposal

1. Open **Review**. Proposals are listed by note, and the changes of the one you pick are shown next to the list. You can also open a proposal from the note it changes: a notice above the note has **Review**.
2. Read the changes. If the two versions differ too much to compare line by line, the whole old text is shown as removed and the whole new text as added.
3. Click **Approve** to commit the change under the agent's name, with you as approver in the commit body. Or reject it, with a reason if you like. You can't approve a proposal after you reject it. If you locked the note after the proposal, unlock it before you approve.

After you approve or reject, the next proposal is shown. **Approve** works after one second, so that a second click meant for the previous proposal does not approve one you have not read.

You can approve only what you see. **Approve** is not available while the changes are loading, when they could not be read, or when the proposal can't be applied now. If the note or the proposal changed while you were reading, approval is refused and the new changes are shown. For an attachment without a preview, the app shows its name and size and asks once more.

Permission and conflict checks run when the agent submits. If the note changed in the meantime, the proposal is marked as changed since, and approval is rejected as a conflict. A note whose `edited` time is all that changed, such as one moved away and back, doesn't count as changed.

Approval checks permissions again, with the agent's current permission. This applies to every agent, including the ones you created. So after you narrow an agent's rules, approving its older proposals can be rejected. If the agent no longer exists, approval is rejected with "The agent that made the proposal no longer exists". This also happens when the agent was an issued token deleted with its issuer. You can still reject such a proposal.

The status bar shows how many reviews are waiting. On narrow screens the number appears on **More** in the bottom bar.

## What the agent sees

- The write returns `pending`, and the vault stays unchanged until approval.
- The agent reads the results, including rejection reasons, with MCP `my_proposals`.
- When an agent moves a note and that touches a review-target path, the link updates are part of the proposal preview.

## Next steps

- [Connect agents](connect-agents.md)
- [Automate with webhooks](automate-with-webhooks.md): get a `proposal.created` event for each new proposal.

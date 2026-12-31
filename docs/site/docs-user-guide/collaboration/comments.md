---
id: comments
title: Comments
description: Add, reply to, resolve and delete comments on passages of a document.
sidebar_position: 2
---

# Comments

Comments attach a note to a passage of text without changing the text itself. Use them to leave feedback for a co-author, flag something to fix later, or ask a question about a scene.

## Adding a Comment

1. Select the text you want to comment on.
2. Press `Ctrl + Alt + M` (`Cmd + Option + M` on macOS), or click the **Comment** button in the menu that appears next to the selection.
3. Type your comment and click **Comment**.

The passage is highlighted. Click the highlight at any time to open the comment.

If the server can't be reached, the window stays open with what you wrote and says so. Click **Comment** again once you're back online. A reply, or a thread that you resolve or delete, needs the server too: a message tells you when it didn't work.

## The Comment Popover

Clicking a highlight opens a popover showing the thread: who started it, when, and every reply. From the popover you can:

- **Reply** — type in the reply box and press the send button.
- **Resolve** — mark the discussion as finished. The highlight fades but stays in place, so the context is not lost.
- **Unresolve** — reopen a resolved thread.
- **Delete a message** — press the bin icon on a message, then press it again to confirm. Deleting the only message removes the whole thread.
- **Delete thread** — remove the thread and its highlight.
- **Close** — dismiss the popover. The comment is not changed.

## The Comments Panel

Click the **Comments** button in the editor toolbar to open a panel beside the document. It lists every thread in the document, lined up with the passage it belongs to. The panel and the text scroll together: move one of them, with the wheel or a finger, and the other follows.

- Click a thread to expand it, read the replies and add your own.
- Resolved threads are marked with a tick.
- An expanded thread has **Resolve** (or **Unresolve**) and **Delete thread** buttons, and you can delete single messages as in the popover.
- Hovering over a thread highlights its passage in the document.

## Who Can Do What

On a server project:

| Action              | Who                                             |
| ------------------- | ----------------------------------------------- |
| Read comments       | Anyone with access to the project               |
| Add, reply, resolve | The owner and collaborators with write access   |
| Delete a message    | The person who wrote it, or the project owner   |
| Delete a thread     | The person who started it, or the project owner |

If the project has a [public link](./sharing#public-project-link), its readers see comments only when the owner has turned on **Show comments**, and can never add any. While it is off, readers don't receive who wrote a comment or what it says. One exception: comments made in a Browser profile keep their text in the document itself, so if you moved the project to a server later, delete the sensitive ones before you share it.

The [activity feed](./activity-and-stats#project-activity-tab) keeps a short preview of a comment even after you delete it, and shows it to readers when both **Show comments** and **Show activity** are on.

A connected AI tool can also read, reply to and resolve comments. See [MCP clients](../ai-mcp/mcp-clients).

Comments are stored on the server and appear for every collaborator. New threads and replies show up in the project's [activity feed](./activity-and-stats#project-activity-tab).

In **Browser** and **Cloud Sync** modes, which have no Inkweld server, comments are stored inside the document itself. Text that you copy into another program doesn't take them along.

Comments are never included in published output (EPUB, PDF, HTML or Markdown).

:::note
Deleting your account also deletes every comment you wrote, including comments on other people's projects.
:::

## Comments and Editing

The highlight is tied to the text, not to a position: it moves as you write above it and stretches or shrinks as you edit inside it. If you delete the whole passage, the highlight goes with it. With a server, the conversation stays in the comment panel, marked **The commented text was removed**. In Browser and Cloud Sync modes the conversation is part of the text, so it's gone once you close the panel. Undo (`Ctrl/Cmd + Z`) brings the passage and its highlight back.

---
id: ai-review
title: AI Review
description: Get AI grammar, spelling and style suggestions for a document and accept or reject them one by one.
sidebar_position: 5
---

# AI Review

**Auto-Review** asks an AI model to read your document and suggest fixes for grammar, spelling and style. Each suggestion is highlighted in your text, and you decide whether to apply it. Nothing changes until you click **Accept**.

## When It Is Available

Auto-Review is optional. The **Auto-Review** button appears at the right-hand end of the editor toolbar only when both of these are true:

- You have chosen **Allow AI** in **Settings → General**. The default is **No AI**, which hides every AI feature. See [No AI or Allow AI](../ai-mcp/ai-preference)
- Your server administrator has turned AI on

If you have allowed AI and still do not see the button, ask your administrator. For them to enable it:

- The **AI Kill Switch** must be off
- **AI Text Generation** must be enabled
- A text provider must be configured with an API key on the AI Providers page, where its switch **Use for text** must be on

Auto-Review is not available without a server, so it does not appear with a Browser or Cloud Sync profile.

:::caution[Your text is sent to an AI provider]
When you run a review, the text of the document is sent to the AI provider your administrator has configured (for example OpenAI, OpenRouter, Anthropic or a compatible service). Do not run a review on writing you are not comfortable sharing with that provider. Ask your administrator which provider is used and how it handles data.
:::

## Running a Review

1. Open the document you want checked
2. Click the **Auto-Review** button (the spell-check icon) at the right-hand end of the toolbar. The Auto-Review panel opens on the right
3. Click **Start Review**
4. Wait while the panel shows **Reviewing document…**

You need write access to the project to run a review. With read-only access the panel shows "You need write access to run a review."

The review reads the copy of the document held on the server, so let your latest edits finish syncing first (the sync dot in the status bar should show **Document synced**).

You can go on writing while a review is running. A suggestion for words that you change meanwhile is left out.

If the review finds nothing, the panel says **No suggestions**, with a **Run Again** button.

Blocks of preformatted text are not reviewed. Text copied from a `.txt` page in the browser can become such a block.

If the review can't be run, Inkweld says so, and suggestions that are still open stay as they are. The AI provider may be busy, or something is wrong on its side: the credit is used up, or it no longer offers the chosen model. Try again later, and tell your administrator if it keeps failing.

## Working Through Suggestions

Suggested problems are underlined in the document and listed in the panel beside the text they refer to. Each one has a category such as grammar or spelling.

Click a suggestion in the panel to open it. You will see an explanation and, usually, the original wording next to the proposed replacement. You can also click the highlighted text in the document, which opens a small box with the same explanation and wording, and **Accept** and **Reject** buttons.

Some suggestions are only a remark, for example that a sentence tells instead of showing. They propose no other wording, so there is no **Accept**: change the text yourself, or click **Reject**.

| Button     | What it does                                                                        |
| ---------- | ----------------------------------------------------------------------------------- |
| **Accept** | Replaces the highlighted words with the suggestion                                  |
| **Reject** | Leaves your text as it is and tells Auto-Review not to suggest the same thing again |
| **Undo**   | Appears once a suggestion is resolved. Puts the original text and suggestion back   |

Suggestions you resolve in the panel stay there, labelled **Accepted** or **Rejected**, so you can see what you have done. After **Accept** or **Reject** in the small box, **Undo** is offered for a few seconds at the bottom of the window.

You can go on writing while suggestions are open. What you type before or after the highlighted words is not part of the suggestion. If you change the highlighted words themselves, **Accept** leaves them alone and says so: edit them yourself, or review again.

Suggestions that an older version of Inkweld has left open don't know which words they were for, so **Accept** replaces whatever is highlighted now. After an update, run a new review before you accept any.

:::note
Use this **Undo** to take back an Accept; the editor's own undo does not cover it. If that text has changed since, or its place can't be told apart from other text that reads the same, Inkweld says it can't be undone: edit the text yourself or restore a [snapshot](./snapshots). To let rejected suggestions appear again in later reviews, use [Reset](#rejected-suggestions-are-remembered).
:::

## Panel Buttons

At the top of the panel, once a review has run:

- **Re-review**: Runs a fresh review. Its suggestions take the place of the current ones
- **Dismiss review**: Removes all the review highlights and returns the panel to its starting state
- **Close**: Hides the panel. Highlights and suggestions stay in the document until you dismiss them

## Rejected Suggestions Are Remembered

When you reject a suggestion, Inkweld remembers it for that document and tells the AI not to repeat it on later reviews. Before you start a review the panel shows how many rejected suggestions are **on record**. Click **Reset** to forget them all and let those suggestions appear again.

## Tips

- Treat suggestions as a second pair of eyes, not a rule book. Fiction often breaks grammar deliberately, in dialogue especially. Reject freely
- Take a [snapshot](./snapshots) before accepting many suggestions in a row, so you can go back
- Reviews can be slow on long documents. Review a chapter at a time
- You can run up to 60 reviews an hour

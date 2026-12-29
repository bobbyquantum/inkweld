---
id: keyboard-shortcuts
title: Keyboard Shortcuts
description: Reference for Inkweld's keyboard shortcuts, in the editor and across the app.
sidebar_position: 2
---

# Keyboard Shortcuts

Inkweld uses a ProseMirror-based editor with a focused set of keyboard shortcuts for common formatting tasks, plus a few shortcuts that work anywhere in the app.

:::tip[Shortcut sheet]
Press `Ctrl/Cmd + /` (works anywhere, even while typing) or `?` (only when you aren't typing in a text field or the editor, and no dialog or tour card is open) to open the keyboard shortcut sheet. It lists the app-wide shortcuts and the editor's formatting, block, insert and undo/redo shortcuts with the keys for your platform, grouped by area, and you can filter it. The list editing, table, conversation and element reference keys below are only on this page. The sheet is also in the account menu under **Keyboard shortcuts**, and in the command palette.
:::

On a keyboard for another alphabet, such as Cyrillic, Greek or Hebrew, press the key that has the Latin letter on an English keyboard.

## Text Formatting

| Action           | Windows/Linux               | macOS                     |
| ---------------- | --------------------------- | ------------------------- |
| Bold             | `Ctrl + B`                  | `Cmd + B`                 |
| Italic           | `Ctrl + I`                  | `Cmd + I`                 |
| Underline        | `Ctrl + U`                  | `Cmd + U`                 |
| Strikethrough    | `Ctrl + Shift + X`          | `Cmd + Shift + X`         |
| Code (inline)    | `Ctrl + E` or ``Ctrl + ` `` | `Cmd + E` or ``Cmd + ` `` |
| Insert link      | `Ctrl + K`                  | `Cmd + K`                 |
| Open a link      | `Ctrl + click`              | `Cmd + click`             |
| Insert image     | `Ctrl + Shift + I`          | `Cmd + Shift + I`         |
| Clear formatting | `Ctrl + \`                  | `Cmd + \`                 |

## Block Formatting

| Action           | Windows/Linux      | macOS             |
| ---------------- | ------------------ | ----------------- |
| Normal paragraph | `Ctrl + 0`         | `Cmd + 0`         |
| Heading 1        | `Ctrl + 1`         | `Cmd + 1`         |
| Heading 2        | `Ctrl + 2`         | `Cmd + 2`         |
| Heading 3        | `Ctrl + 3`         | `Cmd + 3`         |
| Heading 4        | `Ctrl + 4`         | `Cmd + 4`         |
| Heading 5        | `Ctrl + 5`         | `Cmd + 5`         |
| Heading 6        | `Ctrl + 6`         | `Cmd + 6`         |
| Bullet list      | `Ctrl + Shift + 7` | `Cmd + Shift + 7` |
| Numbered list    | `Ctrl + Shift + 8` | `Cmd + Shift + 8` |
| Blockquote       | `Ctrl + Shift + 9` | `Cmd + Shift + 9` |
| Horizontal rule  | `Ctrl + Shift + H` | `Cmd + Shift + H` |

## History

| Action | Windows/Linux | macOS             |
| ------ | ------------- | ----------------- |
| Undo   | `Ctrl + Z`    | `Cmd + Z`         |
| Redo   | `Ctrl + Y`    | `Cmd + Shift + Z` |

## List Editing

When inside a list item:

| Action                   | Windows/Linux       | macOS              |
| ------------------------ | ------------------- | ------------------ |
| Split list item          | `Enter`             | `Enter`            |
| Indent list item         | `Tab` or `Ctrl + ]` | `Tab` or `Cmd + ]` |
| Outdent list item        | `Ctrl + [`          | `Cmd + [`          |
| Line break (no new item) | `Shift + Enter`     | `Shift + Enter`    |

## Table Editing

When the cursor is inside a table cell:

| Action        | Windows/Linux | macOS         |
| ------------- | ------------- | ------------- |
| Next cell     | `Tab`         | `Tab`         |
| Previous cell | `Shift + Tab` | `Shift + Tab` |

`Tab` in the last cell does not add a row — use _Insert row below_ from the
toolbar's table menu.

## Conversations

In a document [written as a conversation](./editor#conversations):

| Action                                                  | Windows/Linux              | macOS                        |
| ------------------------------------------------------- | -------------------------- | ---------------------------- |
| Start the next speaker's line (at the end of a line)    | `Enter`                    | `Enter`                      |
| Turn an empty line into a description                   | `Enter`                    | `Enter`                      |
| Change who is talking                                   | `Tab` or `Shift + Tab`     | `Tab` or `Shift + Tab`       |
| Turn a description into a spoken line (needs a speaker) | `Tab`                      | `Tab`                        |
| Turn a line into a description (at its start)           | `Backspace`                | `Backspace`                  |
| Move the line up or down                                | `Alt + ↑` or `Alt + ↓`     | `Option + ↑` or `Option + ↓` |
| Give a line to someone                                  | Type `Name: ` at its start | Type `Name: ` at its start   |

`Tab` and `Shift + Tab` on a line go through the speakers already in the conversation, so they do nothing until there are two. `Tab` on a description works once the conversation has a speaker; until then, start the line with `Name: `. Typing a name works for one to four words that each start with a capital letter, a digit or `#` (or a letter from a script without capitals). For any other name, such as `mara`, use the speaker picker. `Backspace` at the start of a line moves into its note if it has one, and deletes the line if it is empty.

## Comments

| Action                       | Windows/Linux    | macOS              |
| ---------------------------- | ---------------- | ------------------ |
| Comment on the selected text | `Ctrl + Alt + M` | `Cmd + Option + M` |

See [Comments](../collaboration/comments).

## Navigation and commands

| Action                  | Windows/Linux                    | macOS                          |
| ----------------------- | -------------------------------- | ------------------------------ |
| Command palette         | `Ctrl + Shift + P` or `Ctrl + K` | `Cmd + Shift + P` or `Cmd + K` |
| Quick Open (files)      | `Ctrl + P`                       | `Cmd + P`                      |
| Project-wide search     | `Ctrl + Shift + F`               | `Cmd + Shift + F`              |
| Find in document        | `Ctrl + F`                       | `Cmd + F`                      |
| Keyboard shortcut sheet | `?` or `Ctrl + /`                | `?` or `Cmd + /`               |

`Ctrl/Cmd + K` opens the command palette everywhere except in the editor, where it inserts a link. `Ctrl/Cmd + Shift + P` opens the palette from anywhere, the editor included. `?` opens the shortcut sheet only when you aren't typing and no dialog or tour card is open; `Ctrl/Cmd + /` works anywhere. See [Quick Open and the command palette](../organizing/quick-open).

## Element References

| Action   | Description                       |
| -------- | --------------------------------- |
| Type `@` | Opens the element reference popup |
| `↑` `↓`  | Navigate popup options            |
| `Enter`  | Select element                    |
| `Escape` | Cancel popup                      |

## Browser-Provided Shortcuts

Standard browser/OS shortcuts work as expected:

| Action     | Windows/Linux | macOS     |
| ---------- | ------------- | --------- |
| Cut        | `Ctrl + X`    | `Cmd + X` |
| Copy       | `Ctrl + C`    | `Cmd + C` |
| Paste      | `Ctrl + V`    | `Cmd + V` |
| Select all | `Ctrl + A`    | `Cmd + A` |

## Actions Without Shortcuts

These actions have no keyboard shortcut of their own. Zen mode, snapshots and creating new elements can also be run from the [command palette](../organizing/quick-open#command-palette):

- Text alignment (left, center, right, justify)
- Tags and snapshots (in the status bar)
- Zen mode (in the status bar)
- Auto-Review (when your server has AI enabled and you have chosen **Allow AI**)

---
id: quick-open
title: Quick Open and Command Palette
description: Jump to any file with Quick Open, and run any command from the command palette.
sidebar_position: 7
---

import ThemedImage from '@site/src/components/ThemedImage';

# Quick Open and Command Palette

Quick Open lets you jump to any document in your project instantly using a keyboard shortcut and fuzzy search. The same dialog is also the command palette: type `>` to run a command instead.

## Opening Quick Open

Press the keyboard shortcut to open the Quick Open dialog:

| Platform | Shortcut   |
| -------- | ---------- |
| macOS    | `⌘ + P`    |
| Windows  | `Ctrl + P` |
| Linux    | `Ctrl + P` |

<ThemedImage
  src="/img/features/quick-open-dialog"
  alt="Quick Open dialog showing search results"
/>

## Searching for Files

Start typing to search across all documents and worldbuilding elements in your project:

- **Fuzzy matching** — Type partial names like "chap" to find "Chapter One"
- **Case insensitive** — "INTRO" matches "Introduction"
- **Match highlighting** — Matching characters are highlighted in results

Folders are not listed; open them from the project tree.

<ThemedImage
  src="/img/features/quick-open-search"
  alt="Quick Open with search query filtering results"
/>

## Recent Files

When you open Quick Open without typing anything, it shows your recently opened files first. This makes it easy to jump back to documents you were just working on.

## Keyboard Navigation

Navigate the results without touching your mouse:

| Key      | Action                                               |
| -------- | ---------------------------------------------------- |
| `↑` `↓`  | Move selection up/down                               |
| `Enter`  | Open the selected file (or run the selected command) |
| `Escape` | Close Quick Open                                     |

## Command Palette

The command palette runs Inkweld's commands from the keyboard: create a scene, folder or worldbuilding element, toggle zen mode, take a snapshot, open the media library, publishing, activity or project settings, switch theme, open your settings, show the keyboard shortcuts, start the guided tour and more.

| Platform      | Shortcut                         |
| ------------- | -------------------------------- |
| macOS         | `⌘ + ⇧ + P` or `⌘ + K`           |
| Windows/Linux | `Ctrl + Shift + P` or `Ctrl + K` |

You can also type `>` at the start of the Quick Open search; delete it to go back to searching files. Outside a project the palette only shows commands.

- **Fuzzy matching** on command names and related words: "fullscreen" finds _Toggle zen mode_, "dark" finds _Theme: dark_.
- **Recently used commands first** when you haven't typed anything yet.
- Each command shows its **category** and, if it has one, its **keyboard shortcut**.
- Commands that don't apply right now (for example _Take snapshot_ with no document open, or _New scene_ in a project you can only read) are **greyed out**; commands that don't exist on the current page are not listed.

`Ctrl/Cmd + K` inside the editor still inserts a link; use `Ctrl/Cmd + Shift + P` there, or click outside the text first.

## Keyboard Shortcut Sheet

Press `Ctrl/Cmd + /` (works anywhere) or `?` (only when you aren't typing in a text field or the editor, and no dialog or tour card is open) to see the keyboard shortcuts, grouped and shown with the keys for your platform. The sheet is also in the account menu (**Keyboard shortcuts**) and in the command palette. See [Keyboard Shortcuts](../writing/keyboard-shortcuts).

## Tips

- **Quick switching** — Use Quick Open to rapidly switch between documents while writing
- **Clear search** — Click the × button or select all and delete to reset the search
- **Recent files first** — Your most recently opened files appear at the top when no search query is entered

:::tip[Pro Tip]
Quick Open is the fastest way to navigate large projects. Build muscle memory with `⌘/Ctrl + P` and you'll rarely need to scroll through the project tree.
:::

---

**Related:** [Project Search](./project-search) — search inside documents across your whole project with `Ctrl/Cmd + Shift + F`.

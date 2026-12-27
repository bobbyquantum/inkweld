---
id: project-search
title: Project Search
description: Search for text across all documents in your project at once.
sidebar_position: 6
---

import ThemedImage from '@site/src/components/ThemedImage';

# Project Search

Project Search lets you find any word or phrase across every document in your project at once — handy when you can't remember which chapter a scene is in, or when you need to track down every mention of a character name.

It searches the text of your scenes, notes and conversations, and of the [prose tabs](../worldbuilding/elements#prose-and-canvas-tabs) of worldbuilding entries, using the copies on this device. It doesn't match titles or the fields of worldbuilding entries; to find those by name, use [Quick Open](./quick-open).

## Opening Project Search

| Platform | Shortcut           |
| -------- | ------------------ |
| macOS    | `⌘ + Shift + F`    |
| Windows  | `Ctrl + Shift + F` |
| Linux    | `Ctrl + Shift + F` |

You can also open it from the **Search in Project** button at the top of the project tree, or from the same button on the collapsed sidebar when the panel is hidden.

## Browsing & Searching

Open Project Search without typing anything to **browse all elements** in your project. Type at least two characters to search, and results update as you type:

- **Browse mode** — with an empty query, every element except folders is listed so you can explore without knowing what to search for
- **Case insensitive** — searches are not case-sensitive
- **Partial matches** — "moon" matches "moonlight" and "Moonveil"
- **Match count** — the number of text matches per document is shown next to the title (hidden in browse mode)
- **Breadcrumb path** — the folder path to each result is shown beneath the document name
- **Infinite scroll** — results load in batches as you scroll down (or click **Show more**), so large projects stay responsive

## Filters

Click the **filter** button (sliders icon) at the right of the search box to show the filter panel; click it again to hide it. When filters are active, a badge on the button shows how many.

| Filter         | Description                                                                                                    |
| -------------- | -------------------------------------------------------------------------------------------------------------- |
| **Type**       | Limit results to Documents, Worldbuilding, Charts, Canvas or Timelines                                         |
| **Schema**     | Filter worldbuilding elements by their schema (e.g. Character, Location, Item). Shown when the project has any |
| **Tags**       | Show only elements that have specific tags applied. Shown when the project has tags                            |
| **Related to** | Show only elements related to a specific element. Pick one from the list ("Any element" clears it)             |

Filters combine with each other and with the text query — for example you can search for "castle" in documents tagged "Act 2". Because a text query doesn't match worldbuilding fields, use the Worldbuilding type and Schema filters with an empty search box to list, say, every Location.

Click a chip in the panel to turn that filter on or off. To remove every filter at once, click **Clear all filters** at the bottom of the panel (it appears while a filter is active).

On a phone, each kind of filter is a single row: swipe it sideways to see the rest, or tap **Find a tag** or **Find a schema** to look one up in a list.

The filters are still on when you open Project Search again in the same project, until you reload Inkweld.

<ThemedImage
  src="/img/features/project-search-results"
  alt="Project Search dialog showing results across multiple documents"
/>

## Result Snippets

Each result shows up to three text snippets from the document, with the matching word or phrase **highlighted**. This gives you context to identify the right result without having to open each document.

## Opening a Result

Click any result to open it. A document jumps to the first match. A worldbuilding element opens on its first page; when the match is in one of its prose tabs, the result names the tab to look in. The result opens in a new tab (or switches to it if already open).

## Keyboard Navigation

| Key      | Action                         |
| -------- | ------------------------------ |
| `↑` `↓`  | Move selection between results |
| `Enter`  | Open the selected document     |
| `Escape` | Close Project Search           |

## Tips

- Open Project Search with no query to browse everything in your project — great for getting an overview
- Leave the search box empty and combine a tag filter with a schema filter to list, say, all "Major" characters
- Use Project Search to audit consistency — search for a character&#39;s old name before and after a rename to make sure nothing was missed
- The match count badge on each result helps you prioritise — a document with 12 matches is more likely to be the one you want than one with 1

:::tip[Also try Find in Document]
Once you&#39;ve opened the right document, use **`Ctrl/Cmd + F`** to jump between individual matches within it.
:::

---

**Related:** [Quick Open](./quick-open) · [Find in Document](../writing/editor#find-and-replace)

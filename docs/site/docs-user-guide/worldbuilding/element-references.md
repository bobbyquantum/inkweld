---
id: element-references
title: Element References
description: Link your story elements together with @mentions.
sidebar_position: 2
---

import ThemedImage from '@site/src/components/ThemedImage';

# Element References

Element references let you create links between your story content. Use the `@` symbol to reference any element from anywhere in your project.

## What Are Element References?

Element references are inline links to other elements:

- Type `@` to trigger the reference popup
- Search for any element in your project
- Insert a styled link to that element
- Navigate between connected content

## Quick Start

1. Type `@` in a prose document
2. Start typing to search for an element
3. Select from the dropdown or press Enter
4. A styled link is inserted into your text

<ThemedImage
  src="/img/features/element-ref-01-popup"
  alt="The @ popup appears when you type @"
/>

## Why Use Element References?

### Track Element Appearances

References stay visible inline in the source document, and referenced worldbuilding elements show incoming reference backlinks in their **Relationships** section:

- **Inline references**: Elements the current document links to
- **Backlinks**: Other documents and elements that reference a worldbuilding entry

### Navigate Your World

Click any element reference and choose **Go to element** to open that element. Build a web of interconnected worldbuilding.

### Maintain Consistency

When you hover over an element reference, a tooltip shows key information about that element. Quickly verify details without leaving your current document.

## Using the @ Popup

### Triggering the Popup

Type `@` anywhere in the text of a prose document, scene or note, or in a worldbuilding element's [prose tab](./elements#prose-and-canvas-tabs). The popup appears immediately with suggestions.

:::note
The `@` popup only works in the rich‑text editor used for documents, scenes, notes and prose tabs. It is not available in worldbuilding fields. To connect worldbuilding elements to each other, use [relationships](./relationships.md) instead.
:::

### Searching

The popup lists up to eight elements by default. Start typing to filter:

- Type `@Elena` to find elements named Elena
- Type `@Tavern` to find elements containing "Tavern"
- Results whose name matches best come first: an exact match, then names that start with what you typed, then names that merely contain it. Worldbuilding elements and documents get a small boost over folders, and ties are listed alphabetically. Recently opened elements are not favoured.

<ThemedImage
  src="/img/features/element-ref-character-search"
  alt="Searching for an element by name"
/>

### Keyboard Navigation

| Key      | Action                        |
| -------- | ----------------------------- |
| `↑` `↓`  | Navigate through results      |
| `Enter`  | Select highlighted result     |
| `Escape` | Close popup without selecting |

You can also click a result to select it. `Tab` does not select a result.

### Element Type Icons

Each result shows an icon, the element's name, the folder path it lives in, and its type. The icon depends on the element:

| Icon                 | Element Type                                                       |
| -------------------- | ------------------------------------------------------------------ |
| Document (page) icon | Document                                                           |
| Folder icon          | Folder                                                             |
| Template's own icon  | Worldbuilding element (the icon of its template, e.g. a character) |

An element you gave a custom icon shows that icon instead.

## Inserting References

### Basic Insertion

1. Type `@` and search
2. Select an element
3. The reference appears as styled text
4. Continue typing normally

### Reference Display

References appear as:

- Distinctly styled (usually colored/highlighted)
- Clickable: a click opens a small menu
- Show element name by default

<ThemedImage
  src="/img/features/element-ref-character-link"
  alt="Element reference displayed in the editor"
/>

## Editing References

### Change Display Text

By default, the element's name is shown. To use custom text:

1. **Click** or **right-click** the element reference (long-press on a touch screen)
2. Select **Edit display text**
3. Enter your preferred text
4. Click **Save** or press Enter

**Reset to original** in the same box fills in the element's name again; click **Save** to apply it. Renaming an element doesn't change references already in your text.

Example: Change `@Elena Blackwood` to display as just `Elena` or `the sorceress`.

The menu has three actions. If you only have view access, you see just **Go to element**.

| Action                | What it does                            |
| --------------------- | --------------------------------------- |
| **Go to element**     | Opens the referenced element            |
| **Edit display text** | Changes the words shown in your text    |
| **Delete reference**  | Removes the reference from the document |

<ThemedImage
  src="/img/features/element-ref-context-menu"
  alt="Right-click context menu on an element reference"
/>

### Remove a Reference

To remove an element reference:

1. **Click** or **right-click** the element reference
2. Select **Delete reference**

This also removes the document from the element's **References** group.

You can delete a reference with **Backspace** or **Delete** like any other text, but the backlink then stays on the element. Use **Delete reference** if you want both gone. If the document mentions the element more than once, **Delete reference** removes the backlink even though the other mentions remain.

## Viewing References

### In the Relationships Section

Every `@` mention is also a backlink. Open the referenced worldbuilding element and select **Relationships** in its section list: the **References** group lists each document that mentions the element, with a count. Click a document to open it. A mention in a prose tab is listed under the element that has the tab.

:::note
The **References** group needs the **Referenced in** relationship type, which every project template except **Empty Project** includes. In an empty project, mentions still work as links but aren't listed.
:::

<ThemedImage
  src="/img/features/element-ref-backlinks-worldbuilding"
  alt="A character's Relationships section, with a References group listing the document that mentions the character"
/>

### Reference Counts

The number beside the **References** group shows how many mentions are recorded.

### Tooltip Preview

Hover over a reference to see:

- The element's image (or icon), name and type
- The text it is shown as, if you changed it
- For a worldbuilding element, the **Description** from its Identity section
- For a document, its opening lines and word count

<ThemedImage
  src="/img/features/element-ref-character-tooltip"
  alt="Tooltip showing element details on hover"
/>

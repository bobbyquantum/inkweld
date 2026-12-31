---
id: editor
title: The Editor
description: Learn to use Inkweld's rich text editor for creative writing.
sidebar_position: 1
---

import ThemedImage from '@site/src/components/ThemedImage';

# The Editor

Inkweld's editor is built for long-form creative writing. It combines the simplicity of a word processor with features for collaborative storytelling.

<ThemedImage
  src="/img/generated/editor-desktop"
  alt="Inkweld editor showing a document with formatting"
/>

## Editor Layout

The editor occupies the center of your project workspace:

- **Toolbar**: Formatting buttons at the top
- **Writing Area**: Where you type your content
- **Status Bar**: Word count, reading time, tags, sync status, Zen mode and Snapshots along the bottom (see [The Status Bar](#the-status-bar))
- **Comments panel**: Opens on the right when you click the Comments button. See [Comments](../collaboration/comments)
- **Auto-Review panel**: Also opens on the right, when your server has AI enabled and you have chosen **Allow AI**. See [AI Review](./ai-review)

Worldbuilding elements (characters, locations and so on) have their own editor with a side panel for relationships and backlinks. See [Worldbuilding](../worldbuilding/elements).

## Basic Writing

Simply click in the editor and start typing. The editor behaves like any word processor:

- Text wraps automatically
- Press **Enter** to create a new paragraph
- Press **Backspace** to delete characters
- Select text with click-and-drag or keyboard shortcuts

### Autosave

Your work saves automatically:

- Changes sync in real-time with the server
- No "Save" button needed
- A small coloured dot in the status bar shows the sync state. Hover over it for the details:
  - **Document synced**: Saved on the server
  - **Syncing…**: A save is in progress
  - **Offline - changes saved locally**: Your edits are stored on this device and will sync when you reconnect
  - **Unable to connect to server**: The server could not be reached; your edits are still kept on this device
- If the browser can't store your changes, for example because the disk is full, a [red bar at the top](../organizing/local-first-design#when-the-browser-doesnt-save) says so

## The Toolbar

The formatting toolbar provides quick access to styling options.

### Text Formatting

| Button   | Shortcut               | Effect            |
| -------- | ---------------------- | ----------------- |
| **B**    | `Ctrl/Cmd + B`         | **Bold**          |
| _I_      | `Ctrl/Cmd + I`         | _Italic_          |
| <u>U</u> | `Ctrl/Cmd + U`         | Underline         |
| ~~S~~    | `Ctrl/Cmd + Shift + X` | ~~Strikethrough~~ |

### Paragraph Styles

Click the paragraph style dropdown to choose:

- Paragraph (normal text)
- Heading 1 through Heading 6

### Text Alignment

| Button      | Effect                    |
| ----------- | ------------------------- |
| Left align  | Align text left (default) |
| Center      | Center text               |
| Right align | Align text right          |
| Justify     | Justify text              |

### Lists and Quotes

| Button        | Effect                 |
| ------------- | ---------------------- |
| Bullet list   | Create a bulleted list |
| Numbered list | Create a numbered list |
| Quote         | Create a block quote   |

### Insert and Editing

| Button           | Effect                                                                                          |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| Insert link      | Add or edit a hyperlink (`Ctrl/Cmd + K`)                                                        |
| Insert image     | Add an image from your computer, your media library or, if enabled, AI (`Ctrl/Cmd + Shift + I`) |
| Table            | Insert a table, or edit the rows and columns of the one you are in                              |
| Horizontal rule  | Insert a scene break line                                                                       |
| Clear formatting | Remove inline formatting (bold, italic, links and so on) from the selection                     |
| Undo             | Take back what you did last (`Ctrl/Cmd + Z`)                                                    |
| Redo             | Do it again (`Ctrl/Cmd + Y` or `Ctrl/Cmd + Shift + Z`)                                          |

When the window is narrow, some groups of buttons collapse into a **More formatting options** menu at the end of the toolbar.

### Floating Selection Menu

Select some text and a small menu appears next to it with **Bold**, **Italic**, **Underline**, **Strikethrough**, **Link** and **Comment** buttons, so you can format without reaching for the toolbar.

### Document Tools

At the right-hand end of the toolbar:

| Button      | Effect                                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Comments    | Show the comments panel (`Ctrl/Cmd + Alt + M` adds a comment). See [Comments](../collaboration/comments)                                          |
| Auto-Review | Open the AI review panel. Only shown when your server has AI text features enabled and you have chosen **Allow AI**. See [AI Review](./ai-review) |

Tags and Snapshots are in the status bar below the writing area, not the toolbar.

If you have read-only access to the project, the toolbar shows only these document tools.

## Images

Click **Insert image** to upload a JPEG or PNG, pick an image from your [media library](../media/library) or, if AI is available, generate one. An uploaded image can be cropped before you click **Insert**. You can also paste or drop an image straight into the text. Images added any of these ways are kept in the media library.

The window shows how large the image will be. One that is wider than 2048 pixels, as most phone photos are, is made smaller, which is still sharp on a printed page and keeps your books and backups small. Tick **Keep the full size** if you need every pixel. An image from the library that you don't crop is never changed.

A photo also carries notes from the camera, such as where and when it was taken. Images are saved without them, however you add them. See [Notes in photos](../media/library#notes-in-photos).

To resize an image, click it and drag one of the corner handles.

## Conversations

A document can be written as a **conversation**: a list of spoken lines, each with a speaker, instead of ordinary paragraphs. It suits dialogue-heavy scenes, scripts and chat logs.

To start one, create a new element and choose **Conversation**. To switch an existing document, right-click it in the project tree and choose **Write as Conversation**. **Write as Prose** switches it back.

A bar at the bottom of the document has:

- **A button for each speaker**: Click one to add a line for them
- **Someone new**: Pick a worldbuilding element, such as a character, or type any name
- **Description**: Add a paragraph that nobody says, such as an action
- **Scene break**: Add a break between scenes
- **Chat / Script**: Show the lines as chat bubbles or laid out like a screenplay. The words do not change

While you write:

- **Enter** at the end of a line starts the next speaker's line
- **Tab** changes who is talking
- Typing a name and a colon at the start of a line, such as `Mara: `, gives the line to that person. The name must start with a capital letter
- Click a speaker's picture to change who says the line, mark it **Off-screen** or **Voice-over**, turn it into a description, or delete it
- Drag the handle beside a line to move it, or press `Alt + ↑` / `Alt + ↓`

All the keys are listed in [Keyboard Shortcuts](./keyboard-shortcuts#conversations).

## The Status Bar

The bar along the bottom of the editor holds:

- **Word count** and an estimated **reading time**
- **Tag icon**: Click it to manage the tags on this document. Existing tags show as coloured labels. See [Tags](../organizing/tags)
- **Sync dot**: Hover for the sync state (see [Autosave](#autosave))
- **Zen**: Switch to [Zen Mode](#zen-mode)
- **Snapshots**: Open the document's [snapshots](./snapshots)

## Markdown Shortcuts

The editor can convert Markdown-style typing as you go. This is **off by default**, because prose often starts a line with `#` or `-`. To turn it on:

1. Open **Settings** (click your avatar, then Settings)
2. Go to the **General** tab
3. Tick **Convert Markdown as I type**

The change applies to documents you open afterwards, so reopen the document you are in. If a conversion happens when you did not want it, press **Backspace** straight away to undo it.

### At Line Start

Type these at the beginning of a line:

| Type               | Result             |
| ------------------ | ------------------ |
| `# ` to `###### `  | Heading 1 to 6     |
| `- `, `+ ` or `* ` | Bullet list item   |
| `1. `              | Numbered list item |
| `> `               | Block quote        |
| ` ``` `            | Code block         |

There is no Markdown shortcut for a horizontal rule; use the toolbar button or `Ctrl/Cmd + Shift + H`.

### Inline Formatting

Wrap text with these characters and the formatting is applied when you type the closing one:

| Type                     | Result   |
| ------------------------ | -------- |
| `**text**` or `__text__` | **Bold** |
| `*text*` or `_text_`     | _Italic_ |

The opening characters must come at the start of a line or after a space.

### Typographic Replacements

With the setting on, the editor also tidies punctuation as you type:

- Straight quotes (`"` and `'`) become curly quotes
- Three dots (`...`) become an ellipsis (…)
- Two hyphens (`--`) become an em dash (—)

## Text Selection

### Mouse Selection

- **Click and drag**: Select a range of text
- **Double-click**: Select a word
- **Triple-click**: Select a paragraph

### Keyboard Selection

- **Shift + Arrow keys**: Extend selection character by character
- **Ctrl/Cmd + Shift + Arrow**: Select word by word
- **Shift + Home/End**: Select to start/end of line
- **Ctrl/Cmd + A**: Select all content

## Undo and Redo

Step by step, you can take back everything you have done to the text since you opened the document. What you type in one place without a rest is one step.

- **Undo**: `Ctrl/Cmd + Z` — Take back the last step
- **Redo**: `Ctrl/Cmd + Y` or `Ctrl/Cmd + Shift + Z` — Do it again

The two buttons in the toolbar do the same. They are greyed out while there is nothing to take back or to do again.

Undo takes back your own changes in this window, and nothing else. What a co-author writes in the meantime stays, even in the middle of your text, and so does what you write in another window or on another device. [Zen Mode](#zen-mode) and the tab of the document have the same steps.

Closing the document forgets its steps. To go back further, restore a [snapshot](./snapshots).

## Copy, Cut, and Paste

Standard clipboard operations:

| Action                   | Shortcut               |
| ------------------------ | ---------------------- |
| Copy                     | `Ctrl/Cmd + C`         |
| Cut                      | `Ctrl/Cmd + X`         |
| Paste                    | `Ctrl/Cmd + V`         |
| Paste without formatting | `Ctrl/Cmd + Shift + V` |

### Pasting from Other Programs

Text from Word, Google Docs, a web page, a mail or a chat arrives as you saw it there:

- Empty lines, such as the ones between two scenes, stay.
- Headings, lists, links, tables, bold and italic come along. Fonts, sizes and colours do not, so the chapter keeps its look.
- Comments, tracked deletions and hidden text of a Word document stay behind.
- Web addresses that begin with `https://` or `www.` become links. Paste without formatting to keep them as plain text.
- Images inside the text come along if your browser gets them. They go into the [media library](../media/library). Word on Windows keeps its images to itself: Inkweld leaves them out and tells you how many, so you can insert them from their files.
- Images on a web page stay on that page, and the text only links to them. To keep one in your project, copy it alone with **Copy image** in the browser, then paste it.

Text that you copy from another of your projects brings its images along too.

### Copying to Other Programs

A text that you copy reads in a mail, a chat or a word processor as it does in Inkweld:

- The names that you [mention](../worldbuilding/element-references) are part of it, and so are line breaks.
- Every line of a [conversation](#conversations) begins with the name of the person who speaks.
- [Comments](../collaboration/comments) and the suggestions of the [AI review](./ai-review) stay in Inkweld. They are there again when you paste the text into another chapter.

## Find and Replace

Use **Find and Replace** to locate and optionally replace text within the current document.

### Opening Find

Press `Ctrl/Cmd + F` to open the find bar at the top of the editor.

### Searching

1. Type your search query in the find input
2. Matches are highlighted in the document as you type
3. The match counter shows your position (e.g., "2 of 5")
4. The current match is highlighted distinctly from other matches

Element mentions are found by the name they show. Replacing skips them: rename the element or edit the mention instead.

### Navigating Matches

| Action         | Shortcut / Button                     |
| -------------- | ------------------------------------- |
| Next match     | `Enter` or click the down arrow       |
| Previous match | `Shift + Enter` or click the up arrow |
| Close find bar | `Escape` or click × button            |

### Case Sensitivity

Click the **Match Case** button (the "Aa"-style text icon) to toggle case-sensitive matching. When enabled, "Hello" and "hello" are treated as different words.

### Replacing Text

1. Click the **Toggle Replace** button (the chevron at the left of the find bar) to reveal the replace row
2. Type replacement text in the replace input
3. Click the **Replace** button to replace the current match and advance to the next
4. Click the **Replace All** button to replace every match at once

| Action                | Shortcut                         |
| --------------------- | -------------------------------- |
| Replace current match | `Enter` in replace input         |
| Replace all matches   | `Shift + Enter` in replace input |

## Zen Mode

For distraction-free writing, use Zen Mode:

1. Click the **Zen** button in the status bar at the bottom of the editor
2. The editor takes over the screen with minimal UI
3. Click the **×** button at the top right to leave Zen Mode

By default Zen Mode also makes your browser fullscreen, and pressing **Escape** to leave fullscreen exits Zen Mode too. You can turn fullscreen off with **Enable fullscreen in Zen mode** in Settings, on the Project tab.

Zen Mode hides the project tree, tabs, toolbar and status bar so you can focus on writing. Your [writing appearance](../settings/user-settings.md#writing-appearance) (font, size, spacing and column width) applies here too.

You go on where your cursor was, and leaving takes you back to where you stopped. [Keyboard shortcuts](./keyboard-shortcuts), `@` mentions and [Find and Replace](#find-and-replace) work as in the normal editor, and [Quick Open](../organizing/quick-open) opens another document without leaving Zen Mode.

### The Zen Status Line

A small status line at the bottom of the screen shows the document's word count, the words you have added since entering Zen Mode, and the sync dot. It fades out while you type and comes back when you move the mouse, hover it or reach it with **Tab**. Its two buttons switch:

- **Typewriter scrolling**: keeps the line you are typing in the middle of the screen, so your eyes stay in one place. If your device asks for reduced motion, the page jumps rather than glides.
- **Focus mode**: dims every paragraph except the one you are writing in. A list, table or conversation line counts as one block.

Both stay as you left them for the next time you use Zen Mode, and can also be set in Settings, on the Project tab. They only apply in Zen Mode, so the normal editor, with its comments and review panels, is never dimmed or scrolled for you.

## Word Count

The status bar at the bottom of the editor shows the current word count and an estimated reading time. These update as you type.

## AI Review

If your server administrator has enabled AI and you have chosen **Allow AI** in Settings, an **Auto-Review** button appears at the right-hand end of the toolbar. It checks the document for grammar, spelling and style suggestions you can accept or reject. See [AI Review](./ai-review).

## Mobile View

On mobile devices, the editor adapts to your screen:

<ThemedImage
  src="/img/generated/editor-mobile"
  alt="Inkweld editor on mobile device"
/>

Buttons that do not fit in the toolbar move into the **More formatting options** menu. Tap the menu button (☰) at the top left to open the project tree.

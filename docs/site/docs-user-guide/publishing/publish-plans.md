---
id: publish-plans
title: Publish Plans
description: Save export configurations for consistent, repeatable publishing.
sidebar_position: 2
---

import ThemedImage from '@site/src/components/ThemedImage';

# Publish Plans

A publish plan saves your export configuration so you can generate consistent output every time.

## What a Plan Contains

- **Format** — EPUB, PDF, HTML, Website, Markdown, or Visual novel
- **Metadata** — Title, author, language, description
- **Content items** — Which folders and documents to include, in what order, plus any table of contents, frontmatter, backmatter and separators
- **Style** — Book options (table of contents, cover, chapter headings, typographic quotes) and the visual style. See [Customizing Output](./customization)

## Creating a Plan

1. Open your project
2. Open the **Publishing** tab and click **New Plan** (or **Create Your First Plan** if you have no plans yet)
3. A new plan opens with default settings: EPUB, the **E-book: Classic** style, table of contents and cover switched on, and the title and author filled in

You need write access to the project to create, change or generate a plan. With view-only access you can open plans and look at them.

## Configuring a Plan

A plan has five sections, listed in its sidebar: **Metadata**, **Contents**, **Style**, **Preview** and **Publish**. The **Plan name** sits above them.

### Metadata Section

| Field           | Purpose                                                                                                                                            |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Format**      | Output format: EPUB (E-Book), PDF, HTML (Single Page), Website (Multi-Page HTML), Markdown, or Visual Novel (Playable HTML) if the project has one |
| **Book Title**  | Title in the exported file                                                                                                                         |
| **Author**      | Author name                                                                                                                                        |
| **Language**    | Content language code (e.g., "en")                                                                                                                 |
| **Description** | Back cover blurb or summary                                                                                                                        |

### Contents Section

Add content to your publication:

1. Drag folders and documents from the project tree into the list, or use the **Add** menu to pick them (**Add documents…**), add everything at once (**Add everything (incl. README & worldbuilding)**), or insert a table of contents, frontmatter, backmatter, or separators
2. Items appear in the content list in publication order
3. Drag items (or use the arrow buttons) to reorder
4. Click the trash icon to remove

#### Frontmatter, Backmatter and Separators

The **Add** menu can also insert:

| Menu item             | Choices                                                |
| --------------------- | ------------------------------------------------------ |
| **Frontmatter**       | Title Page, Copyright, Dedication, Epigraph, Custom    |
| **Backmatter**        | Glossary, Index, About Author, Acknowledgments, Custom |
| **Separator**         | Page Break, Scene Break, Chapter Break                 |
| **Table of contents** | A contents page                                        |

Frontmatter and the table of contents go in at the start of the list, after any frontmatter already there. Backmatter goes in at the end. Separators, and content you add later, go in ahead of the closing backmatter. Drag any of them to where you want it.

The Title Page and Copyright page are built from the plan's metadata. For the others, click **Edit title and text** on the item's row and type the page there, leaving a blank line between paragraphs. An item with no text is left out of the export, and the completion dialog tells you so. There are two exceptions: an empty **About Author** prints the author's name, and a **Custom** page with only a title is kept, so it can work as a divider.

A Scene Break prints `* * *` between scenes, a Chapter Break draws a divider line (in PDF it starts a new page), and a Page Break starts a new page (an EPUB starts a new page at every chapter anyway, so page breaks do nothing there). A Website export ignores separators and the table of contents item: every chapter is its own page and the navigation is always there.

#### Folders

A folder in the plan is published with everything inside it — its scenes, sub-folders and worldbuilding entries — in the order they have in the project tree. Notes inside it are left out; the row shows how many, and clicking that count offers to convert them to scenes. Because the folder's contents are read when you publish, reordering scenes in the tree or on the [corkboard](../organizing/scenes-corkboard-outline#corkboard), or adding new ones, changes the next export without editing the plan.

<ThemedImage
  src="/img/generated/publish-plan-folders"
  alt="Publish plan contents listing a folder with its word and document count, and a document"
/>

**Add everything** adds each top-level folder as a single item, plus any loose scenes and documents at the top level. If some of a folder's contents are already in the plan on their own, it adds the rest one by one instead, so nothing is published twice. Notes, empty folders, canvases, timelines and charts are skipped.

Inkweld will not add anything twice: dropping a document that a folder in the plan already publishes, or a folder whose contents are partly listed, shows a message and leaves the plan unchanged. The picker hides anything the plan already covers.

#### Statistics

The Contents section shows what you are about to publish:

- **Summary chips** above the list give the number of documents and worldbuilding entries, total word count, an estimated page count, and an estimated reading time. The page count allows 275 words per page, about two pages for each worldbuilding entry and half a page for each image
- **Per-item word counts** appear on each row; a folder row also shows how many documents it contributes
- **Not synced** marks documents that have not been downloaded to this device yet; they are fetched automatically when you publish
- Use the **Recount words** button if you have edited documents since opening the plan

The same item, word, and page totals appear at the bottom of the plan's sidebar, next to a **Generate** button, so you can publish from any section.

### Style Section

The Style section holds the book-wide options and the visual style:

- **Show Table of Contents item** — Untick to hide the table of contents item without removing it from Contents
- **Include cover image** — Add your project cover to the export. PDF and single-file HTML show it on the Title Page, so add one in Contents or tick the next option
- **Cover fills the page edge to edge** — Give the cover a first page of its own, with no margins (PDF and single-file HTML)
- **Chapter headings**, **Number format** and **Typographic quotes and dashes**

See [Customizing Output](./customization) for all of them.

## Visual Novel Plans

When a project has a visual novel without a plan, the **Publishing** tab offers one: click **New plan for “(name)”**. You can also pick the format in any other plan.

A plan with the **Visual Novel** format publishes one [visual novel](../writing/visual-novels) of the project as an HTML file the reader plays. Pick the story under **Visual novel** in the Metadata section. Its chapters, title, author, cover and look are set in the visual novel itself (**Open the visual novel** takes you there), so the plan has no Contents or Style section.

**Preview** plays the story as it will be in the file. **Generate** makes the file, and the versions you made before are listed under **Previous versions** like those of any other plan. If you change the format back to a book, the plan's contents and style are still there.

## Generating Output

1. Add at least one content item, or choose a visual novel that has a chapter
2. Click **Generate [Format]**
3. Wait for processing (happens in your browser)
4. The completion dialog shows file info, plus sharing options when the file was uploaded to your server
5. Click **Download** to save the file

The generated file is also saved to your Media Library under "Published." If the browser can't save it, for example because the disk is full, the dialog says **Download this file now**: get the file there before you close the dialog.

### Previous versions

The **Publish** section lists earlier files made from the plan under **Previous versions**, with their date and size. Each row has **Download**, **Share and link** and **Delete** buttons. Delete asks you to confirm, then removes that file from the project and takes its share link down; it cannot be undone. The plan and your documents are kept.

## Sharing a Published File

When you're connected to a server and you own the project, the completion dialog also lets you share the file with people who don't have an account. To share an older export, or change how it is shared, click **Share and link** on its row under **Previous versions**. Choose who can open it under **Who can access**:

| Setting              | Who can open it              | Search engines        |
| -------------------- | ---------------------------- | --------------------- |
| **Only me**          | You, from the Publishing tab | —                     |
| **Anyone with link** | Anyone you give the link to  | Asked not to index it |
| **Anyone**           | Anyone you give the link to  | May index it          |

Once sharing is on, copy the link with **Copy Link**. It opens a short page on your server showing the title, author, format and size, with a **Download** button. On hosted setups the link is on the server's address (for example `https://api.example.com/share/…`) rather than the app's, because the server is what stores and serves the file.

Switching back to **Only me** turns the link off straight away. Turning sharing on again creates a new link, so an old one never starts working again. Deleting the published file also takes its link down.

Sharing isn't available:

- with a Browser or Cloud Sync profile
- when someone else owns the project. Only the owner's exports are stored on the server, so a collaborator's file is saved on their device only
- when the upload to the server failed. Use **Retry upload** in the dialog. If your storage is full, free some space first

## Preview

The **Preview** section renders the plan in your browser without saving a file:

- The toolbar shows whether the preview is current or the plan has changed since it was rendered, plus the rendered word count (and page count for PDF)
- For HTML, Website and EPUB formats, switch between **Phone**, **Tablet** and **Desktop** widths. (The Website export is one page per chapter; the preview shows the same content on a single page.)
- Click **Refresh** to re-render after making changes

## Managing Plans

Plans are listed in the **Publishing** tab. Each card shows the plan's format, item count (or the name of its visual novel), and when it was last published; click a card to open and edit it, or expand its **Publish history** to see previous exports.

Changes to a plan are saved automatically as you edit. To remove a plan, use the **Delete plan** (trash) button on its card and confirm.

**Multiple Plans**: Create different plans for different purposes:

- "Manuscript PDF" for editors
- "Beta EPUB" for early readers
- "Archive Markdown" for backup

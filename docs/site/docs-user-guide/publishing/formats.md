---
id: formats
title: Export Formats
description: Export your writing as EPUB, PDF, HTML, a multi-page website, or Markdown.
sidebar_position: 1
---

# Export Formats

Inkweld can export your writing in six formats: EPUB, PDF, HTML, Website, Markdown, and Visual novel.

## Available Formats

| Format           | Best For                               |
| ---------------- | -------------------------------------- |
| **EPUB**         | E-readers, digital distribution        |
| **PDF**          | Print, manuscripts, archival           |
| **HTML**         | Web publishing, previewing             |
| **Website**      | Hosting a book as a multi-page website |
| **Markdown**     | Backup, version control, migration     |
| **Visual novel** | Branching stories the reader plays     |

### EPUB

The industry-standard e-book format. Compatible with most e-readers (Kindle via conversion, Kobo, Apple Books, Google Play Books). Includes table of contents, cover, and metadata.

### PDF

Print-ready document typeset with Typst, running in your browser. Suitable for printing or digital reading.

### HTML

Single-file web output (shown in the format picker as **HTML (Single Page)**). Viewable in any browser. Includes embedded styling.

### Website

In the format picker this appears as **Website (Multi-Page HTML)**. It is a multi-page static website packaged as a ZIP, with one page per chapter and links between them. Unzip it and upload it to any web host.

### Visual novel

One HTML file that plays a branching story, with its pictures inside. The format is offered once the project has a visual novel. See [Visual novel plans](./publish-plans#visual-novel-plans) and [Visual Novels](../writing/visual-novels#publish).

### Markdown

Plain text with formatting. Maximum portability and version-control friendly.

## Creating an Export

Exports are created through publish plans:

1. Open your project
2. Open the **Publishing** tab and click **New Plan** (or **Create Your First Plan** if you have none yet)
3. Select a **Format** in the Metadata section
4. Add content items (documents, TOC)
5. Fill in metadata (title, author)
6. Click **Generate**

When generation finishes, a dialog offers to download the file and, if you are connected to a server, to share it. See [Publish Plans](./publish-plans#sharing-a-published-file).

## What's Included

Each export of a book includes:

- **Cover image** — Your project cover (if enabled). EPUB and Website always show it; PDF and single-file HTML need a Title Page or the edge-to-edge option; Markdown has no cover. See [Cover images](./customization#cover-images)
- **Table of contents** — Generated from your content items (if the plan has a Table of contents item and it is not hidden)
- **Document content** — The documents you added to the plan. JPEG, PNG and WebP photos in them don't say where they were taken. For other formats, see [Notes in photos](../media/library#notes-in-photos)
- **Metadata** — Title, author, language, description

### Tables

Tables export to every format. Merged cells are the one thing that does not
survive everywhere:

- **EPUB** keeps merges across columns and rows
- **PDF** keeps merges across columns
- **Markdown** cannot merge cells, so the text stays in the first cell and the columns it spanned are left empty
- **HTML and Website** do not write the merge out, so a merged cell takes up a single column

Column alignment is kept in EPUB, HTML, Website and Markdown; PDF ignores cell alignment. Merges across rows are only kept in EPUB.

## Client-Side Generation

Exports are generated entirely in your browser:

- If you own the project and are connected to a server, the finished file is also uploaded there (private until you share it)
- Works offline in every format, if the content is already on this device
- Fast processing
- Privacy preserved

## Stored Exports

After generation, the file is stored in your Media Library under the "Published" category. You can download it again later from there, or from **Previous versions** in the plan's Publish section, without regenerating.

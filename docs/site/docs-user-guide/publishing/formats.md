---
id: formats
title: Export Formats
description: Export your writing as EPUB, PDF, HTML, a multi-page website, or Markdown.
sidebar_position: 1
---

# Export Formats

Inkweld can export your writing in five formats: EPUB, PDF, HTML, Website, and Markdown.

## Available Formats

| Format       | Best For                               |
| ------------ | -------------------------------------- |
| **EPUB**     | E-readers, digital distribution        |
| **PDF**      | Print, manuscripts, archival           |
| **HTML**     | Web publishing, previewing             |
| **Website**  | Hosting a book as a multi-page website |
| **Markdown** | Backup, version control, migration     |

### EPUB

The industry-standard e-book format. Compatible with most e-readers (Kindle via conversion, Kobo, Apple Books, Google Play Books). Includes table of contents, cover, and metadata.

Readers choose the size of the type in their e-reader or app, and often a dark page. The titles, indents and spaces of the book grow with their choice, and black or dark grey text takes the colour that the app gives it. See [Styles in an EPUB](./customization#styles-in-an-epub).

### PDF

Print-ready document typeset with Typst, running in your browser. Suitable for printing or digital reading.

The table of contents lists each chapter by its title: the heading that the chapter begins with, or else the one that the plan prints above it, or else its name. Titles and headings are marked as such in the file, so its bookmarks lead to every chapter and a screen reader can go from one heading to the next.

The header row of a table stays with the row below it and is printed again on every page that the table runs over. A word that is wider than its column is split.

Text in other alphabets and scripts is printed too, among them Greek, Cyrillic, Arabic, Hebrew, Devanagari, Thai, Chinese, Japanese and Korean, as well as symbols and emoji, which are in black and white. If the font that you chose doesn't have a letter, it comes from another font that Inkweld brings along. Chinese, Japanese and Korean write some characters differently, so give a book in one of them its **Language** in the plan (`zh-Hans`, `zh-Hant`, `ja` or `ko`). If no font has a character, a box stands in its place, and the dialog names it after publishing.

A PDF can have about 1,900 pages. Split a longer book into two plans, or publish it as an EPUB.

### HTML

Single-file web output (shown in the format picker as **HTML (Single Page)**). Viewable in any browser. Includes embedded styling.

### Website

In the format picker this appears as **Website (Multi-Page HTML)**. It is a multi-page static website packaged as a ZIP, with one page per chapter and links between them. Unzip it and upload it to any web host.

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

Each export includes:

- **Cover image** — Your project cover (if enabled). EPUB and Website always show it; PDF and single-file HTML need a Title Page or the edge-to-edge option; Markdown has no cover. See [Cover images](./customization#cover-images)
- **Table of contents** — Generated from your content items (if the plan has a Table of contents item and it is not hidden)
- **Document content** — The documents you added to the plan. JPEG, PNG and WebP photos in them don't say where they were taken. For other formats, see [Notes in photos](../media/library#notes-in-photos)
- **Metadata** — Title, author, language, description

### Languages written from right to left

A book in Arabic, Hebrew, Persian, Urdu or another language that is written from right to left is laid out that way as an EPUB, a PDF, a web page and a website: lines begin on the right, lists and quotations move in from there, the columns of tables and the contents run the other way, and an e-reader turns the pages from right to left. Inkweld goes by the **Language** of the plan. If the plan names a language that is written from left to right, such as English in a new plan, most of the words in the book decide.

A chapter, a paragraph, a list or a quotation in a language that runs the other way is turned on its own, such as an English quotation in a Hebrew book.

### Chapters without any text

A chapter in which nothing is written yet shows its title or, if the plan prints no titles, its name. A scene or another document without any text is left out, except from an EPUB or a website, whose navigation names every document.

After publishing, Inkweld names the documents in which it found no text, and any that couldn't be read. Nothing about them is printed in the book itself.

### Tables

Tables export to every format, with their header row and the alignment of their columns. Merged cells stay merged, except in **Markdown**, which has no such thing: there the text stays in the first cell, and the columns it spanned are left empty.

On a web page or website, a table that is wider than the screen can be moved sideways. An e-reader can't do that, so keep the tables of an EPUB narrow: two or three columns are easy to read on a phone.

### Images

An image that you have resized in the document keeps that size in every format but Markdown. It is never wider than the text. An image in a paragraph of its own stands in the middle.

In a PDF, 96 pixels make an inch. An image that you haven't resized is printed at its own size. Square and upright ones get less than the whole width, so that they fit on a page. A small image, such as an ornament, stays in its line of text. A larger one stands on its own, between the text before it and the text after it.

## Client-Side Generation

Exports are generated entirely in your browser:

- If you own the project and are connected to a server, the finished file is also uploaded there (private until you share it)
- Works offline in every format, if the content is already on this device. For PDFs, make one while you are connected first: Inkweld then downloads the program for it and the fonts that the book needs, and keeps them
- Fast processing
- Privacy preserved

## Stored Exports

After generation, the file is stored in your Media Library under the "Published" category. You can download it again later from there, or from **Previous versions** in the plan's Publish section, without regenerating.

# Publish services: agent notes

Publish generators read documents and never write back to stored content.
Overview: `docs/site/docs/developer/architecture.md` → "Publish output".

## EPUB output

`epub-generator.service.ts` targets EPUBCheck-clean EPUB 3.3 with EPUB 2
fallbacks (NCX, `<guide>`, `<meta name="cover">`) for Kindle and older
readers. Pure helpers live in `epub-utils.ts`. Rules that are easy to break:

- **Filenames are assigned once, globally** (`assignFilenames`, after all items
  are processed). Never derive a filename from a per-item counter — that made
  every chapter `chapter_001.xhtml`, so the zip kept only the last one.
- **Every resource must be inside the container.** Document images (`media:`
  ids, `data:` URLs, and http(s) when CORS allows) are copied into
  `OEBPS/images/` with a sniffed media type; only EPUB core image types are
  packaged, anything else becomes a visible placeholder plus a warning.
- Plan text fields (dedication, custom front/back matter) are plain text →
  escaped paragraphs, never raw HTML. `escapeXml` also strips XML-invalid
  control characters, which otherwise make a chapter unreadable.
- **One wrong address makes the whole book invalid.** In an e-book a link goes
  through `strictTarget`, which writes signs that aren't allowed as `%…`, or
  leaves the link out.
- `dcterms:modified` must have no milliseconds (`epubTimestamp`). The
  identifier is the ISBN, or a UUID derived from project + plan id so
  re-exports update the same book in readers; the NCX `dtb:uid` must match it.
- Scene/chapter-break separators are appended to the preceding chapter; page
  breaks are no-ops (each content document starts a page). A plan TOC item
  puts `nav.xhtml` in the spine at that position; its `depth` hides deeper
  levels on the page (`hidden`) while keeping them in reader navigation.
- **Cover is always embedded.** When `BookCoverService` finds none,
  `DefaultCoverRendererService` draws the home-page placeholder (the
  `default_cover.webp` artwork plus title and author) to a JPEG. The
  placeholder is CSS only, so it is not a media file anywhere else.
- **Typographic quotes** (`typography.ts`, `smartenDocument`) run on the
  content tree before rendering in the EPUB, PDF, HTML and website generators,
  per `plan.options.typographicQuotes` (unset = on except Markdown) and the
  plan language. They never touch stored documents; keep code skipping and
  whole-paragraph context when changing them. What a generator prints besides
  documents goes through `typesetPlan`, `typesetElements` and `typesetEntries`.
- **EPUB is reflowable.** The style editor gets `[reflowable]="true"` for it,
  which hides page setup and swaps the print presets for the `ebook*` ones
  (`reflowablePresets`). The EPUB generator ignores `styles.page`.
- Element references are written with an `inkweld-element:` sentinel href and
  rewritten to the target chapter file (or unlinked) in `resolveElementRefs`.

## HTML for e-books, web pages and websites

`html-document.ts` writes a document for all three, `html-entry.ts` the fields of
a worldbuilding entry and `html-matter.ts` the pages before and after the book.
Their style sheet comes from `PublishCssEmitterService`, put together from
`css-document.ts`, `css-pages.ts` and `css-entries.ts` for a `CssTarget`, which
is a `webPage` or an `ebook`.

- **Only what stands in `html-document.ts` can come out.** Everybody who works on
  a project can write what a document holds, so its sizes, colours and addresses
  are checked there. Of a block that isn't known, it prints what the block holds.
- **A rule names a class**, never a bare element such as `p` or `table`: on a
  website, the menu and the search have those too.
- **A rule says only what differs from the text of the book**
  (`textDeclarations`). Everything else comes from the page, where a reading app
  puts the size, the font and the colour that its reader wants. A title also says
  what a browser would decide for a heading (`titleDeclarations`).
- **In an e-book, lengths are parts of the type**: `cssLength` writes `em`, not
  points. `textColor` leaves black and dark grey to the app, which writes light
  on dark at night. Nothing stands side by side, because an e-reader that doesn't
  know `grid` or `flex` prints the texts over each other.
- In a spec, `src/testing/document-nodes.ts` builds a document, and
  `styleRules(css)(selector)` (`src/testing/style-rules.ts`) returns what a style
  sheet says about a selector.

## Documents

Every generator reads the documents of a book through `DocumentTextService`,
which typesets them, puts their headings on the right level and hands their
blocks to the generator's own writer. For a document in which nothing is
written, or which can't be read, it returns an empty text and warns the writer.
Never print a note about it in the book. `headingOver` gives a chapter without a
text at least its name.

## Texts from right to left

`utils/text-direction.ts` counts words, `DocumentTextService.directionOf` gives a
book its direction (its language, else most of its words), and every generator
reads documents with it: `withDirections` then marks the blocks that differ from
what is around them with `dir`, and the words of a heading, a list item or a
table cell, which stays in its row, with `textDir`. Which block does what stands
in `utils/block-direction.ts`.

- What a generator prints besides documents gets its direction where it is
  written. A text beside others, such as a title or a name, goes through
  `textHtml` (web page, website, EPUB) or `lineTypst` (PDF). A paragraph of plain
  text gets `dirAttribute(ownDirection(text, book))` or `paragraphTypst`.
- The styles of a plan say left and mean where a line begins. A web page has
  words for that (`start`, `margin-inline-start`), older e-readers don't, so the
  EPUB stylesheet is written for the direction of the book. What runs the other
  way gets rules of its own there (`blockRules`, `turnedStart`, `onEitherSide`).
  It must not set `direction` or `unicode-bidi`: EPUBCheck refuses both, use
  `dir`.
- Typst turns lists, tables, contents and pages by `#set text(dir: …)`, but
  `align(left)`, `pad(left: …)` and `inset: (left: …)` stay where they are.
- `book-direction.spec.ts` follows every text of a book through all formats. Add
  a new kind of text to its `PARTS`.

## PDF output

`typst-document.ts` turns a document into Typst markup, one writer for each kind
of block. How a block looks is decided by `PublishTypstEmitterService`, which
defines the functions that the writers call (`doc-heading-N`, `doc-aligned`,
`doc-picture` and so on).

- **One mistake in the markup stops the whole book.** Text goes through
  `escapeTypst`, a string for a function through `typstString`
  (`typst-text.ts`). Never put either into the markup as it is.
- **A line is as high as its type is large**, from 0.8em above its foot to 0.2em
  below it, and `leadingOf` (`typst-style.ts`) adds the rest of the line height.
  A margin of a style comes on top of the space between two lines, as on a web
  page. So write a space as `space.around(box)` or `space.below(box)`, and the
  text of a block with `typstTextRules` or `typstLine`, inside the block: an
  `em` outside of it counts another size.
- Of two spaces that meet, Typst keeps only the larger one, and it drops the
  space above a block at the top of a page. `openingBlock` keeps it.
- Every title goes through `titled`, which makes a real heading for the
  bookmarks, the contents page, the running header and screen readers. What has
  no title to print gets an `entry`.
- A call inside a line ends with `;`. Without it, Typst takes a bracket in the
  text behind it for another argument.
- Documents can be broken: a merged cell may reach over the edge of its table,
  and a block may be of a kind that isn't known here. Give each a form that
  Typst accepts, and leave no text out.
- Typst prints a word that is wider than its column over the next column. The
  cells of a table split such words by a rule. Other narrow text goes through
  `split-wide-words`. It looks for them with a pattern that a function gives:
  Typst runs a function once for the same arguments, and making the pattern anew
  for each cell took most of the time.
- Typst refuses the whole book ("maximum grouping depth exceeded") if one rule
  applies more than 512 times in a paragraph. A rule for words takes a stretch
  of text as a whole.
- Typst never splits the header row of a table and drops what the page has no
  room for, so `doc-table` prints a high one like the other rows.

### The program and its fonts

- `TypstService` has every book set in a worker of its own, which ends with the
  book: the memory of Typst never shrinks, and after a crash it can't be used
  again. What `typst.worker.ts` imports can't use the DOM or `inject()`.
- For a preview, `TypstService.open()` keeps the book in a second worker, which
  draws one page after the other (`typst-pages.ts`) for `app-book-pages`. A novel
  drawn as a whole takes gigabytes. That worker stays until somebody calls
  `close()`.
- The markup asks for a font as `fonts("Lato")` (`typstFonts`). `chooseFonts`
  (`typst-fonts.ts`) defines that function for each book: it looks at the text,
  loads the fonts that it needs, and lists for each family who draws the letters
  that it lacks. Left alone, Typst takes any loaded font that has a letter, such
  as Arabic letters out of a font for formulas.
- The fonts are listed in `scripts/publish-fonts.json`, with their addresses and
  digests. Installing downloads them, and a build doesn't start without them.
  They are TTF files, because Typst can't read woff2.
- In a test, provide `createTypstMock()` (`src/testing/typst.mock.ts`) for
  `TypstService` and look at its `book()`. `createOpenBook()` is a book to look
  at. Only `typst-app-files.spec.ts` runs the program itself. A few milliseconds
  are enough there to see what a rule of the emitter does on paper.

## Images

A photo carries what the camera wrote in it, such as where it was taken, and an
AI image often its prompt. New ones are stored without the camera's notes, but
older projects still have them. So every image that leaves the project goes
through `publish-image.ts`: `imageForReaders` for a file of its own,
`imageForEmbedding` or `dataUrlForEmbedding` for one inside a page (they also
scale it down). Never write a blob from `LocalStorageService` as it is.

## Covers

Every generator gets the cover from `BookCoverService`: a live cover drawn
afresh, then the plan's `options.coverImage` (EPUB only), then the project's
stored cover (before the plan's image when it is the last picture of a live
cover). Stored images are fetched from the server when this device doesn't have
them. It adds a warning when a live cover could not be drawn and the stored one
may be out of date, and when there should be a cover but none was found.

## Prose and canvas tabs of worldbuilding entries

`WorldbuildingPublishRendererService` hands each generator the tabs of an entry
in order. A tab has fields, or `proseDocumentId`, or `canvasImage`; empty ones
are left out, and so are fields left over on a tab that no longer shows them.

- **Prose tabs** go through the generator's own document path
  (`getDocumentContent(proseDocumentId)`), so images, footnotes and quotes work
  as in a document. `nestHeadings` moves their headings under the tab's own
  heading (`TAB_HEADING_LEVEL`), so they never look like chapters.
- **Canvas tabs** become one PNG data URL drawn by `CanvasRasterizerService`.
  They are skipped when the plan leaves images out; one that can't be drawn is
  skipped with a logged warning.
- The EPUB generator collects headings for the navigation as it renders. Reset
  `currentHeadings` around an entry, or its headings end up under the chapter
  before it.

## Conversations

Publishing flattens each speech to `**Name:** *(note)* line` before any
exporter runs (`flattenConversation` in `conversation-publish.ts`). See
`components/conversation/AGENTS.md`.

## Published file share links

A published file shared as "Anyone with link" / "Anyone" gets a link to
`<server>/share/<token>`. The **API server** serves that page
(`backend/src/routes/share-page.routes.ts`, a static HTML page with no script,
rendered by `utils/share-page.ts`), not the Angular app. On a split deployment
the frontend origin can't tell which server issued a token. The page's
Download button is a relative link to `GET /api/v1/share/:token`.

- The client builds the link from `setupService.getServerUrl()`; the backend's
  `share-link` endpoint uses `getPublicApiUrl(c)` (`BASE_URL`, else the request
  origin). Never use `getBaseUrl` (SITE_URL) here: on split deployments it is
  the frontend.
- Only the server issues share tokens. `PublishedFilesService` must store the
  server's record (its id **and** token) after an upload or a permission change.
  The local copy of the file is moved to the server id. Never generate a token
  on the client.
- `share` is a reserved username, and `/share/**` is excluded from the service
  worker's `navigationUrls`, so the page is reachable when the SPA shares its
  origin.
- "Anyone with link" sends `X-Robots-Tag: noindex, nofollow`. "Anyone" allows
  indexing. Both open with the link. On a public project,
  `GET /api/v1/projects/:username/:slug/published` also lists the "Anyone"
  files (only those) to readers, but no page in the app shows that list yet.

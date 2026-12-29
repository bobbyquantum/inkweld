---
id: library
title: Media Library
description: View and manage all images and files in your project.
sidebar_position: 1
---

import ThemedImage from '@site/src/components/ThemedImage';

# Media Library

The Media Library shows all images and files associated with your project. Access it from the sidebar **Media Library** button when inside a project.

<ThemedImage
  src="/img/features/media-tab"
  alt="The Media Library tab showing a grid of project images"
/>

## What's in the Library

The library displays media from several sources:

| Category          | Description                                                                    |
| ----------------- | ------------------------------------------------------------------------------ |
| **Cover**         | Your project's cover image                                                     |
| **Generated**     | AI-generated images (if enabled)                                               |
| **Inline Images** | Images pasted or dropped into documents                                        |
| **Published**     | Exported files (EPUB, PDF, HTML, Markdown, visual novels)                      |
| **Other**         | Everything else, including images you upload directly and worldbuilding images |

A status bar at the bottom shows the number of items on screen and their total size. If you are searching or filtering, it counts only the matching items.

## How Media Gets Here

Images are added to the library automatically when you:

- **Paste or drop images** into the editor — saved automatically
- **Set a [project cover](./covers)**
- **Generate images with AI** (if configured)
- **Export your project** as EPUB, PDF, HTML, or Markdown, or as a [visual novel](../writing/visual-novels#publish)
- **Upload directly** using the **+** (Add media) button in the header. If AI image generation is available, choose **Upload Image** next

When the library is empty, you'll see a placeholder card explaining what kinds of media appear here.

<ThemedImage
  src="/img/features/media-empty"
  alt="Empty media library state"
/>

### Notes in photos

A photo carries notes from the camera: where and when it was taken, with which device, and sometimes a name or a description. Inkweld leaves them out when you add a JPEG, PNG or WebP image, and when you export one in a book, a web page or a canvas. The picture itself doesn't change.

These keep their notes:

- **Videos, and images in other formats**, such as HEIC
- **Photos you added with version 1.0.0-beta.12 or earlier**, as long as they stay in the library. Exports leave the notes out, but a backup contains them, and so does a [public project](../collaboration/sharing). To get rid of them, upload the photo again and use the new one

Some AI programs write the prompt into their images. It stays in the library, so you can look it up, and exports leave it out.

## Searching

A search bar sits at the top of the media tab ("Search media, elements, or tags..."). Type a keyword and the grid updates instantly to show items where it matches any of:

- the **file name**
- the **AI prompt** used to generate the image
- the name of a **worldbuilding element** the media is tagged with
- the name of a **project tag** assigned to the media

For example, searching for a character's name finds every image tagged with that character. Click the **×** button to clear the search.

<ThemedImage
  src="/img/features/media-search"
  alt="Media library filtered by a search query"
/>

Search works alongside filters — apply filters first, then search within the filtered results.

## Filtering

Click the **filter** button (funnel icon) in the header to open the filter panel. The panel slides in from the right and offers several filter dimensions:

<ThemedImage
  src="/img/features/media-filter-panel"
  alt="The filter panel open alongside the media grid"
/>

### Category

Select a media category to show only items of that type:

- **All** — Everything
- **Generated** — AI-generated images
- **Cover** — Project cover image
- **Inline Images** — Images embedded in documents
- **Published** — Export files
- **Other** — Uncategorized items

### Elements

Filter by worldbuilding elements that have been tagged on media. Click **+** to add element filters. When you pick several elements, an item must be tagged with all of them to appear.

### Project Tags

Filter by project tags assigned to media. Click **+** to add tag filters. When you pick several tags, an item must have all of them to appear.

### Date Range

Narrow results to media created within a specific date range.

A badge on the filter button shows how many filters are active. Click **Clear All Filters** in the panel to reset them. Your search and filters are remembered for each project in this browser.

## Managing Media

Each media item appears as a card in the grid. Hover over a card to reveal the action overlay.

### View

Click an image card to open the full-size image viewer.

### Tag

Click the **tag** icon (top-left of a card, shown if you have write access) to associate the media with worldbuilding elements or project tags. Tagged media appears on the element's media panel in the worldbuilding editor, making it easy to keep reference images alongside your world's characters, locations, and items.

### Download

Click the **download** icon to save an item to your device.

### Delete

Click the **delete** icon and confirm to remove an item. The confirmation dialog shows where the image is used (cover image, documents, canvases, element images and backgrounds, element tags) so you can understand the impact before deleting. With a server, the file is deleted there first, so you need to be connected.

:::warning
Deleting an inline image removes it from the library. Documents referencing it will show broken image placeholders.
:::

The delete icon is disabled on cover images. To remove or replace a cover, use the project's edit dialog. See [Project Covers](./covers).

## Worldbuilding Media Panel

When editing a worldbuilding element, a **Media** panel shows all images tagged with that element. From this panel you can:

- **Tag Media** (or **Tag More**, once some images are tagged) — Open a multi-select dialog to tag additional images from your library
- **Remove** — Untag an image from the element
- **View** — Click a thumbnail to open the full-size viewer

This keeps reference images close to the elements they belong to.

## AI Image Generation

If AI image generation is available to you, click the **+** (Add media) button in the header and choose **Generate with AI** to open the image generation dialog. Otherwise the **+** button goes straight to uploading. See [AI Image Generation](./ai-generation) for details.

When generation is in progress, active jobs appear at the top showing status (queued, generating, saving). Completed images are added to the library automatically.

## Local-First Storage

Like all Inkweld data, media uses a **local-first architecture**:

- Images are stored in your browser's IndexedDB immediately
- When connected to a server, images sync automatically. With a Cloud Sync profile they are copied to your own cloud storage
- You can work offline—images are available without network access
- Changes sync bi-directionally when you reconnect

This means your images are always accessible, even without an internet connection.

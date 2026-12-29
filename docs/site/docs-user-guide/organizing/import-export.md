---
id: import-export
title: Backups, Export & Import
description: Export a project as a portable .inkweld.zip archive, restore it anywhere, and move projects between modes or instances.
sidebar_position: 9
---

# Backups, Export & Import

Every Inkweld project can be packaged into a single **project archive** — a `.inkweld.zip` file that contains the whole project: documents, worldbuilding, media, tags, relationships, publish plans, and version history. Archives are how you back up your work, move it between Inkweld instances, or duplicate a project.

:::tip[Back up before upgrading]
Inkweld is pre-1.0. Export an archive before upgrading your server or clearing browser data, and keep the file somewhere outside the device you write on.
:::

## What's in an archive

| Included             | Details                                                                     |
| -------------------- | --------------------------------------------------------------------------- |
| Project settings     | Title, description, cover image, live cover link, pinned items              |
| Home page            | The project's [custom home page](./project-home-page), if it has one        |
| Project tree         | Every folder, document, and worldbuilding element, in order                 |
| Document content     | Full rich text for each document                                            |
| Worldbuilding data   | Field values, prose and canvas tabs, and the templates (schemas) they use   |
| Time systems         | The calendars and time systems installed in the project                     |
| Generators           | Random name and idea generators defined in the project                      |
| Relationships & tags | Relationship types, links between elements, tag definitions and assignments |
| Media links          | Which elements each media library file is tagged with                       |
| Publish plans        | Saved export configurations and typography styles                           |
| Media                | Cover and inline images from the media library                              |
| Snapshots            | Named document versions and their history                                   |

Not included: items in the project's [Trash](./documents#the-trash), collaborators and sharing permissions, comments, and per-user settings. Restore anything you want to keep from the Trash before you export.

## Exporting a project

Open the **Project Settings** tab (bottom of the project navigator), go to the **Actions** section, and click **Export Project** on the **Export & Import** card.

Inkweld packages the project and your browser downloads a file named like:

```
my-novel_2026-09-02_14-30-00.inkweld.zip
```

### Exporting while connected to a server

With a Server profile, Inkweld first fetches what this device doesn't have yet, so that the archive is complete:

- **Documents** that were changed on another device, or never opened on this one
- **Media** — the cover and every file of the media library
- **Snapshots** taken on other devices

If the server can't be reached or can't send something, the project is still exported from what is saved on this device, and the message at the end says what may be missing. It names documents and worldbuilding elements that are in the archive without their text. Export again when you are back online.

With Browser and Cloud Sync profiles there is no server to ask; the archive is built straight from your browser's storage.

## Importing a project

An import always creates a **new project**. It never overwrites an existing one, so it's safe to import the same archive more than once.

Open the import dialog from either of these:

- The **Create** menu on the Bookshelf (the home screen) → **Import Project**, or the **Import Project** button on an empty Bookshelf
- The **Import Project** button on the **Export & Import** card in a project's **Project Settings** tab (**Actions** section)

### Step 1 — Choose the file

Drag a `.inkweld.zip` file onto the drop zone (**Drag and drop a project archive here**), or click **Browse Files**. Inkweld reads the archive and checks that it's valid.

### Step 2 — Configure

The dialog shows the archive's title, when it was exported, and how many elements, media files, and worldbuilding entries it contains.

Choose a **project slug** — the short name used in the project's URL. Inkweld pre-fills it from the archive, adding a number if that slug is already in use, and checks availability as you type.

| Rule       |                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------ |
| Length     | 3–50 characters                                                                            |
| Characters | Lowercase letters, numbers, and hyphens                                                    |
| Unique     | Must not match another project in your account (or in this browser, for a Browser profile) |

### Step 3 — Import

Click **Import** and watch the progress bar. Elements are created first, then documents, worldbuilding data, snapshots, and finally media. If anything fails, the partially created project is removed so you can fix the problem and try again.

With a Server profile, the whole project is then sent to the server, so that your other devices have it too. If some of it doesn't arrive, the dialog names what is missing. The project is complete on this device all the same, and Inkweld sends the rest every time it starts here.

### Step 4 — Done

The new project appears on your Bookshelf. Elements keep their original internal IDs, so the copy is independent of the original because it has its own slug (and, on a server, its own project), not because its IDs were regenerated.

## Common uses

### Backups

Export regularly and store the archive in cloud storage or on an external drive. With a Browser profile this matters most: projects live only in your browser's storage, and clearing site data removes them. Some browsers even [delete them by themselves](./local-first-design#when-the-browser-deletes-by-itself). Cloud Sync keeps a continuous mirror in your own storage, but an archive is still the portable copy.

### Moving between instances

Export from one Inkweld server, import on another. Archives are self-contained and don't depend on the server they came from.

### Moving between modes

Export the project from a Browser or Cloud Sync profile, switch profile (see [Choosing Your Mode](../getting-started/client-mode)), sign in if needed, and import. For several projects at once, the built-in migration under **Manage profiles…** in the account menu does the same thing without the intermediate files.

### Duplicating a project

Export, then import under a new slug. Useful for starting a sequel from the same world, or experimenting with a restructure without touching the original.

### Sharing a complete copy

Send the archive to a co-author or editor. They get an independent copy of the whole project — unlike [sharing](../collaboration/sharing), which grants live access to the same project.

## Version compatibility

Each archive records the format version it was written with, and the dialog shows it next to the export date.

- Archives from an **older** format can always be imported.
- Archives from a **newer** format than the one you're running are rejected, with a message asking you to update Inkweld. For example, an archive with writing or drawings in [prose and canvas tabs](../worldbuilding/elements#prose-and-canvas-tabs), or with a [visual novel](../writing/visual-novels), can only be imported by a version that has these. Without any, the archive still imports everywhere.

## Troubleshooting

| Message                                                                         | What to do                                                                      |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| _Please select a ZIP file_                                                      | Only `.zip` files (normally `.inkweld.zip`) are accepted.                       |
| _This file isn't an Inkweld project archive, or it is damaged._                 | Choose another file, or re-export from the source.                              |
| _This slug is already taken_                                                    | Choose a different slug; the import never replaces an existing project.         |
| _This archive was made by a newer version of Inkweld…_                          | Update your instance, then try again.                                           |
| _This archive was made by a version of Inkweld that can no longer be imported._ | The archive names a format that never existed. Export it again from the source. |
| _Project exported, but without the text of…_                                    | Check your connection and export again. The archive has no text of these.       |
| _Project exported from what is saved on this device…_                           | Export again when you are back online to include changes from other devices.    |

---

Developers can find the full archive layout and migration rules in the [Project Archive Format](/docs/developer/project-archives) reference.

---
id: project-settings
title: Project Settings
description: Configure project title, description, and cover image.
sidebar_position: 2
---

import ThemedImage from '@site/src/components/ThemedImage';

# Project Settings

Project settings cover two things: your project's details (title, description and cover image), and the **Project Settings** tab, which holds export/import, sync, collaboration and the Danger Zone.

## Editing Project Details

1. Open your project. The **Home** tab shows a card with your cover, title and description.
2. Click that card (its tooltip for screen readers is **Edit project details**; a pencil icon sits at its edge).
3. Change the fields in the dialog and click **Save**.

You need write access to the project. If you can only view it, the card is not clickable.

### Title and Description

- **Title** — the display name of your project, shown on the bookshelf and in exports. It is required.
- **Description** — an optional summary that helps you recognise the project.

## Cover Image

Set a visual cover for your project. The cover appears on the bookshelf, on the Home tab and in exports. The dialog shows the current cover on the left and a **Cover Image** section on the right with these options:

### Upload Image

1. Click **Upload Image**
2. Select a JPEG or PNG file from your device
3. In the **Crop Cover Image** step, adjust the selection to the 1:1.6 cover ratio (1600×2560 pixels is recommended) and click **Apply**
4. Click **Save**

### Select from Library

1. Click **Select from Library**
2. Pick an image from your project's media library
3. Crop it to the cover ratio and click **Apply**, then **Save**

### Design on Canvas

Click **Design on Canvas** to build the cover as a drawing instead of using a finished image. Inkweld creates a [canvas](../worldbuilding/canvas) with a cover-size frame and links it to the project, making it a **live cover**: the cover image is re-rendered from the canvas whenever you change it, so you can keep refining the design.

When a live cover is in use, the dialog shows a **Live cover** card with:

- **Open canvas** — jumps to the canvas that drives the cover
- **Update now** — re-renders the cover immediately instead of waiting
- **Unlink** — stops following the canvas and keeps the current image as an ordinary cover. The canvas itself is not deleted.

Choosing **Upload Image** or **Select from Library** while a live cover is linked asks you to confirm with **Unlink and continue**.

### Generate with AI

If AI is turned on for your server and you have chosen [Allow AI](../ai-mcp/ai-preference.md), **Generate with AI** appears (greyed out, with a cloud-off icon, if the service is currently unreachable):

1. Click **Generate with AI**
2. Follow the prompts to create a cover
3. Crop the generated image and click **Apply**, then **Save**

See [AI Image Generation](/user-guide/media/ai-generation) for details.

### Remove Cover

Click the delete (trash) button on the cover preview to remove the cover. It is removed straight away, without clicking **Save**.

## The Settings Tab

Click **Project Settings** at the bottom of the project sidebar to open the settings tab. Its sections are listed down the left (on a narrow screen, as expandable panels). Which ones you see depends on your access:

| Section                                                  | Who sees it                                           |
| -------------------------------------------------------- | ----------------------------------------------------- |
| Actions (export / import)                                | Everyone                                              |
| Templates, Relationships, Tags, Time Systems, Generators | Owner and writers                                     |
| [Sync](#sync)                                            | Everyone                                              |
| [Collaboration](#collaboration)                          | Owner only; needs an Inkweld Server profile           |
| [MCP](#mcp)                                              | Owner only, when AI and MCP are available (see below) |
| Danger Zone (rename URL, delete)                         | Owner only                                            |

## Sync

The Sync section shows how much of the project is stored where, and lets you repair this device's copy. Server storage and media sync only work with an **Inkweld Server** profile; with a Browser or Cloud Sync profile a note at the top says so.

### Server Storage

How much space the project takes up on the server: **Documents & data**, **Media**, and the **Total**.

### Media Library Sync

Images and other media are downloaded to each device separately from the text. This card compares the two copies:

| Row            | Meaning                                                 |
| -------------- | ------------------------------------------------------- |
| Server         | Files and total size stored on the server               |
| Local Cache    | Files and total size stored in this browser             |
| Needs Download | Files on the server that this browser does not have yet |
| Needs Upload   | Files in this browser that never reached the server     |
| Last Checked   | When the comparison was last made                       |

- **Refresh Status** compares again.
- **Download All** fetches every missing file, so the media library and covers work offline. A progress bar shows how far it has got.
- **Upload All** sends files that were added while offline. It is only offered to people with write access.

### Local Data

Documents and worldbuilding entries are cached in your browser so the project works offline. If a document will not sync or looks corrupted, **Reset Local Data** deletes this project's cached copy on this device and downloads the whole project from the server again. You can go on working meanwhile; the project's cover on the Bookshelf shows how far the download is. Other projects, other devices and other profiles on this device are not touched.

:::warning
Before it asks, Inkweld sends whatever only this device has to the server. If something can't be sent, the question lists it, and you have to type `DELETE` to go on: it is lost then. Only reset when the server holds the copy you want. The reset needs a connection to the server, and the section is only shown with an Inkweld Server profile: anywhere else this device may hold the only copy.
:::

## Collaboration

Where you invite collaborators, change what they can do, and see which apps are connected to the project. **Public access** turns on a [read-only link](../collaboration/sharing.md#public-project-link) that lets anyone view the project without an account. See [Sharing Projects](../collaboration/sharing.md).

## MCP

The MCP section connects AI assistants and other tools to your project through the [Model Context Protocol](../ai-mcp/mcp-clients). It shows the server's **MCP Endpoint URL** with a copy button. The URL is the same for every project, and is also in [User Settings → Authorized Apps](./user-settings.md#authorized-apps).

1. Copy the URL
2. Add it to your tool as a **Streamable HTTP** MCP server (Claude Code, Claude Desktop, Cursor, Windsurf, VS Code and others)
3. The first time the tool connects, it opens your browser so you can sign in and choose which projects it may use

No API key is needed. See [Connecting AI Tools](../ai-mcp/mcp-clients) for step-by-step instructions for each tool.

The section is shown only when all of these are true:

- you use an **Inkweld Server** profile
- the server administrator has not turned off AI features or MCP access
- you have chosen **Allow AI** in your own [settings](../ai-mcp/ai-preference.md)

## Renaming a Project (Changing the URL)

You can change your project's URL slug (the part that appears in the browser address bar). This is useful if you want to give your project a new, more descriptive URL.

:::warning
Changing the project URL has important consequences:

- **Existing bookmarks and links will stop working once the redirect ends** — anyone who saved a link to the old URL will need the new one
- The old URL will temporarily redirect to the new one, but this is not permanent
- **Public links stop working at once** — the redirect only helps people who are signed in, so share the new [public link](../collaboration/sharing.md#public-project-link) with your readers straight away
  :::

### To Rename Your Project

Renaming is available on an **Inkweld Server** profile, where the server moves the project to its new URL. Browser and Cloud Sync profiles don't show the rename card; to change a project's URL there, export it and import it under the new name.

1. Open your project and click **Project Settings** at the bottom of the sidebar
2. Open the **Danger Zone** section
3. Find the **Rename Project URL** card and click the **Rename Project** button
4. Enter the **New Project Slug** (lowercase letters, numbers, and hyphens only)
5. Click **Rename Project** to confirm

After renaming, you'll be automatically redirected to the new project URL. All your documents, worldbuilding elements, and media will be preserved.

Other devices that have downloaded the project, yours and your collaborators', follow by themselves the next time they are online. What was written there offline moves along and is synced to the new URL. Whoever has the project open stays in it, and is told the new URL.

### What Gets Migrated

When you rename a project:

- ✅ All documents and their content
- ✅ All worldbuilding elements and relationships
- ✅ All media files (images, covers)
- ✅ All publish plans and exported files
- ✅ All snapshots and version history
- ✅ Collaborator access and permissions

## Deleting a Project

:::danger
Deleting a project permanently removes all content. This cannot be undone.
:::

Deleting is done from the **Danger Zone** section of the Project Settings tab, and only the project owner sees it:

<ThemedImage
  src="/img/features/project-delete-card"
  alt="Delete Project card in the Danger Zone"
/>

1. Open your project and click **Project Settings** at the bottom of the sidebar
2. Open the **Danger Zone** section
3. Find the **Delete Project** card and click **Delete This Project**
4. In the confirmation dialog, type the project's slug (the URL name shown in the dialog) exactly as shown
5. Click **Delete**

You can also delete a project from the bookshelf with the cover's **⋮** menu, **Delete project**, which asks for the same confirmation.

Its text, files and versions are removed from the device you are using as well, so a new or imported project can use the same URL name and starts with its own content.

### On Your Other Devices

Your other devices remove their copy of the project the next time you open the bookshelf there while online, and a message tells you.

A copy that may hold something that was never synced is kept, for example because you wrote on that device while it was offline. The bookshelf then shows a card that says what happened, with two buttons:

- **Keep as a new project** makes a project of its own from the copy, with everything that is in it
- **Delete from this device** removes the copy for good

The same card appears when you deleted a project and made a new one with the same URL name. The old copy and the new project are never mixed.

---

You've completed the Inkweld User Guide! For additional help:

- Visit the main [Documentation](/docs/intro)
- Check [Troubleshooting](/docs/troubleshooting/logging)

---
id: project-structure
title: The Project Interface
sidebar_label: Project Interface
description: Understand the main panels and navigation in Inkweld's project interface.
sidebar_position: 1
---

import ThemedImage from '@site/src/components/ThemedImage';

# The Project Interface

When you open a project, you'll see Inkweld's project interface. Let's explore each area and how they work together.

## Overview

<ThemedImage
  src="/img/generated/project-home-desktop"
  alt="Inkweld project interface showing the project home page"
/>

The interface is divided into three main areas:

1. **Tab Bar** (top) — Navigate between views including the home tab and open documents
2. **Project Navigator** (left) — Browse your project's structure
3. **Content Area** (center) — View and edit content

## The Tab Bar

The tab bar runs across the top of the interface and provides navigation between different views.

### Home Tab

The first tab (with a home icon) takes you to the **Project Home** page, which displays:

- **Project header** — Cover image, title, and description (click it to edit, if you have write access)
- **Pinned** — Elements the owner has [pinned](#pinning) (only shown when something is pinned)
- **Recent Elements** — Elements you've opened recently for quick access

That is what a new project shows. You can replace it with a page of your own: see [Customize the Home Page](./project-home-page).

Exporting, importing and publishing live elsewhere: see [Bottom Navigation](#bottom-navigation) for **Publishing** and **Project Settings**.

### Document Tabs

When you open documents, they appear as additional tabs. You can:

- **Click a tab** to switch between open documents
- **Click the X** on a tab to close it (the last remaining tab cannot be closed)
- **Drag a tab** left or right to reorder your open tabs
- **Right-click** a tab for more options (press and hold it on a touch screen)

#### Tab Context Menu

Right-click any tab, or press and hold it on a touch screen, to open its menu:

<ThemedImage
  src="/img/generated/tab-context-menu"
  alt="Tab context menu showing close options"
/>

- **Rename** — Rename the element directly from the tab (appears on element tabs, not on Home, Media Library, Settings and other built-in tabs, and only if you have write access)
- **Open in New Window** — Open a document in its own browser window, so you can keep it beside another one. Both views stay in sync. Your browser may ask you to allow pop-ups. Only document tabs have this option
- **Close** — Close this tab
- **Close to the Right** — Close all tabs to the right of this one
- **Close Others** — Close all other tabs except this one and Home
- **Close All** — Close every tab except Home
- **Pin / Unpin** — Pin the element shown in this tab (project owner only; see [Pinning](#pinning))

### Right Side of the Tab Bar

On the right side of the tab bar, you'll find:

- **Presence indicator** — Who else is in the project (when you are collaborating)
- **User menu** — Your account, settings, and sign out. See [User Menu](#user-menu)

There is no project-level "more" menu: export and import are in [Project Settings](./import-export), and project deletion is in the **Danger Zone** section there.

## Project Navigator

The left sidebar shows all elements in your project as a collapsible tree.

### Element Types

| Type                   | Description                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------ |
| **Folder**             | Container for organizing other elements. Opens as a corkboard, outline, grid or list |
| **Scene**              | Manuscript prose with a synopsis, status, word target and story date                 |
| **Conversation**       | A scene written as dialogue, line by line for each speaker                           |
| **Note**               | Prose that isn't part of the manuscript: research, planning, front matter            |
| **Worldbuilding**      | Structured entries using templates (characters, locations, items, etc.)              |
| **Relationship Chart** | An interactive graph of how your elements connect                                    |
| **Canvas**             | An infinite drawing board for mood boards, storyboards and layouts                   |
| **Map**                | A canvas with a background image and pins that link to your worldbuilding            |
| **Cover**              | A canvas that designs your project cover                                             |
| **Timeline**           | A chronological view with tracks, events and eras                                    |

Scenes, conversations and notes use the same editor; the difference is how they are treated on the corkboard and when publishing. See [Scenes, Corkboard & Outline](./scenes-corkboard-outline). For the visual types, see [Canvas](../worldbuilding/canvas), [Interactive Maps](../worldbuilding/interactive-maps), [Relationship Charts](../worldbuilding/relationship-charts) and [Timeline](../worldbuilding/timeline).

:::tip[Worldbuilding Elements]
All worldbuilding entries—characters, locations, items, and more—are built from customizable **templates**. You can modify existing templates or create entirely new ones with custom fields and icons. See [Worldbuilding Elements](../worldbuilding/elements) for details.
:::

### Navigator Actions

- **Click an element** to open it in a tab
- **Click a folder** to expand or collapse it. **Double-click** it to open its folder view (or turn on [Clicking a Folder Opens It](../settings/user-settings#clicking-a-folder-opens-it) to make a single click do both)
- **Click the chevron** next to a folder to expand or collapse it without opening it
- **Drag and drop** to reorganize elements. By default Inkweld asks you to confirm each move; see [Confirm Element Moves](../settings/user-settings#confirm-element-moves)
- **Right-click** for the context menu (press and hold on a touch screen)

#### Tree Context Menu

Right-click an element in the tree, or press and hold it on a touch screen, for:

- **Open Document** (documents and other items) or **Open Folder** (folders)
- **New Element** (folders only, with write access) — create something inside the folder
- **Convert to Scene** / **Convert to Note** (prose documents, with write access)
- **Write as Conversation** / **Write as Prose** (prose documents, with write access)
- **Rename** and **Move to Trash** (with write access). See [Deleting Documents](./documents#deleting-documents)
- **Pin** / **Unpin** (project owner only)

Do the same on the empty space below the tree for **New Element** (at the top level of the project) and **Search in Project**.

### Pinning

Pin the elements you go back to all the time, such as an outline, a style sheet or a main character, so they are one click away.

- **To pin**, right-click an element in the project tree (or its tab) and choose **Pin**. On a touch screen, press and hold it.
- **To unpin**, do the same and choose **Unpin**.

Pinned elements appear in a **Pinned** section above the project tree and in a **Pinned** column on the Home tab (unless it was [customized](./project-home-page) to leave them out), in the order they were pinned. Click one to open it.

Pins belong to the project, not to you: every collaborator sees the same list, and it is kept when you reload or come back later. Only the project owner can pin and unpin. Neither section is shown while nothing is pinned.

### Navigator Toolbar

At the top of the navigator, you'll find:

- **Home** — Return to the project home tab
- **Search in Project** — Open [Project Search](./project-search) (`Ctrl/Cmd + Shift + F`)
- **Collapse Sidebar** — Shrink the navigator to a narrow icon strip (desktop)

### Creating Elements

At the bottom of the project tree is the **Create** button (shown when you have write access). It adds a new element after the one you are viewing, or at the top level if nothing is selected. To create inside a folder, right-click the folder and choose **New Element**. See [Managing Documents](./documents#creating-documents).

### Bottom Navigation

At the bottom of the navigator, you'll find quick access to:

- **Media Library** — Manage project images and files
- **Publishing** — Your publish plans and exports
- **Activity** — Recent changes in the project (only when connected to an Inkweld server)
- **Trash** — Restore deleted items or remove them for good (with write access). See [The Trash](./documents#the-trash)
- **Project Settings** — Configure project options, tags, templates, and export or import the project
- **Exit Project** — Return to the bookshelf

## User Menu

The user menu appears in the top-right corner of the interface. Click your avatar (or initials) to access:

- **Messages** — View system announcements (Server profile)
- **Admin** — Access the admin dashboard (if you're an administrator)
- **Theme** — Switch between light, dark and follow-system
- **Settings** — Your account, appearance and other preferences. See [User Settings](../settings/user-settings)
- **About Inkweld** — Version, changelog and licenses
- **Keyboard shortcuts** — List every shortcut
- **Take a tour** — A short introduction to the page you are on
- **Log out** — Sign out of your account (Server profile)

The menu header shows the profile you are using, with a button to switch or manage profiles. With a Browser or Cloud Sync profile you can also move up from here; see [Profiles](../getting-started/client-mode#profiles-switching-adding-and-upgrading).

## Mobile Layout

On mobile devices, the interface adapts for touch:

- **Hamburger menu** opens the project navigator as a slide-out panel
- The navigator includes all navigation options in one place
- Wherever this guide says right-click in the project tree or on a tab, **press and hold**. Move your finger while you hold it and you drag the item instead
- To drag a card or a row on the page of a folder, press and hold it first. A finger that moves at once scrolls
- To read what a button or an icon is for, rest your finger on it. A finger that moves scrolls
- Tap outside the panel to close it
- The content area takes the full screen width

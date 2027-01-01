---
id: dashboard
title: The Bookshelf
description: Your personal library of writing projects in Inkweld.
sidebar_position: 3
---

import ThemedImage from '@site/src/components/ThemedImage';

# The Bookshelf

The Bookshelf is your home in Inkweld — a visual library of all your writing projects, displayed as a collection of book covers.

## Your Project Library

When you log in, you'll see your projects displayed as book covers on a virtual bookshelf:

<ThemedImage
  src="/img/generated/bookshelf-desktop"
  alt="Inkweld bookshelf showing project covers"
/>

### Project Covers

Each project appears as a book cover on the shelf:

- **Custom covers** — Upload your own cover image for a personalized look
- **Generated covers** — Projects without a custom cover display a styled placeholder with the project title

### Collaboration Indicator

Projects shared with you by other users display a **group icon** badge, making it easy to distinguish your own projects from collaborative ones. Hover over the badge to see who shared the project with you.

## Navigation

### Top Bar

The top bar gives you quick access to:

- **Search** — Find projects by title, description, URL name or owner (on a phone, tap the search icon first). Projects shared with you can't be found by description
- **Sync All** — With a Server profile, brings every project you have downloaded to this device up to date with the server (see below)
- **Sort** — Choose how projects are ordered (see below)
- **+ Create** — Opens a menu with **New Project** and **Import Project**. See [Creating Your First Project](./first-project) and [Import & Export](../organizing/import-export)
- **User menu** — Your avatar opens a menu with your profile and a button to switch profiles, theme buttons, **Settings**, **About Inkweld**, **Keyboard shortcuts**, **Take a tour**, and (with a Server profile) **Messages** and **Log out**. Administrators also see **Admin**

### Sorting

Click the sort button (the icon with horizontal lines) and pick one of:

- **Recently updated** (the default)
- **Recently created**
- **Title (A–Z)**

Inkweld remembers your choice on this device. Projects you have pinned always stay at the top.

### Pinning, Downloading and Deleting

Each project cover has a **⋮** menu (**Project options**):

- **Pin to top** / **Unpin** keeps favourite projects first, whatever the sort order. Pins are remembered on this device.
- **Download to this device** / **Deactivate on this device** (server and Cloud Sync profiles) — projects that live on a server or in your cloud storage appear as covers first and are downloaded in full only when you open them or choose Download. Deactivating removes the local copy from this device only; you can download it again at any time. Before it asks, Inkweld sends whatever only this device has. If something can't be sent, the question lists it, and you have to type `DELETE` to go on.
- **Delete project** (projects you own) — asks you to type the project's URL name (its slug) to confirm.

With a Server profile you can start several downloads one after the other: Inkweld fetches them in turn, and each cover shows how far its project is. If a download is cut short, because you close Inkweld or lose the connection, Inkweld goes on with it once it is open and online again.

### Without a Connection

The bookshelf shows the projects that this device knows, your own and those that others share with you. You can open and edit the ones you have downloaded; the rest stay greyed out until you are back online.

If Inkweld knows only the shared ones, a line above them says that your own projects couldn't be loaded. Click **Retry** there to ask for them again.

### Sync All

With a Server profile, **Sync All** updates every project you have downloaded to this device. It first asks the server which documents have changed, so projects with nothing new are quick. While it runs the button shows a progress percentage; click it to cancel. If some of a project can't be synced, the rest of it is synced all the same, and its cover says what is missing, for example **2 documents not synced**. Click **Sync All** again later to fetch it. Sync All also refreshes the project list, so projects you created on another device appear. If you are offline or have no downloaded projects, a message says so. The button is not shown with a Browser or Cloud Sync profile.

### Projects Deleted on Another Device

When you delete a project on one device, your other devices remove their copy too, and a message on the bookshelf tells you. A copy that may hold something that was never synced stays, and a card asks whether to **Keep as a new project** or **Delete from this device**. See [Deleting a Project](../settings/project-settings#on-your-other-devices).

### Pending Invitations

When someone invites you to collaborate, a **Pending Invitations** section appears above your projects. Each invitation shows the project, who owns it and the role you were offered. Choose **Accept** to add the project to your bookshelf, or **Decline** to dismiss it. See [Sharing & Collaborators](../collaboration/sharing).

### Announcements and Messages

Announcements are notices from your server's administrators.

- Visitors who are not signed in see the latest announcements on the welcome page.
- Once you are signed in to a Server profile, they arrive in your **Messages** page. Choose **Messages** in the user menu; a badge shows how many are unread. Click **Mark all as read** at the top to clear the badge.

### About

**About Inkweld** in the user menu shows the version you are running and a **View Changelog** button listing what changed in recent releases, plus the open-source licenses Inkweld uses.

When a new version is ready, Inkweld shows its version number and main changes and asks whether to **Update** now or **Later**.

### Mobile View

On a phone or small tablet the bookshelf uses the same grid of covers with fewer columns, and the search field becomes an icon in the top bar. Pull down on the list to refresh it.

<ThemedImage
  src="/img/generated/bookshelf-mobile"
  alt="Inkweld bookshelf on mobile"
/>

## Opening a Project

Click any project cover. It lifts to fill the screen, with the title, description and size of the project. Click **Begin** (or anywhere on the cover) to open the project, or the **✕** to put it back.

If the project isn't on this device yet, the button reads **Download to this device** instead. Once it is open you land on the project's [Home tab](../organizing/project-structure#home-tab).

## What's Next?

Ready to start your first project? Head to [Creating Your First Project](./first-project) to learn how.

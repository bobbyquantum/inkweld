---
id: local-first-design
title: Local-First Design
description: Understanding how Inkweld stores and syncs your data using a local-first architecture.
sidebar_position: 8
---

# Local-First Design

Inkweld uses a **local-first architecture**—your data is stored in your browser first, then synced to the server when connected. This means you can work without an internet connection and never lose your work.

## How It Works

### Everything Starts Local

When you work in Inkweld, all data is saved to your browser's **IndexedDB** immediately:

- **Project elements** (folders, documents, worldbuilding entries)
- **Document content** (the text you write)
- **Worldbuilding schemas** (custom templates you create)
- **Relationships and tags**
- **Publish plans**
- **Media files** (images, covers)

This happens automatically—you don't need to "save" manually.

### Syncing (When Connected)

How far your work travels depends on your [mode](../getting-started/client-mode):

- **Browser** — nothing leaves this browser. There is nothing to sync.
- **Cloud Sync** — Inkweld mirrors your projects into your own Dropbox, Google Drive or Nextcloud a few seconds after you stop typing, about once a minute while the app is on screen, and whenever you open or return to it. Use **Sync now** in the user menu to push and pull immediately.
- **Inkweld Server** — Inkweld syncs your changes to an Inkweld server over a live WebSocket connection. This adds backup on the server, access from several devices and real-time collaboration with other users.

In every mode, **local storage happens first**, so even if the connection drops, your work is safe.

## Connection States

While you work in a project, Inkweld shows the connection state in a slim bar at the bottom of the project tree. The bar only appears when something needs your attention: it stays hidden while everything is synced, and with a Browser profile. When the sidebar is collapsed, the same state shows as a single icon.

| Icon             | Status                    | Meaning                                                                                      |
| ---------------- | ------------------------- | -------------------------------------------------------------------------------------------- |
| Cloud with check | **Connected**             | Synced with the server (no bar is shown in the expanded sidebar)                             |
| Cloud with slash | **Offline**               | Working locally; changes are saved to your browser and will sync when the connection returns |
| Warning          | **Connection Failed**     | Cannot reach the server (hover for the last error)                                           |
| Folder           | **Saved in this browser** | Browser profiles only: there is no server, so nothing is waiting to sync                     |

:::note[No "Reconnecting" State]
When the connection is interrupted, Inkweld shows **Offline** rather than a separate reconnecting state. The retry button spins while it tries again, and the app keeps working normally with local data.

If your server can't be reached when you start Inkweld, for example because it runs at home and you are away, your projects open after a few seconds with what is stored on this device.
:::

Each open document also has a small sync dot in the editor's status bar, so you can check a single document.

### Media Sync

Images and other media files sync separately from your text. On a server, open **Project Settings** and look in the **Sync** section for **Media Library Sync**:

| Item               | Meaning                                                     |
| ------------------ | ----------------------------------------------------------- |
| **Server**         | How many media files (and how much space) are on the server |
| **Local Cache**    | How many are stored on this device                          |
| **Needs Download** | Files on the server that this device doesn't have yet       |
| **Needs Upload**   | Files on this device the server doesn't have yet            |
| **Last Checked**   | When Inkweld last compared the two                          |

While files download, a progress bar and a percentage appear. When both "Needs" counts are zero, all media is synced. **Refresh Status** compares again, **Download All** fetches every missing file and **Upload All** sends the files the server lacks. If your server limits how much each account can store, uploads of new media can pause while you are over the limit; the files stay safe on your device.

### Retrying Connection

If you are Offline and want to force a reconnection attempt:

1. Click the **Retry sync** button (the circular arrow) in the bar at the bottom of the project tree
2. A **Reconnecting…** message appears briefly
3. You then see either **Reconnected successfully**, or a message that the server couldn't be reached and you are still working offline with changes saved locally

This is useful after regaining internet access or if you want to verify you're connected. In Cloud Sync mode the same button runs a sync with your cloud storage.

If the Cloud Sync status reads **paused, update Inkweld to keep syncing**, another device has synced the folder with a newer version of Inkweld. Your changes are kept on this device until you update the app here.

## What Syncs When

### Opening a Project

When you open a project:

1. **Local data loads first** from IndexedDB (instant)
2. **WebSocket connects** to the server (with a Server profile)
3. **Two-way sync** merges any changes from other devices

This means you see your content immediately, even if the server is slow or unavailable.

### While Working

As you work, changes sync continuously:

- **Edits** sync as you type (debounced for efficiency)
- **Structure changes** (creating folders, moving elements) sync immediately
- **Metadata** (project title, element names) syncs as you change it

### Offline Edits

If you make changes while offline:

1. Changes save to IndexedDB immediately
2. When you reconnect, changes sync automatically
3. **Conflict resolution** uses CRDT (Conflict-free Replicated Data Types)

### Sync All on the Bookshelf

With a Server profile, the Bookshelf header has a **Sync All** button. It syncs every project you have downloaded to this device (an "activated" project) with the server, one after the other. While it runs, the button shows a percentage; click it to cancel.

If some of a project can't be synced, for example because the connection drops for a moment, its cover says how many documents or files are missing. Everything else in the project is up to date. Click **Sync All** again later to fetch the rest.

Sync All is quick even for large projects because Inkweld first asks the server which documents have changed since last time. A document is skipped only when it hasn't changed on the server **and** you haven't edited it on this device since the last sync. Anything that changed on either side is synced, and when Inkweld can't tell, it syncs the document to be safe. So a Sync All can only ever do extra work, never skip an edit.

Sync All also refreshes the project list, so projects you created on another device appear. If you are offline, or no project has been downloaded to this device yet, clicking it shows a message saying so.

### Leaving a Project with Unsynced Changes

If you leave a project while some changes haven't reached the server yet, Inkweld asks **Unsynced Changes** and offers **Stay** or **Leave**. Choose **Stay** to give it a moment to finish syncing. If you choose **Leave**, your changes remain in your browser and sync the next time you open the project while connected.

## Conflict Resolution

Inkweld uses **Yjs**, a CRDT library, to handle concurrent edits. This means:

- Multiple people can edit the same document simultaneously
- Offline edits merge cleanly when reconnecting
- No manual conflict resolution required

### How Merging Works

CRDTs track the _intention_ of each edit, not just the result. When merging:

- Insertions are preserved from both sources
- Deletions are respected
- The final document contains all intended changes

For example, if you add a paragraph offline while a collaborator adds a different paragraph online, both paragraphs appear in the merged document.

### Timelines, Canvases, Templates and Plans

What isn't running text is merged piece by piece: timelines, canvases, scene details, templates, publish plans, tags, generators, calendars, pinned items and the home page. If you add an event to a timeline offline while a collaborator adds another one online, the timeline has both. If you give a publish plan a new title while they add a chapter to it, the plan has the new title and the chapter.

When both of you change the _same_ piece before your devices have synced, the later change counts. A piece is, for example, one event of a timeline, one object on a canvas, one field of a template, one chapter of a plan or one setting. The same goes for something that one of you deletes and the other changes.

A whole template, plan, tag, generator or calendar is different. When one of you deletes it and the other changes it before your devices have synced, it stays, whichever came last. Delete it again if nobody needs it.

Canvases in a project on a server are the exception. When both of you change the _same_ object of such a canvas before your devices have synced, one of the two changes stays, but not always the later one.

### Edge Cases

In rare scenarios with simultaneous edits to the _exact same text_:

- Characters may interleave
- Review the content after reconnecting
- Use [document snapshots](./documents#document-snapshots) to restore earlier versions if needed

A device that has been offline for more than three months can bring back things that were deleted from a timeline, a canvas or a list in the meantime. Delete them again after it has synced.

### When a Project Was Renamed or Deleted Elsewhere

The copy on a device belongs to one project, whatever happens to its URL on another device. The next time this one is online:

- **The project was renamed:** the copy moves to the new URL, with everything you wrote offline. If you have the project open, you stay in it and are told the new URL.
- **The project was deleted:** the copy is removed from this device too, and a message tells you.
- **The project was deleted, but the copy may hold something that was never synced:** the copy is kept, and a card on the bookshelf asks what to do with it. **Keep as a new project** makes a project of its own from it, and **Delete from this device** removes it for good.
- **The project was deleted, and another one has its URL now:** the copy and the new project stay apart, and the card asks about the copy.

With Cloud Sync, two devices can also each start a project with the same URL name before they have synced. The one that syncs later then gets a number at the end of its URL (`my-novel-2`), so you keep both.

## Browser Storage

### Where Data Lives

Inkweld stores data in your browser using:

| Storage Type     | Purpose                                      |
| ---------------- | -------------------------------------------- |
| **IndexedDB**    | Documents, elements, media files, sync state |
| **LocalStorage** | App configuration, user preferences          |

### Storage Limits

Modern browsers allocate generous storage limits:

| Browser | Typical Limit                     |
| ------- | --------------------------------- |
| Chrome  | Up to 60% of available disk space |
| Firefox | Up to 50% of available disk space |
| Safari  | ~1GB (may prompt for more)        |

For most writing projects, you'll never approach these limits.

Each profile on a device keeps its own copy of its projects, so removing or switching one profile doesn't touch the others.

### Clearing Storage

If you clear your browser's site data, **you will lose unsynced changes**, and with a Browser profile that means your projects. Before clearing:

1. Make sure nothing is waiting to sync (no Offline bar, and **Connected** on a Server profile)
2. Or [export your project](./import-export) as a backup

### When the Browser Deletes by Itself

A browser can also delete what a website has stored without anybody asking for it:

| Browser                                        | When                                                                                                 |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Safari, and every browser on an iPhone or iPad | You have used the browser on 30 days without opening Inkweld (7 days in Safari 17 and older)         |
| Chrome, Edge and Firefox                       | The disk is nearly full. The websites that you haven't opened for the longest time are deleted first |
| A private or incognito window of any browser   | You close it                                                                                         |
| A browser set to delete site data on closing   | You close the browser                                                                                |

With a Cloud Sync or Server profile you only lose what wasn't synced yet. The projects of a Browser profile exist nowhere else, so they are gone for good.

That is why Inkweld asks the browser to keep them when you open a project in a Browser profile. Firefox passes the question on to you once: choose **Allow**. Chrome and Edge decide by themselves, and are more likely to agree when you use Inkweld often or have [installed it](../getting-started/install-app). Safari doesn't agree in a tab. There the bookshelf says **This browser can delete your projects**, and the message comes back a month after you close it.

Any of these keeps your projects safe:

- Choose **Connect to sync** in the user menu, so that they are also in your cloud storage or on a server.
- [Export](./import-export#exporting-a-project) every project from time to time, and keep the files somewhere else.
- Open Inkweld in that browser at least once a month, and click or type something.
- On an iPhone, an iPad or a Mac, [install the app](../getting-started/install-app#iphone-and-ipad). Safari never deletes what an installed app has stored, but the app starts empty, so take your projects along.

### When the Browser Doesn't Save

Sometimes a browser refuses to store what a website gives it. Mostly the disk is nearly full: Chrome and Edge store nothing more once less than about 1 GB of it is free. On an iPhone or iPad it can also happen for a moment when you come back to the app. Inkweld then keeps your changes in the open page and tries again, so you won't notice a short refusal.

If it lasts, a red bar at the top says **This browser isn't saving your changes**. Until it goes away, your latest changes exist only in that page:

1. **Keep the page open.** Don't reload it.
2. **Free some disk space.** Inkweld keeps trying, and the bar goes away as soon as everything is stored.
3. If the bar stays, [export the project](./import-export#exporting-a-project) and keep the file somewhere else. The export has the changes that aren't stored too. Then reload the page, because some versions of Safari only store again after that. If something is missing afterwards, [import](./import-export#importing-a-project) the file.

With a Server profile the bar only comes while the server can't be reached either. As long as you're connected, the server has your changes.

A bar that says **Another window renamed or removed this project** is about something else: you deleted or renamed the project in another window or tab, or removed its copy from this device. This page still shows the project, but keeps nothing you write from then on. Copy what you wrote since, and go back to the **Bookshelf**.

### When Something Can't Be Opened

If the browser can't read what it has stored, Inkweld says **This browser can't open this project right now** (or this document, or this entry) instead of showing it empty. Nothing has been deleted. Close other Inkweld windows, free some disk space or restart the browser, and choose **Try Again**. With a Server profile it also opens once you're connected.

### When the Browser Blocks Storage

Every browser has a setting that lets websites store nothing. Inkweld can't work like that, and says **Inkweld can't store anything in this browser** instead of showing your projects. Change the setting for all websites, or only for your Inkweld address, and reload the page:

| Browser                | Where the setting is                                                                                                                                                                                                        |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chrome                 | **Settings > Privacy and security > Site settings > Additional content settings > On-device site data**: choose **Allow sites to save data on your device**, or add your address to **Allowed to save data on your device** |
| Edge                   | **Settings > Privacy, search, and services > Cookies**: switch on **Allow sites to save and read cookie data**, or add your address to **Allowed to save cookies**                                                          |
| Firefox                | **Settings > Privacy & Security > Enhanced Tracking Protection**: choose **Standard**, or **Custom** without blocking all cookies                                                                                           |
| Safari on a Mac        | **Safari > Settings > Advanced**: switch off **Block all cookies**                                                                                                                                                          |
| Safari on iPhone, iPad | **Settings > Apps > Safari > Advanced**: switch off **Block All Cookies**                                                                                                                                                   |

On a computer that belongs to a school or a company, the administrator may have made this choice for you.

### If the App Gets Stuck

If Inkweld won't load or keeps misbehaving after a reload, you can wipe its local data and start fresh from the **Clear All Data** page at `/reset` on your Inkweld address (for example `https://your-inkweld-address/reset`). Click **Proceed and Clear Data** to confirm.

:::danger[This deletes local data]
It signs you out and removes everything Inkweld stored in this browser: cached covers and images, all offline project data, your session and your settings. Any unsynced changes are **permanently lost**. With a Browser profile that means all of your projects, so [export them](./import-export) first if you can. Projects already synced to a server or cloud storage can be downloaded again afterwards.
:::

## Choosing How Your Data Is Stored

The [three modes](../getting-started/client-mode) all use the local-first design described above. They differ in where else your work is copied:

### Browser

- **No server connection** at all
- All data stored only in your browser
- Use **Export** to back up projects

### Cloud Sync

- Your projects live in your browser and are mirrored to your own Dropbox, Google Drive or Nextcloud
- Works offline, syncs when connected
- Use it across devices without running a server

### Inkweld Server

- **Local-first** with sync to an Inkweld server
- Data exists in both browser and server
- Works offline, syncs when connected
- Enables collaboration and multi-device access

### Moving Up Later

You can move to the next step at any time from the user menu (your avatar, top right of the project tabs or the Bookshelf): a Browser profile shows **Connect to sync**, and a Cloud Sync profile shows **Move to a server**. See [Choosing Your Mode](../getting-started/client-mode) for the details.

:::tip
Even with an Inkweld Server, you're using the local-first architecture. The server is an additional sync target, not the primary storage location.
:::

## Best Practices

### Regular Backups

While Inkweld's local-first design protects against connection issues, you should still:

- **Export projects** periodically as backups
- Keep important projects synced to a server
- Use [publish plans](../publishing/publish-plans) to generate shareable files

### Before Traveling

If you'll be working without internet:

1. Download the project to this device if you haven't (**⋮ → Download to this device** on the Bookshelf) and wait until its cover stops showing the download progress. Being connected doesn't mean every document has arrived yet. If the cover then says that something is not synced, click **Sync All** to fetch it
2. Check that no **Offline** or **Connection Failed** bar is showing at the bottom of the project tree
3. If you need every image on a server project, click **Refresh Status** under [Media Sync](#media-sync) and check that **Needs Download** is zero. With Cloud Sync, let a sync finish instead: it brings the images too. A Browser profile already has everything on this device
4. You're ready to work offline

### Checking Sync Status

Look at the bar at the bottom of the project tree (or the icon, if the sidebar is collapsed). If you see:

- **Nothing** (or **Connected**): All changes are synced
- **Offline**: Working locally (changes will sync when reconnected)
- **Connection Failed**: Check your internet connection or whether the server is up
- **Saved in this browser**: Your projects live only in this browser, so keep your own [backups](./import-export)

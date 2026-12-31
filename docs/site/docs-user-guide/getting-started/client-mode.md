---
id: client-mode
title: Choosing Your Mode
sidebar_label: Choosing Your Mode
description: Choose between Browser, Cloud Sync and Inkweld Server when starting Inkweld.
sidebar_position: 1
---

import ThemedImage from '@site/src/components/ThemedImage';

# Choosing Your Mode

When you first open Inkweld, you'll see the mode selection screen. This lets you choose how you want to use the application.

:::tip[Pre-Configured Instances]
Some Inkweld instances are pre-configured to automatically start with a Server profile. If your instance has a fixed server URL configured in its build and auto-connect enabled, you'll skip this screen and go directly to the welcome page, where you can log in or register. Hosted instances can also enable mode selection (the preview deployment does this) — in that case you'll see this screen even though a server URL is pre-filled.
:::

<ThemedImage
  src="/img/generated/setup-mode-selection"
  alt="Mode selection screen showing the Browser, Cloud Sync and Inkweld Server options"
/>

## Three Ways to Use Inkweld

|                                         |      Browser      |                 Cloud Sync                  |         Inkweld Server          |
| --------------------------------------- | :---------------: | :-----------------------------------------: | :-----------------------------: |
| Where your writing lives                | This browser only | Your own Dropbox, Google Drive or Nextcloud |        An Inkweld Server        |
| Account needed                          |       None        |  Your Dropbox, Google or Nextcloud account  | Inkweld account on that server  |
| Works offline                           |        ✅         |         ✅ (syncs when back online)         |   ✅ (syncs when back online)   |
| Use on several devices                  |        ⬜         |                     ✅                      |               ✅                |
| Real-time co-editing, presence, cursors |        ⬜         |                     ⬜                      |               ✅                |
| Share projects with collaborators       |        ⬜         |                     ⬜                      |               ✅                |
| Version history & snapshots             |     ✅ local      |                  ✅ synced                  |            ✅ synced            |
| Media library & covers                  |        ✅         |                     ✅                      |               ✅                |
| Publishing (PDF, EPUB, HTML…)           |        ✅         |                     ✅                      |               ✅                |
| Server AI features, MCP access          |        ⬜         |                     ⬜                      | ✅ (if the server enables them) |
| Backup                                  |  Export archive   |     Continuous mirror + export archive      |     Server + export archive     |
| Move to another mode later              |        ✅         |                     ✅                      |               ✅                |
| Cost to run                             |       Free        |          Free (your storage quota)          |  Self-host, or a hosted server  |

The browser-based AI option, WebMCP, works with every mode. See [No AI or Allow AI](../ai-mcp/ai-preference).

The administrator of an Inkweld site can limit it to Server profiles only, or to Browser and Cloud Sync only. If an option is missing, a message on the screen says which kinds the site allows.

### Names you'll see

- **Browser**, **Cloud Sync** and **Inkweld Server** are the three ways to use Inkweld. Each profile you create is one of these kinds: a Browser profile, a Cloud Sync profile or a Server profile.

### Browser

**Your projects live only in this browser.**

- All your data is stored **in your browser** using IndexedDB
- No account, no server, nothing to sign up for
- Projects can be [**exported**](../organizing/import-export) as archive files for backup or sharing
- You can later move to Cloud Sync or connect to a server

Ideal for trying Inkweld, complete privacy, or writing on a single machine.

### Cloud Sync

**Keep writing across your devices using your own cloud storage.**

- Inkweld saves into its own folder in your cloud account: Dropbox (where it can only see that folder), Google Drive (a hidden app folder it cannot see past) or your own Nextcloud server
- Your projects still live in the browser and work offline; changes sync a few seconds after you stop typing, about once a minute while the app is on screen, and whenever you open or return to it
- Open Inkweld on another device, connect the same account, and your projects appear. Edits made on two devices before they sync are merged automatically
- A project you delete on one device goes from the others too, unless one of them [holds something that was never synced](../organizing/local-first-design#when-a-project-was-renamed-or-deleted-elsewhere)
- There is no Inkweld server and no Inkweld account involved

Ideal for a single writer with a laptop and a phone, or anyone who wants an off-device copy without running a server.

### Inkweld Server

**Connect to an Inkweld server for collaboration.**

- Your data syncs to a server for backup and access from multiple devices
- **Real-time collaboration** with other users, with presence and shared cursors
- User accounts with authentication
- Admin features for managing users and settings

Ideal for writing teams, and for anyone who wants sync that keeps running while their browser is closed.

## Setting Up Cloud Sync

Choose **Cloud Sync** (the button reads **Connect Cloud Storage**) and pick your provider.

:::note
**Nextcloud** is always offered. **Dropbox** and **Google Drive** appear only when the Inkweld you are using has been set up with an app key for them, which is a choice made by whoever builds or hosts it. If you only see Nextcloud, ask whoever runs your Inkweld whether Dropbox or Google Drive can be enabled.
:::

- **Dropbox:** you sign in on Dropbox's own page. Inkweld never sees your password; Dropbox hands back permission to use a single app folder.
- **Google Drive:** you sign in on Google's own page. Inkweld never sees your password; Google hands back permission to use a hidden folder that only Inkweld can read. Google's sign-in lasts an hour at a time and Inkweld renews it in the background; if your browser blocks that, a Google window may briefly open on your next click, and sync waits (keeping your edits) until it does.
- **Nextcloud:** you enter your server address, username and an app password. Your Nextcloud needs a one-time change to allow Inkweld to connect; see [Cloud Sync with Nextcloud](./nextcloud-sync).

Once you are connected:

- **First device:** Inkweld finds an empty folder and asks for a display name and username, prefilled from your account.
- **Another device:** Inkweld finds your existing folder and picks up the profile and project list automatically. Projects show as cards; open one to pull it onto that device.

The user menu shows the sync status and has a **Sync now** action.

If your storage doesn't take a file, because it is full or the file is too large, everything else is still synced. The menu then says **not everything is synced** and names the file and the reason. The file stays safe on this device, and Inkweld tries again later.

:::info[Permissions]
With Dropbox, Inkweld asks only for access to its own folder (`Apps/Inkweld`) and cannot see or change anything else in your account. With Google Drive, Inkweld asks only for its hidden app data folder: it cannot see the rest of your Drive, and you cannot browse its files either (use **Export** for a copy you can open). Remove that data from Drive settings → **Manage apps** → **Delete hidden app data**. With Nextcloud, the app password grants your normal file access, but Inkweld only touches the `Inkweld` folder; keep the password dedicated to Inkweld so it can be revoked on its own. You can revoke access at any time from the provider's security settings.
:::

## Setting Up a Browser Profile

If you choose **Browser**, you'll create a local profile:

<ThemedImage
  src="/img/generated/setup-offline"
  alt="Browser profile setup form"
/>

| Field            | Description                                                                                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Username**     | A short identifier (used in project URLs): letters a to z, numbers, hyphens and underscores; optional, defaults to `local`. It can't be changed later |
| **Display Name** | Your name as shown in the app; optional, defaults to `Local User`                                                                                     |

On the mode screen click **Start in Browser**, fill in these two fields, then click **Create Browser profile** to begin. Your profile is saved locally and you'll be taken to your bookshelf.

:::info[Data Storage]
With a Browser profile, your projects are stored in your browser's IndexedDB. Clearing browser data will remove your projects, so use the [**Export** feature](../organizing/import-export) to create backups. Safari, and every browser on an iPhone or iPad, can also [delete them by itself](../organizing/local-first-design#when-the-browser-deletes-by-itself) when you don't open Inkweld for about a month.
:::

## Connecting to an Inkweld Server

If you choose **Inkweld Server**, you'll enter your server's URL:

<ThemedImage
  src="/img/generated/setup-server"
  alt="Server connection form"
/>

Enter the full URL of your Inkweld server (e.g., `http://localhost:8333` for local development or `https://inkweld.example.com` for a hosted server).

Click **Connect to Server** to test the connection. If successful, you'll be taken to the welcome page to log in or register.

:::tip[Hosted Deployments]
If you're accessing a hosted Inkweld deployment (like one on Cloudflare Workers), the server connection is configured automatically — you won't see this setup screen.
:::

## Profiles: Switching, Adding and Upgrading

Each way of using Inkweld is a **profile**: one author identity in one place. A Browser profile is a username stored in this browser only; a Cloud Sync profile is one cloud account; a Server profile is one login on one Inkweld Server. You can have as many of each as you like, for example two Browser profiles `testuserA` and `testuserB`, two cloud accounts, or ten author accounts across several servers. Every profile keeps its own projects and settings on the device.

### Switching

Open the user menu (your avatar). The header shows who you are and where that profile lives, with a switch button beside it, the same idea as switching accounts on GitHub. Press it to see every profile on this device; pick one to switch, or choose **Add profile…** to come back to this screen and create another without touching anything you already have.

### Upgrading

A profile can move up when your needs grow. The user menu shows an upgrade button next to your connection status. On a Browser profile it reads **Connect to sync**; on a Cloud Sync profile it reads **Move to a server**. (Profiles on a server have nothing further to upgrade to, so the button does not appear.)

From a Browser profile choose **Connect to sync**:

- **Sync to your own cloud storage** (Dropbox, Google Drive or Nextcloud). Inkweld copies every project, setting and cover under the same username (shown but not editable, so project addresses stay the same), checks that everything arrived, opens the new cloud profile and starts syncing. Your other devices can then connect to the same account. Keep the page open while it copies, and don't write in another window meanwhile. If the page is closed, or the browser runs out of storage, you are still in your Browser profile with everything in it, and can connect again.
- **Move to an Inkweld server.** Log in or register, and your projects are copied to that server profile and sent to the server: chapters, characters, pictures and snapshots. Keep the window open meanwhile, and don't write in another one. If something doesn't arrive, Inkweld names it and lets you try again. If you close it once the page says **Syncing to Server**, Inkweld sends the rest the next time you open the server profile while online and signed in, and the copy in the old profile stays there: don't go on writing in it. Projects from Cloud Sync also stay in your cloud storage and come back on that profile's bookshelf. Files you published before stay on this device; publish again to share them from the server. This adds live collaboration and sharing.

A Cloud Sync profile can move to a server the same way with **Move to a server**.

Upgrading deletes nothing: the old profile stays in the list, with a note of where its projects went and under which username, until you remove it. From then on the two are separate, and what you write in the old profile doesn't reach the new one. If you have Inkweld open in another window during the move, that window asks whether to switch. What you wrote there while the projects were being copied may be missing in the new profile. After a move to a server, a project you still have open there is no longer on that profile's bookshelf: don't go on writing in it. The projects take up space twice until you remove the old profile, so do that under **Manage profiles…** once you have seen that everything arrived and synced.

After **Connect to sync**, the Bookshelf of the Browser profile says that its projects are the old copies, and takes you to the current ones. You also get there when you remove the Cloud Sync profile from this device. If you choose **Connect to sync** once more for the same account, Inkweld first offers to open the projects as they are in your cloud storage now, instead of copying the old ones again.

One cloud account can hold several authors. When you connect an account that already has Inkweld profiles in it, you are asked whether to **continue as** one of them (your projects from that author appear on this device) or **add a new profile** that keeps its own projects in the same account. If you connect a Browser profile to sync and the account already has an author with the same username, any projects that share an address are listed so you can give the copies a new one before anything is written; nothing is overwritten.

Two profiles on one device can't be joined. If the device already has a Cloud Sync profile of the same author in the same account, Inkweld says so and copies nothing. To bring over a project, [export](../organizing/import-export) it from the Browser profile and import it in the cloud profile. If the cloud profile is empty, you can also remove it and connect again.

### Managing

**Manage profiles…** (in the switcher) opens the full list, where you can:

- Switch, upgrade, or move Browser projects into a server profile
- **Remove** any profile, including the current one (except a server profile that is built into the app). This removes it and its data from the device only. Servers and cloud folders are untouched. A Browser profile's projects may exist nowhere else, so that one asks you to type `DELETE`.
- Before you are asked to confirm the removal of the server or cloud profile you are using, Inkweld sends whatever only this device has. If something can't be sent, the question lists it and asks you to type `DELETE`, too. That includes published files that never reached the server. A profile that you are not using can't be checked, so switch to it first if you are not sure.
- See **Storage on this device**: what each profile stores, plus any leftover data from old profiles, with a one-click clean-up
- **Reset this device**, which removes every profile and all Inkweld data from the browser

Logging in to a server profile as a different author automatically gives that author a separate profile, so two people sharing a browser never see each other's cached projects.

### Resetting Your Configuration

**Manage profiles… → Storage on this device → Reset this device** wipes everything and returns you here. Type `RESET` to confirm.

## Next Steps

If you chose a server, continue with [Account Setup](./account-setup) to create your account. With a Browser or Cloud Sync profile there is no account to set up — go straight to [The Bookshelf](./dashboard).

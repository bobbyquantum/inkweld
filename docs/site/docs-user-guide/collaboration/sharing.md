---
id: sharing
title: Sharing Projects
description: Invite collaborators, manage their access, or share a public read-only link to a project.
sidebar_position: 3
---

# Sharing Projects

Project owners can invite other people to collaborate, or turn on a [public link](#public-project-link) that lets anyone read the project. Open **Project Settings** at the bottom of the project sidebar and choose the **Collaboration** section.

:::info
Sharing needs an **Inkweld Server** profile. With a Browser or Cloud Sync profile the Collaboration section only says that it requires a server connection.
:::

## Access Levels

| Role       | What they can do                                                                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Owner**  | Everything. The only role that sees the **Collaboration**, **MCP** and **Danger Zone** sections: invite and remove people, change roles, rename or delete the project |
| **Admin**  | Edits content and the project's templates, tags and other configuration, but does not manage collaborators or delete the project ("Full access including settings")   |
| **Editor** | In the app, currently the same as an Admin ("Can view and edit content")                                                                                              |
| **Viewer** | Browse and read all content, with no editing ("Can view project content")                                                                                             |

:::note[Who manages the collaborator list?]
In the app, only the project owner sees the Collaboration section, so inviting people, changing roles and removing people are owner tasks. Admins and Editors can both change the project's templates, relationship types, tags and other shared settings, so give those roles only to people you trust with them.
:::

## Inviting Collaborators

1. Open your project and go to **Project Settings → Collaboration**
2. Click **Invite collaborator**
3. Enter their **Username** and choose a **Role** (Viewer, Editor or Admin); each choice shows a short description
4. Click **Send Invitation**

The invited person sees the invitation under **Pending Invitations** on their bookshelf, with **Accept** and **Decline** buttons. Once they accept, the project appears on their bookshelf with a group badge and they can work in it according to their role.

## Managing Collaborators

The Collaboration section lists everyone invited, with a count of those who have joined and a badge for invitations still **Pending**. Each row shows who they are, when they joined (or when and by whom they were invited), and lets you:

- **Change their role** using the dropdown on the row. The change takes effect straight away, even for people who have the project open. They see a short message when it changes whether they can edit.
- **Remove them** with the remove button (person icon) to revoke access immediately.

### When someone wrote offline and is a Viewer now

If you make someone a Viewer while they are writing without a connection, the project doesn't take those changes any more. Nothing is lost: what they wrote stays on their device. When they are back online, a bar at the top of the page tells them that it is only there, and **Show** lists the documents.

- If you want their text, make them an Editor again. It is added while they have the project open on that device.
- If they don't need it, they can choose **Discard my changes** in the list. Other windows with the project should be closed first, as an open one brings the changes back. They then see the project as everyone else does.

### Connected apps

AI apps that someone has connected through OAuth/MCP appear separately under **Connected apps**, with the person who authorised them and the role granted. Use **Manage apps** to review or revoke them under your Authorized Apps settings.

## Public Project Link

A public link lets anyone read the project in a browser, without an account. It is off until the owner turns it on.

1. Go to **Project Settings → Collaboration**
2. Under **Public project link**, turn on **Public access**
3. Copy the link that appears, or open it in a new tab to see what readers see

:::warning[Everything in the project is included]
Readers can open every document, note, worldbuilding element and canvas, and the media library, not only finished chapters. If you want to share only a finished book, [publish it](../publishing/publish-plans) instead.
:::

Photos you added with version 1.0.0-beta.12 or earlier can still say where they were taken. See [Notes in photos](../media/library#notes-in-photos).

The page is a live, read-only view of the project, so readers see your changes as you make them. They cannot edit anything, and they do not see Project Settings, Publishing or snapshots.

While public access is on, two more switches appear. Both are off until you turn them on:

- **Show comments**: readers can see the comments on each document
- **Show activity**: readers can open the project's [activity feed](./activity-and-stats#project-activity-tab). Comment events are left out unless **Show comments** is on too, and readers never see which files you published or who was invited or removed

Inkweld remembers both switches when you turn **Public access** off, so check them when you turn it on again.

To stop sharing, turn **Public access** off. Anyone who opens the link then sees "This project is not public".

## Requirements

To invite someone as a collaborator:

- Collaborators must have an account on the same Inkweld instance
- Their account must be active (approved, if user approval is enabled)
- You need to know their exact username

## Troubleshooting

**Can't find a user to invite?**  
Verify the exact username spelling. The user must already have an account on this instance.

**Collaborator can't access the project?**  
Check that their row shows a **Joined** date rather than a **Pending** badge, and that their account is active. Try removing and re-inviting them.

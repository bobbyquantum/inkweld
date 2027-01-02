---
id: activity-and-stats
title: Activity & Writing Statistics
description: Track per-project activity and view your writing statistics across all your projects.
sidebar_position: 4
---

import ThemedImage from '@site/src/components/ThemedImage';

# Activity & Writing Statistics

Inkweld keeps a running log of meaningful actions inside each project, and aggregates your daily word counts so you can see how your writing has progressed over time.

:::info[Online-only feature]
Activity and writing statistics are recorded server-side and require a hosted Inkweld instance. They are **not available with a Browser or Cloud Sync profile**: the profile-page widget and activity grid and the project Activity tab are hidden when there is no server.

The writing-statistics widget is only shown to you. The project Activity tab is for people with access to the project, unless the owner has turned on a [public link](./sharing#public-project-link) with **Show activity**. The profile activity grid follows two settings of its owner: [profile visibility](../settings/user-settings.md#public-profile) and the separate level for writing activity below it. Only when both are public can anyone see it, including visitors who are not signed in.
:::

## What Is Counted

All the figures on this page come from one record of who has written how many words, where and when:

- **Words are counted as in the [status bar](../writing/editor#the-status-bar)** of the editor. A link, a comment or a suggestion on a sentence adds nothing.
- **Every word belongs to the person who wrote it.** What a co-author writes while you have the same chapter open is theirs, and a second window or device of yours counts nothing twice.
- **What a connected AI tool writes belongs to nobody.** The [feed](#project-activity-tab) still shows what the tool has done.
- **Deleting never lowers your figures.** Only words that you take out again soon after writing them, within a quarter of an hour or so, are left out.
- **New words appear once you close the chapter**, and about every quarter of an hour while you go on writing.
- **A day begins at midnight where you are**, in your browser's time zone. A late-night session lands on the day you actually wrote it. One that lasts past midnight is split where your words were last counted, so those from the minutes around midnight can land on the new day.

## Writing Statistics Widget

A summary card appears on your own profile page (visit `/<your-username>`, e.g. by clicking your avatar). It shows, for the last 30 days:

- **Words** — what you have written yourself, in all projects that you own or work in. What co-authors write in them isn't added
- **Active days** — the number of days on which you have written
- **Projects** — in how many projects you have written in the window
- **Best day** — your highest daily word count
- **Recent activity** — the most recent events from any of your projects, each linking to the relevant project

<ThemedImage src="/img/generated/writing-stats-widget" alt="Writing-stats widget" />

If the statistics endpoint is unreachable the widget hides itself rather than showing a broken state, so the rest of the profile page remains usable. The widget is only shown on your own profile — other visitors see the [activity grid](#profile-activity-grid) instead, if you have made it visible.

## Profile Activity Grid

Your profile page also shows a year-at-a-glance grid of your writing, one square per day, shaded by how many words you wrote. It works like the contribution graph on code-hosting sites:

- **Darker squares** mean more words. Shading is relative to your own year, so a light square on a prolific year may still be a good day.
- **Hover a square** to see the exact word count and how many writing sessions it came from. A session lasts until you stop writing for half an hour.
- **Pick a year** from the list beside the grid to look back at earlier years. The list runs from the first year you wrote in Inkweld to the current one.
- **Active days**, **day streak** (consecutive days ending today or yesterday) and **longest streak** are summarised above the grid. A streak that goes on over New Year counts in full.

<ThemedImage src="/img/generated/profile-activity-grid" alt="Profile activity grid" />

Only words you personally wrote are counted, across every project you own or collaborate on — collaborators' words in your projects appear on _their_ grid, not yours.

Who can see the grid is up to you: see [Public profile](../settings/user-settings.md#public-profile).

## Project Activity Tab

Inside each project the sidebar has an **Activity** entry. Selecting it opens an append-only feed of every meaningful change made to that project, newest first.

### Project writing statistics

A **Writing Stats** summary sits at the top of the Activity tab and covers the last 30 days for this project only:

- **Words** — net positive words written in the project
- **Active days** — distinct days that recorded any writing
- **Per active day** — average words written on those active days
- **Best day** — the single highest-output day, with its date shown beneath the figure

Below the figures, a bar sparkline shows daily output across the whole window, with one bar per day (hover a bar for its date and word count). When more than one person has contributed, a **Contributors** breakdown lists the top five by word count with their share of the total. Until any words are recorded the card shows a short hint instead of zeros.

The summary reloads together with the feed when you press the refresh button, and hides itself if the statistics endpoint is unreachable so the feed remains usable.

The feed records:

| Event                     | Description                                                                                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Document edit             | An edit to a document. Edits by the same person to the same document within a few minutes are combined into one entry |
| Snapshot created          | A snapshot was saved                                                                                                  |
| Comment thread            | A new [comment](./comments) thread was opened                                                                         |
| Comment reply             | A reply was added to an existing thread                                                                               |
| File published            | A document was exported / published                                                                                   |
| Element created           | An item was added to the project: a document, folder, worldbuilding element or canvas, for example                    |
| Element renamed           | An item was renamed                                                                                                   |
| Element moved to Trash    | An item was moved to the project's [Trash](../organizing/documents#the-trash)                                         |
| Element restored          | An item was put back from the Trash                                                                                   |
| Element deleted           | A connected AI tool deleted an item, which skips the Trash                                                            |
| Items reorganized         | "reorganized items": elements were moved, reordered or sorted                                                         |
| Tags updated              | "updated tags on" an element                                                                                          |
| Worldbuilding updated     | "updated worldbuilding on" an element                                                                                 |
| Relationship created      | "created a relationship involving" an element                                                                         |
| Relationship deleted      | "deleted a relationship involving" an element                                                                         |
| Collaborator invited      | An invitation was sent                                                                                                |
| Collaborator joined       | An invitation was accepted                                                                                            |
| Collaborator role changed | A collaborator's permissions changed                                                                                  |
| Collaborator removed      | A collaborator was removed from the project                                                                           |

Five of these (items reorganized, tags updated, worldbuilding updated, relationship created and relationship deleted) are recorded only when the change is made through a connected AI tool over [MCP](../ai-mcp/mcp-clients). Edits you make by hand in the app do not add them to the feed.

Each entry shows the actor, the affected entity, and a human-readable timestamp (with the exact time in a tooltip). A comment and a snapshot stand there with the document that they belong to. Click the name of a document or element to open it; what has been deleted since has no link. What a connected AI tool has done stands under the name of the person who connected it. Older entries can be loaded on demand via the **Load more** button at the bottom of the feed.

### Refreshing the feed

The activity feed is fetched once when you open the tab. Use the refresh button in the tab header to pull the latest events (and the latest writing statistics) without leaving the page.

### Error handling

If the activity API is briefly unreachable an inline error message and a **Retry** button appear. Activity events are stored permanently — retrying once the connection recovers will load the full backlog.

## Privacy

- Activity events are scoped to the project. Only people who can already access the project (the owner and collaborators who have joined) can see its activity feed, unless the owner turns on **Show activity** for the project's [public link](./sharing#public-project-link).
- The cross-project profile widget only ever shows your own projects and projects you collaborate on.
- Events include your displayed username at the time of the action; renaming your account does not rewrite history.
- There is currently no way to delete individual activity events. Deleting a project removes its activity log entirely.

---
id: timeline
title: Timeline
description: Plot events, eras and character arcs on custom time systems, including fantasy calendars.
sidebar_position: 6
---

import ThemedImage from '@site/src/components/ThemedImage';

# Timeline

The Timeline element gives your story a plottable chronology. Drop events onto named tracks, group stretches of history into coloured eras, and do it all against either the real‑world Gregorian calendar or a bespoke fantasy calendar of your own design.

<ThemedImage
  src="/img/features/timeline-tab-overview"
  alt="A timeline element open in the editor showing tracks, events, and an era band"
/>

## Creating a Timeline

1. Right‑click in the **Project Tree** sidebar and choose **New Element** (or click **Create** below the tree)
2. Pick **Timeline** in the **Create New** dialog
3. Give it a name (e.g., "Main Timeline", "Villain Arc", "Age of Empires") and click **Create Timeline**

The timeline opens in its own project tab and asks you to **choose a time system** before you can add anything. If you haven't installed any time systems yet, it offers an **Open time system settings** button — see [Time Systems](#time-systems) below.

## The Interface

| Area                                 | Purpose                                                                             |
| ------------------------------------ | ----------------------------------------------------------------------------------- |
| **Toolbar** (top)                    | Add event / era, auto‑build from elements, zoom + fit                               |
| **Top band** (sticky)                | Era header strip and the top dateline                                               |
| **Tracks area** (middle, scrollable) | Named lanes holding events and era bands, plus **Add track**                        |
| **Bottom band** (sticky)             | Bottom dateline mirroring the top axis                                              |
| **Status bar** (bottom)              | The timeline's time system (with a lock icon) and counts of tracks, events and eras |

The top and bottom timeline bands stay pinned while you scroll vertically through tracks, so you never lose your sense of _when_ you're looking at.

<ThemedImage
  src="/img/features/timeline-tab-toolbar"
  alt="The timeline toolbar showing the add event / era buttons, auto-build, and zoom controls"
/>

## Time Systems

A **time system** defines the calendar your timeline uses. Your project needs at least one before you can set up a timeline. You can install a ready-made system, such as Gregorian, or design your own — including fantasy calendars with any number of subdivisions (e.g., _cycles / moons / nights_, _ages / seasons / days_).

### Picking a system

The first time you open a new timeline, a **Choose a time system** card appears. Pick one from the **Time system** list and click **Use this system**. (**Manage time systems** takes you to the project settings if you want to install or design another first.)

:::warning[A timeline's time system is locked]
Once you click **Use this system**, that timeline keeps its calendar for good: every event and era is stored against it, so switching would hide everything you had already placed. The status bar at the bottom shows the active system with a lock icon. To use a different calendar, create a new timeline and pick that calendar there.
:::

### Installing or designing a system

Open **Project Settings → Time Systems**.

- **Install template** adds a ready-made system: Gregorian (simplified), Relative Years, ISO Year, Fantasy: Seasons (4 × 90), Fantasy: 13 Moons × 28 Days, Sci-Fi: Stardate, or Sci-Fi: Mission Day.
- **Design custom system** opens an editor for your own. Pick a chip under **Start from a template** if you want a base to change.

In the editor you set:

| Setting             | What it does                                                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **System name**     | The name shown when you pick a system for a timeline                                                                                                      |
| **Units**           | The parts of a date, largest first (say, cycle, moon, night). Click a unit to set its name, how many fit in the unit above it, and whether it can be zero |
| **Display format**  | How dates are written. `{u0}` is the first unit, `{u1}` the second, and `{a0}` uses the first unit's override name. For example `C{u0} M{u1} N{u2}`       |
| **Parse separator** | The character between units when a date is read from an element's date field                                                                              |

A unit can also have **Overrides**, which name a particular value or give it more or fewer sub-units than usual. That is how you make month 2 _February_ with 28 days. **Input** chooses whether people type the unit as a number or pick it from a dropdown.

Check the **Preview**, then click **Create system**. You can edit or remove installed systems from the same settings page.

The Worldbuilding demo project ships with the _Moonveil Reckoning_ fantasy calendar as an example.

## Tracks

Tracks are horizontal lanes that group related events — one track for main‑story beats, one for villain movements, one for background world events, and so on.

| Action             | How                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------- |
| **Add a track**    | Click **Add track** at the bottom of the left column; you'll be prompted for a name |
| **Rename a track** | Click the track's label in the left column; the prompt pre‑fills the current name   |

A new timeline starts with one track. Tracks can't be deleted or reordered, and Inkweld picks each track's colour, which new events on it take.

Tracks span the full width of the timeline and are visually separated by horizontal dividers. The left‑column surface is slightly elevated so labels stay legible against ticks and events.

## Events

Events are the beats of your story. Each event belongs to a track and has a start date (and optional end date to span a range).

### Adding an event

1. Click **Add event** in the toolbar
2. Fill in the title, pick the track, and enter a start date. There is one box per unit of the time system, and a date picker for the Gregorian system
3. Optionally switch on **Ranged event** and enter an end date
4. Click **Save**

The event appears on the chosen track at the right horizontal position. A single‑instant event is drawn as a diamond with its title above; a ranged event is a bar as long as its duration.

### Editing or moving an event

- **Click** an event to re‑open the editor dialog, where you can rename it, change its track or description, or **Delete** it. Click **Save** to keep your changes
- **Drag** the body to move the event in time (use the dialog to change its track)
- **Drag an edge handle** to resize a ranged event

Drags are saved as soon as you let go.

## Linking Events to Elements

Events made by [auto-build](#auto-building-from-elements) are linked to the element they came from. Running auto-build again uses the link to update the event when the element's date or name has changed.

The link works in that direction only. You can't add one to an event yourself, the timeline doesn't show it, and it isn't listed in the element's **Relationships** section.

## Auto-Building from Elements

If your worldbuilding templates have **date** fields (a character's birth date, the founding of a city, the day a battle was fought), the timeline can turn them into events for you.

1. Click **Auto-build from elements** in the timeline toolbar
2. Inkweld lists every element with a date field that is filled in, showing the element, the field and its value
3. Tick the ones you want, or use **Select all** / **Select none**
4. Click the **Add N events** button at the bottom of the dialog (for example **Add 3 events**; with one selected it reads **Add 1 event**)

Each selected date becomes an event titled _Element: Field_ (for example _Elara: Born_), linked to its element and placed on the first track. Drag it to another track or edit it like any other event.

A date only appears in the list if it is written in the format of the timeline's active time system, with every unit filled in (for the Gregorian system, year, month and day). Dates in another system, or missing a unit, are skipped. If nothing qualifies the dialog says so: add a date field to a template and fill it in on some elements first.

### Running it again

Run auto-build again after you change a date or add more elements. Dates that are already on the timeline have a tick icon (hover over it to see **Already on timeline**), and the dialog starts with them unticked.

:::warning[Untick means remove]
After you click the **Add N events** button, the auto-built events on the timeline are exactly the ones that were ticked. An auto-built event whose row was left unticked is **removed**, so when you run auto-build again, tick the existing rows too (or use **Select all**) to keep them. Ticked existing events are updated to the element's current date and name and keep their track. Events you added by hand are never affected.
:::

## Eras

Eras are coloured bands spanning a range of time across all tracks. Use them to mark off big chunks of history ("The First Age", "Pre‑war era", "Dreamtime") so a reader can see context at a glance.

| Action            | How                                                                                                                                 |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Add an era**    | Click **Add era**; enter a name, start, end and colour (optionally a background image). The colour is a CSS value such as `#8b5cf6` |
| **Move an era**   | Drag the era body left or right                                                                                                     |
| **Resize an era** | Drag either edge handle                                                                                                             |
| **Edit / delete** | Click the era to re‑open the dialog; it has **Save** and **Delete** buttons                                                         |

### Era background images

In the era dialog, the **Background image** section lets you click **Choose from library** to pick any image from your project's media library as a backdrop for the era band, and **Remove** to clear it again. Use it for a banner, texture or map fragment that sets the mood of the period.

Era labels appear in the top band, so you can always see which era contains the portion of the timeline you're viewing.

## Navigation

| Control              | Description                                                |
| -------------------- | ---------------------------------------------------------- |
| **Zoom in**          | Tighten the visible tick span                              |
| **Zoom out**         | Widen the visible tick span                                |
| **Fit contents**     | Frame all events and eras in view                          |
| **Wheel / trackpad** | Scroll or pinch to zoom around the pointer                 |
| **Drag empty space** | Click‑drag the dateline or an empty part of a track to pan |

## Tips

- **Start with one or two tracks** and add more as your chronology grows more complex
- **Use eras for context**, not as a substitute for events — a "War" era might contain many individual events
- **Give each track one theme** (protagonists, antagonists, world events) so the timeline reads at a glance
- **Choose your time system carefully** — it is locked per timeline once you commit. If you need a second calendar (say, a fantasy calendar alongside the Gregorian one), make a second timeline
- **Refresh anytime** — your timeline is saved automatically

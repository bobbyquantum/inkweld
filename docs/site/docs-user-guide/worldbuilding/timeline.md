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

The timeline opens in its own project tab and asks you to **choose a calendar** before you can add anything. See [Calendars](#calendars) below.

## The Interface

| Area                    | Purpose                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Toolbar** (top)       | Add event / era, auto‑build from elements, undo and redo, zoom, fit, and the list of events                      |
| **Eras and ruler**      | Your eras, and the dates below them. They stay in place while you scroll through the tracks                      |
| **Tracks** (middle)     | Named lanes holding events, with a menu for each track, plus **Add track**                                       |
| **Overview strip**      | The whole timeline in miniature, with a frame around the part you are looking at. Click or drag it to move there |
| **Status bar** (bottom) | The timeline's calendar and counts of tracks, events and eras                                                    |

As you move the pointer over the timeline, the ruler shows the date under it.

<ThemedImage
  src="/img/features/timeline-tab-toolbar"
  alt="The timeline toolbar showing the add event / era buttons, auto-build, undo, and zoom controls"
/>

## Calendars

A **calendar** (or _time system_) defines the dates your timeline uses. Inkweld ships with a simplified Gregorian calendar and several others, and you can design your own with any number of units (e.g., _cycles / moons / nights_, _ages / seasons / days_).

### Picking a calendar

A new timeline shows the calendars of your project first, then the built‑in ones, each with its units and an example date. Pick one and click **Use this calendar**. A built‑in calendar is added to your project when you use it. **Design your own** takes you to the project settings.

:::warning[A timeline keeps its calendar]
Once you click **Use this calendar**, that timeline keeps it for good: every event and era is stored against it, so switching would hide everything you had already placed. To use a different calendar, create a new timeline.
:::

### Designing a calendar

Open **Project Settings → Time Systems**.

- **Install template** adds a ready-made system: Gregorian (simplified), Relative Years, ISO Year, Fantasy: Seasons (4 × 90), Fantasy: 13 Moons × 28 Days, Sci-Fi: Stardate, or Sci-Fi: Mission Day.
- **Design custom system** opens an editor for your own. Pick a chip under **Start from a template** if you want a base to change.

In the editor you set:

| Setting             | What it does                                                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **System name**     | The name shown when you pick a system for a timeline                                                                                                      |
| **Units**           | The parts of a date, largest first (say, cycle, moon, night). Click a unit to set its name, how many fit in the unit above it, and whether it can be zero |
| **Display format**  | How dates are written. `{u0}` is the first unit, `{u1}` the second, and `{a0}` uses the first unit's override name. For example `C{u0} M{u1} N{u2}`       |
| **Parse separator** | The character between units when a date is written in an element's date field                                                                             |

The separator can't be a digit, because the units would run together: a calendar with one uses `-` instead.

A unit can also have **Overrides**, which name a particular value or give it more or fewer sub-units than usual. That is how you make month 2 _February_ with 28 days. **Input** chooses whether people type the unit as a number or pick it from a dropdown.

Check the **Preview**, then click **Create system**. You can edit or remove installed systems from the same settings page.

A date is stored as numbers, one for each unit, and is not converted when its calendar changes. So Inkweld asks before it saves a calendar that counts in another way: with other lengths some dates fall on another day, and with more or fewer units their events are missing from the timelines until the calendar has as many units as before.

The Worldbuilding demo project ships with the _Moonveil Reckoning_ fantasy calendar as an example.

## Tracks

Tracks are horizontal lanes that group related events: one track for main‑story beats, one for villain movements, one for background world events, and so on. A track grows as its events need more rows. When too many fall close together, the rest are gathered into a **+N** chip; click it to zoom in on them. Up close every event has a row of its own, even when many share a date.

| Action                   | How                                                                                      |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| **Add a track**          | Click **Add track** below the track names                                                |
| **Rename a track**       | Click its name                                                                           |
| **Recolour or reorder**  | Open the track's **⋮** menu. Events use the colour of their track unless given their own |
| **Hide or show a track** | **⋮ → Hide track** folds it away; click the eye to show it again                         |
| **Delete a track**       | **⋮ → Delete**. Its events go with it, after a confirmation                              |

## Events

Events are the beats of your story. Each event belongs to a track and has a start date, and an end date if it lasts.

### Adding an event

- **Double‑click** a track at the date you want, or click **Add event** in the toolbar
- Fill in the title. Type the date, or click the calendar button beside it to [pick it](./elements#date-fields) from the calendar or from one of your timelines
- Tick **Lasts until another date** to give it an end
- Click **Save**

An event at a single moment is a rounded pill whose dot marks the date. An event that lasts is a bar as long as its duration.

### Working with events

| Action                            | How                                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **See the details**               | Click an event. From there you can edit, duplicate or delete it, zoom to it, or open its linked element  |
| **Edit**                          | Double‑click it, or use **Edit** in the details                                                          |
| **Change its date**               | Drag it. It snaps to the units on the ruler, so zoom in for finer steps, or hold **Alt** for exact dates |
| **Move it to another track**      | Drag it up or down. Its date stays the same unless you also move it well to the side                     |
| **Change when it starts or ends** | Drag either end of its bar                                                                               |
| **Find an event**                 | Open the **List of events** in the toolbar, type part of its name, and click it to go there              |

On a touch screen, dragging moves the timeline. Tap an event first to select it, then drag it.

Everything is saved as you go. **Undo** and **Redo** in the toolbar step through the changes you made since opening the timeline. They leave alone what someone else has changed since.

## Linking Events to Elements

An event can be **about** an element of your project, such as a character or a location. Click **Link an element** in the event editor and choose one. The event's details then have a button that opens the element. The link isn't listed in the element's **Relationships** section.

The demo project's _Moonveil Chronicle_ timeline links events to characters like Elara. Open it to see linked events in action.

## Auto-Building from Elements

If your worldbuilding templates have **date** fields (a character's birth date, the founding of a city, the day a battle was fought), the timeline can turn them into events for you.

1. Click **Auto-build from elements** in the timeline toolbar
2. Inkweld lists every element with a date field that is filled in, showing the element, the field and its value
3. Everything starts ticked. Untick what you don't want
4. Click the **Build N events** button at the bottom of the dialog

Each ticked date becomes an event titled _Element: Field_ (for example _Elara: Born_), linked to its element and placed on the first track. Drag it to another track or edit it like any other event.

A date only appears in the list if it is written in the timeline's calendar, with every unit filled in (for the Gregorian calendar, year, month and day). Dates in another calendar, or missing a unit, are skipped. If your project has two calendars that write dates the same way, set the calendar on the date field in its template, so auto-build can tell them apart. If nothing qualifies the dialog says so: add a date field to a template and fill it in on some elements first.

### Running it again

Run auto-build again after you change a date or add more elements. Ticked events that are already on the timeline are updated to the element's current date and name, and keep their track.

:::warning[Untick means remove]
After you click **Build N events**, the auto-built events on the timeline are exactly the ones that were ticked. Unticking one that is **already on the timeline** removes it. An event whose date field now uses another calendar isn't listed, and stays. Events you added by hand are never affected.
:::

## Eras

Eras are coloured stretches of time across all tracks. Use them to mark off big chunks of history ("The First Age", "Pre‑war era", "Dreamtime") so a reader can see context at a glance. Eras that overlap are stacked above the ruler; scroll there when you have more than fit.

| Action            | How                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------- |
| **Add an era**    | Click **Add era**; pick a name, start, end and colour, and a background image if you like |
| **Move an era**   | Drag its name above the ruler                                                             |
| **Resize an era** | Drag either end of it above the ruler                                                     |
| **Edit / delete** | Click its name for the details, or double‑click it to edit                                |

### Era background images

In the era dialog, the **Background image** section lets you click **Choose from library** to pick any image from your project's media library as a backdrop for the era's name, and **Remove** to clear it again.

## Navigation

| Control              | What it does                                                                                                                      |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Drag** empty space | Move along the timeline                                                                                                           |
| **Wheel / trackpad** | Move along the timeline. When there are more tracks than fit, it scrolls those instead; hold **Shift** to move along the timeline |
| **Ctrl/⌘ + wheel**   | Zoom in and out at the pointer. Pinching does the same                                                                            |
| **Overview strip**   | Click or drag to jump to another part                                                                                             |
| **Fit contents**     | Show everything                                                                                                                   |

### Keyboard

Click the timeline or press <kbd>Tab</kbd> to reach it.

| Key                              | What it does                                                 |
| -------------------------------- | ------------------------------------------------------------ |
| <kbd>←</kbd> <kbd>→</kbd>        | Move along the timeline, or go to the previous or next event |
| <kbd>+</kbd> <kbd>-</kbd>        | Zoom in and out                                              |
| <kbd>0</kbd>                     | Show everything                                              |
| <kbd>Enter</kbd>                 | Show the details of the event, or show everything            |
| <kbd>Delete</kbd>                | Delete the event                                             |
| <kbd>Ctrl/⌘</kbd> + <kbd>Z</kbd> | Undo. Add <kbd>Shift</kbd> to redo                           |

## Tips

- **Start with one or two tracks** and add more as your chronology grows more complex
- **Use eras for context**, not as a substitute for events: a "War" era might contain many individual events
- **Colour tracks** by meaning (protagonists, antagonists, world events) so the timeline reads at a glance
- **Hide tracks** you aren't working on
- If you need a second calendar (say, a fantasy calendar alongside the Gregorian one), make a second timeline

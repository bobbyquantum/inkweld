---
id: canvas
title: Canvas
description: A freeform infinite canvas for maps, diagrams, and visual worldbuilding, with layers, drawing tools, crop frames, and image placement.
sidebar_position: 5
---

import ThemedImage from '@site/src/components/ThemedImage';

# Canvas

The Canvas element type gives you a freeform infinite canvas for visual worldbuilding. Draw maps, create diagrams, add images, drop pins on locations, trace regions, annotate with text — all organized into named layers, with optional frames that define the page size and export crops.

For canvases that are primarily maps — a background image with clickable pins and regions that open your elements — see [Interactive Maps](./interactive-maps), which builds on everything here.

<ThemedImage
  src="/img/features/canvas-tab-overview"
  alt="A canvas element open in the editor showing the sidebar, toolbar, and drawing stage"
/>

## Creating a Canvas

1. Right-click in the **Project Tree** sidebar and choose **New Element** (or click **Create** below the tree)
2. Under **Visualization**, select **Canvas** — or **Map** for a canvas pre-configured for interactive maps
3. Give it a name (e.g., "World Map", "Battle Plan", "City Layout") and create it
4. In the **Set up canvas** dialog, set up the page: choose a **canvas size** (or keep it infinite), a **page colour** and a **default ink** colour. The colours start out matching your current theme — a dark page with light ink if you're in dark mode — and the **Light page** / **Dark page** buttons swap between the two.
5. Click **Create canvas**

The canvas opens in its own project tab. A Map is an ordinary canvas underneath: it starts with a "Base map" layer and a map icon, and you can use every canvas feature on it.

A worldbuilding template can also give every element of its type a canvas, in a [canvas tab](./elements#prose-and-canvas-tabs). It works the same way, inside the element.

### Page Colour

A drawing's colours are fixed, so the page they sit on has to be fixed too. The page colour belongs to the canvas, not to your theme: every collaborator sees the same page whatever theme they use, exports (PNG, SVG and the live project cover) are painted on it, and switching between light and dark mode never changes how the drawing looks. Only the pasteboard around the page follows the theme.

Click the colour swatch in the **Frames** header to change the page colour or the default ink later. The default ink is the colour the pen starts with each time you open the canvas.

## The Interface

| Area               | Purpose                                                                  |
| ------------------ | ------------------------------------------------------------------------ |
| **Sidebar** (left) | Four collapsible sections: **Layers**, **Objects**, **Pins**, **Frames** |
| **Toolbar** (top)  | Tool selection, brush settings, zoom controls                            |
| **Stage** (center) | The infinite drawing surface                                             |

The **?** button in the sidebar header replays a short guided tour of the canvas and map features; on desktop it is also offered automatically the first time you open a canvas (it is not offered automatically on phones and other small screens, but you can still replay it with the button).

Each sidebar section has a chevron in its header — click the header to collapse or expand it. The whole sidebar can also be collapsed to give the stage more room: click the **collapse** button in the sidebar header, or use the **expand** button on the left strip to bring it back. Both choices are remembered between sessions.

<ThemedImage
  src="/img/features/canvas-tab-sidebar"
  alt="The canvas sidebar showing the layers, objects, pins, and frames sections"
/>

## Layers

Layers let you organize objects independently, similar to illustration software. The list runs from back to front: the layer at the **bottom** of the list is drawn in front of the ones above it, and a new layer is added at the bottom, in front of everything else.

### Managing Layers

| Action                     | How                                                                                                               |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **Add a layer**            | Click the **+** button in the Layers header                                                                       |
| **Select a layer**         | Click its row in the layers list                                                                                  |
| **Rename a layer**         | Click **⋮** → **Rename**                                                                                          |
| **Duplicate a layer**      | Click **⋮** → **Duplicate**                                                                                       |
| **Reorder a layer**        | Click **⋮** → **Move up** (towards the back) / **Move down** (towards the front)                                  |
| **Add a background image** | Click **⋮** → **Add background image…** (see [Interactive Maps](./interactive-maps#background-images))            |
| **Delete a layer**         | Click **⋮** → **Delete** (requires at least 2 layers). After you confirm, the layer's objects are deleted with it |

What you draw goes on the selected layer. A canvas opens with the backmost layer that is visible and not locked, so you can draw right away when the base map is locked. When the selected layer is deleted, the next one behind it is selected.

When the layers of a canvas are changed on two devices at once, for example while one of them is offline, only one of the two layer lists is kept. The drawings are not lost: whatever is on a layer that is missing from that list appears on a **Recovered layer**, in front of the others, or behind them when a background image is on it. Rename it, move it or delete it like any other layer.

This works with an Inkweld Server. With **Cloud Sync** a canvas is stored in one piece. When it is changed on two devices before they sync, only the canvas of one device is kept, and what was drawn on the other is lost. Let one device finish syncing before you draw on the other.

### Layer Visibility, Lock & Opacity

Each layer row has quick controls:

- **Eye** (👁) — hide or show all objects on that layer
- **Lock** (🔒) — protect the objects on that layer. You can still pick one in the Objects list: a frame shows where it is, but nothing changes it
- **Opacity** — a slider on the selected layer's row that fades the whole layer, useful for blending one map style over another

An [AI assistant](../ai-mcp/mcp-clients) can also lock a single object. The Objects list then shows a lock beside it. To change it, right-click it on the canvas and choose **Unlock**.

Objects on hidden layers are not exported. Pins are the exception: they live on their own overlay above every layer (see [Pins](#pins)), so hiding or deleting a layer never hides its pins.

## Toolbar

<ThemedImage
  src="/img/features/canvas-tab-toolbar"
  alt="The canvas toolbar showing navigation tools, creation tools, palette, and zoom controls"
/>

### Navigation Tools

| Tool                 | Shortcut | Description                                                                            |
| -------------------- | -------- | -------------------------------------------------------------------------------------- |
| **Select**           | `V`      | Click to select and move objects                                                       |
| **Rectangle Select** | `R`      | Drag to select multiple objects, then move them with the Select tool, which takes over |
| **Pan**              | `H`      | Click and drag to scroll the canvas; nothing on it moves                               |

### Creation Tools

Creation tools are enabled when a layer is active. Objects are added to whichever layer is currently selected. If that layer is locked or hidden, a message says so and nothing is drawn.

| Tool              | Shortcut | Description                                                                |
| ----------------- | -------- | -------------------------------------------------------------------------- |
| **Pin**           | `P`      | Drop a location marker, optionally linked to an element                    |
| **Image**         | —        | Upload an image, or pick one from the media library, and place it          |
| **Text**          | `T`      | Click on the canvas to add a text label                                    |
| **Freehand Draw** | `D`      | Draw freely with the pointer; a tap makes a dot                            |
| **Eraser**        | `E`      | Drag across lines and text to remove them (see [below](#using-the-eraser)) |
| **Line**          | `L`      | Click and drag to draw a straight line                                     |
| **Shape**         | `S`      | Draw a shape — click the button to pick Rectangle, Ellipse, Arrow, or Line |
| **Region pen**    | `G`      | Click to place vertices one at a time; close the loop to make a polygon    |

Drawing tools work on top of whatever is already on the canvas, so you can
annotate directly over a placed map without selecting it by mistake.

#### Using the Eraser

A drag removes every stroke, line, arrow, outline and text that it touches. The inside of a filled shape and pictures stay, so you can rub out a road without losing the map under it. To remove a filled shape or a picture, click it.

Pins, background images and anything that is locked or hidden are never erased.

#### Using the Region Pen

The region pen is made for tracing irregular areas — a kingdom's border, a forest, a city district:

1. Press `G` and click to place the first vertex
2. Keep clicking to add vertices; a dashed preview follows your pointer
3. Close the loop by clicking the **first vertex** again, or by clicking the **last vertex** a second time
4. Press `Esc` at any point to abandon the loop

While you trace, `Ctrl+Z` / `Cmd+Z`, `Backspace` or the **Undo** button takes back the last vertex, and **Redo** sets it again. To reach the rest of a long border, hold **Space** and drag the map, or scroll.

The result is an ordinary polygon shape: it takes the current stroke and fill settings, can be recoloured later, and can be [linked to an element](./interactive-maps#linked-regions) to become a clickable region.

### Modifier Keys

| Modifier          | Effect                                                      |
| ----------------- | ----------------------------------------------------------- |
| **Shift** + line  | Snap the line to 15° increments                             |
| **Shift** + shape | Constrain to a perfect square or circle                     |
| **Alt** + shape   | Draw the shape outward from the point you started at        |
| **Space** (held)  | Pan the canvas without leaving the current tool             |
| **Esc**           | Cancel the stroke in progress and return to the Select tool |

### Brush Settings

Four toolbar controls set what the next stroke or shape will look like. Your
choices are remembered between sessions, except the stroke color, which starts at
the canvas's default ink each time you open it.

| Control           | Description                                                                     |
| ----------------- | ------------------------------------------------------------------------------- |
| **Stroke color**  | Colour of lines, outlines, and freehand ink                                     |
| **Fill color**    | Interior colour for shapes, with a **No fill** toggle for outline-only shapes   |
| **Stroke width**  | Six presets plus a slider — `[` and `]` step through the presets while you draw |
| **Brush options** | Pressure, smoothing, opacity, and eraser size                                   |

The colour choosers are the same ones used for worldbuilding appearance: pick from the swatches, or expand **Custom color** for a full picker. The fill chooser also has a **Gradient** mode. It starts from the solid colour that was chosen before; choose linear or radial, set the angle, and add, move, or recolour the stops. Gradients survive export to SVG.

With an object selected, picking a colour recolours it immediately — no dialog
needed.

**Pressure & speed** makes freehand strokes vary in width: a stylus uses real
pen pressure, and a mouse or trackpad uses drawing speed, so quick strokes taper
the way ink does. Turn it off for a uniform line. **Smoothing** sets how closely
a freehand line follows your hand, with either kind of line. At the left end it
runs straight from place to place. Where it starts out, it draws round curves
and keeps your corners. Further to the right it also evens out a shaky hand,
which rounds off corners and small letters. **Opacity** is useful for
highlighter-style annotation over a map.

### Other Controls

| Control           | Description                                                  |
| ----------------- | ------------------------------------------------------------ |
| **Palette**       | Edit the fill and stroke colors of the selected object       |
| **Undo / Redo**   | Step backwards and forwards through your edits               |
| **Zoom In / Out** | Step the zoom level up or down                               |
| **Fit All**       | Zoom to show all objects and frames on the canvas            |
| **Zoom label**    | Shows the current zoom percentage; click it to reset to 100% |

On narrow windows the toolbar moves its least-used groups into a **More tools** menu rather than wrapping.

### Navigating the Stage

| Gesture                           | Result                  |
| --------------------------------- | ----------------------- |
| Scroll / two-finger swipe         | Pan the canvas          |
| **Shift** + scroll                | Pan horizontally        |
| **Ctrl**/**⌘** + scroll, or pinch | Zoom around the pointer |
| Hold **Space** and drag           | Pan from any tool       |

The keyboard works too: `Ctrl`/`⌘` + `+` and `-` zoom in and out, and `Ctrl`/`⌘` + `0` fits everything in view.

On a tablet, pinch to zoom and drag with two fingers to pan. While a stylus is
in use, resting your hand on the screen won't start a second stroke. On a phone
the sidebar becomes a drawer: open it from the strip on the left and tap outside
it to close. There is no right-click on touch, so **press and hold** on the stage
with the Select tool to open the context menu, and tap a linked shape to see the
element it points at.

## Objects Panel

The **Objects** section in the sidebar lists the drawn objects on the active layer — images, text, strokes, and shapes. Click an object row to select it on the stage. Pins are listed separately in the [Pins](#pins) section.

When a layer has no objects, a hint tells you how to add your first one.

## Working with Images

The **Image** tool places reference art, maps, or textures directly on the canvas. Upload a file, select one from your project's media library, or generate one with AI if your server offers it. When the canvas has a size, a picture bigger than the page is scaled down to fit it. Once placed, images can be moved, resized, and sent to different layers like any other object.

An uploaded image keeps up to 4096 pixels on its longer side, so the small names on a map are still sharp when you zoom in. The window that opens shows how large the image will be. Tick **Keep the full size** there for a map with more pixels than that. Very large images can be slow to open on a phone.

Common uses:

- Place a scanned or hand-drawn map, mark it as a **background**, then annotate on layers above (see [Interactive Maps](./interactive-maps#background-images))
- Place character portraits next to location sketches
- Add reference images for architecture, terrain, or props

Images on the canvas are references to your media library — they don't duplicate the file.

## Pins

The **Pin** tool (`P`) drops a location marker on the canvas. When you place one, a small dialog asks for a label, a colour, and optionally an element to link it to. The label shows under the marker, on the canvas and in exports.

Pins are annotations rather than artwork: they sit on their own overlay above every layer, so they stay visible whatever layers you hide, and deleting a layer never deletes its pins. The **Pins** section of the sidebar lists every pin on the canvas; click one to select it on the stage.

Pins linked to an element open it on double-click (double-tap on touch). Right-click a pin for **Edit pin…** and **Open linked element**; to unlink it, choose **Edit pin…** and remove the link there. If the linked element is later deleted, the pin stays but loses its link. See [Interactive Maps](./interactive-maps#location-pins) for the full workflow.

## Frames

Frames give an infinite canvas a page. The **Frames** section of the sidebar holds two kinds:

- **Canvas size** — at most one per canvas; the page bounds. Export this frame to get exactly the page (see [Exporting](#exporting)).
- **Crop frames** — as many as you like; named rectangles for exporting the same canvas at different crops.

Frames draw as a labelled outline on the stage. They don't dim or hide anything, and they're not exported themselves. The canvas size is also where the page colour is painted: inside it is the page, outside is the theme-coloured pasteboard. Without a canvas size, the whole infinite canvas is the page.

### Adding and Editing Frames

| Action                | How                                                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Set canvas size**   | Click **+** in the Frames header → **Set canvas size**. This adds a 1920×1080 page; change its size with **⋮** → **Edit frame…**       |
| **Add a crop frame**  | Click **+** in the Frames header, then pick a preset                                                                                   |
| **Presets**           | **Cover** (book cover, 1000×1600), **HD** (1920×1080), **Square** (2048×2048), **A4** (1240×1754), or **Custom…** for exact dimensions |
| **Move or resize**    | Select the frame in the list, then drag it or its handles on the stage                                                                 |
| **Edit exact values** | Click **⋮** → **Edit frame…** to set name, width, height, and position                                                                 |
| **Change kind**       | Click **⋮** → **Make canvas size** / **Make crop frame**                                                                               |
| **Show or hide**      | Click the eye on a frame row, or the eye in the Frames header to hide all                                                              |
| **Delete**            | Click **⋮** → **Delete**                                                                                                               |

### Frame as Project Cover

A frame can drive the [project cover](../media/covers) in two ways:

- **Use as live cover…** — links the frame to the project cover. From then on the cover image shown on the dashboard, in the sidebar and in exports is rendered from this frame, and it updates automatically about 15 seconds after you stop editing (and when the canvas is closed). The linked frame shows a book icon in the Frames list; hover it to see whether the cover is up to date, updating, or failed. Choose **Unlink live cover** to stop — the last rendered image stays as a normal cover.
- **Set as project cover…** — a one-off render. The frame's contents replace the cover once and nothing stays linked.

Frames using the **Cover** preset are already the right aspect ratio. If the project already has a cover you'll be asked to confirm the replacement.

:::tip[Start from the Cover element]
**New element → Cover** creates a canvas with a cover-size frame already linked as the live cover. The same shortcut is available as **Design on Canvas** in the project's edit dialog.
:::

Live covers render in the browser, so images placed from other websites (rather than your media library) can't be included — the browser refuses to export a canvas that contains them. Keep cover artwork in the media library.

## Context Menu

Right-click anywhere on the canvas (or on a selected object) to open the context menu:

| Action                                             | Description                                                                 |
| -------------------------------------------------- | --------------------------------------------------------------------------- |
| **Cut** / **Copy** / **Paste**                     | Standard clipboard operations                                               |
| **Duplicate**                                      | Make a copy of the selected object, slightly offset                         |
| **Delete**                                         | Remove the selected object                                                  |
| **Unlock**                                         | Release an object that is locked by itself, not by its layer                |
| **Bring / Send** (front, back…)                    | Change the object's order in its layer, or that of a pin among the pins     |
| **Effects…**                                       | Shadow, blend mode and more (see [Effects](#effects))                       |
| **Send to Layer**                                  | Move the selected object to a different layer (when there is more than one) |
| **Set as background** / **Detach from background** | Toggle whether an image is a map backdrop (images only)                     |
| **Link to element…** / **Unlink element**          | Turn a shape into a clickable region, or remove the link (shapes only)      |
| **Edit pin…**                                      | Change a pin's label, colour, or linked element                             |
| **Open linked element**                            | Open the element a pin or region points at                                  |

Standard keyboard shortcuts also work: `Ctrl+C` / `Cmd+C` to copy, `Ctrl+X` / `Cmd+X` to cut, `Ctrl+V` / `Cmd+V` to paste, `Ctrl+D` / `Cmd+D` to duplicate, `Ctrl+A` / `Cmd+A` to select everything on the visible, unlocked layers, and `Delete` or `Backspace` to remove. With several objects selected, these commands, **Send to Layer** and dragging act on all of them, and one undo takes the whole action back. The other context menu actions need a single selected object. When one of several objects is turned, they can only be resized together at the corners.

What you cut or copy stays ready to paste, on the same canvas or on another one of the project, until you cut or copy something else or reload the page.

## Text

Click with the **Text** tool to add text, and double-click it later to change it. Besides the words and the colour you can set the font, style, size, line height and letter spacing.

A new text takes the room it needs. Its lines only go on below when they would get wider than the page, or longer than about 50 letters. To choose where they end, select the text and drag the handle in the middle of its left or right side: the words flow into the new width, and the letters keep their size. The handles at the corners make the whole text larger or smaller.

The first fonts in the list ship with Inkweld, so they look the same on every device. The others are whatever the device showing the canvas has installed, so text in them can wrap differently from one screen to the next. Use a shipped font for anything with a careful layout, like a cover.

## Effects

Right-click an object and choose **Effects…**:

| Setting           | Applies to            | What it does                                                      |
| ----------------- | --------------------- | ----------------------------------------------------------------- |
| **Drop shadow**   | Everything but pins   | A shadow with its own colour, blur, offset and opacity            |
| **Blend mode**    | Everything but pins   | How the object mixes with what is below it on its layer           |
| **Image fit**     | Images                | Stretch the picture to its box, crop it to fill, or fit it inside |
| **Corner radius** | Images and rectangles | Rounds the corners                                                |
| **Outline**       | Text                  | A coloured line around the letters, set by its width (0 for none) |

## Undo & Redo

`Ctrl+Z` / `Cmd+Z` steps back through your canvas edits, and `Ctrl+Shift+Z` /
`Cmd+Shift+Z` (or `Ctrl+Y`) steps forward again. The toolbar has buttons for
both. A continuous gesture — dragging an object, sweeping the eraser across
several strokes, dragging through a colour field — counts as a single step, so
one undo takes back the whole action rather than unpicking it piece by piece.

Undo restores objects, their positions and their links. The entry on the element's **Relationships** tab goes and comes back together with the linked pin or region.

A change made by someone else clears your undo history for that canvas, because undoing an older step could remove their work. That includes AI tools. To go back after an AI tool has edited a canvas, ask it to reverse the edit. It is given what it needs to do so, unless the edit was very large.

## Exporting

Click the **download** button in the sidebar header (or the collapsed sidebar strip) and choose what to export:

- **Whole canvas** — the canvas size when one is set, otherwise fitted around all visible content, with a small margin:
  - **Export as PNG** — standard 2× resolution raster image
  - **Export as PNG (High-res)** — 3× resolution for print or high-DPI displays
  - **Export as SVG** — scalable vector format; ideal for further editing in tools like Inkscape or Illustrator (images are embedded in the file; text needs its font installed where you open it)
- **A frame** — each frame in the list has its own **Export PNG**, **Export PNG (2x)**, and **Export SVG**, cropped exactly to the frame's rectangle. The same options are available from the frame's **⋮** menu.

An SVG of a frame, or of a canvas with a set size, holds only the part of each image that shows. The rest is cut out of the file at the frame's edge, so a section of a large map makes a smaller file and doesn't give away the whole map. An image from another website that doesn't let your browser read it can't be cut or embedded: the file links to its address, where anyone can see all of it. Rounded corners cover the image's corners without cutting them. Cutting saves the image again: a JPEG can lose a little quality, and an SVG drawing becomes pixels. Images that show completely are kept as they are.

Only visible layers are included. Visible pins are always included, and frame outlines and selection handles never are. Shape gradients are preserved in SVG.

## Tips

- **Start with one layer** and add more only when you need to separate elements (e.g., put terrain on one layer and annotations on another)
- **Lock finished layers** to avoid accidentally moving objects you're happy with
- **Hide layers during export** to produce cleaner output — e.g., hide a grid or reference layer before exporting
- **Set a canvas size early** if the canvas is destined for print or a cover, so you can see the page while you draw
- **Use Pan mode (`H`)** to navigate the canvas without risk of accidentally moving objects
- **Freehand draw** feels best with a stylus, which drives stroke width from real pen pressure; for crisp lines use the **Line** tool instead
- **Turn fill off** when drawing shapes over a map so the artwork underneath stays visible
- **Lower the opacity** and pick a bright stroke colour for highlighter-style annotation
- The canvas is saved automatically as you work — no explicit save step is needed
- Two people can draw on the same canvas at once: each stroke syncs on its own, so nobody's work is overwritten by somebody else's

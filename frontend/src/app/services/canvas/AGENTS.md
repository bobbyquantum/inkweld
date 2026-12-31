# Canvas services: agent notes

**Canvas contents** live in their own `canvases` shared type (element id →
`{ layers, objects: Map<id, json>, order: Array<id>, frames, background,
inkColor }` — `frames` is a JSON array of canvas-size/crop frames; it and the
page colours `background` / `inkColor` are written only when set) rather than
as a JSON blob on the owning element. Each object is its own entry, so two
people drawing at once keep both sets of strokes and a stroke costs a small
delta instead of a rewrite of the whole element array.

- The element's `canvasConfig` metadata is a copy of the whole canvas, written
  once nobody has drawn for half a minute, and when the project is left. It is
  how archives and templates hold a drawing (the export takes the live canvas
  for it), and what versions up to 1.0.0-beta.11 make their archives from. Never
  write it while someone draws: every copy of a large map is a megabyte that is
  sent, stored and read again with the tree of the project.
- The stored model, the Yjs layout and the mirroring live in `@inkweld/canvas`
  (`packages/inkweld-canvas`), so the sync provider and the backend's MCP tools
  write the same thing. `canvas.model.ts` and `canvas-edit.ts` re-export it.
- **Agents edit canvases** (`get_canvas` / `edit_canvas`, on the server and in
  WebMCP). A browser only mirrors its own edits to `canvasConfig`, so the server
  tool mirrors its own too; a writer that adds a third path must do the same,
  and seed from the metadata first (`resolveCanvasContents`), or a canvas
  restored from an archive loses its contents on the first edit.
- **Two writers can start one canvas at once**: an agent's parallel tool calls
  on Workers, or someone drawing offline. Yjs keeps one value per map key, so
  `ensureCanvasMap` creates a canvas's map under a client id made from its id,
  and every writer makes the same items, which merge. Those items and the id
  can never change, and nothing else may create a canvas's map. For the same
  reason a new canvas's first layer is `firstCanvasLayer()`, not a random id.
- **The layer list is one value**, so of two lists changed at once only one is
  kept, and artwork can be on a layer that isn't in it. `readCanvasMap` and
  `parseCanvasContents` put a "Recovered layer" with the missing id in front, or
  behind the others when it holds a background picture (`withMissingLayers`), so
  every reader shows that artwork and nothing is covered. It is stored with
  the next change of the layers, never because someone looked:
  `diffCanvasContents` compares the list by reference, so pass on the one that
  was read. Whatever removes a layer has to remove its artwork in the same edit,
  or the layer comes back. The list of frames is one value too, without such a
  net, since nothing refers to a lost frame. All this is about `canvases`: in a
  Browser or Cloud Sync profile the text in the element's metadata is all there
  is, and two copies of that are joined, layers and frames included
  (`row-changes.ts` in `@inkweld/project-library`).
- `applyCanvasEdit(..., { external: true })` reports the change through
  `canvasContents$` like another peer's. Without it, a tab holding that canvas
  would not show an edit made elsewhere in the same browser.
- **`resolveImageSrc` fetches missing media from the server** on a server
  profile: an agent can upload an image and place it while a tab is open. If it
  isn't there yet, `retryFailedImages` tries again whenever `mediaSyncVersion`
  moves, since the node would otherwise only change with the object. A
  `media://` src whose filename is not one plain path segment
  (`safeMediaReferenceFilename`) shows no image and is never fetched.
- **`text-layout.ts` in `@inkweld/canvas` copies Konva's wrapping** (`_setTextData`)
  so that SVG export and the server's renderer break lines where the app does.
  Check it when upgrading Konva. SVG and rendering code live in that package
  too, and take their fonts and images through `SvgOptions`.
- **The handles at the sides of a text move the edge of its box**, they don't
  scale it (`canvas-text-width.ts`). Whoever places a text asks `newTextWidth`
  for its width. `0` means no box: a line ends where somebody typed a break.
- **Konva does not redraw when a web font arrives**, so text in a shipped font
  redraws itself once it loads (`redrawWhenFontLoads`).
- **Every change syncs every node**, somebody else's stroke too, and patches it
  in place. So an object in the user's hand keeps its place, size and turn
  (`isInHand`), and a node's handlers must not trust the object they were made
  with: pass its id on and look it up.
- **A detailed map has thousands of strokes**, and what is done for all of them
  after each one holds up the pen. So a node is only styled again when its object
  is another one than before: never change an object in place. The tab's template
  doesn't listen for movements of the pointer, or Angular checks the whole tab a
  hundred times a second: that is up to `canvas-stage-events.service.ts`. And the
  list of the objects only draws the rows that are near.
- **Whether a node can be dragged is up to the renderer** (`updateDraggable`),
  since the Pan tool holds everything in its place. Don't call `draggable()` on a
  node elsewhere: note in `inkMovable` whether the object may be moved at all.
- **The eraser goes by the objects, not by Konva's nodes** (`canvas-eraser.ts`):
  the layers don't listen while a tool draws. A wipe takes the lines it touches,
  a click also a filled shape or a picture. A new kind of object needs its lines
  and its area there, or nobody can erase it.
- **A freehand stroke is shown as it will be stored.** The preview and the
  stroke itself go through `smoothPath` and the same tension, and ink that swells
  is what a round pen covers (`buildInkOutline`, for the SVG and the server too).
  Whoever thins its places needs `refineByCurve` as well, or straight walls swing
  out beside every corner.
- **What was cut or copied is kept in the root** (`CanvasClipboardContentsService`)
  because the other services here end with the open canvas. It is offered only in
  the project it comes from.
- A field added to an object needs a validator in `agent-fields.ts`, Konva
  attributes in `canvas-renderer.service.ts`, SVG output in `svg.ts`, and a
  control in the text or effects dialog, or an agent can set what a person cannot
  change.
- `IElementSyncProvider` also exposes `listCanvasIds()` and
  `deleteCanvas(canvasId)` so that deleting an element can unlink the
  pins/regions that point at it and drop its canvas map.

# @inkweld/canvas

Canvas code shared by the Inkweld frontend and backend, so the app, the server
MCP tools and the browser's WebMCP tools cannot disagree about a canvas.

- `model` and `edit`: the data model and granular edits. Pure.
- `canvas-id`: which canvas an id names, a canvas element's or a worldbuilding
  tab's, and the element metadata key its snapshot goes under.
- `storage`: the Yjs layout of a canvas in the project's elements document, and
  the `canvasConfig` snapshot mirrored onto its element. Both are read with a
  stand-in for each layer that artwork is on and the list lacks
  (`withMissingLayers`).
- `stored-values`: anyone who can edit a project can store any value, so a
  number of the model that is not one is replaced as a canvas is read. `svg`
  writes numbers as they are and relies on that. A new number in the model needs
  an entry there, which its types insist on.
- `links`: the relationships behind linked pins and regions.
- `agent-*`: what `get_canvas` and `edit_canvas` accept and return, including
  their descriptions. `planCanvasEdit` validates a whole request and returns the
  change to write, so the two sets of tools differ only in how they store it.
- `image-crop`: which part of an image shows in an exported area, so that an
  export can leave out the rest.
- `svg` and `text-layout`: a canvas as an SVG document, used by SVG export and
  the server's renderer. Text is measured by whatever the caller passes, and
  `text-layout` follows Konva's line breaking, so keep it in step with Konva.
- `render`: what `render_canvas` shows and at what size, and the layout warnings
  it gives. The drawing itself is up to the caller.
- `color` and `gradient`: which CSS colours and gradients can be drawn. The
  browser stops drawing a layer at a gradient it can't read, and resvg takes the
  newer notations for black, so a stored fill goes through these on its way to
  either of them.
- `ink-stroke`: hand-drawn strokes, as data.
- `rect`, `line-ink`, `font-family` and `pin`: areas, the ink of lines and
  arrows, font names and the name of a pin, for the app's canvas and `svg` alike.

`yjs` is a peer dependency and only its types are imported. Writers pass their
own `Y`, as with `@inkweld/prosemirror`, so there is never a second copy of Yjs.

```bash
bun run test            # vitest
bun run test:coverage
```

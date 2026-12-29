---
id: mcp-oauth
title: MCP & OAuth Integration
description: AI integration via Model Context Protocol with OAuth 2.1 authorization.
sidebar_position: 4
---

# MCP & OAuth Integration

Inkweld exposes creative writing project data to AI assistants through the [Model Context Protocol (MCP)](https://modelcontextprotocol.io). Authentication is handled via OAuth 2.1 with PKCE, enabling secure third-party access to user projects.

## Architecture

```
AI Client (Claude, etc.)
    │
    ├── Discovery: GET /.well-known/oauth-protected-resource
    │   └── Finds authorization_servers → AS metadata
    │
    ├── DCR: POST /oauth/register
    │   └── Registers as OAuth client (one-time)
    │
    ├── Auth: Browser redirect → /oauth/authorize
    │   └── User selects projects + grants consent
    │
    ├── Token: POST /oauth/token (PKCE exchange)
    │   └── Receives JWT access_token + refresh_token
    │
    └── MCP: POST /api/v1/ai/mcp (Streamable HTTP)
        └── JSON-RPC with Bearer token
```

## MCP Endpoint

| Property             | Value                                                      |
| -------------------- | ---------------------------------------------------------- |
| **URL**              | `/api/v1/ai/mcp`                                           |
| **Transport**        | Streamable HTTP (stateless, POST for JSON-RPC)             |
| **Protocol Version** | `2026-07-28`                                               |
| **Auth**             | Bearer token (OAuth JWT). There are no long-lived API keys |

The server implements the **stateless** MCP protocol (`2026-07-28`): modern
clients have no `initialize` handshake and no `Mcp-Session-Id` header. Every
request carries its protocol version, client info, and client capabilities in
`_meta`, and the server identifies itself in each result's `_meta`.
`GET`/`DELETE` on the endpoint return `405 Method Not Allowed`. Stateless
`2026-07-28` clients should call `server/discover` first to learn the supported
protocol versions and capabilities. The lists of tools, resources and prompts
and the contents of a resource depend on what the user allowed, so they come
with `ttlMs: 0` and `cacheScope: "private"`: clients must not keep them.

For backward compatibility, the server is **dual-era**: legacy clients (those
using the pre-stateless `initialize` handshake, e.g. MCP Inspector 0.22.0) are
still served the classic initialize response with an `Mcp-Session-Id` header,
while requests that carry their protocol version in `_meta` are served
statelessly.

### Available Tools

#### Read Operations

| Tool                      | Description                                                |
| ------------------------- | ---------------------------------------------------------- |
| `list_projects`           | List authorized projects (call first to find project keys) |
| `get_project_schemas`     | Get a project's element schemas                            |
| `get_project_tree`        | Get the element tree structure for a project               |
| `search_elements`         | Find elements by name, type or template                    |
| `search_worldbuilding`    | Search worldbuilding content with optional full data       |
| `search_relationships`    | Find relationships for a specific element                  |
| `get_element_full`        | Get complete element data including worldbuilding          |
| `get_document_content`    | Get prose content from a document element, or one section  |
| `get_document_outline`    | List a document's heading-based sections                   |
| `list_comments`           | Read a document's comment threads, every message in full   |
| `get_canvas`              | Read a canvas: page colours, layers, frames and objects    |
| `render_canvas`           | See a canvas as an image: a frame, an area or all of it    |
| `get_visual_novel`        | Read a visual novel: settings, passages, links, problems   |
| `get_relationships_graph` | Get all relationships as a graph structure                 |
| `list_tags`               | List the project's tags, or the tags on one element        |
| `get_project_metadata`    | Get project metadata and settings                          |
| `get_publish_plans`       | Get saved publish/export configurations                    |
| `list_project_media`      | List project media files and media:// URLs                 |
| `list_image_profiles`     | List enabled image profiles and profile IDs for generation |
| `get_media_content`       | Read media:// content as image, text, or base64            |

The filters of the searches take what the project has, by id or by name in any case: `types` of `search_elements` an element type or a template (`"Character"`), `schemaTypes` of `search_worldbuilding` a template, and `relationshipType` of `search_relationships` a relationship type. A value that names none of them is refused, with the list of those there are. So `0` results always means that nothing matches.

#### Write Operations

`update_worldbuilding`, `create_relationship` and `delete_relationship` need `write:worldbuilding`; the other tools in this table need `write:elements`.

| Tool                      | Description                                                         |
| ------------------------- | ------------------------------------------------------------------- |
| `create_element`          | Create new story elements                                           |
| `update_element`          | Rename an element, or change the type of an empty one               |
| `delete_element`          | Remove elements from the tree                                       |
| `replace_all_elements`    | Replace the whole element tree in one call (destructive, see below) |
| `move_elements`           | Move elements into a folder, or to the root level                   |
| `reorder_element`         | Change element position within siblings; the result gives the place |
| `sort_elements`           | Sort children by name or type; the result gives the order before    |
| `update_worldbuilding`    | Update worldbuilding data for an element                            |
| `update_document_content` | Replace prose content of a document element                         |
| `update_document_section` | Replace, add to or delete one section of a document                 |
| `edit_canvas`             | Add, change, delete and restack objects on a canvas                 |
| `update_visual_novel`     | Change a visual novel's chapters, variables, cast and look          |
| `create_media_upload`     | Get a short-lived URL for uploading an image file                   |
| `save_canvas_image`       | Draw a canvas and keep the PNG in the project's media               |
| `create_relationship`     | Create relationships between elements                               |
| `delete_relationship`     | Remove a relationship                                               |
| `create_tag`              | Create a tag with an icon and a colour from the tag palette         |
| `update_tag`              | Rename a tag or change its icon, colour or description              |
| `delete_tag`              | Delete a tag and take it off every element                          |
| `tag_element`             | Add, remove, or set existing tags on an element                     |
| `create_snapshot`         | Create a snapshot of a document's current state                     |
| `reply_to_comment`        | Reply to a comment thread as the signed-in user                     |
| `resolve_comment`         | Resolve a comment thread, or reopen it                              |

The arguments of a call are checked against the tool's input schema first. Values sent as text (`"false"`, `"3"`, `"[\"id-1\"]"`) are read as the type the schema asks for, and `null` counts as left out. A call with an unknown name, a missing argument or a value that doesn't fit changes nothing, and its error says what is wrong.

An agent can send several of these calls at once. Each one is made to the tree as it is at that moment, so it keeps what the other calls and the people in the app have changed. Only `replace_all_elements` can delete what somebody has just added.

Only a folder can hold other elements: `create_element`, `move_elements` and `replace_all_elements` refuse any other parent. The type of an element can change while it is a folder without children or a document without text. Anything else keeps its type, because the app, the search, a published book and a backup show only what belongs to an element's type. To split a chapter into scenes, create a folder and move the chapter and its scenes into it. (Scenes that an earlier version put below a chapter may stay there, and "Add everything" in a publish plan lists them one by one.)

`reorder_element` counts places without the element that is moved: `position` is the place it has among its siblings afterwards, from `0` for the first one; `-1`, or a number beyond the end, is the last one.

`replace_all_elements` (requires `write:elements`) makes the project's tree exactly the supplied list, so it is meant for bulk restructuring or initial setup, not routine edits. An element whose `id` the project already has keeps its contents and gets the name, type and place from the list; its row (`metadata`, `schemaId`) is the only place where a timeline, a relationship chart or a scene's details are stored. **An element that isn't in the list is deleted.** The result counts the elements kept and added, and names the deleted ones. The elements must be in positional order: children immediately follow their parent and each has `level = parent level + 1`. The tool sets `order` values and `parentId`s from that ordering. An empty list, or one with a repeated id, an unknown type or a level that skips a step, is refused, and nothing changes. Prefer `create_element`, `move_elements` and `reorder_element` when you only need to change part of the tree.

Tags are the ones the app shows in the Tags tab and on tag chips. `tag_element` only takes tags that already exist in the project (by id or by name, ignoring case); if any does not, nothing changes and the error lists the project's tags. An agent makes new tags with `create_tag` first, which requires an icon and a colour: the same 40 icons and 16-colour palette the tag editor offers, listed in the tool's input schema. Older versions of `tag_element` stored free-text tags in the element's `metadata.tags`, which the app never displayed; that key is left as it is.

When creating a worldbuilding entry via `create_element`, pass `schemaId` along with `type: "WORLDBUILDING"`: the id or the name of one of the project's templates, for example `character-v1`. If the project doesn't have that template, nothing is created and the error lists the ones it has. An entry made without a `schemaId` has no fields, and the app can't give it a template later.

`create_relationship` links two elements of the project with one of its relationship types, given by id or by name. `get_relationships_graph` lists them under `relationshipTypes`, and every relationship field that `create_schema` or `update_schema` adds to a template brings one that starts from its entries. The app shows no other links, so an unknown type or element is refused, and so is a link of an element to itself, one that doesn't fit the ends that the type allows, and one more than the type allows for its target. If the same link is there already, the call changes nothing and the result says `alreadyExisted`.

#### Editing part of a document

`update_document_content` rewrites the whole document, which costs an agent the full text in and out and replaces every block, so comments and anything a collaborator is typing elsewhere are lost. For a change to part of a long document, use the section tools instead (`update_document_section` needs `write:elements`):

- A **section** starts at a top-level heading and runs to the next heading of the same or a higher level, so it includes its subsections. **Section 0** is the content before the first heading; in a document without headings it is the whole text. Headings inside lists, blockquotes or tables don't start sections.
- `get_document_outline` lists the sections in order with their `index`, `level`, `heading`, `path` (for example `Part One > Chapter 2`), `blockCount` and `wordCount`.
- `get_document_content` with `section` or `sectionIndex` returns just that section, heading included, in any of its formats.
- `update_document_section` takes the section, an `operation` and `content` (`prosemirror_xml` or `markdown`, as for `update_document_content`):

| Operation       | Effect                                                                         |
| --------------- | ------------------------------------------------------------------------------ |
| `replace`       | Replace the whole section, heading included (the read output can be sent back) |
| `replace_body`  | Keep the heading, replace everything under it, subsections included            |
| `prepend`       | Insert right after the heading                                                 |
| `append`        | Insert at the end of the section, after its subsections                        |
| `insert_before` | Insert before the heading                                                      |
| `delete`        | Remove the section, heading and subsections included                           |

A section is named by `section`, its heading text (case and leading `#`s are ignored; a path such as `Part Two > Chapter 1` picks one of several headings with the same text), or by `sectionIndex` from the outline. When both are given they must name the same section, which catches an index that went stale because the document changed. An ambiguous or unknown heading is an error that lists the candidates, and nothing is written.

Only the blocks in the edited range are deleted and inserted, in one Yjs transaction, so the rest of the document keeps its Yjs items. On Workers the tool loads the document's full state from the Durable Object and sends back only its change as a Yjs update, so an edit made elsewhere in the meantime merges. The result reports the blocks removed and added, the word counts, and a note when the edit changed the number of headings (later indexes moved) or a `replace` dropped the section's heading. Both `update_document_content` and `update_document_section` refuse content that the editor can't show, such as text outside a `<paragraph>` or HTML tags, and say what is wrong with it. They also refuse Markdown in place of a text or section that holds speeches, choices, passages or story steps: Markdown has no form for those, so an agent that wrote back what it read as Markdown would delete them.

The section logic itself lives in `packages/inkweld-prosemirror/src/xml/sections.ts`.

#### Prose and canvas tabs

A worldbuilding template can have tabs that hold prose or a canvas instead of fields. `get_project_schemas` shows them by their `type` (a tab of fields has none), and `get_element_full` lists an element's own under `tabs`, with the text of each prose tab in Markdown (cut at 4,000 characters, with `truncated: true`).

To work on one, pass the worldbuilding element's id as `elementId` and the tab's key as `tabKey`:

- **Prose tabs:** `get_document_content`, `get_document_outline`, `update_document_content`, `update_document_section` and `list_comments`. `reply_to_comment` and `resolve_comment` only need the thread's id.
- **Canvas tabs:** `get_canvas`, `edit_canvas`, `render_canvas` and `save_canvas_image`. A pin or region's link belongs to the element that has the tab.

The tab must be in the element's own copy of its template (or in the shared template, for an element without a copy) and hold the right kind of content. Otherwise the error lists the tabs that do, as it does when you read a worldbuilding element's prose without a `tabKey`. `search_worldbuilding` searches prose tabs too, as the field `prose.<tabKey>`, and `create_snapshot` saves their text with the element's fields, but not its canvases.

#### Comments

A comment thread is stored in two places: its messages and resolved state in the `comment_threads` and `comment_messages` tables, and a `comment` mark on the text it is attached to. The mark only caches what the editor needs to draw it offline (the message count and the resolved flag), so the comment marks in `get_document_content` output are not enough to read a thread. Overlapping comment marks are stored by y-prosemirror as `comment--<hash>`, so they appear under that name.

- `list_comments` (`read:elements`) returns each thread on a document with all its messages, its resolved state and the text the mark covers (`anchoredText`). Comments made offline that only exist in the mark come back with `localOnly: true` and the messages cached on the mark.
- `reply_to_comment` and `resolve_comment` (`write:elements`) change the thread in the database the way the comment popover does, then refresh the cached attributes on the mark (`markUpdated` says whether the document had one). Resolving keeps the highlight, shown as resolved, as in the app.

Editing a mark's `resolved` attribute through `update_document_content` changes only the cache, not the thread, so agents should use the tools. The tools live in `backend/src/mcp/tools/comment.tools.ts`.

Documents are serialized for the MCP with the canonical serializer (`yjsFragmentToXml` in `backend/src/utils/xml-utils.ts`), never `Y.XmlFragment.toString()`: Yjs writes mark attributes unescaped, so a comment preview containing a `"` and then a `<` produced broken XML, and the Markdown conversion dropped everything after that comment.

#### Working on a visual novel

`get_visual_novel` (`read:elements`) and `update_visual_novel` (`write:elements`) work on a `VISUAL_NOVEL` element, which `create_element` makes. What they accept and return is shared with the WebMCP tools in `packages/inkweld-visual-novel/src/agent.ts`.

- **Settings** are JSON in the element's `visualNovelConfig` metadata. An update changes only the fields it is given: `variables` and `cast` add or change entries by name or key, `removeVariables` and `removeCast` drop them, and `chapters` is always the whole list. Invalid input is refused with nothing written.
- **Text** stays in the chapters, which are conversation documents. `update_document_content` writes them in `prosemirror_xml`; its description covers the `choice`, `passage` and `story_step` blocks and the condition language.
- **Checking:** both tools return `issues`, the problems the designer shows (broken links, unknown variables, passages nothing leads to). `get_visual_novel` also returns the sections, the links between them and the endings. A chapter that was deleted or is not a document is an issue; a chapter that could not be read is an error, so an agent never repairs a story because of a failed read.
- **Snapshots:** `create_snapshot` refuses a visual novel, since it has no document. Take one of each chapter instead.

#### Working on a canvas

`get_canvas` (`read:elements`) and `edit_canvas` (`write:elements`) read and change the contents of a `CANVAS` element, or of a [canvas tab](#prose-and-canvas-tabs) with `tabKey`. Create a canvas element with `create_element`. What they accept and return is shared with the WebMCP tools in `packages/inkweld-canvas`, and their tool descriptions document the fields.

- **Reading** returns the page colours, layers, frames and objects, back to front. Hand-drawn strokes can run to megabytes of points, so objects are summarised by default: a path or polygon reports `pointCount` and `bounds` instead of its points, and long text and inline images are cut. `objectIds` returns specific objects whole; `layerId`, `offset` and `limit` page through the rest.
- **Editing** takes `add`, `update` (a merge; `null` removes an optional field), `delete`, `moveToFront`, `moveToBack`, `layers`, `frames`, `background` and `inkColor`. The whole request is validated first, so a bad edit changes nothing.
- **Locks are respected.** Locked objects, and anything but pins on locked layers, are refused until unlocked, which can be in the same edit: `update` can unlock an object that `delete` then removes, and `layers` can unlock a layer. An edit that locks a layer can still change what is on it, or the `undo` of an edit that unlocked it could not put things back. Restacking is not refused, since moving anything else past a locked object changes its place in the stack anyway. Removing a layer requires deleting or moving its artwork in the same edit; pins move to another layer, as they do in the app.
- **Links are kept up to date.** A pin or region's `linkedElementId` creates the relationship behind it, and changing the link or deleting the object removes that relationship.
- **Going back:** the result's `undo` holds `edit_canvas` arguments that reverse the edit, unless they would be over 64 KB or the edit set something with no earlier value, such as a first page colour. There is no other way back from an agent's edit: `create_snapshot` covers documents and worldbuilding, not canvases, and an edit from elsewhere clears the app's undo history for that canvas, as any collaborator's does.
- **Seeing the result:** `render_canvas` (`read:elements`) returns a PNG of the canvas-size frame, another frame, any area or all content, at up to 2048 pixels along the longest side. Objects have fixed coordinates, so overlaps and text that does not fit only show up in the image. `save_canvas_image` (`write:elements`) keeps the same PNG as project media and returns its `mediaUrl`, which `apply_image` can make the project cover. It goes through the storage quota; `render_canvas` stores nothing.
- **Design fields:** every object takes `shadow` and `blendMode` except pins, images take `fit` and `cornerRadius`, and text takes `lineHeight`, `letterSpacing`, `stroke` and `strokeWidth`. People edit them in the canvas's **Effects** dialog and the text dialog. Text in one of `CANVAS_BUNDLED_FONTS` has the same font in the app and in a server render, and the same line breaks unless a line is very close to its width; any other family depends on the viewer's machine, and the render says so in its warnings.

The edit goes into the `canvases` map of the project's elements document one object at a time, so it merges with anyone drawing at the same time and an open canvas tab shows it. That includes tool calls made in parallel and writers who start the same canvas before they have synced: a canvas's map is created under an id only the canvas decides (`ensureCanvasMap`), and every new canvas starts on the same first layer, so there are no rival copies for Yjs to choose between. A canvas that so far only exists in its `canvasConfig` metadata (restored from an archive) is seeded first, or its contents would be lost.

The element's `canvasConfig` metadata is rewritten too, because browsers only mirror their own edits there and archives, templates and the media-usage scan read it. On Workers the Durable Object does this once the edit is in (`commit({ mirrorCanvas })`), since the tool's copy of the document can be behind, and copies that each rewrote the element would leave it in the project several times.

Images use project media. `create_media_upload` (`write:elements`) takes a `format` (`png`, `jpeg`, `webp` or `gif`) and returns an `uploadUrl` and the `mediaUrl` the file will have. The agent sends the file with a plain `PUT`, for example `curl --fail --upload-file picture.png "<uploadUrl>"`, so the bytes never pass through its conversation the way `apply_image`'s `base64Data` does. The URL's token is the only credential. It names one new file, expires after 15 minutes and is signed with a key derived for this purpose alone, so it cannot pass as a session or OAuth token. The route (`routes/mcp-upload.routes.ts`) checks again that MCP is enabled, the session is not revoked and the user can still write to the project, checks the file's magic bytes against the format, charges the project owner's sync capacity, and refuses a second upload to the same URL. Storing the file is what decides that (`createProjectFile`: an exclusive create on disk, a conditional put on R2), so of requests made at the same moment one gets a 200 and keeps its file, and the rest get a 409.

A browser fetches such an image from the server when a canvas needs it, rather than waiting for the next background media sync (`CanvasRendererService.resolveImageSrc`). If the file is not there yet, the image shows as a placeholder and gets another try each time media arrives (`retryFailedImages`).

##### How the server draws a canvas

Konva, which draws canvases in the app, needs a browser's 2D context, so `services/canvas-render/` takes another route: `buildSvgDocument` from `@inkweld/canvas` makes an SVG, and [resvg](https://github.com/thx/resvg-js), running as WebAssembly, turns it into a PNG. That runs on Bun, Node and Workers.

- **It is a close preview, not a pixel match.** Fonts and spacing are the same as in the app, because the server measures with the files the app ships, and `text-layout.ts` follows Konva's wrapping. Kerning and antialiasing differ, and a browser's measurements include kerning, so a line very close to its width can break differently. The browser tool of the same name draws with the app's own renderer instead, so it is exact, and warns about images that could not be loaded. It can't tell when the browser replaces a font it doesn't have, so that goes unreported.
- **Fonts** come from `backend/assets/canvas-fonts.pack.bin`, which holds the Latin subsets of the fonts in `frontend/public/assets/fonts`. Characters outside them show as boxes, with a warning; the app falls back to the viewer's fonts for them. A family that does not ship with Inkweld gets the closest one that does, also with a warning. The label of a pin is in the viewer's own sans-serif font in the app, and in Source Sans 3 here.
- **Images** are read from the project's media and embedded in the SVG. The server never fetches an external URL on a canvas's say-so, since anyone who can edit the project could point it anywhere, and it does not read an image outside the area drawn. resvg decodes every image in full before it draws, on the request's thread and into WebAssembly memory that never shrinks. So an image with many more pixels than a place shows goes in as a smaller copy (`raster-image.ts`): only the part that shows, only the pixels that are drawn, and turned upright, because a phone stores a photo as its sensor saw it, with a note that resvg does not read. Sharp makes the copies, on other threads. Workers does not have Sharp, so there resvg makes them itself, one at a time.
- **Limits for images:** a file can have up to 32 MB, which a painted map of 4096 × 4096 pixels stays below, and on Workers up to 16 MB. Files past 16 MB are read one after the other, since a server may have only 512 MB of memory. One render embeds up to 40 MB and 32 million pixels, counting a copy for each place that shows an image, and decodes up to 1,024 million pixels to make copies, which are about 85 photos from a phone. Once one image does not fit the rest are left out too. resvg cannot decode WebP, AVIF or an image of more than 16 million pixels (a small file can hold a huge one). Sharp can, up to 40 million pixels, so on Workers these are left out. Anything that cannot be drawn becomes a grey box and a warning, not a failed render. A file resvg can only find out is damaged once it decodes it, such as a truncated PNG, leaves a gap with no warning.
- **Cost:** a render takes about a second of CPU, on the request's thread on Bun and against the Worker's CPU limit on Workers, where the free plan's limit is too low for it. An account can draw about 30 images a minute and 4 at once, and a server 8 at once (`MAX_RENDERS_PER_MINUTE`, `MAX_RENDERS_IN_PROGRESS`, `MAX_RENDERS_IN_PROGRESS_ON_SERVER`), so an agent in a loop cannot hold a server's thread. These count per process, so on Workers they are per isolate and only a rough guide. A place is taken back after a minute, for a render that never finishes, which is what a cancelled request on Workers looks like. The rasteriser and fonts add about 1.5 MB gzipped to the Worker. A runtime that registers neither gets a tool result saying rendering is not available, and everything else keeps working.

#### Schema (Template) Operations

These need the `write:schemas` permission (editors and admins).

| Tool            | Description                                                                         |
| --------------- | ----------------------------------------------------------------------------------- |
| `create_schema` | Create a worldbuilding element type, from a list of tabs or by cloning another one  |
| `update_schema` | Rename a schema, change its icon, description or defaults, and edit its tabs/fields |
| `delete_schema` | Delete a schema (elements of that type keep their own copy and their data)          |

`update_schema` takes either `operations` (applied in order: `add_tab`, `update_tab`, `remove_tab`, `move_tab`, `add_field`, `update_field`, `remove_field`, `move_field`) or `tabs` (replace every tab). Fields take the same properties as in the template editor (`label`, `key`, `type`, `placeholder`, `description`, `defaultValue`, `options`, `rows`, `icon`, `validation`, `layout`, `targetSchemaId` / `multiple` / `inverseLabel` for relationship fields, and `generatorId` for a text or textarea field's dice button, given as a generator id or name and stored as the id; see `list_generators`). A tab takes a `type`: `fields` (the default, stored as no type at all), `prose` or `canvas`. Prose and canvas tabs hold no fields, so a tab has to be empty of fields before it can become one, and their key can't be changed, because elements store the tab's contents under it. A key left out is derived from the label (`"Eye Colour"` → `eyeColour`), and `description` / `image` are refused as new field keys because every element already has those identity fields. The edited schema is validated the way the template editor validates it (unique tab keys, field keys unique across the schema, no field clashing with a nested group); if any operation fails, nothing is written. A field whose `generatorId` names no generator in the project, or that isn't a text or textarea field, is saved, since the app just shows no dice button for it, and the result's `warnings` says so.

Like the template editor, the tools keep each relationship field's backing relationship type in step: creating or changing the field adds or updates the type, and removing the field (or changing its type, or deleting the schema) deletes the type and every relationship made through it.

Existing elements keep their own copy of their schema, so editing a shared schema doesn't change them: each one shows that the shared schema was updated and can take the change with "Update from shared schema" in the element editor. Elements created afterwards use the new version.

#### Time Systems and Generators

A project's time systems (the calendars its timelines and date fields use) and random generators (Settings → Time Systems and Settings → Generators in the app) are project definitions like schemas, so reading them needs `read:schemas` and changing them `write:schemas`.

| Tool                 | Description                                                                        |
| -------------------- | ---------------------------------------------------------------------------------- |
| `list_time_systems`  | The project's time systems with a sample date, and the templates it can install    |
| `create_time_system` | Install a template (`gregorian`, `fantasy-seasons`, ...) or design a calendar      |
| `update_time_system` | Rename a time system or change its units, subdivisions, format or per-unit lists   |
| `delete_time_system` | Remove a time system (dates that use it show as an unknown system)                 |
| `list_generators`    | The project's generators, or one in full with its problems and the fields using it |
| `roll_generator`     | Roll a generator, optionally skipping names already used by elements               |
| `create_generator`   | Create a generator from a template and rules; returns sample rolls                 |
| `update_generator`   | Change a generator's name, template, rules, description, category or icon          |
| `delete_generator`   | Delete a generator (template fields that offered it lose their dice button)        |

Both live in the project elements document (`timeSystems` and `generators`), where the app reads them, and the tools change one entry at a time, so an edit merges with a collaborator's change to another. The data model, the validation and the roll engine are in `packages/inkweld-project-library`, shared with the app: a calendar the app's designer would reject (for example, `subdivisions` not one shorter than `unitLabels`) or a generator its editor wouldn't save (a `#rule#` with no rule, a rule that only refers back to itself) is refused and nothing is written. The message names the list that is the wrong length and what it needs. A roll gives what the app's dice button would, and each result's `seed` reproduces it; when `unique` or the exclusions leave fewer results than `count`, the result's `note` says so.

Some calendars the app accepts still won't work as meant, so the library's `checkTimeSystem` lists warnings for them, and the time system tools return those as `warnings` on each system: a format placeholder such as `{u7}` past the last unit (it shows nothing), a format with no unit at all, an override for a unit value that never occurs, and an override on the smallest unit.

An override in `unitSubdivisionOverrides` can make a unit value shorter or longer than the regular length: a 40-day month in a calendar of 36-day months has days 1 to 40, and day 1 of the next month follows day 40. The length belongs to the value, so that month has 40 days in every year (there are no leap-year rules). Dates are checked against their own month's length, and the timeline orders and spaces them by the real lengths.

Some MCP clients show an agent only a tool's `structuredContent`, others only its text, so anything an agent needs, such as what a search found, a `note`, a `warnings` list or how to start on an empty list, goes in both. Only the bytes of a file that is neither a picture nor text (`get_media_content` as `base64`) are in the structured part alone.

A template is installed under its own id, as in the app, so timelines can refer to well-known calendars by id. `update_time_system` doesn't touch dates already entered, so adding or removing units, or shortening one or one of its overrides, can leave timeline events and date fields invalid; the tool's description says so.

#### Image Operations

| Tool          | Description                                                                                                                               |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `apply_image` | Unified image tool: generate (AI), upload (base64), or reference existing media — and optionally assign to project cover or element image |

`apply_image` needs `write:worldbuilding`, whichever target it assigns the image to. An upload has to be all of a PNG, JPEG, WebP or GIF file; the server goes by its bytes, not by what the call says it is. Each new image is a file of its own, named after its contents, so the image an element had before stays in the project's media. With `source: "media"` the element refers to that file. Call `list_image_profiles` first and pass `profileId` when using `source: "generate"`; it names the profiles whose provider is switched on and set up. Images generated this way are recorded under **Admin → Image Audits**.

#### Discovering Projects

Every tool except `list_projects` and `list_image_profiles` takes a `project` argument in `username/slug` form, so start with project discovery. Some MCP clients (for example Claude's connector) only surface tools, not resources, which is why discovery and schema access are available as tools too.

| Tool                  | Arguments            | Required permission | Returns                                                                                                                                             |
| --------------------- | -------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_projects`       | none                 | none                | `totalProjects` and, per project: `username`, `slug`, `projectKey`, `role`, `permissions`, `permissionSummary`                                      |
| `get_project_schemas` | `project` (required) | `read:schemas`      | `total` and `schemas`: the worldbuilding element types (for example Character, Location) with id, name, icon, description, tabs/fields and defaults |

`list_projects` only reports the caller's own grants, so it is always available to an authorized session. Example call and result:

```json
{ "name": "list_projects", "arguments": {} }
```

```json
{
  "totalProjects": 1,
  "projects": [
    {
      "username": "alice",
      "slug": "my-novel",
      "projectKey": "alice/my-novel",
      "role": "editor",
      "permissions": ["read:project", "read:elements", "write:elements"],
      "permissionSummary": "..."
    }
  ]
}
```

Call `get_project_schemas` before `create_element` or `update_worldbuilding` to learn the valid schema ids and field keys:

```json
{ "name": "get_project_schemas", "arguments": { "project": "alice/my-novel" } }
```

Every worldbuilding element also has two **identity fields** outside its schema, `description` and `image` (listed as `identityFields` in the result). `update_worldbuilding` resolves a bare key against the element's schema first: if the schema defines a `description` field, `"description"` writes that field. Use `"identity.description"` / `"identity.image"` to write the identity field, and `"worldbuilding.<key>"` to force a schema field.

Schema fields with a dotted key (`description.terrain`) are nested: `"description.terrain": "…"` writes that one field, and an object value (`"worldbuilding.description": { "terrain": "…" }`) merges into the nested fields instead of replacing them. `create_element` gives a new worldbuilding element the schema's empty field skeleton, and a write creates any missing parent, so elements created before that still accept nested writes. A write is refused if a parent key holds plain text (an older template's `description` field), and so is text, a list or `null` for a key that holds nested fields: the app would show it nowhere, and all of those fields would be lost. To clear a group, clear its fields. Every write updates the element's `lastModified`.

The app shows only the fields that the entry's template has, each with the kind of value it is made for. So `update_worldbuilding` checks all the given fields first, and changes nothing if one doesn't fit:

- A key that the template doesn't have is refused, and the error lists the ones it has. An entry without a template takes any key. Elements of any type but `WORLDBUILDING` have no fields at all.
- A `number` or `checkbox` field takes a number or a boolean, also when it is sent as text. A text field takes a number as text.
- An `array` or `multiselect` field takes the whole list, which replaces the one before. A sentence is refused, because it would take the place of all the entries.
- A `select` or `multiselect` field that has options takes only those, by value or by label.
- `null` clears a field. So does `""` for one with a single value, and `[]` for an `array` or `multiselect` field.

A **relationship field** (`type: "relationship"`) takes the id of the element it links, or an array of ids when the field is `multiple`; `null` or `[]` clears it. As in the app, the field's value is its relationships, never a key in the element's data: `update_worldbuilding` makes the field link exactly the ids given, creating a relationship of the field's `relationshipTypeId` (source = the element, target = the linked element) for each new id and deleting the ones left out, so each link also shows as a backlink on its target. The ids are checked first, and nothing is written if any fails: each must be an existing worldbuilding element other than the element itself, of the field's `targetSchemaId` when it has one, and a field that isn't `multiple` takes at most one. `get_element_full` and `search_worldbuilding` read the field's value from the relationships, and `delete_relationship` (or removing the link in the app) takes the id out of the field.

Concurrent `update_worldbuilding` calls on one field are applied one after the other on the server, so a field that isn't `multiple` keeps a single link. Edits made in the app at the same time, or offline, can still leave such a field with two links (every client adds its own, and both merge); reads then return both, and the next write of the field keeps only the ids it gives.

### Available Resources

Resources list the projects the user has authorized access to:

- **Project List** — `inkweld://projects` lists all authorized projects (same data as `list_projects`)
- **Individual Projects** — `inkweld://project/{user}/{slug}` provides project details and available permissions
- **Sub-resources** — `elements`, `worldbuilding` and `schemas` under each project; `schemas` returns the same data as `get_project_schemas`

:::tip
Call `list_projects` first, then use tools like `search_elements`, `create_element` and `update_element` to work with project content. Pass the project key (e.g., `alice/my-novel`) as the `project` parameter to specify which project to operate on.
:::

## OAuth 2.1 Flow

### Discovery Endpoints

| Endpoint                                  | RFC      | Purpose                             |
| ----------------------------------------- | -------- | ----------------------------------- |
| `/.well-known/oauth-protected-resource`   | RFC 9728 | Protected Resource Metadata         |
| `/.well-known/oauth-authorization-server` | RFC 8414 | Authorization Server Metadata       |
| `/.well-known/openid-configuration`       | OIDC     | OpenID Connect discovery (fallback) |

### Supported Standards

- **OAuth 2.1** with mandatory PKCE (S256)
- **Dynamic Client Registration** (RFC 7591) — no pre-registration needed. Redirect URIs must be `https:`, `http:` on a loopback host (`localhost`, `127.0.0.1`, `[::1]`, `*.localhost`) or a native-app scheme such as `claude://`, with no fragment (`utils/oauth-redirect-uri.ts`). Script and content schemes (`javascript:`, `data:`, `file:`, …) are refused at registration and again at `/oauth/authorize`, and the consent page refuses to navigate to one (`isSafeNavigationUrl`). The client's `client_uri`, `logo_uri`, `policy_uri` and `tos_uri` must be `http(s)`. An IP address can register 10 clients an hour, and a server keeps at most 500 (`MCP_MAX_DYNAMIC_CLIENTS`): at the cap it removes clients more than a day old that were never used, and answers `503` if none can go
- **Client authentication**: `none`, `client_secret_post` or `client_secret_basic`. With Basic, the client id may be in the `Authorization` header alone; the registration answer names the method that was asked for.
- **Token Rotation** — each refresh returns a new refresh token, valid for another 30 days. The one before it still works for 1 minute, for a client that retries; using it after that revokes the session
- **JWT Access Tokens** — HS256 signed, contain session and user info

### Scopes

| Scope                 | Description                          |
| --------------------- | ------------------------------------ |
| `mcp:tools`           | Access to MCP tools                  |
| `mcp:resources`       | Access to MCP resources              |
| `read:project`        | Read project metadata                |
| `read:elements`       | Read story elements                  |
| `read:worldbuilding`  | Read worldbuilding data              |
| `read:schemas`        | Read element schemas                 |
| `write:elements`      | Create/modify elements               |
| `write:worldbuilding` | Modify worldbuilding data            |
| `write:schemas`       | Create/modify/delete element schemas |

### Grant Model

During the consent flow, users select which projects to share and choose an access level per project:

| Role       | Permissions                                                                       |
| ---------- | --------------------------------------------------------------------------------- |
| **Viewer** | `read:project`, `read:elements`, `read:worldbuilding`, `read:schemas`             |
| **Editor** | All viewer permissions + `write:elements`, `write:worldbuilding`, `write:schemas` |
| **Admin**  | Same as Editor                                                                    |

The consent page asks the server of the active profile about the request. With a Browser or Cloud Sync profile active there is no server to ask, so the page lists the server profiles on the device (or offers to connect to a server) and comes back to the same request in the chosen one. It offers the other server profiles too when the active one's server refuses the request.

Users may instead choose **"Access all my projects"** plus a **default access level**. In that mode the session (`mcp_oauth_sessions.access_all_projects` / `default_role`) expands to every project the user owns (current and future) at the default role, instead of an explicit `project_collaborators` row per project. A row for one project makes an exception: its role applies instead of the default role, and with the status `declined` the project is kept from the app. Removing a project under **Authorized Apps** writes such a row, so that the project isn't back at the default role; adding the project again changes it to `accepted`. Projects created later are not affected. This choice is carried from the consent page through the authorization code (`mcp_oauth_codes`) to the session.

## Dual-Runtime Support

The MCP/OAuth system runs on both:

- **Bun** (local development) — uses LevelDB for Yjs document storage
- **Cloudflare Workers** (production) — uses Durable Objects for Yjs documents

Environment variables (`BASE_URL`, `DATABASE_KEY`, etc.) are accessed via `c.env` on Workers with a `process.env` fallback for Bun.

## Connected Apps Management

Users manage authorized OAuth clients from **User Settings → Authorized Apps** (also deep-linkable at `/settings`). Both entry points render the same shared `ProjectGrantListComponent` used by the consent page, so there is a single implementation of the project + access-level UI:

- View all connected apps
- Change access levels per project
- Toggle **"Access all my projects"** and set a default access level
- Add / revoke individual project access, also as an exception from **"Access all my projects"**
- Revoke an app entirely

The OAuth consent page and the Authorized Apps management tab both use the shared `ProjectGrantListComponent` (`frontend/src/app/components/project-grant-list/`) so project-grant editing stays consistent across the two flows.

### When the Account Changes

An app's access ends with the account's sessions. Disabling or rejecting an account, a password reset and a passkey recovery revoke all of its OAuth sessions and their project grants, and cancel its unused authorization codes (`mcpOAuthService.revokeUserSessions`, called from `userService`). Enabling the account again doesn't restore them; the app has to be authorized again.

Every MCP request, token refresh and authorization code exchange also checks the account itself: `enabled`, `approved` and `users.sessionsValidFrom` (`accountAllows` in `services/mcp-oauth.service.ts`, which `isSessionRevoked` uses). So a session is refused even if nothing revoked it, such as one that was already open when its account was disabled by an earlier release. A session like that stays listed under Authorized Apps until the app is authorized again or the user removes it.

## Configuration

### Required Environment Variables

| Variable          | Purpose                                                                                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_KEY`    | JWT signing secret (min 32 chars). Falls back to `SESSION_SECRET` when unset (and, for signing, when shorter than 32 characters), so most deployments only set `SESSION_SECRET`. Resolved by `signingSecret()` in `config/signing-secret.ts`                                          |
| `BASE_URL`        | Public server URL, used as the OAuth issuer and in discovery metadata. Set it on any public server. Without it the discovery endpoints use the request's own origin, but the token issuer and the metadata URL in the `WWW-Authenticate` header fall back to `https://localhost:8333` |
| `ALLOWED_ORIGINS` | Comma-separated frontend URLs (the first is used for the consent page redirect)                                                                                                                                                                                                       |

See the [Configuration reference](../configuration.md) for details. `MCP_ENABLED=false`, or **Admin → Settings → MCP Access**, turns MCP off entirely. It is also off while the [AI kill switch](../admin-guide/ai-kill-switch.md) is on, which is the default: the endpoint then answers `403`.

### Token Lifetimes

| Token              | Lifetime  |
| ------------------ | --------- |
| Access Token       | 1 hour    |
| Refresh Token      | 30 days   |
| Authorization Code | 5 minutes |

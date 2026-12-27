# Worldbuilding editor: agent notes

Per-element schema copies and identity images are described in
`services/worldbuilding/AGENTS.md`.

## Template editor (unified schema designer)

Element schemas ("templates") are edited through the **unified interactive
schema editor**, not a separate tabbed form. `WorldbuildingEditorComponent`
renders the schema as a live preview (`previewSchema` + `editMode` inputs); the
owning `TemplateEditorPageComponent` (`components/templates-tab/`) applies
`SchemaEditEvent`s (add/remove/reorder tabs & fields, `update-tab` for
label/icon, `update-field` for field config, `add-tab`, etc.) and live-saves via
the `schemaChange` output.

- **Template Details** is the top tab/section in edit mode (schema name, icon,
  description, name generator); tabs follow, then the fixed Identity/Relationships/Media/Styling
  sections. Two responsive layouts: sidenav (wide) and accordion (narrow).
- The accordion has its own **Add tab** button and a **Remove tab** button in
  each panel (`tabPropsEditor`); a change to the sidenav's needs making there too.
- In the accordion the menu background belongs to `.wb-content`
  (`areaBackground`), not to the panels, which would stretch it as they open.
- Tab and schema icon pickers come from `getAvailableIcons()` in
  `worldbuilding-editor.component.ts` — it must keep covering every built-in
  element-type icon, so an existing schema's icon is always selectable.
- The preview's identity panel is read-only (`[readOnly]="previewMode()"`), so
  its async load cannot clobber the schema's `defaultAppearance`/`defaultImage`
  — the styling preview is seeded from the schema instead.
- Template snapshots reuse the document snapshot dialogs
  (`CreateSnapshotDialog` accepts no `MAT_DIALOG_DATA`), and
  `TemplateSnapshotService` stores them through `UnifiedSnapshotService`, under
  the document id `template:<schema id>`.
- A save writes the whole template. The open editor therefore takes over what
  arrives from elsewhere (`takeOver()` in `TemplateEditorPageComponent`), and
  keeps only the parts with edits that aren't saved yet.

## Prose and canvas tabs

`TabSchema.type` says what a tab holds: `'prose'`, `'canvas'`, or fields when
it is absent (never written for fields, so older templates hash the same).
Read it with `worldbuildingTabType()` from `@inkweld/project-library`.

- **Where the contents live**: a prose tab's text is the fragment
  `prose:<tabKey>` of the element's own Yjs doc, opened by its address
  `proseTabDocumentId('user:slug:elementId', tabKey)`. A canvas tab's drawing
  is an entry of the project's `canvases` map under `tabCanvasId(elementId,
tabKey)`. Both ids contain `#`: get the element from them with
  `parseProseAddress` / `parseCanvasId`, never by comparing them to an
  element id.
- **The connection of a prose tab belongs to `WorldbuildingService`**
  (`openElementDocument`). `DocumentService` borrows it, so closing the tab
  must not destroy the doc or the socket (`DocumentConnection.detach`).
- **Only one prose or canvas editor may be mounted at a time.** They share
  root services (find in document, comments, element references, image
  insertion). `openContentTabs` is a list of at most one, tracked by id, so
  the old editor is destroyed before the next one is created, and the
  accordion opens one such panel at a time.
- Both editors set the user's presence location while open and clear it when
  destroyed; `contentTabClosed` lets the page announce its own again.
- Template editing and preview never open an editor: there is no element to
  hold the contents, so a note is shown.
- `embedded` on the document editor and `embeddedCanvasId` on the canvas tab
  make them fill their container and leave out what the page already has.
- The project templates' maps and texts are in `canvasConfig#<tabKey>` of
  `elements.json` and `prose` of `worldbuilding.json`;
  `template-content-tabs.spec.ts` checks them against the schemas.

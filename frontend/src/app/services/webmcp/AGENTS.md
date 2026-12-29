# WebMCP (browser AI agents): agent notes

`WebMcpService` registers tools with the browser's WebMCP API
(`document.modelContext`, or Chrome's earlier `navigator.modelContext`) so an
agent built into the browser can do what the user can do in the app. Docs:
`docs/site/docs/developer/webmcp.md`.

- **Follows the user's AI preference**: `SettingsService.aiAllowed`, the
  "No AI / Allow AI" choice (default No AI, `AiPreferenceComponent` in
  Settings → General and on /setup, with a "?" that opens
  `AiPreferenceInfoDialogComponent`). It is stored under the unprefixed
  `inkweld-ai` key so it is shared by every profile and can be chosen before
  one exists. `inkweld-ai-account` says which server account it belongs to:
  the next person who signs in doesn't inherit it. The server's AI kill switch
  does not apply to WebMCP: no request goes to an AI provider, and the tools
  work in every mode. Detection re-runs after startup (`refreshSupport`)
  because extensions and runtime origin-trial tokens add the API late.
- **Lazy**: the tools load through `WEBMCP_REGISTRY_LOADER` (a dynamic
  `import('./tools')`) only once enabled in a supporting browser. Keep
  `webmcp.service.ts` free of static imports of the tool modules, or the
  editor stack lands in the initial bundle.
- **Same paths as the UI**: tools call the existing services
  (`ProjectStateService.createElement()` is shared with the New element
  dialog). Add a tool when you add a user-facing capability, under
  `tools/*.tools.ts` with a spec; mark project changes `writes: true` (they
  are left out while the user can only read) and check `ctx.requireWrite()`.
- **Errors are results**: throw `ToolError`; `toModelContextTool` turns it
  into an `isError` result, because a rejected promise reaches the agent
  without its message.
- **Canvases**: `tools/canvas.tools.ts` is a thin layer over `@inkweld/canvas`,
  which holds the descriptions, validation and results shared with the server's
  `canvas.tools.ts`. Change them there. Details: `services/canvas/AGENTS.md`.
  `render_canvas` returns its PNG as image content (`ToolImage` in `tools/tool.ts`).
- **Visual novels**: `tools/visual-novel.tools.ts` is as thin, over
  `packages/inkweld-visual-novel/src/agent.ts`, which also holds the help text
  on the story blocks for this and the server's `update_document_content`.
- **Documents** go through `DocumentAccess`: the live Y.Doc when an editor
  has it open, otherwise a headless IndexedDB copy that is synced with the
  server before and after on server profiles. Never replace the text of a
  headless copy without that pull: the server's newer content would survive
  the replace. Section edits (`update_document_section`) use
  `DocumentAccess.editFragment()`, which changes only the edited range of
  top-level blocks in one transaction; their arguments, errors and results
  follow the server's `document-section.tools.ts` (helpers in
  `tools/document-sections.ts`).
- **Prose and canvas tabs** of a worldbuilding element take an optional
  `tabKey`, as on the server (`tools/element-tabs.ts`; its errors follow
  `backend/src/mcp/tools/element-tabs.ts`). `ProjectToolContext.prose()` and
  `canvasTarget()` turn the arguments into a document id
  (`proseTabDocumentId`) or a canvas id (`tabCanvasId`). `DocumentAccess`
  opens the element's own worldbuilding document for a prose tab, live or
  headless, and checks the tab inside it, because the element's copy of its
  template lives there too. Links and results always use the element's id,
  never the canvas id.

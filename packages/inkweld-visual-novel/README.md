# @inkweld/visual-novel

Branching stories: what the visual novel designer, the player in exported pages
and the MCP tools share, so they cannot disagree about how a story plays. No
dependencies, no DOM and no Yjs.

- `expression`: the language of conditions and state changes. Parsed and
  walked, never `eval`.
- `clauses`: simple conditions and changes as rows of a form.
- `config`: what a `VISUAL_NOVEL` element stores in its metadata.
- `story`: the compiled story, as plain JSON.
- `compile`: conversation documents (ProseMirror JSON) → a story and its
  problems.
- `engine`: plays a story. All its state is one JSON object.
- `graph`: sections, the ways between them, and what no reader can reach.
- `agent`: what the `get_visual_novel` and `update_visual_novel` tools accept,
  return and say, and the help text on the story blocks.

The nodes it reads (`choice`, `passage`, `story_step`) are specified in
`@inkweld/prosemirror`. How the pieces behave together is described in
`frontend/src/app/components/story/AGENTS.md`.

```bash
bun run test            # vitest
bun run test:coverage
```

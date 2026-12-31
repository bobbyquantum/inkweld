# @inkweld/prosemirror: agent notes

Shared ProseMirror specs, XML and Markdown conversion used by the frontend and
the backend/MCP.

- **Return specs only; never construct a `Schema` here.** Building it in this
  package pulls a second copy of `prosemirror-model` into the frontend bundle,
  which breaks class-identity checks in y-prosemirror and `EditorView`; typing
  then silently produces no output (PR #1068). The frontend builds the schema
  in `frontend/src/app/components/element-ref/extended-schema.ts`; its
  `AGENTS.md` lists everything that must change together for tables.
- `src/xml/tags.ts`: every block node (tables included) must be in
  `BLOCK_NODE_NAMES`, or empty nodes serialize as self-closing tags and drop
  content (an empty table cell drops a column).
- `src/xml/scan.ts` decides what is markup and what is text, for both the Yjs
  and the AST parser. Content comes from LLMs that don't escape `3 < 5`, and a
  whole-document write replaces everything, so a parser may read odd input as
  text or throw, but never stop and drop the rest.
- `src/xml/text.ts` is the only place where XML becomes plain text
  (`xmlContentToText`) or a number of words (`countXmlWords`). A node that reads
  as words without holding text, as a mention or a speaker does, gets them
  there. `countXmlWords` finds as many words as the editor's status bar
  (`frontend/src/app/utils/word-count.ts`) and the writing statistics
  (`backend/src/utils/document-words.ts`).
- Conversation nodes (`src/schema/conversation-spec.ts`) share the prose
  schema and stay one level deep; see
  `frontend/src/app/components/conversation/AGENTS.md`.
- `src/xml/sections.ts` defines document sections for the MCP section tools
  (`get_document_outline`, `update_document_section`, `get_document_content`
  with `section`): only top-level headings start one, a section includes its
  subsections, and section 0 is the text before the first heading. It works on
  plain block descriptors (`readSectionBlocks(fragment)`), so the frontend can
  reuse it without a second Yjs copy. The WebMCP tools pass
  `serializeYjsNodeToXml` as its serializer so block XML is the canonical,
  escaped form; the default is Yjs's own `toString()`. Docs:
  `docs/site/docs/developer/mcp-oauth.md` → "Editing part of a document".

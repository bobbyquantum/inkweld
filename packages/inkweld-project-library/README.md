# @inkweld/project-library

The project-level data the Inkweld frontend and backend share (imported
through the `@inkweld/project-library` tsconfig path alias). All of it lives in
the project elements Yjs document, next to schemas and tags.

- **Time systems** (`time-system.ts`): calendars for timelines and date
  fields (`TimeSystem`, `TimePoint`), their validation, ordering, formatting
  and parsing, and the templates a project can install
  (`TIME_SYSTEM_TEMPLATES`).
- **Random generators** (`generator.ts`, `generator-engine.ts`): the
  `Generator` model, `cloneGenerator` (which also normalises untrusted
  input), and the roll engine (`rollGenerator`, `validateGenerator`).
- **Relationship fields** (`relationship-field.ts`): template fields whose
  value is a set of links to other elements. Each link is a relationship of
  the field's `relationshipTypeId` in the project's relationships store,
  never a value in the element's data map. `planRelationshipFieldLinks` turns
  the ids a field should link into the relationships to add and remove,
  `relationshipFieldLinkErrors` checks the ids (existing worldbuilding
  elements, the field's target template, `multiple`), and `linkedTargetIds`
  reads a field's value back. Links to an element in the Trash are kept
  (`isTrashed`), so restoring it brings them back.
- **Trash** (`trash.ts`): the shape of the project Trash, the `trash` Y.Map
  of the elements document holding deleted subtrees until they are restored
  or deleted for good (`TrashEntryRecord`, `isTrashEntryRecord`,
  `trashedElements`, `trashedElementIds`).
- **Element tags** (`element-tag.ts`): `taggedElementId` gives the bare
  element id of a stored tag assignment. Older builds stored tags put on a
  document under `username:slug:elementId`.
- **Worldbuilding tabs** (`worldbuilding-tab.ts`): what a template's tab holds
  (`worldbuildingTabType`: fields, prose or a canvas) and the Yjs fragment a
  prose tab's text is stored in (`proseTabFragmentName`).
- **Names** (`names.ts`): `compareNames` sorts names in reading order, with
  numbers as numbers ("Chapter 2" before "Chapter 10").
- **Rows** (`rows.ts`): how every list in the elements document (`elements`,
  `relationships`, `schemas`, `publishPlans`, tags, ...) is read and written.
  `writeRows` / `writeElementRows` write only the rows that changed, so
  simultaneous edits merge instead of duplicating the list, and `readRows` /
  `readElementRows` make one row of the copies of each id. `writeRow` and
  `updateElementRow` change a single one.
- **What was changed in a row** (`row-changes.ts`): two devices that change the
  same row apart leave two copies of it. A row notes in `changed` when each of
  its parts was changed last, so the row made of both has both changes. A part
  is a field, or one thing in a list, such as an event of a timeline. Only this
  module and `rows.ts` know the notes. `changesOnTop(loaded, edited, stored)` is
  for an editor that holds a row for a while and saves it whole: it puts what
  was edited on top of what is stored by then.
- **Pinned elements and home page** (`project-lists.ts`): `readProjectList` and
  `writeProjectList` keep them as rows of the `projectLists` array. As JSON
  texts in the `projectMeta` map, where they were, only one of two changes at
  once would be left; the texts are still written for earlier builds.
- **Texts of publish plans** (`plan-texts.ts`): what is typed into a plan's
  front and back matter is stored in the `planTexts` Y.Map, not in the plan's
  row, so a setting changed elsewhere can't undo it. `readPlanRows` and
  `writePlanRows` take the place of `readRows` and `writeRows` for
  `publishPlans`, and `withPlanTexts` completes one stored plan.

The app's Settings → Time Systems and Settings → Generators pages and the MCP
time system and generator tools (`backend/src/mcp/tools/`) both use these, so
a calendar or generator an agent writes is checked and rolled exactly as the
app would. Likewise the app's relationship field, the WebMCP and the server
MCP `update_worldbuilding` tools link elements through the same relationship
field helpers.

No runtime dependencies; nothing here imports Yjs, Angular or the DOM (`yjs` is
a dev dependency, for the tests that merge documents).

```bash
bun run test           # vitest
bun run test:coverage  # lcov for SonarCloud
```

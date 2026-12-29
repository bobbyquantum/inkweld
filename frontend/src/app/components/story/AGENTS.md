# Visual novels: agent notes

A visual novel is a `VISUAL_NOVEL` element whose settings (chapters, state,
cast, look) are JSON in its metadata, under `visualNovelConfig`. Its chapters
are ordinary **conversation documents** (see `../conversation/AGENTS.md`) with
three more kinds of block. Nothing about a story is stored anywhere else.

## Where things are

| What                                           | Where                                                         |
| ---------------------------------------------- | ------------------------------------------------------------- |
| Nodes `choice`, `passage`, `story_step`        | `packages/inkweld-prosemirror/src/schema/story-spec.ts`       |
| Conditions, compiler, engine, checks, AI tools | `packages/inkweld-visual-novel`                               |
| Blocks in the editor                           | this folder                                                   |
| Reading, building, pictures, export            | `frontend/src/app/services/visual-novel/`                     |
| The designer tab                               | `frontend/src/app/pages/project/tabs/visual-novel/`           |
| The player                                     | `frontend/src/vn-player/`                                     |
| The player as one script                       | `frontend/scripts/build-novel-player.ts` → `public/assets/visual-novel/player.js` (ignored by git, built by `start` and `build`) |

## How a story runs

The blocks are flat on purpose: no menu or branch contains others, so
concurrent edits cannot merge into invalid shapes. The compiler finds the
structure.

- Choices next to each other are one menu.
- A `passage` starts a part that is only reached by a choice or a jump. It
  lasts until the next passage.
- A passage reached by a **choice** returns to just below that menu when it
  runs out, also when it is in another chapter. A **jump** adds no way back of
  its own and keeps the one there is; to the start of a chapter there is none.
- The end of a chapter goes on with the next one.
- `story_step` has a `kind`: `jump`, `set`, `if`, `elseif`, `else`, `endif`,
  `background`. An `if` without an `endif` ends with its passage.
- `seen("id")` counts visits to the passage of the condition's own chapter,
  else to one of that id elsewhere. Visits are stored per chapter and passage.
- A `background` clears the stage, even when it is the same picture again.

Targets are strings: empty for "below", `<passage id>`, `chapter:<id>`,
`chapter:<id>#<passage id>`, `@choices`, `@next`, `@end`. Use `parseTarget`
instead of taking them apart.

## Rules

- **The engine decides, everything else shows.** The map, the checks, the
  player and the AI tools all use `@inkweld/visual-novel`. A rule about how
  stories play belongs there, with a test, and never in a component.
- **Story text is never run.** Conditions are parsed and walked, not
  evaluated as JavaScript, and `novelPage` escapes the story so that it
  cannot end the script it is written into.
- **The player has no dependencies on Angular, Transloco or the app.** It gets
  its words, pictures and storage as options. It is bundled into every export,
  so mind its size. The designer mounts the same code in a shadow root.
- **Exports load nothing.** Pictures and typefaces are data URIs; there are no
  links or requests. `e2e/local/visual-novel.spec.ts` opens one from disk.
- Unknown settings in saved data are dropped by `readNovelConfig`, which
  accepts anything. Add new settings with a default there.
- `StoryState` is saved in the reader's browser. An older one has to stay
  readable: `StoryEngine.restore` fills in variables added since. When the
  story has changed, the reader resumes at the start of the chapter with the
  values they had there (`StoryState.entry`).
- **A chapter that is not on this device is not an empty one.** Reading makes a
  local database that counts as fetched, so `readChapter` asks
  `DocumentService.isKnownHere` first and gives `content: null`.
- Commands that change lines have to leave choices and passages alone, which
  hold where a choice leads (`setLineType`). Ids of passages are used by
  choices and conditions: they are never given again (`takenIds`).
- Expression and variable names in the UI are translated; the `name` of a
  variable is what conditions use and does not change when it is relabelled.
- The node views run outside Angular. They ask `StoryViewHost` for words and
  pictures, and `refreshStoryBlocks` redraws them when the novel changes.

## Looks

A novel stores a `theme` and only what the author changed about it
(`packages/inkweld-visual-novel/src/look.ts`; empty means "as in the theme").
`designOf` puts the two together, and the player only sees the result.

To add a theme:

1. Add its id to `NOVEL_THEMES` and its design to `NOVEL_THEME_DESIGNS`.
2. Write its stylesheet in `vn-player/themes/` and add it to `themes/index.ts`.
   Take every color and font from the `--vn-` variables, so the author's own
   choices still apply. Rules for those choices are in `LAYOUT_STYLES`, which
   comes after the theme.
3. Name it in `visualNovel.json` under `look.themes`.

A typeface is a `@fontsource` package plus an entry in `NOVEL_FONTS`;
`build-novel-player.ts` copies its files and an export holds only the ones used.

## The demo

`public/assets/project-templates/visual-novel-demo/` must have no issues and
six endings (`visual-novel-demo-template.spec.ts`); its README counts them.

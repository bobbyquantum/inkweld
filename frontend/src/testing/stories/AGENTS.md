# Stories: agent notes

Every component has a `<name>.component.stories.ts` next to it. Each story is
also a test (`npm run test:stories`), so a story that throws, or whose `play`
fails, fails CI.

## Showing a component

Stories run the app's **real services** on a throwaway profile. Mock the
server, not the service: a stubbed service goes stale when its API grows.

- `storyApp(options)` (`story-app.ts`) is a decorator that sets up the app:
  - `project: 'worldbuilding-demo'` creates that project template in browser
    storage and opens it, so elements, templates, tags, relationships, media
    and publish plans are all there. Its element ids are in
    `public/assets/project-templates/<template>/elements.json`. Use the
    smallest template that shows the component; `ttrpg-demo` is large.
  - `mode: 'server'` signs in as `STORY_USER` on a mocked server. `api` maps
    `'GET /api/v1/…'` (or `/oauth/…`) to a JSON answer, a function of the request, `apiError(…)`
    or `API_PENDING` (to hold a loading state). Unmatched requests get a 404
    and a `[story] No mock for …` console warning. `user` and `features` change
    the account and the server's feature flags. Preferences a story stores in
    the browser are forgotten when it closes.
  - `aiAllowed` sets the user's "Allow AI" choice, off by default as in the app.
  - `readOnly`, `route` (params, query, data) and `setup` (runs in an injection
    context just before the render) cover the rest.
- `dialogStory(Component, config, app)` (`story-dialog.ts`) opens a dialog in a
  real Material dialog. Pass the same size and `data` as the code that opens
  it; `app` takes the `storyApp` options.
- `projectTab()` gives a project tab the full frame.
- `storyBook()` (`story-book.ts`) is a typeset book to look at. The program that
  makes PDFs isn't served to stories, so stand in for `PdfGeneratorService`.
- Links lead to a blank page; the frame's address never changes.

## Conventions

- Titles: `Components/…`, `Dialogs/…`, `Project/…` (anything that lives in an
  open project), `Pages/…`, `Admin/…`, `Settings/…`.
- One story per state worth looking at: filled, empty, loading, error,
  read-only, long text, phone. Skip states that look the same.
- Phone stories set `globals: { viewport: { value: 'mobile2', isRotated: false } }`.
- A `play` function puts the component in a state you can't reach with inputs
  (open the menu, submit the invalid form) and asserts that state. Behaviour
  belongs in the unit spec; don't repeat it here.
- Overlays (menus, dialogs, tooltips) render outside the story's root: query
  them with `screen`, not `canvas`.
- No fixed waits: use `findBy…` or `waitFor`, which allow 10 s.
- `tags: ['autodocs']` is for small components without `storyApp` projects or
  overlays; a docs page renders all of a component's stories at once.
- New dependencies are found by scanning the stories
  (`optimizeDeps.entries` in `vitest.storybook.config.ts`); don't list them.

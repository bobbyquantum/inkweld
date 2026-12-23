# Copilot Instructions for Inkweld

> **Full docs**: See [AGENTS.md](../AGENTS.md) for the repo-wide rules and a map of the `AGENTS.md` files next to the code (`frontend/`, `backend/` and folders below them). Read the ones on the path to the code you change.

## Architecture Overview

**Collaborative creative writing platform** with monorepo structure:

| Layer     | Tech                                                         | Runtime                             | Port |
| --------- | ------------------------------------------------------------ | ----------------------------------- | ---- |
| Frontend  | Angular (standalone)                                         | Browser                             | 4200 |
| Backend   | Hono + Drizzle ORM                                           | Bun (also Node, Cloudflare Workers) | 8333 |
| Real-time | Yjs + ProseMirror                                            | WebSocket                           | —    |
| Storage   | SQLite/D1 + per-project LevelDB (Durable Objects on Workers) | —                                   | —    |

## Mandatory Verification

**After ANY code change, run before declaring complete:**

```bash
bun run verify
```

This runs type checking, the format check, lint, the unit tests (packages, scripts, frontend, backend) and
a docs build without screenshots. The task is complete only when the last line
reads `--- verify (fast) passed in <N>s ---` (exit code 0). Use
`bun run verify:e2e` or `bun run verify:full` when the change needs e2e tests or
the docs screenshots. Do not skip.

## Critical Rules

1. **Never disable lint rules** without explicit user approval
2. **Never edit** `frontend/src/api-client/` — it's generated (regenerate it as below)
3. **Never create** summary files (SUMMARY.md, FIXES.md, etc.)
4. **Frontend tests**: Use `npm test` (NOT `bun test` — incompatible)
5. **Backend commands**: Always use `bun` (NOT `npm` or `node`)
6. **Installs**: `bun install` from the repo root only, never `npm install`

## Angular Patterns (Frontend)

```typescript
// ✅ Always use inject() — no constructor injection
private myService = inject(MyService);

// ✅ Use path aliases
import { MyComponent } from '@components/my-component';
```

```html
<!-- ✅ Modern control flow with track -->
@for (item of items; track item.id) { ... } @if (condition) { ... } @else { ... }

<!-- ❌ Never use legacy directives -->
*ngIf, *ngFor, *ngSwitch
```

## Key Workflows

### API Changes

```bash
cd backend
bun run generate:openapi && bun run generate:angular-client  # needs a Java runtime
```

### E2E Tests

- Use `data-testid` selectors (never text/class-based)
- Fixtures: `frontend/e2e/{local,online,mcp,screenshots}/fixtures.ts`
- Helpers in `frontend/e2e/common/test-helpers.ts`
- See `frontend/e2e/BEST_PRACTICES.md`

## Project-Specific Gotchas

**Yjs Document IDs**: Frontend uses `username:slug:elements`, backend uses `username:slug:elements/` (trailing slash). This is intentional — y-websocket normalizes them. Do not "fix" this.

## Key Files

| Purpose        | Location                                                     |
| -------------- | ------------------------------------------------------------ |
| Project state  | `frontend/src/app/services/project/project-state.service.ts` |
| Document sync  | `frontend/src/app/services/project/document.service.ts`      |
| Backend routes | `backend/src/routes/`                                        |
| API schemas    | `backend/src/schemas/`                                       |
| E2E helpers    | `frontend/e2e/common/test-helpers.ts`                        |

# Task Verification Skill

## When to Use

This skill applies when:

- Completing any code change task
- The user asks to "fix", "implement", "add", "update", or "refactor" code
- Before declaring any task as "done" or "complete"

## Required Verification Steps

**NEVER declare a task complete without running the verification script.**

### Run the Verify Script

From the repo root:

```bash
bun run verify
```

This runs `scripts/verify.js` in its `fast` mode:

1. **Static checks** (in parallel) - `npm run typecheck`, `format:check`, `lint:frontend`, `lint:backend`
2. **Unit tests** (in parallel) - `npm run test:packages`, `test:scripts`, `test:frontend`, `test:backend`
3. **Docs** - `npm run verify:docs:lite` (docs build without screenshots)

It does not run e2e tests. Two larger modes do:

```bash
bun run verify:e2e   # fast + the local and online e2e suites
bun run verify:full  # e2e + the docs build with generated screenshots
```

Use `verify:e2e` when the change affects behaviour the e2e tests cover, and
`verify:full` when it affects the docs screenshots.

### If You Need to Run Checks Individually

For targeted debugging when `bun run verify` fails:

```bash
# Typecheck and formatting, every project
npm run typecheck
npm run format:check      # bun run format fixes it

# Shared packages and scripts
npm run test:packages
npm run test:scripts

# Backend only
(cd backend && bun run lint && bun run test)

# Frontend only (lint + unit and story tests)
(cd frontend && npm run lint && npm test)

# E2E (local, then online)
(cd frontend && npm run e2e:ci)

# Docs only, without screenshots
npm run verify:docs:lite
```

## Completion Criteria

A task is ONLY complete when `bun run verify` exits with code 0 and its last line reads:

```
--- verify (fast) passed in <N>s ---
```

This means:

- [ ] TypeScript compiles without errors (packages, frontend, backend)
- [ ] Formatting and all lint rules pass
- [ ] All unit tests pass (packages, scripts, frontend, backend)
- [ ] The docs build
- [ ] E2E tests pass too, if the change needed `verify:e2e` or `verify:full`

## What To Do If Verification Fails

1. **Type errors**: Fix the TypeScript errors in the code.
2. **Format failures**: Run `bun run format`.
3. **Lint failures**: Fix the code to satisfy the lint rule. NEVER disable lint rules without explicit user approval.
4. **Unit test failures**: Fix the failing tests or the code causing them to fail.
5. **E2E test failures**: Open the trace from `frontend/test-results/` with `npx playwright show-trace <trace.zip>`. Look at the error context file mentioned in output.
6. **Docs build failures**: Fix any broken links or build issues in docs/site.
7. **Flaky/unrelated failures**: If a test fails that is clearly unrelated to your changes (e.g., a timeout in a completely different area), note it to the user and suggest investigating separately.

## Critical Reminders

- **Always run from the repo root** - The script calls the root `package.json` scripts
- **Frontend uses `npm test`** - Bun's test runner is incompatible with Angular tests
- **Backend uses `bun test`** - It runs on Bun runtime
- **`bun run verify` alone does not run e2e tests** - Use `verify:e2e` for those
- **Never skip verification** - Even for "simple" changes
- **Run verify after EVERY change** - Not just at the end of a session

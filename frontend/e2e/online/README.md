# Online E2E Tests

This folder contains end-to-end tests that run against the **real backend server**.

## Key Characteristics

- **Real Backend**: Tests run against the actual Bun backend server
- **In-Memory Database**: The backend uses an in-memory SQLite database for isolation
- **Parallel Execution**: The config is `fullyParallel` and every test shares one backend, so specs must not depend on server-wide state
- **Full Integration**: Tests verify complete frontend-backend integration

## Fixtures

### `anonymousPage`

A page configured for server mode but without authentication. Use for testing login/register flows.

### `authenticatedPage`

A page with a freshly registered user and valid JWT token. Its `testCredentials` hold the username and password. Use for testing authenticated features.

### `adminPage`

A page signed in as the seeded admin (`e2e-admin`). Use for admin pages.

### `offlinePage`

A page with a Browser profile. Used for testing migration scenarios from local to server.

### `serverUnavailablePage`

A server-mode page whose API requests are blocked. Its `serverControl` blocks and restores them (all, or chosen endpoints) during a test. `restore()` only undoes `block()`: after `blockEndpoints(['/api/v1/projects'])`, remove that route yourself with `page.unroute()` and the same URL (the API URL plus the endpoint). The fixture is typed as `Page`, so cast it first: `serverUnavailablePage as ServerUnavailablePage`.

## Running Tests

```bash
# Run all online tests
npm run e2e:online

# Run with UI
npm run e2e:online:ui

# Run in debug mode
npm run e2e:online:debug

# Run in CI mode
npm run e2e:online:ci
```

## Writing Tests

```typescript
import { expect, test } from './fixtures';

test.describe('My Online Feature', () => {
  test('should work with real backend', async ({ authenticatedPage: page }) => {
    // This uses the real backend API
    await page.goto('/create-project');
    // ... your test
  });
});
```

The Docker, Wrangler and deployed-Cloudflare configs run this same folder against
other servers, so a spec that needs the Bun backend it started (for example through
`common/isolated-backend.ts`) must skip itself elsewhere.

## Backend Configuration

The backend starts with these environment variables (see `playwright.online.config.ts` for all of them):

- `NODE_ENV=test`
- `DB_TYPE=sqlite`
- `DB_DATABASE=:memory:` (in-memory for isolation)
- `USER_APPROVAL_REQUIRED=false`
- `GITHUB_ENABLED=false`
- `PASSWORD_LOGIN_ENABLED=true` and `EMAIL_RECOVERY_ENABLED=true` (both off by default; the fixtures sign in with passwords)
- `AI_KILL_SWITCH=false`, with a fake provider key; `online-setup.ts` starts a mock LLM server
- `DEFAULT_ADMIN_USERNAME=e2e-admin`

## Use Cases

1. **Migration Tests**: Testing Browser profile → server migration workflows
2. **Auth Flows**: Testing real registration/login with the backend
3. **API Integration**: Verifying frontend-backend communication
4. **Data Persistence**: Testing that data persists correctly on the server

## Important Notes

1. **Parallel**: All tests share one backend and run at the same time (`fullyParallel`), so a spec that changes an instance-wide setting starts its own backend (`e2e/common/isolated-backend.ts`)
2. **Fresh State**: Each test gets a fresh browser context
3. **Unique Names**: Use `generateUniqueUsername()` and `generateUniqueSlug()` (re-exported from `./fixtures`) to avoid conflicts

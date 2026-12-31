# Local E2E Tests

This folder contains end-to-end tests that run in **pure local mode**.

## Key Characteristics

- **No Network Access**: Any API request will cause the test to **fail immediately**
- **IndexedDB Storage**: All data is stored locally using IndexedDB
- **No Backend Required**: Tests run without starting a backend server
- **Parallel Execution**: Tests can run in parallel since they don't share state

## Fixtures

### `localPage`

A page on the home screen with a Browser profile already set up. Network requests to the API are blocked and will fail the test.

### `localPageWithProject`

A page in local mode with a test project already created. Useful for tests that need an existing project.

### `localContext`

A browser context configured for local mode. Use this when you need multiple pages.

### `devices` (`cloud-devices.ts`)

Two devices with a Cloud Sync profile on the same Nextcloud, which `common/fake-nextcloud.ts` plays in the browser: it answers their requests, tells what is in the folder, and can be cut off for one of them.

## Running Tests

```bash
# Run all local tests
npm run e2e:local

# Run with UI
npm run e2e:local:ui

# Run in debug mode
npm run e2e:local:debug

# Run in CI mode
npm run e2e:local:ci
```

## Writing Tests

```typescript
import { expect, test } from './fixtures';

test.describe('My Local Feature', () => {
  test('should work without network', async ({ localPage: page }) => {
    // Any API call will FAIL the test automatically
    await page.goto('/');
    // ... your test
  });
});
```

## Important Notes

1. **API Calls Fail Tests**: The fixtures record API requests, abort them, and fail the test when it ends (not in `localContext`, which neither blocks nor checks requests)
2. **WebSocket Blocked**: WebSocket connections to the server are also blocked
3. **Use Helpers**: Common helpers are re-exported from `./fixtures`, e.g., `createLocalProject`
4. **Verify Local Mode**: Tests should verify features work correctly without server connectivity

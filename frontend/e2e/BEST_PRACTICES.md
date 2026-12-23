# E2E Testing Best Practices

## Table of Contents

1. [Test Structure](#test-structure)
2. [Naming Conventions](#naming-conventions)
3. [Selectors](#selectors)
4. [Test Data](#test-data)
5. [Assertions](#assertions)
6. [Async Operations](#async-operations)
7. [Test Isolation](#test-isolation)
8. [Performance](#performance)
9. [Debugging](#debugging)
10. [Common Pitfalls](#common-pitfalls)

---

## Test Structure

### Use Descriptive Test Names

```typescript
// ✅ Good
test('should register a new user successfully with valid credentials', async ({
  page,
}) => {
  // ...
});

// ❌ Bad
test('registration works', async ({ page }) => {
  // ...
});
```

### Group Related Tests

```typescript
test.describe('User Registration', () => {
  test.describe('Validation', () => {
    test('should enforce password strength requirements', async ({ page }) => {
      // ...
    });

    test('should validate password confirmation matches', async ({ page }) => {
      // ...
    });
  });

  test.describe('Success Flows', () => {
    test('should register and auto-login', async ({ page }) => {
      // ...
    });
  });
});
```

### Use beforeEach for Setup

```typescript
test.describe('Project Tests', () => {
  test.beforeEach(async ({ page }) => {
    // Common setup for all tests in this group
    await page.goto('/projects');
  });

  test('should list projects', async ({ page }) => {
    // Test specific code
  });
});
```

---

## Naming Conventions

### Test Files

- Use `.spec.ts` suffix
- Name after the feature: `registration.spec.ts`, `projects.spec.ts`
- Specs sit flat in their suite's folder; a folder groups several specs of one
  area (`online/auth/`)

### Test Descriptions

- Say what should happen; many specs start with "should"
- Be specific about expected outcome
- Include relevant context

```typescript
// ✅ Good
test('should show error when username is already taken', async ({
  page,
}) => {});
test('should automatically login after successful registration', async ({
  page,
}) => {});

// ❌ Bad
test('username error', async ({ page }) => {});
test('login', async ({ page }) => {});
```

---

## Selectors

### Always Use Test Data IDs

```typescript
// ✅ Good - Stable, semantic selector
await page.getByTestId('username-input').fill('user');
await page.getByTestId('register-button').click();

// ❌ Bad - Fragile, implementation-dependent
await page.locator('input[name="username"]').fill('user');
await page.locator('.register-btn').click();
```

### Fallback to Role-Based Selectors

Only for elements a test ID can't be added to; matching on visible text breaks
when the wording or language changes.

```typescript
// ⚠️ Acceptable - Accessible
await page.getByRole('button', { name: 'Submit' }).click();
await page.getByLabel('Email').fill('test@example.com');

// ❌ Bad - Text and structure
await page.locator('button:has-text("Submit")').click();
```

### Add Test IDs to Components

```html
<!-- ✅ Good -->
<input matInput formControlName="username" data-testid="username-input" />

<button mat-raised-button type="submit" data-testid="register-button">
  Register
</button>
```

---

## Test Data

### Generate Unique Values

```typescript
import {
  createProjectWithTwoSteps,
  generateUniqueSlug,
  test,
} from './fixtures';

// ✅ Good - Prevents conflicts
test('should create project', async ({ authenticatedPage: page }) => {
  const projectSlug = generateUniqueSlug('my-project');
  await createProjectWithTwoSteps(page, 'My Project', projectSlug);
});

// ❌ Bad - Can cause flaky tests
test('should create project', async ({ authenticatedPage: page }) => {
  await createProjectWithTwoSteps(page, 'My Project', 'my-project');
});
```

### Use Constants for Common Values

```typescript
import { TEST_PASSWORDS } from '../common/test-credentials';

// ✅ Good
await page.getByTestId('password-input').fill(TEST_PASSWORDS.VALID);

// ❌ Bad - Magic strings
await page.getByTestId('password-input').fill('ValidPass123!');
```

### Keep Test Data Realistic

```typescript
// ✅ Good - Realistic data
const user = {
  username: 'john_doe',
  email: 'john@example.com',
  name: 'John Doe',
};

// ❌ Bad - Unrealistic
const user = {
  username: 'x',
  email: 'a@b.c',
  name: 'A',
};
```

---

## Assertions

### Use Specific Assertions

```typescript
// ✅ Good - Specific and clear
await expect(page.getByTestId('username-input')).toBeVisible();
await expect(page.getByTestId('error-message')).toContainText(
  'Username is required'
);
await expect(page).toHaveURL('/dashboard');

// ❌ Bad - Too generic
const element = await page.locator('.username').isVisible();
expect(element).toBeTruthy();
```

### Assert on Multiple States

```typescript
// ✅ Good - Comprehensive
test('should disable button during submission', async ({ page }) => {
  await expect(button).toBeEnabled();
  await button.click();
  await expect(button).toBeDisabled();
  await expect(button).toContainText('Submitting...');
});
```

### Verify Navigation

```typescript
// ✅ Good - Explicit navigation check
await page.getByTestId('submit-button').click();
await expect(page).toHaveURL('/success');

// ⚠️ Less reliable - might pass before navigation
await page.getByTestId('submit-button').click();
await page.waitForTimeout(1000);
```

---

## Async Operations

### Wait for Specific Conditions

```typescript
// ✅ Good - Wait for specific element
await expect(
  localPage.locator('[data-testid="user-menu-button"]')
).toBeVisible();

// ✅ Good - Wait for URL change
await page.waitForURL('/projects');

// ❌ Bad - Wait for network idle, use element assertions instead
await page.waitForLoadState('networkidle');

// ❌ Bad - Arbitrary timeouts
await page.waitForTimeout(5000);
```

### Handle Race Conditions

`click()` and `fill()` already wait for the element to be visible, enabled and
still, so no wait is needed before them. Wait for what they caused instead.

```typescript
// ✅ Good - Wait for the result before going on
await page.getByTestId('save-button').click();
await expect(page.getByTestId('save-status')).toHaveText('Saved');
await page.reload();

// ❌ Bad - Reloads before the save has finished
await page.getByTestId('save-button').click();
await page.reload();
```

### Start Waiting for an Event Before Causing It

```typescript
// ✅ Good - Already listening when the click triggers the event
const downloadPromise = page.waitForEvent('download');
await page.getByTestId('export-button').click();
const download = await downloadPromise;

// ❌ Bad - The event may have fired before the wait starts
await page.getByTestId('export-button').click();
await page.waitForEvent('download');
```

---

## Test Isolation

### Clean State Between Tests

```typescript
// ✅ Every test already gets a new browser context: empty localStorage,
// sessionStorage, IndexedDB and cookies. Nothing to clear.
test('starts clean', async ({ localPage: page }) => {
  // ...
});
```

The online suite's server is shared, though: use unique usernames and slugs, and
never change an instance-wide setting (start a backend of your own with
`common/isolated-backend.ts`).

### Don't Depend on Test Order

```typescript
// ✅ Good - Each test is independent
test('test A', async ({ page }) => {
  await setupTestA(page);
  // Test A logic
});

test('test B', async ({ page }) => {
  await setupTestB(page);
  // Test B logic
});

// ❌ Bad - Test B depends on Test A
test('test A - create user', async ({ page }) => {
  await createUser(page);
});

test('test B - use user from A', async ({ page }) => {
  // Assumes user from test A exists
});
```

### Use Fixtures for Shared Setup

```typescript
// ✅ Good - Use fixtures
test('authenticated test', async ({ authenticatedPage: page }) => {
  // Already authenticated via fixture
});

// ❌ Bad - Repeated setup
test('test 1', async ({ page }) => {
  await loginViaUI(page, 'user', 'pass');
  // test logic
});

test('test 2', async ({ page }) => {
  await loginViaUI(page, 'user', 'pass');
  // test logic
});
```

---

## Performance

### Run Tests in Parallel

```typescript
// Files run in parallel across workers, and the local and online configs are
// `fullyParallel`, so tests inside a file may run in parallel too.
// Use test.describe.serial when tests in a group depend on each other
test.describe.serial('Sequential Tests', () => {
  test('runs first', async ({ page }) => {});
  test('runs second', async ({ page }) => {});
});
```

### Use Selective Test Execution

```bash
# Without --config these use the online suite (see "Switching Test Environments")

# Run specific file
npx playwright test registration.spec.ts

# Run a local spec
npx playwright test --config=playwright.local.config.ts trash.spec.ts

# Run tests matching pattern
npx playwright test -g "username"

# Run in headed mode for debugging
npx playwright test --headed
```

### Optimize Waits

```typescript
// ✅ Good - Specific wait
await page.waitForSelector('[data-testid="result"]');

// ❌ Bad - Arbitrary long wait
await page.waitForTimeout(10000);
```

---

## Debugging

### Use UI Mode

```bash
npx playwright test --ui
```

### Enable Trace

The local, online, Docker and Wrangler configs already keep the trace of a test's
first failed attempt (`retain-on-first-failure`) in `test-results/`. To trace
passing tests too:

```bash
npx playwright test --trace on
npx playwright show-trace test-results/<test>/trace.zip
```

### Add Debug Points

```typescript
test('debug test', async ({ page }) => {
  await page.goto('/login');

  // Pause test execution
  await page.pause();

  // Take screenshot
  await page.screenshot({ path: 'debug.png' });

  // Log page content
  console.log(await page.content());
});
```

### Use test.only for Focused Testing

```typescript
// Run only this test
test.only('focus on this', async ({ page }) => {
  // ...
});

// Skip this test
test.skip('skip this', async ({ page }) => {
  // ...
});
```

---

## IDE Integration & Config Switching

### Using Playwright in VS Code

When running tests through the Playwright VS Code extension or IDE integration, you can switch between different test configurations for various scenarios:

#### Switching Test Environments

The Inkweld project provides multiple Playwright configurations:

- **`playwright.online.config.ts`** - Default: starts its own Bun backend (in-memory database) and frontend on free ports
- **`playwright.local.config.ts`** - Browser-profile tests with no backend; an API request fails the test (except with the `localContext` fixture)
- **`playwright.docker.config.ts`** - Tests in Docker environment
- **`playwright.wrangler.config.ts`** - Tests with Cloudflare Workers
- **`playwright.screenshots.config.ts`** - Configuration for screenshot capture
- **`playwright.mcp.config.ts`** - MCP protocol tests
- **`playwright.cloudflare.config.ts`** - Tests a deployed instance (not selectable with `TEST_ENV`; use `npm run e2e:cloudflare`)

#### Method 1: Using Environment Variables

```bash
# Run online tests (default)
TEST_ENV=online npx playwright test

# Run local tests
TEST_ENV=local npx playwright test

# Run docker tests
TEST_ENV=docker npx playwright test

# Run wrangler tests
TEST_ENV=wrangler npx playwright test

# Run screenshot tests
TEST_ENV=screenshots npx playwright test

# Run MCP tests
TEST_ENV=mcp npx playwright test
```

#### IDE Extension Usage

When using the Playwright VS Code extension (Test Explorer or inline test run buttons), the configuration is determined by:

1. The `playwright.env` setting in VS Code (`settings.json`)
2. The `TEST_ENV` environment variable (if set in terminal)
3. The default in `playwright.config.ts` (if neither above is set)

##### Method 2: VS Code Playwright Settings

Edit your VS Code `settings.json` (⌘+Shift+P → "Preferences: Open Settings (JSON)"):

```jsonc
{
  "playwright.env": {
    "TEST_ENV": "online", // or "local", "docker", "wrangler", "screenshots", "mcp"
  },
}
```

**Benefits**:

- Persists across IDE restarts
- Automatically picked up by Playwright extension
- No need to set environment variables manually
- Easy to toggle between different test scenarios

To set `TEST_ENV` in your terminal session:

```bash
# macOS/Linux
export TEST_ENV=local
npx playwright test

# Or inline
TEST_ENV=local npx playwright test

# Windows (PowerShell)
$env:TEST_ENV = "local"
npx playwright test

# Windows (Command Prompt)
set TEST_ENV=local
npx playwright test
```

### Testing Different Scenarios

| Config        | Use Case                   | Notes                                             |
| ------------- | -------------------------- | ------------------------------------------------- |
| `online`      | Full integration tests     | Starts its own backend and frontend on free ports |
| `local`       | Browser profiles, offline  | No backend; an API request fails the test (not with `localContext`)|
| `docker`      | Docker containerized tests | Used in CI/CD pipeline                            |
| `wrangler`    | Cloudflare Workers         | Tests against D1/Durable Objects                  |
| `screenshots` | Documentation screenshots  | Generates screenshots for docs site               |
| `mcp`         | MCP protocol tests         | Starts its own backend and the MCP Inspector      |

---

## Common Pitfalls

### Avoid Flaky Tests

#### ❌ Bad - Flaky due to timing

```typescript
test('flaky test', async ({ page }) => {
  await page.getByTestId('button').click();
  await page.waitForTimeout(1000); // Might not be enough
  expect(await page.getByTestId('result').textContent()).toBe('Success');
});
```

#### ✅ Good - Reliable

```typescript
test('reliable test', async ({ page }) => {
  await page.getByTestId('button').click();
  await expect(page.getByTestId('result')).toHaveText('Success');
});
```

### Handle Dynamic Content

#### ❌ Bad - Fails if content changes

```typescript
await expect(page.getByTestId('welcome-message')).toHaveText('Welcome, John!');
```

#### ✅ Good - Flexible assertion

```typescript
await expect(page.getByTestId('welcome-message')).toContainText('Welcome');
```

### Don't Test Implementation Details

#### ❌ Bad - Testing internal state

```typescript
const state = await page.evaluate(() => window['appState']);
expect(state.isLoading).toBe(false);
```

#### ✅ Good - Testing user-visible behavior

```typescript
await expect(page.getByTestId('loading-spinner')).not.toBeVisible();
await expect(page.getByTestId('content')).toBeVisible();
```

### Clean Up Resources

Users and projects made in a test need no cleanup: the online backend's
database is in memory. Do stop anything the spec itself started, in a hook
(hooks can't be declared inside a test).

#### ✅ Good - Proper cleanup

```typescript
let backend: IsolatedBackend;

test.beforeAll(async () => {
  backend = await startIsolatedBackend({ PASSWORD_LOGIN_ENABLED: 'false' });
});

test.afterAll(async () => {
  await backend?.stop();
});
```

---

## Mobile Testing Specifics

### Use Appropriate Viewport

```typescript
// For a whole file or describe block
test.use({ viewport: { width: 375, height: 667 }, hasTouch: true });

// Within a test
await page.setViewportSize({ width: 375, height: 667 });
```

Don't spread `devices['iPhone …']`: it selects WebKit, and only Chromium is
installed.

### Use Touch Actions

```typescript
// ✅ Good for mobile (needs hasTouch: true)
await page.getByTestId('button').tap();

// ❌ Bad - Uses mouse events
await page.getByTestId('button').click();
```

Playwright can only tap. For swipes and long-press drags, send raw touch points as
`Finger` in `local/project-tree-touch.spec.ts` does.

### Test Orientation Changes

```typescript
test('handles orientation', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 }); // Portrait
  // Test portrait behavior

  await page.setViewportSize({ width: 667, height: 375 }); // Landscape
  // Test landscape behavior
});
```

---

## Summary Checklist

Before committing your test:

- ✅ Test name clearly describes behavior
- ✅ Uses test data IDs for selectors
- ✅ Generates unique test data
- ✅ Waits for specific conditions, not arbitrary timeouts
- ✅ Tests are isolated and independent
- ✅ Assertions are specific and meaningful
- ✅ Follows project naming conventions
- ✅ Includes error scenarios
- ✅ Passes linting
- ✅ Runs reliably (not flaky)

---

## Additional Resources

- [Playwright Best Practices](https://playwright.dev/docs/best-practices)
- [Project E2E README](./README.md)
- [Test helpers](./common/test-helpers.ts)
- [Quick Start Guide](./QUICK_START.md)

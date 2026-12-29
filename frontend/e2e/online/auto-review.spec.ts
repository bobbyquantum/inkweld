/**
 * AI Auto-Review E2E Tests — Online Mode
 *
 * Tests the **server-side mark-based auto-review architecture end-to-end**:
 *
 *   editor text → POST /review → backend → mock LLM (globalSetup) →
 *   backend inserts `auto_review` marks on Y.XmlText → Yjs sync to client →
 *   ProseMirror re-renders the highlight → panel lists the suggestion →
 *   user clicks accept/reject (in panel or editor popover) → backend
 *   mutates Yjs doc again (replace text / remove mark) → client re-syncs.
 *
 * The mock OpenAI-compatible server is started once in `online-setup.ts`
 * (the global setup) and pointed at by the `AI_OPENAI_ENDPOINT` config
 * key. Each test writes deterministic trigger phrases into the editor
 * (e.g. "This are a test.") that the mock responds to with fixed
 * corrections, so the full backend pipeline — Yjs mark insertion, sync,
 * accept/reject — runs for real.
 *
 * `wrangler-setup.ts` starts the same mock, so this spec covers the Worker and
 * its Durable Object too. The Docker config has none and leaves it out.
 */

import { expect, type Page } from '@playwright/test';

import { OUT_OF_CREDIT, TAKE_YOUR_TIME } from '../common/mock-llm-server';
import { TEST_PASSWORDS } from '../common/test-credentials';
import { openUserSettings, test } from './fixtures';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function createProjectAndOpenEditor(
  page: Page,
  slug: string
): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', {
      get: () => 'Linux x86_64',
    });
  });

  await page.goto('/create-project');

  const nextButton = page.getByTestId('next-button');
  await nextButton.waitFor();
  await nextButton.click();

  await page.getByTestId('project-title-input').fill('Auto-Review Test');
  await page.getByTestId('project-slug-input').fill(slug);
  await page.getByTestId('create-project-button').click();

  await expect(page).toHaveURL(new RegExp(slug));
  await expect(page.getByTestId('project-tree')).toBeVisible();

  await page.getByTestId('element-README').click();

  const editor = page.getByTestId('document-editor');
  await expect(editor).toBeVisible();
  // Wait for the ProseMirror contenteditable to mount before interacting.
  await expect(page.locator('.ProseMirror')).toBeVisible({ timeout: 30000 });
}

async function openPanel(page: Page): Promise<void> {
  await page.getByTestId('toolbar-auto-review').click();
  await expect(page.getByTestId('auto-review-panel')).toBeVisible();
}

async function replaceEditorText(page: Page, text: string): Promise<void> {
  const editor = page.locator('.ProseMirror');
  await expect(editor).toBeVisible();
  // The mock LLM only looks at the first paragraph, so the README's own text
  // has to go first.
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await expect(editor).toHaveText('', { timeout: 10_000 });
  await page.keyboard.type(text);
  // Reviewing earlier could show the LLM half a sentence.
  await expect(editor).toContainText(text, { timeout: 10_000 });
}

async function fillEditorAndReview(page: Page, text: string): Promise<void> {
  await replaceEditorText(page, text);
  await page.getByTestId('auto-review-btn').click();

  // The backend writes the marks, and Yjs brings them to the editor.
  await expect(page.getByTestId('auto-review-highlight').first()).toBeVisible({
    timeout: 90_000,
  });
}

async function expectNoHighlights(page: Page): Promise<void> {
  await expect(page.getByTestId('auto-review-highlight')).toHaveCount(0, {
    timeout: 30_000,
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test.describe('AI Auto-Review — Online Mode', () => {
  // AI is opt-in per user; these tests are about a user who allowed it.
  test.use({ allowAi: true });
  // One at a time: each test makes the single-threaded backend review and sync
  // a document, and many at once ran into timeouts.
  test.describe.configure({ timeout: 120_000, mode: 'serial' });

  test('opens and closes the panel, and reports a text without issues', async ({
    authenticatedPage: page,
  }) => {
    await createProjectAndOpenEditor(page, `auto-review-panel-${Date.now()}`);
    const panel = page.getByTestId('auto-review-panel');
    const toolbarButton = page.getByTestId('toolbar-auto-review');

    await test.step('the toolbar button toggles the panel', async () => {
      await expect(panel).not.toBeVisible();
      await openPanel(page);
      await toolbarButton.click();
      await expect(panel).not.toBeVisible();
    });

    await test.step('the close button closes it', async () => {
      await openPanel(page);
      await page.getByTestId('auto-review-panel-close').click();
      await expect(panel).not.toBeVisible();
    });

    await test.step('before a review it shows the form', async () => {
      await openPanel(page);
      await expect(page.getByTestId('auto-review-panel-form')).toBeVisible();
      await expect(
        page.getByTestId('auto-review-panel-empty')
      ).not.toBeVisible();
    });

    await test.step('a review that finds nothing says so', async () => {
      // No trigger phrases, so the mock LLM returns no corrections.
      await replaceEditorText(page, 'A flawless sentence with no triggers.');
      await page.getByTestId('auto-review-btn').click();

      await expect(page.getByTestId('auto-review-panel-empty')).toBeVisible({
        timeout: 60_000,
      });
      await expect(page.getByTestId('auto-review-run-again-btn')).toBeVisible();
    });

    await test.step('"No AI" takes it away, also from another tab', async () => {
      const other = await page.context().newPage();
      await other.goto('/');
      await openUserSettings(other);
      await other.getByRole('tab', { name: 'General settings' }).click();
      await other.getByTestId('ai-preference-none').click();

      await expect(panel).not.toBeVisible();
      await expect(toolbarButton).not.toBeVisible();
      await other.close();
    });
  });

  test('accepting a suggestion in the panel replaces the text', async ({
    authenticatedPage: page,
  }) => {
    await createProjectAndOpenEditor(page, `auto-review-accept-${Date.now()}`);
    await openPanel(page);
    await fillEditorAndReview(page, 'This are a test.');

    const highlight = page.getByTestId('auto-review-highlight').first();
    await expect(highlight).toHaveAttribute('data-auto-review-id', /.+/);
    await expect(highlight).toContainText('This are');

    await page.getByTestId('auto-review-panel-suggestion').first().click();
    await page.getByTestId('auto-review-accept-btn').click();

    await expectNoHighlights(page);
    await expect(page.locator('.ProseMirror')).toContainText('This is a test.');
    // An accepted item may stay in the panel, greyed out with an undo button.
    await expect(
      page.locator(
        '[data-testid="auto-review-panel-suggestion"]:not(.auto-review-panel__suggestion--accepted)'
      )
    ).toHaveCount(0);
  });

  test('rejecting a suggestion in the panel keeps the text', async ({
    authenticatedPage: page,
  }) => {
    await createProjectAndOpenEditor(page, `auto-review-reject-${Date.now()}`);
    await openPanel(page);
    await fillEditorAndReview(page, 'This are a test.');

    await page.getByTestId('auto-review-panel-suggestion').first().click();
    await page.getByTestId('auto-review-reject-btn').click();

    await expectNoHighlights(page);
    await expect(page.locator('.ProseMirror')).toContainText(
      'This are a test.'
    );
    // A rejected item may stay in the panel, greyed out with an undo button.
    await expect(
      page.locator(
        '[data-testid="auto-review-panel-suggestion"]:not(.auto-review-panel__suggestion--rejected)'
      )
    ).toHaveCount(0);
  });

  test('the popover on a highlight can be closed, then used to accept', async ({
    authenticatedPage: page,
  }) => {
    await createProjectAndOpenEditor(page, `auto-review-popover-${Date.now()}`);
    await openPanel(page);
    await fillEditorAndReview(page, 'This are a test.');
    const highlight = page.getByTestId('auto-review-highlight').first();
    const popover = page.getByTestId('auto-review-popover');

    // Closing keeps the mark, as it does for the comment popover.
    await highlight.click();
    await expect(popover).toBeVisible();
    await page.getByTestId('auto-review-popover-close').click();
    await expect(popover).not.toBeVisible();
    await expect(highlight).toBeVisible();

    await highlight.click();
    await page.getByTestId('auto-review-popover-accept').click();
    await expectNoHighlights(page);
    await expect(page.locator('.ProseMirror')).toContainText('This is a test.');
  });

  test('what was typed next to a suggestion stays when it is accepted, and undone', async ({
    authenticatedPage: page,
  }) => {
    await createProjectAndOpenEditor(page, `auto-review-typing-${Date.now()}`);
    await openPanel(page);
    await fillEditorAndReview(page, 'This are');
    const editor = page.locator('.ProseMirror');
    const highlight = page.getByTestId('auto-review-highlight');

    await test.step('go on writing right behind the marked words', async () => {
      await editor.click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type(' a test of the whole paragraph.');
      await expect(editor).toHaveText(
        'This are a test of the whole paragraph.'
      );
      await expect(highlight).toHaveText('This are');
    });

    await test.step('accept: only the reviewed words are replaced', async () => {
      await highlight.click();
      await expect(page.getByTestId('auto-review-popover-original')).toHaveText(
        'This are'
      );
      await page.getByTestId('auto-review-popover-accept').click();
      await expectNoHighlights(page);
      await expect(editor).toHaveText('This is a test of the whole paragraph.');
    });

    await test.step('undo in the message puts them back', async () => {
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect(editor).toHaveText(
        'This are a test of the whole paragraph.'
      );
      await expect(highlight).toHaveText('This are');
    });

    await test.step('words that were changed since are left alone', async () => {
      // The click also puts the cursor in the middle of the marked words
      await highlight.click();
      await page.getByTestId('auto-review-popover-close').click();
      await editor.focus();
      await page.keyboard.type('new');
      await expect(highlight).toHaveText(/^T.*new.*e$/);
      const changed = await editor.innerText();

      await highlight.click();
      await page.getByTestId('auto-review-popover-accept').click();
      await expect(page.getByText('Nothing was replaced')).toBeVisible();
      await expect(editor).toHaveText(changed);
    });
  });

  test('suggestions stay on their words while someone goes on writing', async ({
    authenticatedPage: page,
  }) => {
    await createProjectAndOpenEditor(
      page,
      `auto-review-meanwhile-${Date.now()}`
    );
    await openPanel(page);
    const text = `This are a test. ${TAKE_YOUR_TIME}`;
    await replaceEditorText(page, text);
    const editor = page.locator('.ProseMirror');
    const highlight = page.getByTestId('auto-review-highlight');

    await test.step('write in front of the words that are being reviewed', async () => {
      await page.getByTestId('auto-review-btn').click();
      await expect(page.getByTestId('auto-review-panel-loading')).toBeVisible();
      const start = { x: 1, y: 10 };
      await editor.locator('p').first().click({ position: start });
      await page.keyboard.type('Chapter one. ');
      await expect(editor).toHaveText(`Chapter one. ${text}`);
      await expect(highlight).toHaveText('This are');
    });

    await test.step('accept: the reviewed words are replaced', async () => {
      await highlight.click();
      await page.getByTestId('auto-review-popover-accept').click();
      await expectNoHighlights(page);
      await expect(editor).toHaveText(
        `Chapter one. This is a test. ${TAKE_YOUR_TIME}`
      );
    });
  });

  test("a remark can't be accepted, and rejecting it keeps the text", async ({
    authenticatedPage: page,
  }) => {
    await createProjectAndOpenEditor(page, `auto-review-remark-${Date.now()}`);
    await openPanel(page);
    await fillEditorAndReview(page, 'He was sad.');

    await test.step('in the panel', async () => {
      await page.getByTestId('auto-review-panel-suggestion').click();
      await expect(page.getByTestId('auto-review-reject-btn')).toBeVisible();
      await expect(page.getByTestId('auto-review-accept-btn')).toHaveCount(0);
    });

    await test.step('in the popover', async () => {
      await page.getByTestId('auto-review-highlight').click();
      const popover = page.getByTestId('auto-review-popover');
      await expect(popover).toContainText('This tells the reader');
      await expect(page.getByTestId('auto-review-popover-accept')).toHaveCount(
        0
      );
      await page.getByTestId('auto-review-popover-reject').click();
    });

    await expectNoHighlights(page);
    await expect(page.locator('.ProseMirror')).toHaveText('He was sad.');
  });

  test('a second review replaces the marks, and dismissing removes them', async ({
    authenticatedPage: page,
  }) => {
    await createProjectAndOpenEditor(
      page,
      `auto-review-rereview-${Date.now()}`
    );
    await openPanel(page);
    await fillEditorAndReview(page, 'This are a test.');
    const highlight = page.getByTestId('auto-review-highlight').first();
    const firstId = await highlight.getAttribute('data-auto-review-id');

    await test.step('review again', async () => {
      await page.getByTestId('auto-review-rereview-btn').click();
      await expect(highlight).not.toHaveAttribute(
        'data-auto-review-id',
        firstId ?? '',
        { timeout: 60_000 }
      );
      await expect(highlight).toContainText('This are');
      await expect(
        page.getByTestId('auto-review-panel-suggestion')
      ).toHaveCount(1);
    });

    await test.step('dismiss the review', async () => {
      await page.getByTestId('auto-review-dismiss-header-btn').click();
      await expectNoHighlights(page);
      await expect(page.getByTestId('auto-review-panel-form')).toBeVisible();
    });
  });

  test('a review that fails says so, and keeps the open suggestions', async ({
    authenticatedPage: page,
  }) => {
    await createProjectAndOpenEditor(page, `auto-review-fails-${Date.now()}`);
    await openPanel(page);
    const failure = page.getByText("The review couldn't be run");

    await test.step('the first review', async () => {
      await replaceEditorText(page, OUT_OF_CREDIT);
      await page.getByTestId('auto-review-btn').click();
      await expect(failure).toBeVisible();
      await expect(page.getByTestId('auto-review-panel-form')).toBeVisible();
      await page.getByRole('button', { name: 'Dismiss' }).click();
      await expect(failure).not.toBeVisible();
    });

    await test.step('a later one', async () => {
      await fillEditorAndReview(page, 'This are a test.');
      const highlight = page.getByTestId('auto-review-highlight');
      const id = await highlight.getAttribute('data-auto-review-id');
      await page.locator('.ProseMirror').click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type(` ${OUT_OF_CREDIT}`);

      await page.getByTestId('auto-review-rereview-btn').click();
      await expect(failure).toBeVisible();
      await expect(highlight).toHaveText('This are');
      await expect(highlight).toHaveAttribute('data-auto-review-id', id!);
      await expect(
        page.getByTestId('auto-review-panel-suggestion')
      ).toHaveCount(1);
    });
  });

  test('toolbar auto-review button is hidden when AI is disabled', async ({
    adminPage: page,
  }) => {
    // Use the admin fixture so we can toggle the config flag.
    const slug = `auto-review-toggled-${Date.now()}`;

    // Disable AI text via the admin config API.
    const apiUrl = process.env['API_BASE_URL'] ?? 'http://localhost:9333';
    const loginResponse = await page.request.post(
      `${apiUrl}/api/v1/auth/login`,
      { data: { username: 'e2e-admin', password: TEST_PASSWORDS.ADMIN } }
    );
    const { token } = (await loginResponse.json()) as {
      token: string;
    };
    const configUrl = `${apiUrl}/api/v1/admin/config/AI_TEXT_ENABLED`;
    const headers = { Authorization: `Bearer ${token}` };

    // Remember the flag so it can be put back exactly.
    const original = (await (
      await page.request.get(configUrl, { headers })
    ).json()) as { value: string; source: string };

    await page.request.put(configUrl, { headers, data: { value: 'false' } });

    try {
      // Create project first (AI may still appear due to cached signal).
      await createProjectAndOpenEditor(page, slug);

      // Reload to force the SPA to re-fetch system features — the cached
      // signal still holds the previous `aiAutoReview: true` until then.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('project-tree')).toBeVisible();

      // Re-navigate to the README document since reload resets state.
      await page.getByTestId('element-README').click();

      await expect(page.getByTestId('document-editor')).toBeVisible();
      await expect(page.locator('.ProseMirror')).toBeVisible();

      // Toolbar button should now be hidden.
      await expect(page.getByTestId('toolbar-auto-review')).not.toBeVisible({
        timeout: 30_000,
      });
    } finally {
      // Restore the flag for subsequent tests: the stored value, or no
      // override at all when it came from the environment or the default.
      await (original.source === 'database'
        ? page.request.put(configUrl, {
            headers,
            data: { value: original.value },
          })
        : page.request.delete(configUrl, { headers }));
    }
  });
});

/**
 * Comments E2E Tests — Local Mode
 *
 * Tests for the comment/annotation system in local-only mode.
 * Comments are stored entirely in ProseMirror marks (no server).
 *
 * One test walks a comment's life in the editor and popover (add, delete,
 * resolve), the other the panel and replies; each owns one project.
 */

import { expect, type Locator, type Page } from '@playwright/test';

import { Finger } from '../common/finger';
import {
  createProjectWithTwoSteps,
  pressShortcut,
} from '../common/test-helpers';
import { test } from './fixtures';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Open a project, navigate into the README document, and ensure the editor
 * is visible. Uses the 'worldbuilding-demo' template so README has content.
 */
async function openEditorInProject(
  page: Page,
  projectSlug: string
): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('empty-state')).toBeVisible();

  await createProjectWithTwoSteps(
    page,
    'Comment Test Project',
    projectSlug,
    undefined,
    'worldbuilding-demo'
  );

  await page.waitForURL(new RegExp(projectSlug));
  await expect(page.getByTestId('project-tree')).toBeVisible();

  await page
    .getByTestId('element-README')
    .click()
    .catch(() => page.locator('[role="treeitem"]').first().click());

  await expect(page.getByTestId('document-editor')).toBeVisible();
}

/**
 * Select a fresh paragraph in the editor and add a comment via the keyboard
 * shortcut, accepting the Material dialog with the given text.
 *
 * @param paragraphIndex - which <p> in the editor to comment on (each call
 *   should use a different index so highlights don't overlap).
 */
async function addCommentViaShortcut(
  page: Page,
  commentText: string,
  paragraphIndex = 0
): Promise<void> {
  const editor = page.getByTestId('document-editor');
  const paragraph = editor.locator('p').nth(paragraphIndex);
  await paragraph.click({ clickCount: 3 });

  await pressShortcut(page, 'Alt+m');

  const dialogInput = page.getByTestId('comment-text-input');
  await expect(dialogInput).toBeVisible();
  await dialogInput.fill(commentText);
  await page.getByTestId('submit-comment-btn').click();

  // Wait for the dialog to dismiss before continuing.
  await expect(dialogInput).not.toBeVisible();

  // Clear any text selection left over from the triple-click — subsequent
  // clicks on the highlight need to be treated as fresh clicks, not as
  // selection extensions.
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test.describe('Comments — Local Mode', () => {
  test('add a comment, open and close its popover, delete and resolve', async ({
    localPage: page,
  }) => {
    await openEditorInProject(page, 'comment-lifecycle');

    await test.step('Ctrl+Alt+M adds a local comment with highlight attrs', async () => {
      await addCommentViaShortcut(page, 'Lifecycle test comment');

      const highlight = page.getByTestId('comment-highlight').first();
      await expect(highlight).toBeVisible();
      await expect(highlight).toHaveAttribute('data-comment-id', /.+/);
      await expect(highlight).toHaveAttribute(
        'data-comment-local-only',
        'true'
      );
    });

    await test.step('clicking the highlight opens the popover with a close button', async () => {
      await page.getByTestId('comment-highlight').first().click();
      await expect(page.getByTestId('comment-popover')).toBeVisible();
      await expect(page.getByTestId('comment-close-btn')).toBeVisible();
    });

    await test.step('close button dismisses the popover but keeps the highlight', async () => {
      await page.getByTestId('comment-close-btn').click();
      await expect(page.getByTestId('comment-popover')).not.toBeVisible();
      await expect(page.getByTestId('comment-highlight').first()).toBeVisible();
    });

    await test.step('deleting from the popover removes the highlight', async () => {
      await page.getByTestId('comment-highlight').first().click();
      await expect(page.getByTestId('comment-popover')).toBeVisible();
      await page.getByTestId('comment-delete-btn').click();

      await expect(page.getByTestId('comment-popover')).not.toBeVisible();
      await expect(page.getByTestId('comment-highlight')).toHaveCount(0);
    });

    await test.step('resolving from the popover marks the highlight resolved', async () => {
      await addCommentViaShortcut(page, 'Resolve me', 0);
      await page.getByTestId('comment-highlight').first().click();
      await expect(page.getByTestId('comment-popover')).toBeVisible();
      await page.getByTestId('comment-resolve-btn').click();

      await expect(page.getByTestId('comment-popover')).not.toBeVisible();
      await expect(
        page.locator('[data-comment-resolved="true"]').first()
      ).toBeVisible();
    });
  });

  test('a comment goes along with its text, but not to other programs', async ({
    localPage: page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openEditorInProject(page, 'comment-copy');
    await addCommentViaShortcut(page, 'About my divorce');
    const highlight = page.getByTestId('comment-highlight');
    await highlight.first().click({ clickCount: 3 });
    await pressShortcut(page, 'x');
    await expect(highlight).toHaveCount(0);

    // What every program gets that the text is pasted into
    const html = page.evaluate(
      () =>
        new Promise<string>(resolve =>
          document.addEventListener(
            'paste',
            ({ clipboardData }) => resolve(clipboardData!.getData('text/html')),
            { capture: true, once: true }
          )
        )
    );
    await pressShortcut(page, 'v');

    expect(await html).not.toContain('divorce');
    await highlight.first().click();
    await expect(page.getByTestId('comment-popover')).toContainText(
      'About my divorce'
    );
  });

  test('comment panel and replies: empty state, listing, reply in popover and panel', async ({
    localPage: page,
  }) => {
    await openEditorInProject(page, 'comment-panel');

    await test.step('toolbar toggle opens the panel and shows empty state', async () => {
      await page.getByTestId('toolbar-comments').click();
      await expect(page.getByTestId('comment-panel')).toBeVisible();
      await expect(page.getByTestId('comment-panel-empty')).toBeVisible();
    });

    await test.step('adding a comment makes a thread appear in the panel', async () => {
      // Close the panel first so it doesn't intercept selection clicks in the editor.
      await page.getByTestId('comment-panel-close').click();
      await expect(page.getByTestId('comment-panel')).not.toBeVisible();

      await addCommentViaShortcut(page, 'Panel test comment');
      await expect(page.getByTestId('comment-highlight').first()).toBeVisible();

      await page.getByTestId('toolbar-comments').click();
      await expect(page.getByTestId('comment-panel')).toBeVisible();

      const thread = page.getByTestId('comment-panel-thread').first();
      await expect(thread).toBeVisible();
      await expect(thread).toContainText('Panel test comment');
    });

    await test.step('panel close button dismisses the panel', async () => {
      await page.getByTestId('comment-panel-close').click();
      await expect(page.getByTestId('comment-panel')).not.toBeVisible();
    });

    await test.step('a popover reply is added to the thread', async () => {
      await page.getByTestId('comment-highlight').first().click();
      const popover = page.getByTestId('comment-popover');
      await expect(popover).toBeVisible();

      await page.getByTestId('comment-reply-input').fill('Popover reply');
      await page.getByTestId('comment-reply-btn').click();

      await expect(popover).toContainText('Popover reply');
      await expect(page.getByTestId('comment-reply-input')).toHaveValue('');

      await page.getByTestId('comment-close-btn').click();
      await expect(popover).not.toBeVisible();
    });

    await test.step('a panel reply is added and the earlier one kept', async () => {
      await page.getByTestId('toolbar-comments').click();
      const thread = page.getByTestId('comment-panel-thread').first();
      await expect(thread).toContainText('1 reply');
      await thread.click();

      const input = page.getByTestId('panel-reply-input');
      await input.fill('Panel reply');
      await input.press('Enter');

      await expect(thread).toContainText('Popover reply');
      await expect(thread).toContainText('Panel reply');

      await input.fill('Sent with the button');
      await page.getByTestId('panel-reply-btn').click();
      await expect(thread).toContainText('Sent with the button');
    });
  });

  test.describe('on a touch screen', () => {
    test.use({ hasTouch: true, viewport: { width: 1280, height: 480 } });

    test('the panel goes down to the comments on the last lines', async ({
      localPage: page,
    }) => {
      await openEditorInProject(page, 'comment-last-lines');
      const editor = page.getByTestId('document-editor');
      const paragraphs = editor.locator('p');
      await expect.poll(() => paragraphs.count()).toBeGreaterThan(10);
      const last = (await paragraphs.count()) - 1;
      for (const index of [last - 2, last - 1, last]) {
        await addCommentViaShortcut(page, `Comment on line ${index}`, index);
      }
      await page.getByTestId('toolbar-comments').click();
      const box = await page.getByTestId('comment-panel').boundingBox();
      const middle = {
        x: box!.x + box!.width / 2,
        y: box!.y + box!.height / 2,
      };

      await test.step('by the wheel, below the end of the text as well', async () => {
        await page.mouse.move(middle.x, middle.y);
        const wheelDownTo = (target: Locator) =>
          expect(async () => {
            await page.mouse.wheel(0, 9000);
            await expect(target).toBeInViewport({ ratio: 1, timeout: 500 });
          }).toPass({ timeout: 10_000 });

        const lastThread = page.getByTestId('comment-panel-thread').last();
        await wheelDownTo(lastThread);
        await lastThread.click();
        await wheelDownTo(page.getByTestId('panel-reply-input'));
      });

      await test.step('and back by a finger, which moves the text along', async () => {
        const text = editor.locator('.ProseMirror');
        const place = () => text.evaluate(element => element.scrollTop);
        const end = await place();
        expect(end).toBeGreaterThan(0);

        const finger = await Finger.on(page);
        await finger.swipe(middle, { x: middle.x, y: middle.y + 150 });
        await finger.swipe(middle, { x: middle.x, y: middle.y + 150 });
        await expect.poll(place).toBeLessThan(end);
      });
    });
  });
});

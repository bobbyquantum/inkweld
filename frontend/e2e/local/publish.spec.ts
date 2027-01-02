/**
 * Publishing Workflow Tests - Local Mode
 *
 * Tests that verify publishing documents to PDF, EPUB, Markdown, and HTML
 * work correctly in pure local mode without any server connection.
 *
 * NOTE: Tests use `test.step()`, so the project + plan setup cost is paid
 * once per group rather than once per individual test case.
 *
 * - Test A: a plan's life, from empty to generated and downloaded, then
 *   emptied again and reloaded
 * - Test B: drag-and-drop from the project tree (a folder + two documents)
 * - Test C: add everything lists a top-level folder as one item
 * - Tests D and E: PDFs of partly marked words, and of every kind of block
 * - Test F: a PDF in several alphabets
 * - Test G: no PDF without the typesetter, and one once it is there
 * - Test H: the preview of a PDF, page by page
 */
import { type Page } from '@playwright/test';

import {
  openProjectFromGrid,
  pasteHtml,
  waitForElementsDocPersisted,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

test.describe('Local Publishing Workflow', () => {
  /**
   * Helper to navigate to the Publishing tab via sidenav
   */
  async function navigateToPublishingTab(page: Page): Promise<void> {
    // Extract the project base path (e.g., /testuser/test-project)
    const url = new URL(page.url());
    const pathSegments = url.pathname.split('/').filter(Boolean);
    // Navigate directly to the publish-plans route
    await page.goto(`/${pathSegments[0]}/${pathSegments[1]}/publish-plans`);
    await expect(
      page.getByTestId('publish-plans-list-container')
    ).toBeVisible();
  }

  /**
   * Helper to select a section in the publish plan sidenav
   */
  async function selectSection(page: Page, section: string): Promise<void> {
    await page.getByTestId(`nav-${section}`).click();
  }

  /**
   * Helper to create a document element in the project tree
   */
  async function createDocumentElement(
    page: Page,
    name: string
  ): Promise<void> {
    await page.getByTestId('create-new-element').click();
    await page.getByTestId('element-type-item').click();
    const nameInput = page.getByTestId('element-name-input');
    await nameInput.waitFor({ state: 'visible' });
    await nameInput.fill(name);
    await page.getByTestId('create-element-button').click();
    await expect(page.getByTestId(`element-${name}`)).toBeVisible();
  }

  /**
   * Helper to generate the open plan and wait for the dialog that says so.
   */
  async function generatePublication(page: Page): Promise<void> {
    await selectSection(page, 'publish');
    await page.getByTestId('generate-button').click();

    const dialogOrError = await Promise.race([
      page
        .getByTestId('publish-complete-dialog-title')
        .waitFor({ timeout: 60000 })
        .then(() => 'dialog' as const),
      page
        .locator('.mat-mdc-snack-bar-label')
        .filter({ hasText: /error/i })
        .first()
        .waitFor({ timeout: 60000 })
        .then(() => 'error' as const),
    ]);

    if (dialogOrError === 'error') {
      const errorText = await page
        .locator('.mat-mdc-snack-bar-label')
        .first()
        .textContent();
      throw new Error(`Publication generation failed with error: ${errorText}`);
    }
  }

  /**
   * Helper to print the whole project as a PDF. It goes through the real
   * typesetter, which refuses the book over one wrong sign in its markup.
   */
  async function makePdfOfEverything(page: Page): Promise<void> {
    await navigateToPublishingTab(page);
    await page.getByTestId('create-publish-plan-button').click();
    await expect(page.getByTestId('publish-plan-container')).toBeVisible();
    await page.getByTestId('format-select').click();
    await page.getByTestId('format-option-PDF_SIMPLE').click();
    await selectSection(page, 'contents');
    await page.getByTestId('add-everything-button').click();
    await expect(page.getByTestId('content-item-0')).toBeVisible();

    await generatePublication(page);

    await expect(page.getByTestId('filename')).toContainText('.pdf');
  }

  /**
   * Helper to create a folder element in the project tree.
   */
  async function createFolderElement(page: Page, name: string): Promise<void> {
    await page.getByTestId('create-new-element').click();
    await page.getByTestId('element-type-folder').click();
    const nameInput = page.getByTestId('element-name-input');
    await nameInput.waitFor({ state: 'visible' });
    await nameInput.fill(name);
    await page.getByTestId('create-element-button').click();
    await expect(page.getByTestId(`element-${name}`)).toBeVisible();
  }

  /**
   * Helper: perform a CDK-compatible drag using mouse events.
   * Angular CDK uses pointer/mouse events, not HTML5 drag events,
   * so Playwright's dragTo() doesn't work.
   *
   * Each phase synchronizes on CDK's observable DOM state instead of a fixed
   * delay: the drag preview appearing, the target list's
   * `cdk-drop-list-receiving` class (CDK only sets it when the enter
   * predicate accepts the item, so a refused canvas never gets it), and the
   * preview being removed once the drop has been processed.
   */
  async function cdkDragTo(
    page: Page,
    source: import('@playwright/test').Locator,
    target: import('@playwright/test').Locator
  ): Promise<void> {
    await source.scrollIntoViewIfNeeded();
    await target.scrollIntoViewIfNeeded();

    const sourceBox = await source.boundingBox();
    const targetBox = await target.boundingBox();
    if (!sourceBox || !targetBox) {
      throw new Error('Could not get bounding boxes for drag operation');
    }

    const srcX = sourceBox.x + sourceBox.width / 2;
    const srcY = sourceBox.y + sourceBox.height / 2;
    const tgtX = targetBox.x + targetBox.width / 2;
    const tgtY = targetBox.y + targetBox.height / 2;

    // Cross CDK's 5px drag-start threshold in small steps. CDK binds its
    // document-level mousemove listener synchronously on mousedown, so the
    // moves only need to be separate events, not spaced out in time.
    await page.mouse.move(srcX, srcY);
    await page.mouse.down();
    for (let i = 1; i <= 5; i++) {
      await page.mouse.move(srcX + i * 4, srcY);
    }

    // The preview element appearing is the observable signal that CDK has
    // actually started the drag sequence.
    await expect(page.locator('.cdk-drag-preview')).toBeAttached({
      timeout: 5_000,
    });

    await page.mouse.move(tgtX, tgtY, { steps: 30 });

    // `cdk-drop-list-receiving` appears only once CDK has chosen the list as
    // the active drop target; the enter predicate refuses canvases, so for a
    // rejected drag it never shows — bound this wait so a rejection doesn't
    // burn the full expect timeout, and just proceed to the release.
    await expect(target)
      .toHaveClass(/cdk-drop-list-receiving/, { timeout: 1_000 })
      .catch(() => {
        // Item not accepted (e.g. canvas) — nothing to wait for.
      });

    await page.mouse.up();

    // The drop is processed when CDK tears down the preview; the
    // cdkDropListDropped handler runs in the same task as the teardown.
    await expect(page.locator('.cdk-drag-preview')).toHaveCount(0, {
      timeout: 5_000,
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Test A: metadata + format → add content → generate → download → remove →
  // auto-save reload
  // ───────────────────────────────────────────────────────────────────────────

  test('metadata, format, add content, generate, download, remove, auto-save reload', async ({
    localPageWithProject: page,
  }) => {
    // Open project, create a doc, and open a publish plan
    await openProjectFromGrid(page);
    await page.waitForURL(/\/.+\/.+/);
    await createDocumentElement(page, 'TestDoc');
    await navigateToPublishingTab(page);
    await page.getByTestId('create-publish-plan-button').click();
    await expect(page.getByTestId('publish-plan-container')).toBeVisible();

    await test.step('update plan metadata (book title + author)', async () => {
      const titleInput = page.getByTestId('book-title-input');
      await titleInput.fill('My Awesome Book');

      const authorInput = page.getByTestId('author-input');
      await authorInput.fill('Test Author');
    });

    await test.step('format select dropdown shows all 5 formats; pick EPUB', async () => {
      const formatSelect = page.getByTestId('format-select');
      await formatSelect.click();

      const options = page.getByTestId(/^format-option-/);
      await expect(options).toHaveCount(5);

      await page.getByTestId('format-option-EPUB').click();

      await selectSection(page, 'publish');
      await expect(page.getByTestId('generate-button')).toContainText('EPUB');
    });

    await test.step('empty content state + disabled generate button', async () => {
      await selectSection(page, 'contents');
      await expect(page.getByTestId('empty-content-state')).toBeVisible();

      await selectSection(page, 'publish');
      await expect(page.getByTestId('generate-button')).toBeDisabled();
      await expect(page.getByTestId('generate-hint')).toBeVisible();
    });

    await test.step('add everything fills the content list', async () => {
      await selectSection(page, 'contents');
      await page.getByTestId('add-everything-button').click();

      await expect(page.getByTestId('content-items-list')).toBeVisible();
      await expect(page.getByTestId('content-item-0')).toBeVisible();
    });

    await test.step('generate publication shows complete dialog with file info', async () => {
      await generatePublication(page);

      await expect(page.getByTestId('filename')).toBeVisible();
      await expect(page.getByTestId('format-name')).toBeVisible();
      await expect(page.getByTestId('file-size')).toBeVisible();
      await expect(page.getByTestId('local-notice')).toBeVisible();
    });

    await test.step('download button triggers a .epub download', async () => {
      const downloadPromise = page.waitForEvent('download');
      await page.getByTestId('download-button').click();

      const download = await downloadPromise;
      expect(download.suggestedFilename()).toContain('.epub');

      // Close the publish-complete dialog so the backdrop doesn't block
      // subsequent interactions.
      await page.getByTestId('done-button').click();
      await expect(
        page.getByTestId('publish-complete-dialog-title')
      ).not.toBeVisible();
    });

    await test.step('a typed page opens from its label and asks before it goes', async () => {
      await selectSection(page, 'contents');
      await page.getByTestId('add-items-button').click();
      await page.getByRole('menuitem', { name: 'Backmatter' }).click();
      await page.getByTestId('menu-add-backmatter-acknowledgments').click();
      const text = page.getByTestId('item-text-input');
      await expect(text).toBeVisible();
      const row = page
        .getByTestId(/^content-item-\d+$/)
        .filter({ has: page.getByTestId('item-editor') });
      const rows = page.getByTestId(/^content-item-\d+$/);
      const count = await rows.count();
      await row.hover();
      await row.getByTestId('edit-item-button').click();

      // The row's buttons show up on hover and must not cover the label
      await page.getByTestId('item-no-text').click();
      await expect(text).toBeVisible();
      await expect(rows).toHaveCount(count);

      await text.fill('Thanks, Ann.');
      await page.reload();
      await selectSection(page, 'contents');
      const thanks = rows.filter({ hasText: 'Acknowledgments' });
      await thanks.hover();
      await thanks.getByTestId('edit-item-button').click();
      await expect(text).toHaveValue('Thanks, Ann.');

      await row.hover();
      await row.getByTestId('remove-item-button').click();
      await page.getByTestId('cancel-dialog-button').click();
      await expect(text).toHaveValue('Thanks, Ann.');
      await row.hover();
      await row.getByTestId('remove-item-button').click();
      await page.getByTestId('confirm-delete-button').click();
      await expect(rows).toHaveCount(count - 1);
    });

    await test.step('remove all content items returns plan to empty state', async () => {
      await selectSection(page, 'contents');
      await expect(page.getByTestId('content-items-list')).toBeVisible();

      const MAX_REMOVALS = 50;
      let removals = 0;
      while (
        removals < MAX_REMOVALS &&
        (await page.getByTestId('remove-item-button').first().isVisible())
      ) {
        const countBefore = await page
          .getByTestId('remove-item-button')
          .count();
        // The row's actions take clicks only while it is hovered or focused.
        await page.getByTestId('content-item-0').hover();
        await page.getByTestId('remove-item-button').first().click();
        await expect(page.getByTestId('remove-item-button')).toHaveCount(
          countBefore - 1
        );
        removals++;
      }

      await expect(page.getByTestId('empty-content-state')).toBeVisible();
    });

    await test.step('book title auto-saves and persists across reload', async () => {
      // Book title lives in the metadata (default) section.
      await selectSection(page, 'metadata');
      await page.getByTestId('book-title-input').fill('Updated Book Title');

      // Wait for the debounced auto-save to flush the new title into the
      // project elements document before reloading.
      await waitForElementsDocPersisted(page, 'testuser', 'test-project', [
        'Updated Book Title',
      ]);

      await page.reload();

      await expect(page.getByTestId('publish-plan-container')).toBeVisible();
      await expect(page.getByTestId('book-title-input')).toHaveValue(
        'Updated Book Title'
      );
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Test B: drag-and-drop from project tree (a folder + two docs)
  // ───────────────────────────────────────────────────────────────────────────

  test('drag from project tree: folders and documents are added', async ({
    localPageWithProject: page,
  }) => {
    // Open project and create a folder + two documents
    await openProjectFromGrid(page);
    await page.waitForURL(/\/.+\/.+/);

    await createFolderElement(page, 'TestFolder');
    await createDocumentElement(page, 'Chapter1');
    await createDocumentElement(page, 'Chapter2');

    // Navigate to publish plan
    await navigateToPublishingTab(page);
    await page.getByTestId('create-publish-plan-button').click();
    await expect(page.getByTestId('publish-plan-container')).toBeVisible();

    await selectSection(page, 'contents');

    const dropTarget = page.getByTestId('content-items-list');
    await expect(dropTarget).toBeVisible();

    await test.step('dragging a folder adds it as one item', async () => {
      const folderItem = page.getByTestId('element-TestFolder');
      await cdkDragTo(page, folderItem, dropTarget);

      await expect(
        page.getByTestId('content-item-0').getByTestId('item-name')
      ).toContainText('TestFolder');
    });

    await test.step('drag Chapter1 onto plan adds another content item', async () => {
      await cdkDragTo(page, page.getByTestId('element-Chapter1'), dropTarget);

      await expect(page.getByTestId('content-item-1')).toBeVisible();
      const names = await page
        .locator('[data-testid="item-name"]')
        .allTextContents();
      expect(names.map(n => n.trim())).toContain('Chapter1');
    });

    await test.step('drag Chapter2 onto plan adds a third content item', async () => {
      await cdkDragTo(page, page.getByTestId('element-Chapter2'), dropTarget);

      await expect(page.getByTestId('content-item-2')).toBeVisible();

      const names = await page
        .locator('[data-testid="item-name"]')
        .allTextContents();
      expect(names).toContain('Chapter1');
      expect(names).toContain('Chapter2');
    });

    await test.step('dragging a document that is already listed is refused', async () => {
      await cdkDragTo(page, page.getByTestId('element-Chapter1'), dropTarget);

      await expect(
        page.getByText(/already included in this plan/)
      ).toBeVisible();
      await expect(page.getByTestId('content-item-3')).toHaveCount(0);
    });
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Test C: add everything lists a top-level folder as one item
  // ───────────────────────────────────────────────────────────────────────────

  test('add everything lists top-level folders whole', async ({
    localPageWithProject: page,
  }) => {
    await openProjectFromGrid(page);
    await page.waitForURL(/\/.+\/.+/);

    await createFolderElement(page, 'PartOne');
    await page.getByTestId('element-PartOne').click({ button: 'right' });
    await page.getByTestId('context-menu-new-element').click();
    await page.getByTestId('element-type-item').click();
    const nameInput = page.getByTestId('element-name-input');
    await nameInput.waitFor({ state: 'visible' });
    await nameInput.fill('InsideScene');
    await page.getByTestId('create-element-button').click();
    await expect(page.getByTestId('element-InsideScene')).toBeVisible();

    await navigateToPublishingTab(page);
    await page.getByTestId('create-publish-plan-button').click();
    await expect(page.getByTestId('publish-plan-container')).toBeVisible();
    await selectSection(page, 'contents');

    await page.getByTestId('add-everything-button').click();
    await expect(page.getByTestId('content-item-0')).toBeVisible();

    const names = (
      await page.locator('[data-testid="item-name"]').allTextContents()
    ).map(n => n.trim());
    expect(names).toContain('PartOne');
    // The scene is published through its folder, not listed on its own.
    expect(names).not.toContain('InsideScene');
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Test D: marks that end inside a word
  // ───────────────────────────────────────────────────────────────────────────

  test('makes a PDF of words that are only partly bold or italic', async ({
    localPageWithProject: page,
  }) => {
    await openProjectFromGrid(page);
    await page.waitForURL(/\/.+\/.+/);
    await createDocumentElement(page, 'Proofs');

    const prose = page.getByTestId('document-editor').locator('.ProseMirror');
    await prose.click();
    for (const [key, marked, rest] of [
      ['i', 're', 'write it, or leave it '],
      ['b', 'un', 'done (for now)'],
    ]) {
      await page.keyboard.press(`ControlOrMeta+${key}`);
      await page.keyboard.type(marked);
      await page.keyboard.press(`ControlOrMeta+${key}`);
      await page.keyboard.type(rest);
    }
    await expect(prose.locator('em')).toHaveText('re');
    await expect(prose.locator('strong')).toHaveText('un');

    await makePdfOfEverything(page);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Test E: every kind of block, and signs that mean something to the typesetter
  // ───────────────────────────────────────────────────────────────────────────

  test('makes a PDF of a chapter with everything that can stand in one', async ({
    localPageWithProject: page,
  }) => {
    await openProjectFromGrid(page);
    await page.waitForURL(/\/.+\/.+/);
    await createDocumentElement(page, 'Ledger');

    const prose = page.getByTestId('document-editor').locator('.ProseMirror');
    await prose.click();
    await pasteHtml(
      prose,
      `<h2>#1: The *Ledger*</h2>
       <p style="text-align: center">- $5 = a_b [sic] @noon // <u>no</u>te</p>
       <blockquote><p>Mind the <a href="https://a.example/x_y">gap</a>;</p>
         <ul><li><p>one</p><ol start="3"><li><p>1. two</p></li></ol></li></ul>
       </blockquote>
       <pre><code>#let x = "\\"</code></pre><hr>
       <table><tr><th colspan="2">Name</th><td rowspan="2">Ada</td></tr>
         <tr><td><p>C:\\new</p></td><td></td></tr></table>
       <p>1912. That was the year.</p>`
    );
    await expect(prose.locator('h2')).toHaveText('#1: The *Ledger*');
    await expect(prose.locator('blockquote ol')).toHaveText('1. two');
    await expect(prose.locator('pre')).toContainText('#let x');
    await expect(prose.locator('th[colspan="2"]')).toHaveText('Name');

    await makePdfOfEverything(page);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Test F: other alphabets
  // ───────────────────────────────────────────────────────────────────────────

  test('loads the fonts that a PDF needs, and names the signs that none has', async ({
    localPageWithProject: page,
  }) => {
    await openProjectFromGrid(page);
    await page.waitForURL(/\/.+\/.+/);
    await createDocumentElement(page, 'Greetings');
    const prose = page.getByTestId('document-editor').locator('.ProseMirror');
    await prose.click();
    await page.keyboard.insertText('مرحبا, こんにちは, καλημέρα 𒀀');
    await expect(prose).toContainText('καλημέρα');
    const fonts: string[] = [];
    page.on('request', request => {
      const font = /\/assets\/fonts\/(.+)\.ttf$/.exec(request.url());
      if (font) fonts.push(font[1]);
    });

    await makePdfOfEverything(page);

    expect(fonts).toContain('noto-naskh-arabic-400-normal');
    expect(fonts).toContain('noto-serif-jp-400-normal');
    // Each of them is a few megabytes, so nobody gets one for nothing
    expect(fonts).not.toContain('noto-serif-kr-400-normal');
    expect(fonts).not.toContain('noto-emoji-400-normal');
    await expect(page.getByTestId('publish-warnings')).toContainText(
      'No font has these characters, so boxes stand in their place: 𒀀'
    );
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Test G: a PDF that can't be made, and the next one
  // ───────────────────────────────────────────────────────────────────────────

  test('says why it has no PDF, and makes one once it can', async ({
    localPageWithProject: page,
  }) => {
    const typesetter = '**/typst_ts_web_compiler_bg.wasm*';
    await openProjectFromGrid(page);
    await page.waitForURL(/\/.+\/.+/);
    await createDocumentElement(page, 'Patience');

    await page.route(typesetter, route => route.abort('failed'));
    await expect(makePdfOfEverything(page)).rejects.toThrow(
      "The part of Inkweld that makes PDFs couldn't be loaded."
    );
    await page.unroute(typesetter);
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.locator('.mat-mdc-snack-bar-label')).toHaveCount(0);

    await generatePublication(page);
    await expect(page.getByTestId('filename')).toContainText('.pdf');
  });

  // ───────────────────────────────────────────────────────────────────────────
  // Test H: the preview of a PDF
  // ───────────────────────────────────────────────────────────────────────────

  test('draws the pages in sight, and turns to the one that the contents name', async ({
    localPageWithProject: page,
  }) => {
    await openProjectFromGrid(page);
    await page.waitForURL(/\/.+\/.+/);
    await navigateToPublishingTab(page);
    await page.getByTestId('create-publish-plan-button').click();
    await expect(page.getByTestId('publish-plan-container')).toBeVisible();
    await page.getByTestId('format-select').click();
    await page.getByTestId('format-option-PDF_SIMPLE').click();
    await selectSection(page, 'contents');
    await page.getByTestId('add-everything-button').click();
    await page.getByTestId('add-items-button').click();
    await page.getByTestId('menu-add-toc').click();
    await selectSection(page, 'preview');

    const pages = page.getByTestId('book-page');
    await expect(pages.first().locator('svg')).toBeVisible();
    await expect(pages.last().locator('svg')).toHaveCount(0);

    // The contents stand on the first page, the last chapter on the last one
    const address = page.url();
    await page
      .getByRole('link', { name: /^Go to page \d+$/ })
      .last()
      .click();

    await expect(pages.last()).toBeFocused();
    await expect(pages.last().locator('svg')).toBeInViewport();
    await expect(pages.first().locator('svg')).toHaveCount(0);
    expect(page.url()).toBe(address);
  });
});

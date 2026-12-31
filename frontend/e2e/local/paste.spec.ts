/**
 * Pasting into a chapter - Local Mode
 *
 * What was copied in another program arrives as the writer saw it there: the
 * empty lines between scenes stay, a list is a list, comments and hidden text
 * stay behind, and only whole web addresses become links. Images go into the
 * project once, and come along into another one.
 */
import { type Locator, type Page } from '@playwright/test';

import {
  createProjectWithTwoSteps,
  openProjectFromGrid,
  pressShortcut,
} from '../common/test-helpers';
import { expect, test } from './fixtures';

/** Make a chapter and put the cursor into its text. */
async function openNewChapter(page: Page): Promise<Locator> {
  await openProjectFromGrid(page);
  return addChapter(page);
}

async function addChapter(page: Page): Promise<Locator> {
  await page.getByTestId('create-new-element').click();
  await page.getByTestId('element-type-item').click();
  await page.getByTestId('element-name-input').fill('The Crossing');
  await page.getByTestId('create-element-button').click();
  const chapter = page.locator('ngx-editor .ProseMirror');
  await chapter.click();
  return chapter;
}

/**
 * Paste what another program put on the clipboard. The browser cleans the HTML
 * that a page puts there itself, so Word's can't get in that way.
 */
async function pasteHtml(chapter: Locator, html: string): Promise<void> {
  await chapter.evaluate((element, copied) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/html', copied);
    element.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData,
        bubbles: true,
        cancelable: true,
      })
    );
  }, html);
}

/** Paste a red square, as a web page's "Copy image" puts it on the clipboard. */
async function pasteCopiedImage(chapter: Locator): Promise<void> {
  await chapter.evaluate(async element => {
    const canvas = new OffscreenCanvas(60, 60);
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#c00';
    context.fillRect(0, 0, 60, 60);
    const image = await canvas.convertToBlob({ type: 'image/png' });
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      'text/html',
      '<img src="https://example.com/square.png" alt="A red square">'
    );
    clipboardData.items.add(
      new File([image], 'image.png', { type: image.type })
    );
    element.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData,
        bubbles: true,
        cancelable: true,
      })
    );
  });
}

/** The images that a chapter shows, by their descriptions and widths. */
function imagesOf(chapter: Locator): Promise<string[]> {
  return chapter
    .locator('img:not(.ProseMirror-separator)')
    .evaluateAll((images: HTMLImageElement[]) =>
      images.map(
        ({ alt, src, naturalWidth }) =>
          `${alt}: ${naturalWidth} px from ${new URL(src).protocol}`
      )
    );
}

/** What Word writes for two items of a list, a hidden text and a comment. */
const FROM_WORD = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal {margin:0cm;}</style></head><body lang=EN-GB><!--StartFragment-->
<p class=MsoNormal>She packed two <a style='mso-comment-reference:AB_1'>things</a><span class=MsoCommentReference><![if !supportAnnotations]><a class=msocomanchor href="#_msocom_1">[AB1]</a><![endif]><span style='mso-special-character:comment'>&nbsp;</span></span>:<span style='mso-hide:all'> check this</span><o:p></o:p></p>
<p class=MsoListParagraph style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>1.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span><![endif]>a map<o:p></o:p></p>
<p class=MsoListParagraph style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>2.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span><![endif]>a lamp<o:p></o:p></p>
<div style='mso-element:comment-list'><hr class=msocomoff><div style='mso-element:comment'><p class=MsoCommentText>[AB1]Which ones?</p></div></div>
<!--EndFragment--></body></html>`;

test.describe('Pasting into a chapter', () => {
  test('keeps empty lines, and makes links of web addresses only', async ({
    localPageWithProject: page,
    context,
  }) => {
    const chapter = await openNewChapter(page);
    const lines = [
      'She fell asleep at 9 p.m.',
      '',
      'The map is at https://example.com/map.',
      'Morning came.',
    ];

    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate(
      text => navigator.clipboard.writeText(text),
      lines.join('\n')
    );
    await pressShortcut(page, 'v');

    await expect(chapter.locator('p')).toHaveText(lines);
    const link = chapter.getByRole('link');
    await expect(link).toHaveText('https://example.com/map');

    await context.route('https://example.com/map', route =>
      route.fulfill({ contentType: 'text/html', body: '<h1>The map</h1>' })
    );
    const opened = context.waitForEvent('page');
    await link.click({ modifiers: ['Control'] });
    await expect((await opened).getByRole('heading')).toHaveText('The map');
  });

  test('takes over from Word what its page shows', async ({
    localPageWithProject: page,
  }) => {
    const chapter = await openNewChapter(page);

    await pasteHtml(chapter, FROM_WORD);

    const shows = async (): Promise<void> => {
      await expect(chapter).toHaveText('She packed two things:a mapa lamp');
      const items = chapter.getByRole('list').getByRole('listitem');
      await expect(items).toHaveText(['a map', 'a lamp']);
    };
    await shows();

    await test.step('and keeps it like that', async () => {
      await page.getByTestId('element-README').click();
      await expect(chapter).not.toContainText('She packed');
      await page.getByTestId('element-The Crossing').click();
      await shows();
    });
  });

  test('adds a copied image to the project once', async ({
    localPageWithProject: page,
  }) => {
    const chapter = await openNewChapter(page);
    await page.keyboard.type('Look: ');

    await pasteCopiedImage(chapter);

    await expect
      .poll(() => imagesOf(chapter))
      .toEqual(['A red square: 60 px from blob:']);
    await page.getByTestId('sidebar-media-button').click();
    await expect(page.getByTestId('media-item-card')).toHaveCount(1);
  });

  test('brings the images of a text into another project', async ({
    localPageWithProject: page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const chapter = await openNewChapter(page);
    await page.keyboard.type('Look: ');
    await pasteCopiedImage(chapter);
    await expect
      .poll(() => imagesOf(chapter))
      .toEqual(['A red square: 60 px from blob:']);
    await pressShortcut(page, 'a');
    await pressShortcut(page, 'c');

    await page.goto('/');
    await createProjectWithTwoSteps(page, 'The Sequel', 'the-sequel');
    const other = await addChapter(page);
    await pressShortcut(page, 'v');

    await expect(other).toContainText('Look:');
    await expect
      .poll(() => imagesOf(other))
      .toEqual(['A red square: 60 px from blob:']);
  });
});

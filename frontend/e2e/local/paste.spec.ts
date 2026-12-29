/**
 * Pasting into a chapter - Local Mode
 *
 * What was copied in another program arrives as the writer saw it there: the
 * empty lines between scenes stay, a list is a list, comments and hidden text
 * stay behind, and only whole web addresses become links.
 */
import { type Locator, type Page } from '@playwright/test';

import { openProjectFromGrid, pressShortcut } from '../common/test-helpers';
import { expect, test } from './fixtures';

/** Make a chapter and put the cursor into its text. */
async function openNewChapter(page: Page): Promise<Locator> {
  await openProjectFromGrid(page);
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
});

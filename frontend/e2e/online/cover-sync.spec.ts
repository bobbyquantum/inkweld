/**
 * Cover Sync Tests - Online Mode
 *
 * Verifies that covers reach this device through the home screen: one it
 * doesn't have is downloaded on arrival and kept for the next visit, and a
 * project without a cover asks for nothing.
 */
import { generateUniqueSlug } from '../common';
import { expect, getApiBaseUrl, test } from './fixtures';

test.describe('Cover Auto-Sync on Home Screen', () => {
  test('downloads a missing cover once and skips projects without one', async ({
    authenticatedPage: page,
  }) => {
    const { username } = page.testCredentials;
    const coverSlug = generateUniqueSlug('with-cover');
    const plainSlug = generateUniqueSlug('no-cover');

    // Set up on the server only, so this device has never seen the cover.
    // Sent from inside the page, as the app does, to pass the CSRF check.
    const statuses = await page.evaluate(
      async ({ api, user, slugs }) => {
        const auth = {
          Authorization: `Bearer ${localStorage.getItem('srv:server-1:auth_token')}`,
        };
        const results: number[] = [];
        for (const slug of slugs) {
          const created = await fetch(`${api}/api/v1/projects`, {
            method: 'POST',
            headers: { ...auth, 'Content-Type': 'application/json' },
            body: JSON.stringify({ slug, title: slug }),
          });
          results.push(created.status);
        }

        const canvas = new OffscreenCanvas(40, 64);
        canvas.getContext('2d')!.fillRect(0, 0, 40, 64);
        const form = new FormData();
        form.append(
          'cover',
          new File([await canvas.convertToBlob()], 'cover.png', {
            type: 'image/png',
          })
        );
        const uploaded = await fetch(
          `${api}/api/v1/projects/${user}/${slugs[0]}/cover`,
          { method: 'POST', headers: auth, body: form }
        );
        results.push(uploaded.status);
        return results;
      },
      { api: getApiBaseUrl(), user: username, slugs: [coverSlug, plainSlug] }
    );
    expect(statuses).toEqual([201, 201, 200]);

    // The card's own cover endpoint and the background media sync can both be
    // first to fetch it.
    const coverRequests: string[] = [];
    page.on('request', request => {
      const { pathname } = new URL(request.url());
      if (/\/api\/v1\/(projects\/.+\/cover|media\/.+)$/.test(pathname)) {
        coverRequests.push(pathname);
      }
    });
    const card = (slug: string) =>
      page.getByTestId('project-card').filter({ hasText: slug }).first();
    const coverImage = page.getByTestId('project-cover-image');

    await test.step('the first visit downloads the cover', async () => {
      await page.goto('/');
      await expect(coverImage).toHaveCount(1);
      await expect(coverImage).toBeVisible();
      await expect(card(plainSlug)).toBeVisible();
      expect(coverRequests).not.toEqual([]);
      expect(coverRequests.filter(url => url.includes(plainSlug))).toEqual([]);
    });

    await test.step('the next visit shows it from this device', async () => {
      coverRequests.length = 0;
      await page.reload();
      await expect(coverImage).toBeVisible();
      await expect(card(plainSlug)).toBeVisible();
      expect(coverRequests).toEqual([]);
    });
  });
});

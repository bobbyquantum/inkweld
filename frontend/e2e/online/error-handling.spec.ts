/**
 * Robustness Tests - Online Mode
 *
 * Hostile input and long sessions. Form validation is covered by the component
 * specs, and lost connections by `server-unavailable.spec.ts`.
 */
import { createProject, expect, test } from './fixtures';

test.describe('Robustness', () => {
  test('should show markup in a project title as text', async ({
    authenticatedPage: page,
  }) => {
    const title = '<img src=x onerror="window.xssRan = true">';
    const slug = `xss-test-${Date.now()}`;
    await createProject(page, title, slug);
    await expect(page.getByTestId('project-tree')).toBeVisible();

    await page.goto('/');
    await expect(page.getByText(title).first()).toBeVisible();
    expect(await page.evaluate(() => 'xssRan' in window)).toBe(false);
  });

  test('should handle long-running session without memory leaks', async ({
    authenticatedPage: page,
  }) => {
    // Stay inside the app: a full page load starts over with an empty heap,
    // so it can't show a leak.
    const visitCreateProjectAndCancel = async () => {
      await page.getByTestId('create-new-project-button').click();
      await page.getByTestId('create-new-project-menu-item').click();
      await page.getByTestId('cancel-button-step1').click();
      await expect(page).toHaveURL('/');
      await expect(page.getByTestId('create-new-project-button')).toBeVisible();
    };

    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const liveCounts = async () => {
      await cdp.send('HeapProfiler.collectGarbage');
      const { metrics } = await cdp.send('Performance.getMetrics');
      const metric = (name: string) =>
        metrics.find(m => m.name === name)?.value ?? 0;
      return {
        nodes: metric('Nodes'),
        listeners: metric('JSEventListeners'),
      };
    };

    // The first visits load the page's code and fill caches, so measure
    // from there.
    await visitCreateProjectAndCancel();
    await visitCreateProjectAndCancel();
    const before = await liveCounts();
    // A count Chromium stopped reporting would read as 0 and pass below.
    expect(before.nodes).toBeGreaterThan(0);
    expect(before.listeners).toBeGreaterThan(0);

    // One visit at a time, the way a person moves around the app
    for (let visit = 0; visit < 10; visit++) {
      await visitCreateProjectAndCancel();
    }

    // These stay flat in a healthy app, give or take a few dozen nodes that
    // come and go. A page kept alive by something would add hundreds of nodes
    // a visit. Polled so that a page still being torn down isn't counted.
    await expect
      .poll(async () => (await liveCounts()).nodes, {
        message: 'DOM nodes still alive after the visits',
        timeout: 10_000,
      })
      .toBeLessThan(before.nodes + 100);
    await expect
      .poll(async () => (await liveCounts()).listeners, {
        message: 'event listeners still alive after the visits',
        timeout: 10_000,
      })
      .toBeLessThan(before.listeners + 5);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The consent page and the API it calls share /oauth/authorize. On a server
 * that also serves the frontend, the API used to redirect a browser opening the
 * page to that same URL, for ever; only an installed service worker hid it.
 *
 * Whether the app serves the frontend is decided when bun-app loads, so this
 * runs it in a process of its own.
 */
describe('OAuth consent page on a server that serves the frontend', () => {
  let frontendDist: string;

  beforeAll(() => {
    frontendDist = mkdtempSync(join(tmpdir(), 'inkweld-dist-'));
    writeFileSync(join(frontendDist, 'index.html'), '<html><body>the app</body></html>');
  });

  afterAll(() => {
    rmSync(frontendDist, { recursive: true, force: true });
  });

  async function openConsentPage(accept: string): Promise<{ status: number; body: string }> {
    const script = `
      const { createBunApp } = await import('./src/bun-app');
      const app = await createBunApp();
      const query = new URLSearchParams({
        client_id: 'client',
        redirect_uri: 'http://localhost:9999/callback',
        response_type: 'code',
        code_challenge: 'x'.repeat(43),
        code_challenge_method: 'S256',
      });
      const response = await app.request('/oauth/authorize?' + query, {
        headers: { Accept: ${JSON.stringify(accept)} },
      });
      const result = { status: response.status, body: await response.text() };
      console.log('RESULT ' + JSON.stringify(result));
      process.exit(0);
    `;
    const child = Bun.spawn(['bun', '-e', script], {
      cwd: join(import.meta.dir, '..'),
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DB_DATABASE: ':memory:',
        FRONTEND_DIST: frontendDist,
        SERVE_FRONTEND: 'true',
      },
      stdout: 'pipe',
      stderr: 'ignore',
    });
    const output = await new Response(child.stdout).text();
    const line = output.split('\n').find((l) => l.startsWith('RESULT '));
    return JSON.parse(line?.slice('RESULT '.length) ?? 'null') as {
      status: number;
      body: string;
    };
  }

  it('gives a browser the app', async () => {
    const { status, body } = await openConsentPage('text/html,application/xhtml+xml');
    expect(status).toBe(200);
    expect(body).toContain('the app');
  });

  it('still answers API requests with JSON', async () => {
    const { status, body } = await openConsentPage('application/json');
    expect(status).toBe(401);
    expect(JSON.parse(body)).toMatchObject({ error: 'unauthorized' });
  });
});

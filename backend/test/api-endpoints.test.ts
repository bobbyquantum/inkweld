import { describe, expect, it } from 'bun:test';
import { API_ENDPOINTS } from '../src/config/routes';
import { app } from '../src/bun-app';

describe('GET /api', () => {
  it('lists only paths the server has routes for', async () => {
    const res = await app.request('/api');
    const { endpoints } = (await res.json()) as { endpoints: Record<string, string> };
    expect(endpoints).toEqual({ ...API_ENDPOINTS });

    const routes = app.routes
      .filter((route) => route.method !== 'ALL')
      .map((route) => route.path.replace(/:\w+/g, ':x'));
    for (const path of Object.values(endpoints)) {
      const prefix = path.replace(/:\w+/g, ':x');
      expect(routes.some((route) => route === prefix || route.startsWith(`${prefix}/`))).toBe(true);
    }
  });
});

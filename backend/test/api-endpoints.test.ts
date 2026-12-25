import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { API_ENDPOINTS } from '../src/config/routes';
import { app } from '../src/bun-app';
import * as betterSqlite from '../src/db/better-sqlite';
import { app as nodeApp } from '../src/node-app';

const WEBSOCKET = { websocket: '/api/v1/ws/yjs' };

describe('GET /api', () => {
  // The Node.js driver doesn't load in Bun, and the listing reads no data.
  const database = spyOn(betterSqlite, 'getBetterSqliteDatabase');
  beforeAll(() => {
    database.mockReturnValue({} as never);
  });
  afterAll(() => {
    database.mockRestore();
  });

  it.each([
    ['Bun', app, { ...API_ENDPOINTS, ...WEBSOCKET }],
    ['Node.js', nodeApp, { ...API_ENDPOINTS }],
  ] as const)('lists only paths the %s server has routes for', async (_name, app, expected) => {
    const res = await app.request('/api');
    const { endpoints } = (await res.json()) as { endpoints: Record<string, string> };
    expect(endpoints).toEqual(expected);

    const routes = app.routes
      .filter((route) => route.method !== 'ALL')
      .map((route) => route.path.replace(/:\w+/g, ':x'));
    for (const path of Object.values(endpoints)) {
      const prefix = path.replace(/:\w+/g, ':x');
      expect(routes.some((route) => route === prefix || route.startsWith(`${prefix}/`))).toBe(true);
    }
  });
});

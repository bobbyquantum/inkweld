import type { AppTab } from '@services/project/tab-manager.service';
import { describe, expect, it } from 'vitest';

import {
  isUrlOfProject,
  projectUrlSegments,
  tabRouteCommands,
  urlAtAddress,
} from './tab-route';

const project = { username: 'alice', slug: 'novel' };

function tab(partial: Partial<AppTab>): AppTab {
  return { id: 'x', name: 'X', type: 'document', ...partial };
}

describe('tabRouteCommands', () => {
  it('routes the home tab to the project root', () => {
    expect(
      tabRouteCommands(tab({ type: 'system', systemType: 'home' }), project)
    ).toEqual(['/', 'alice', 'novel']);
  });

  it('routes other system tabs to their path', () => {
    expect(
      tabRouteCommands(tab({ type: 'system', systemType: 'settings' }), project)
    ).toEqual(['/', 'alice', 'novel', 'settings']);
  });

  it('routes element tabs by type and id', () => {
    expect(
      tabRouteCommands(tab({ type: 'document', id: 'doc1' }), project)
    ).toEqual(['/', 'alice', 'novel', 'document', 'doc1']);
  });

  it('routes publish plans by plan id, falling back to the tab id', () => {
    expect(
      tabRouteCommands(
        tab({
          type: 'publishPlan',
          id: 'publish-plan-p1',
          publishPlan: { id: 'p1' } as AppTab['publishPlan'],
        }),
        project
      )
    ).toEqual(['/', 'alice', 'novel', 'publish-plan', 'p1']);
    expect(
      tabRouteCommands(
        tab({ type: 'publishPlan', id: 'publish-plan-p2' }),
        project
      )
    ).toEqual(['/', 'alice', 'novel', 'publish-plan', 'p2']);
  });

  it('strips the schema- prefix from schema editor tabs', () => {
    expect(
      tabRouteCommands(tab({ type: 'schema-editor', id: 'schema-s1' }), project)
    ).toEqual(['/', 'alice', 'novel', 'schema', 's1']);
  });
});

describe('projectUrlSegments', () => {
  it('gives the username, the slug and what follows, without the query', () => {
    expect(projectUrlSegments('/alice/novel/document/doc1?a=b#c')).toEqual([
      'alice',
      'novel',
      'document',
      'doc1',
    ]);
  });

  it('leaves the start of a public address out', () => {
    expect(projectUrlSegments('/public/alice/novel/media')).toEqual([
      'alice',
      'novel',
      'media',
    ]);
  });

  it.each([
    ['/Anna%20Lee/my-novel', 'Anna Lee'],
    ['/m%C3%BCller/my-novel', 'müller'],
    ['/%E5%B0%8F%E6%98%8E/my-novel', '小明'],
    ['/a%2Fb/my-novel', 'a/b'],
    ['/50%25/my-novel', '50%'],
    ['/public/Anna%20Lee/my-novel', 'Anna Lee'],
  ])('gives the username in %s as %j', (url, username) => {
    expect(projectUrlSegments(url)).toEqual([username, 'my-novel']);
  });

  it('leaves what follows the project encoded, for its readers', () => {
    expect(projectUrlSegments('/alice/novel/document/a%2520b')[3]).toBe(
      'a%2520b'
    );
  });

  it('takes a "%" typed by hand as it is', () => {
    expect(projectUrlSegments('/100%/novel')).toEqual(['100%', 'novel']);
  });
});

describe('isUrlOfProject', () => {
  const anna = { username: 'Anna Lee', slug: 'novel' };

  it.each([
    '/Anna%20Lee/novel',
    '/Anna%20Lee/novel/document/doc1?a=b',
    '/public/Anna%20Lee/novel/media',
  ])('is true for %s', url => {
    expect(isUrlOfProject(url, anna)).toBe(true);
  });

  it.each(['/', '/Anna%20Lee', '/Anna%20Lee/other', '/anna/novel'])(
    'is false for %s',
    url => {
      expect(isUrlOfProject(url, anna)).toBe(false);
    }
  );
});

describe('urlAtAddress', () => {
  const moved = { username: 'alice', slug: 'my novel' };

  it.each([
    ['/alice/novel', '/alice/my%20novel'],
    ['/alice/novel/document/doc1', '/alice/my%20novel/document/doc1'],
    [
      '/alice/novel/settings?section=danger#name',
      '/alice/my%20novel/settings?section=danger#name',
    ],
  ])('keeps the page of %s', (url, expected) => {
    expect(urlAtAddress(url, moved)).toBe(expected);
    expect(isUrlOfProject(expected, moved)).toBe(true);
  });
});

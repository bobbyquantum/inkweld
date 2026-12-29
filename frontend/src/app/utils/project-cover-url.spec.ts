import { describe, expect, it } from 'vitest';

import { projectCoverUrl } from './project-cover-url';

describe('projectCoverUrl', () => {
  it('differs with each cover of a project', () => {
    const urls = ['cover-1', 'a&b'].map(id =>
      projectCoverUrl('https://ink.example', 'bobby', 'salt-roads', id)
    );

    expect(urls).toEqual([
      'https://ink.example/api/v1/projects/bobby/salt-roads/cover?v=cover-1',
      'https://ink.example/api/v1/projects/bobby/salt-roads/cover?v=a%26b',
    ]);
  });
});

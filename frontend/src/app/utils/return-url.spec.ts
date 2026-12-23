import { beforeEach, describe, expect, it } from 'vitest';

import { saveReturnUrl, takeReturnUrl } from './return-url';

describe('return URL', () => {
  beforeEach(() => takeReturnUrl());

  it('has none until one is saved', () => {
    expect(takeReturnUrl()).toBeNull();
  });

  it('hands a saved page out once', () => {
    saveReturnUrl('/ana/novel?tab=1');

    expect(takeReturnUrl()).toBe('/ana/novel?tab=1');
    expect(takeReturnUrl()).toBeNull();
  });
});

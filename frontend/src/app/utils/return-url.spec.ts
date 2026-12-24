import { beforeEach, describe, expect, it } from 'vitest';

import { saveReturnUrl, takeReturnUrl } from './return-url';

describe('return URL', () => {
  beforeEach(() => takeReturnUrl('ana'));

  it('has none until one is saved', () => {
    expect(takeReturnUrl('ana')).toBeNull();
  });

  it('hands a saved page out once', () => {
    saveReturnUrl('/ana/novel?tab=1');

    expect(takeReturnUrl('ana')).toBe('/ana/novel?tab=1');
    expect(takeReturnUrl('ana')).toBeNull();
  });

  it('gives a page saved without a name to whoever signs in', () => {
    saveReturnUrl('/ana/novel', 'ana');
    saveReturnUrl('/delete-account');

    expect(takeReturnUrl('bert')).toBe('/delete-account');
  });

  it('gives the page of an expired session back to its user', () => {
    saveReturnUrl('/ana/novel', 'Ana');

    expect(takeReturnUrl('ana')).toBe('/ana/novel');
  });

  it("drops somebody else's page", () => {
    saveReturnUrl('/ana/novel', 'ana');

    expect(takeReturnUrl('bert')).toBeNull();
    expect(takeReturnUrl('ana')).toBeNull();
  });

  it('never returns to a finished GitHub or single sign-on login', () => {
    saveReturnUrl('/ana/novel', 'ana');
    saveReturnUrl('/oauth/callback?code=used');

    expect(takeReturnUrl('ana')).toBe('/ana/novel');
  });

  it('returns to the page where an app asks for access', () => {
    saveReturnUrl('/oauth/authorize?client_id=app');

    expect(takeReturnUrl('ana')).toBe('/oauth/authorize?client_id=app');
  });
});

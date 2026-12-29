import { beforeEach, describe, expect, it } from 'vitest';

import {
  saveReturnUrl,
  takeReturnUrl,
  takeReturnUrlForNewProfile,
} from './return-url';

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

  it.each([
    '/oauth/authorize?client_id=app',
    '/messages',
    '/settings?tab=account',
    '/create-project',
  ])('gives %s to whoever signs in after an expired session', url => {
    saveReturnUrl(url, 'ana');

    expect(takeReturnUrl('bert')).toBe(url);
  });

  it('keeps a project for its user when it is opened again signed out', () => {
    saveReturnUrl('/ana/novel/document/1', 'ana');
    saveReturnUrl('/ana/novel');

    expect(takeReturnUrl('bert')).toBeNull();
  });

  it('gives another project opened signed out to whoever signs in', () => {
    saveReturnUrl('/ana/novel', 'ana');
    saveReturnUrl('/bert/novel');

    expect(takeReturnUrl('bert')).toBe('/bert/novel');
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

  it('loads another profile on the page where an app asks for access', () => {
    saveReturnUrl('/oauth/authorize?client_id=app', 'ana');

    expect(takeReturnUrlForNewProfile()).toBe('/oauth/authorize?client_id=app');
    expect(takeReturnUrlForNewProfile()).toBe('/');
  });

  it('loads another profile at home after a project', () => {
    saveReturnUrl('/ana/novel');

    expect(takeReturnUrlForNewProfile()).toBe('/');
    expect(takeReturnUrl('ana')).toBeNull();
  });
});

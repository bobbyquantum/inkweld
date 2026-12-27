import { describe, expect, it } from 'vitest';

import ngswConfig from '../../../ngsw-config.json';
import { environment } from '../../environments/environment';
import { versionedAsset } from './versioned-asset';

describe('versionedAsset', () => {
  it('gives a file a new address with each release', () => {
    expect(versionedAsset('assets/i18n/en/app.json')).toBe(
      `assets/i18n/en/app.json?v=${environment.version}`
    );
  });

  it('is found by the service worker, which stores translations without it', () => {
    const group = ngswConfig.assetGroups.find(({ name }) => name === 'i18n');
    expect(group?.cacheQueryOptions?.ignoreSearch).toBe(true);
  });
});

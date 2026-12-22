import { describe, it, expect } from 'bun:test';
import { MIN_CLIENT_VERSION } from '../src/config/protocol';

describe('Protocol Configuration', () => {
  it('MIN_CLIENT_VERSION should be a valid semver string', () => {
    expect(typeof MIN_CLIENT_VERSION).toBe('string');
    expect(MIN_CLIENT_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });
});

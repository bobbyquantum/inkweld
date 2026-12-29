import { describe, expect, it } from 'vitest';

import { ownServerAddress } from './own-server';

describe('ownServerAddress', () => {
  it.each([
    'http://192.168.1.20:11434/v1',
    'https://openai.com.example.org/v1',
    'https://notopenai.com/v1',
    // Shown as it was entered, so that the mistake can be seen
    'my-server',
  ])('is %s itself', address => {
    expect(ownServerAddress(address)).toBe(address);
  });

  it.each([
    undefined,
    '',
    'https://api.openai.com/v1',
    'https://eu.api.openai.com/v1/',
  ])('is empty for OpenAI: %s', address => {
    expect(ownServerAddress(address)).toBe('');
  });
});

import { describe, expect, it } from 'vitest';

import { headingOver } from './chapter-heading';

describe('headingOver', () => {
  it.each([
    ['the heading that the plan asks for', '<p>Text.</p>', 'Chapter 1'],
    ['no heading that nobody asked for', '<p>Text.</p>', null],
    ['the heading of the plan, also without a text', '', 'Chapter 1'],
  ])('puts %s over a document', (_what, body, heading) => {
    expect(headingOver(body, heading, 'The Inn')).toBe(heading);
  });

  it('puts the name over a chapter in which nothing is written', () => {
    expect(headingOver('', null, 'The Inn')).toBe('The Inn');
  });
});

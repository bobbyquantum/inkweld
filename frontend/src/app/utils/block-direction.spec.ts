import { describe, expect, it, vi } from 'vitest';

import { BlockDirections, type Surroundings } from './block-direction';

interface Block {
  type: string;
  text?: string;
  blocks?: Block[];
}

const HEBREW = 'הדרך ירדה אל הים.';
const ENGLISH = 'The road went down to the sea.';

const typeOf = (block: Block) => block.type;
const contentOf = (block: Block) => block.blocks ?? [];
const textOf = (block: Block) => block.text ?? '';
const ENGLISH_CHAPTER: Surroundings = { among: 'ltr', inRow: false };
const HEBREW_CHAPTER: Surroundings = { among: 'rtl', inRow: false };

describe('BlockDirections', () => {
  const directions = new BlockDirections<Block>({ typeOf, contentOf, textOf });

  it('lets a paragraph begin where its words do', () => {
    const [hebrew, english, number] = [HEBREW, ENGLISH, '12'].map(text => ({
      type: 'paragraph',
      text,
    }));

    expect(directions.of(hebrew, ENGLISH_CHAPTER)).toEqual({
      side: 'rtl',
      words: 'rtl',
    });
    expect(directions.of(english, HEBREW_CHAPTER)).toEqual({
      side: 'ltr',
      words: 'ltr',
    });
    expect(directions.of(number, HEBREW_CHAPTER)).toEqual({
      side: 'rtl',
      words: 'rtl',
    });
  });

  it('leaves a heading on the side of its chapter', () => {
    const heading = { type: 'heading', text: HEBREW };

    expect(directions.of(heading, ENGLISH_CHAPTER)).toEqual({
      side: 'ltr',
      words: 'rtl',
    });
  });

  it('leaves what somebody says on the side of the conversation', () => {
    const speech = {
      type: 'speech',
      blocks: [
        { type: 'parenthetical', text: 'quietly' },
        { type: 'dialogue', text: HEBREW },
      ],
    };

    const { side, inside } = directions.of(speech, ENGLISH_CHAPTER);

    expect(side).toBe('ltr');
    // Its bubble is as wide as the words, which begin on their own side of it.
    expect(speech.blocks.map(line => directions.of(line, inside!))).toEqual([
      { side: 'ltr', words: 'ltr' },
      { side: 'rtl', words: 'rtl' },
    ]);
  });

  it('counts a block only once', () => {
    const textOnce = vi.fn(textOf);
    const counted = new BlockDirections<Block>({
      typeOf,
      contentOf,
      textOf: textOnce,
    });
    const line = { type: 'paragraph', text: HEBREW };
    const list = {
      type: 'bullet_list',
      blocks: [{ type: 'list_item', blocks: [line] }],
    };

    expect(counted.countAll([list])).toEqual({ ltr: 0, rtl: 4 });
    counted.of(list, ENGLISH_CHAPTER);
    counted.of(line, HEBREW_CHAPTER);

    expect(textOnce).toHaveBeenCalledTimes(1);
  });
});

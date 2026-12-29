import { describe, expect, it } from 'bun:test';
import { generateBatch, oneByOne } from '../src/services/image-providers/image-batch';
import type { ImageGenerateResponse } from '../src/types/image-generation';

const answer = (
  data: ImageGenerateResponse['data'],
  textContent?: string
): ImageGenerateResponse => ({
  created: 1,
  data,
  provider: 'openrouter',
  model: 'google/some-image-model',
  request: { prompt: 'a lighthouse' },
  textContent,
});

describe('generateBatch', () => {
  it('sends a single request on as it is', async () => {
    const only = answer([], 'I cannot draw that.');

    expect(await generateBatch(oneByOne(), () => Promise.resolve(only))).toBe(only);
    expect(oneByOne()).toEqual([1]);
  });

  it('asks for all images at the same time, and numbers them', async () => {
    const waiting: (() => void)[] = [];
    const batch = generateBatch([2, 2, 1], async (count) => {
      const request = waiting.length;
      await new Promise<void>((resolve) => waiting.push(resolve));
      return answer(
        Array.from({ length: count }, (_, index) => ({ b64Json: `${request}-${index}`, index }))
      );
    });
    expect(waiting).toHaveLength(3);
    // The last one is the first to be ready
    waiting.toReversed().forEach((finish) => finish());

    expect((await batch).data).toEqual([
      { b64Json: '0-0', index: 0 },
      { b64Json: '0-1', index: 1 },
      { b64Json: '1-0', index: 2 },
      { b64Json: '1-1', index: 3 },
      { b64Json: '2-0', index: 4 },
    ]);
  });

  it('keeps the images that were made when others failed, and says why those are missing', async () => {
    const answers = [
      () => Promise.reject(new Error('Too many requests')),
      () => Promise.resolve(answer([], 'I cannot draw that.')),
      () => Promise.resolve(answer([{ url: 'https://example.com/a.png', index: 0 }])),
      () => Promise.reject('gone' as unknown as Error),
    ];

    const result = await generateBatch(oneByOne(4), () => (answers.shift() as () => never)());

    expect(result).toEqual({
      ...answer([
        { textContent: 'Too many requests', index: 0 },
        { textContent: 'I cannot draw that.', index: 1 },
        { url: 'https://example.com/a.png', index: 2 },
        { textContent: 'gone', index: 3 },
      ]),
    });
  });

  it('fails with the first reason when all of them failed', async () => {
    const reasons = ['Insufficient credits', 'Too many requests'];
    const batch = generateBatch(oneByOne(2), () => Promise.reject(new Error(reasons.shift())));

    await expect(batch).rejects.toThrow('Insufficient credits');
  });
});

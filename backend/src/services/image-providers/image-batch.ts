/** Makes several images with services that make fewer in one request. */
import type { GeneratedImageData, ImageGenerateResponse } from '../../types/image-generation';

/** The images that one request brought, or why it brought none. */
function imagesOf(
  answer: PromiseSettledResult<ImageGenerateResponse>
): Omit<GeneratedImageData, 'index'>[] {
  if (answer.status === 'rejected') {
    const { reason } = answer as { reason: unknown };
    return [{ textContent: reason instanceof Error ? reason.message : String(reason) }];
  }
  const { data, textContent } = answer.value;
  return data.length > 0 ? data : [{ textContent }];
}

/**
 * Ask for several images with one request for each entry of `counts`, which
 * says how many that request is for. They go out together, so that four images
 * take no longer than one.
 *
 * An image that failed doesn't take the others with it, they are paid for: its
 * place in the answer says why it is missing. It is an error when all failed.
 */
export async function generateBatch(
  counts: number[],
  generate: (count: number) => Promise<ImageGenerateResponse>
): Promise<ImageGenerateResponse> {
  if (counts.length === 1) return generate(counts[0]);

  const requests = counts.map(generate);
  const answers = await Promise.allSettled(requests);
  const answered = await Promise.any(requests).catch(() => requests[0]);
  const data = answers.flatMap(imagesOf).map((image, index) => ({ ...image, index }));
  return { ...answered, data, textContent: undefined };
}

/** One request for each image, for services that make one at a time. */
export function oneByOne(count = 1): number[] {
  return new Array<number>(count).fill(1);
}

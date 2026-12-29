/**
 * Read a picture that an image server only names by its address.
 */

/** Far above any generated picture, and small enough to hold in memory. */
const MAX_IMAGE_BYTES = 50 * 1024 * 1024;

/**
 * The picture at `url` as base64. Only call this for an address on the server
 * the administrator configured: `headers` carry its credentials, so redirects
 * are refused instead of followed.
 */
export async function fetchImageAsBase64(
  url: string | URL,
  headers: Record<string, string>,
  signal?: AbortSignal
): Promise<{ b64Json: string; mimeType: string }> {
  const response = await fetch(url, { headers, signal, redirect: 'manual' });
  if (!response.ok) {
    throw new Error(`The image server answered ${response.status} for the finished image`);
  }
  const mimeType = (response.headers.get('content-type') ?? '').split(';')[0].trim();
  if (!mimeType.startsWith('image/')) {
    throw new Error('The image server answered with something that is not an image');
  }
  const tooLarge = 'The generated image is too large';
  if (Number(response.headers.get('content-length') ?? 0) > MAX_IMAGE_BYTES) {
    throw new Error(tooLarge);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error(tooLarge);
  return { b64Json: bytes.toString('base64'), mimeType };
}

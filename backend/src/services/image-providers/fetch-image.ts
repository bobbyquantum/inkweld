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
  const bytes = await readLimited(response);
  return { b64Json: bytes.toString('base64'), mimeType };
}

/** The body, given up on as soon as it is larger than any picture. */
async function readLimited(response: Response): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop early cancels the rest of the download
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_IMAGE_BYTES) throw new Error('The generated image is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

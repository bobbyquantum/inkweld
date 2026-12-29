/**
 * The bytes of an image that a provider has generated.
 *
 * Most providers send them. Fal.ai, and some models of OpenRouter, answer with
 * an address where the image can be fetched for a while instead: the app does
 * that in the browser, the tools of an AI assistant have to do it here.
 */
import { sniffImageType } from '../services/image.service';
import type { GeneratedImageData } from '../types/image-generation';
import { MAX_MEDIA_UPLOAD_BYTES } from './upload';

const FETCH_TIMEOUT_MS = 60_000;

/** Null when there is no image at all. Throws when the address doesn't lead to one. */
export async function generatedImageBytes({
  b64Json,
  url,
}: Partial<GeneratedImageData>): Promise<Buffer | null> {
  if (b64Json) return Buffer.from(b64Json, 'base64');
  if (!url) return null;
  if (url.startsWith('data:')) return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  if (!url.startsWith('https://')) throw new Error('not an https address');

  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);

  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_MEDIA_UPLOAD_BYTES) throw new Error('too large');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (!sniffImageType(bytes)) throw new Error('not an image');
  return bytes;
}

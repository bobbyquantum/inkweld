/**
 * What a server with OpenAI's API needs, such as Open WebUI or LocalAI, that
 * OpenAI's own library doesn't do for it.
 */
import type { ReferenceImage } from '../../types/image-generation';

/** Open WebUI's reason for a refusal: a sentence, or what is wrong with each field. */
function detailOf(body: string): string | undefined {
  try {
    const { detail } = JSON.parse(body) as { detail?: string | { msg: string }[] };
    return Array.isArray(detail) ? detail.map(({ msg }) => msg).join(', ') : detail;
  } catch {
    return undefined;
  }
}

/**
 * `fetch` for such a server.
 *
 * Bun gives up a request after five silent minutes, while a slow computer may
 * draw for longer. The request's own signal sets the limit here.
 *
 * The library shows a refusal as it came, in JSON, unless it has OpenAI's form.
 */
export async function fetchFromServer(
  url: string | URL | Request,
  init?: RequestInit
): Promise<Response> {
  const response = await fetch(url, { ...init, timeout: false });
  if (response.ok) return response;

  const body = await response.text();
  const message = detailOf(body);
  return new Response(message ? JSON.stringify({ error: { message } }) : body, {
    status: response.status,
    headers: response.headers,
  });
}

/** What to send to `/images/edit`, where Open WebUI makes an image from reference images. */
export function openWebUiEdit(
  { model, prompt, size, n }: { model: string; prompt: string; size: string; n: number },
  references: ReferenceImage[]
) {
  return {
    model,
    prompt,
    n,
    // It has no word for a size that the model chooses
    ...(size !== 'auto' && { size }),
    image: references.map(({ data, mimeType }) => `data:${mimeType};base64,${data}`),
  };
}

/**
 * The API of a Stable Diffusion WebUI: where it is, and how to sign in to it.
 */
import { stripTrailingSlashes } from '../../utils/string-utils';

/** The address of one of its functions, such as `txt2img`. */
export function webUiUrl(endpoint: string, name: string): string {
  // Copied from a browser, the address ends with a slash
  return `${stripTrailingSlashes(endpoint)}/sdapi/v1/${name}`;
}

/**
 * What the WebUI's own protection (`--api-auth user:password`) asks for, or a
 * key for something that stands in front of it. Only the first has a colon: a
 * bearer token can't hold one.
 */
export function webUiAuthorization(apiKey: string | null): Record<string, string> {
  if (!apiKey) return {};
  const credentials = apiKey.includes(':')
    ? `Basic ${Buffer.from(apiKey).toString('base64')}`
    : `Bearer ${apiKey}`;
  return { Authorization: credentials };
}

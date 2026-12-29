/**
 * The address of an AI server of one's own, such as Ollama, or of a service
 * other than OpenAI. Empty when none is set, or one of OpenAI's.
 */
export function ownServerAddress(address = ''): string {
  const host = URL.canParse(address) ? new URL(address).hostname : '';
  return host === 'openai.com' || host.endsWith('.openai.com') ? '' : address;
}

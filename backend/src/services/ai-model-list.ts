/**
 * The lists of models that AI providers give out, for the pages where an
 * administrator chooses one.
 */
import { logger } from './logger.service';

const listLog = logger.child('AIModelList');

/** A page shows its lists when they come. A server that is off never sends one. */
const TIMEOUT_MS = 5000;

/** For the long list of a service on the internet, which a slow line may take a while to load. */
export const LONG_LIST_TIMEOUT_MS = 15_000;

/** Why there is no list, in a sentence for the administrator. */
export class ModelListError extends Error {}

/** The reason when the service refuses. */
export function refusedList(service: string, response: Response): ModelListError {
  const status = `${response.status} ${response.statusText}`.trimEnd();
  return new ModelListError(`${service} answered ${status}.`);
}

function explain(service: string, error: unknown, timeoutMs: number): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError') {
    return `${service} gave no answer within ${timeoutMs / 1000} seconds.`;
  }
  // The answer isn't JSON
  if (name === 'SyntaxError') return `${service} answered without a list of models.`;
  return `${service} can't be reached.`;
}

/** The reason for whatever went wrong while a list was loading. */
export function missingList(service: string, error: unknown, timeoutMs: number): ModelListError {
  return error instanceof ModelListError
    ? error
    : new ModelListError(explain(service, error, timeoutMs), { cause: error });
}

/** The answer of a list's address, or the reason why there is none as a {@link ModelListError}. */
async function readList(
  service: string,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<unknown> {
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (response.ok) return await response.json();

    listLog.error('No list of models', {
      service,
      status: response.status,
      error: (await response.text()).slice(0, 1000),
    });
    throw refusedList(service, response);
  } catch (error) {
    const reason = missingList(service, error, timeoutMs);
    if (reason !== error) listLog.error('No list of models', error, { service });
    throw reason;
  }
}

/**
 * Asks a provider for its models. `service` is its name, as a sentence begins
 * with it.
 *
 * @throws {ModelListError} when there is no list
 */
export async function fetchModelList<T>(
  service: string,
  url: string,
  headers: Record<string, string>,
  timeoutMs = TIMEOUT_MS
): Promise<T[]> {
  const answer = (await readList(service, url, headers, timeoutMs)) as
    { data?: T[] | null; models?: T[] | null } | T[] | null;
  // The Stable Diffusion WebUI's form
  if (Array.isArray(answer)) return answer;

  // OpenAI's form, and the one of Ollama's own API
  const list = answer?.data === undefined ? answer?.models : answer.data;
  if (Array.isArray(list)) return list;
  // Ollama's list when it is empty
  if (list === null) return [];

  listLog.error('No list of models in the answer', { service });
  throw new ModelListError(`${service} answered without a list of models.`);
}

/**
 * The lists of models that AI providers give out, for the pages where an
 * administrator chooses one.
 */
import { logger } from './logger.service';

const listLog = logger.child('AIModelList');

/** A page shows its lists when they come. A server that is off never sends one. */
const TIMEOUT_MS = 5000;

/** Why there is no list, in a sentence for the administrator. */
export class ModelListError extends Error {}

function explain(service: string, error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError') {
    return `${service} gave no answer within ${TIMEOUT_MS / 1000} seconds.`;
  }
  // The answer isn't JSON
  if (name === 'SyntaxError') return `${service} answered without a list of models.`;
  return `${service} can't be reached.`;
}

/** The answer of a list's address, or the reason why there is none as a {@link ModelListError}. */
async function readList(
  service: string,
  url: string,
  headers: Record<string, string>
): Promise<unknown> {
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.ok) return await response.json();

    listLog.error('No list of models', {
      service,
      status: response.status,
      error: (await response.text()).slice(0, 1000),
    });
    const status = `${response.status} ${response.statusText}`.trimEnd();
    throw new ModelListError(`${service} answered ${status}.`);
  } catch (error) {
    if (error instanceof ModelListError) throw error;
    listLog.error('No list of models', error, { service });
    throw new ModelListError(explain(service, error), { cause: error });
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
  headers: Record<string, string>
): Promise<T[]> {
  const answer = (await readList(service, url, headers)) as {
    data?: T[] | null;
    models?: T[] | null;
  } | null;

  // OpenAI's form, and the one of Ollama's own API
  const list = answer?.data === undefined ? answer?.models : answer.data;
  if (Array.isArray(list)) return list;
  // Ollama's list when it is empty
  if (list === null) return [];

  listLog.error('No list of models in the answer', { service });
  throw new ModelListError(`${service} answered without a list of models.`);
}

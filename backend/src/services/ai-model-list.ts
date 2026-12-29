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

/** A picture model in Open WebUI's list. Its older versions name only `id` and `name`. */
interface OpenWebUiImageModel {
  /** The connection's ID, a colon and the model's own ID */
  id: string;
  name: string;
  /** The model's own ID. Empty for a connection without a list of models. */
  model?: string;
  connection_name?: string;
  image_generation?: boolean;
  image_edit?: boolean;
}

/** What a server has at the address where Open WebUI lists its picture models. */
async function askOpenWebUi(
  service: string,
  url: string,
  headers: Record<string, string>
): Promise<OpenWebUiImageModel[] | undefined> {
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const answer: unknown = response.ok ? await response.json() : undefined;
    return Array.isArray(answer) ? answer : undefined;
  } catch (error) {
    // Asking a silent server for its other list would take as long again
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw missingList(service, error, TIMEOUT_MS);
    }
    return undefined;
  }
}

/**
 * The ID to ask Open WebUI for. A model's own ID is enough for the first
 * connection that has it, and tells people more than the connection's.
 */
function openWebUiId({ id, model }: OpenWebUiImageModel, listed: OpenWebUiImageModel[]): string {
  const first = listed.find((other) => other.model === model);
  return model && first?.id === id ? model : id;
}

/**
 * The picture models of an Open WebUI, which its list of models leaves out.
 * `endpoint` is the address of a server with OpenAI's API.
 *
 * @returns undefined when the server isn't an Open WebUI
 * @throws {ModelListError} when it gives no answer, or has no such model for the account
 */
export async function fetchOpenWebUiImageModels(
  service: string,
  endpoint: string,
  headers: Record<string, string>
) {
  const listed = await askOpenWebUi(service, `${endpoint}/images/models`, headers);
  if (!listed) return undefined;

  const models = listed.filter(({ image_generation }) => image_generation !== false);
  if (models.length === 0) {
    throw new ModelListError(
      `${service} offers no models for images to the account of this API key, or image generation is off there.`
    );
  }
  return models.map((model) => ({
    id: openWebUiId(model, listed),
    name: model.name || model.id,
    description: model.connection_name,
    supportsImageInput: model.image_edit,
  }));
}

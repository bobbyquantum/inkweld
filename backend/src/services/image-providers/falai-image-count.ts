/**
 * How many images the models of Fal.ai make in one request. Most have a field
 * for the number, with a limit of their own. Others make one and pass over a
 * field that they don't know, `fal-ai/flux-2-pro` among them.
 */
import { fetchFalModelWithSchema, findInputSchema } from '../fal-model-metadata.service';
import { logger } from '../logger.service';

const falLog = logger.child('Fal.ai');

const SCHEMA_TIME_LIMIT_MS = 15_000;

/**
 * What was found out about each model. Not in the provider, which is replaced
 * every few seconds.
 */
const limits = new Map<string, number>();

/** Read how many images `model` makes at once. */
async function readLimit(model: string, apiKey: string | undefined): Promise<number> {
  const signal = AbortSignal.timeout(SCHEMA_TIME_LIMIT_MS);
  const metadata = await fetchFalModelWithSchema(model, apiKey, signal);
  const properties = metadata && findInputSchema(metadata)?.properties;
  if (!properties) throw new Error(`Fal.ai does not say what ${model} takes`);
  const { num_images: field } = properties;
  return field ? (field.maximum ?? Infinity) : 1;
}

/** Split `count` images into requests that `model` can answer. */
export async function splitImageCount(
  count: number,
  model: string,
  apiKey?: string
): Promise<number[]> {
  if (count === 1) return [1];
  let limit = limits.get(model);
  if (limit === undefined) {
    try {
      limit = await readLimit(model, apiKey);
      limits.set(model, limit);
    } catch (error) {
      falLog.warn(`Can't find out how many images a model makes at once`, { model, error });
      return [count];
    }
  }
  const size = Math.min(limit, count);
  return Array.from({ length: Math.ceil(count / size) }, (_, index) =>
    Math.min(size, count - index * size)
  );
}

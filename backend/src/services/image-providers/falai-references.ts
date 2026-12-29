/**
 * Hands reference images to the models of Fal.ai.
 *
 * Every model names the fields for them itself, and many take none while a
 * variant for editing does: `fal-ai/flux-2-pro` only reads a prompt, and
 * `fal-ai/flux-2-pro/edit` takes images beside it. The input schema that
 * Fal.ai publishes of each model says which fields there are.
 *
 * https://fal.ai/docs/platform-apis/v1/models
 */
import type { ValidationError } from '@fal-ai/client';
import { firstResultSequential } from '@inkweld/async';
import { BadRequestError } from '../../errors';
import {
  blockedMessage,
  NO_REFERENCES_MESSAGE,
  referenceLimitMessage,
} from '../../types/image-generation';
import { fetchFalModelWithSchema, findInputSchema } from '../fal-model-metadata.service';

/** Fields that take several images. */
const LIST_FIELDS = ['image_urls', 'reference_image_urls', 'input_image_urls'];

/** Fields that take one. */
const SINGLE_FIELDS = ['image_url', 'reference_image_url'];

const SCHEMA_TIME_LIMIT_MS = 15_000;

/** The model that takes the images of another one, and its fields for them. */
interface ReferenceTarget {
  model: string;
  /** Takes the first image */
  single?: string;
  /** Takes the images after that, or all where there is no single field */
  list?: { field: string; required: boolean; max: number };
}

/**
 * What was found out about each model. Not in the provider, which is replaced
 * every few seconds.
 */
const targets = new Map<string, ReferenceTarget>();

/** Read which fields `model` has for images, or undefined when it has none. */
async function readTarget(
  model: string,
  apiKey: string | undefined,
  signal: AbortSignal
): Promise<ReferenceTarget | undefined> {
  const metadata = await fetchFalModelWithSchema(model, apiKey, signal);
  if (!metadata) return undefined;
  const schema = findInputSchema(metadata);
  if (!schema?.properties) throw new Error(`Fal.ai does not say what ${model} takes`);

  const { properties, required = [] } = schema;
  const present = (field: string) => field in properties;
  const needed = (field: string) => required.includes(field);
  const list = LIST_FIELDS.find(needed) ?? LIST_FIELDS.find(present);
  // Beside a list, a single field that may stay empty is for something else
  const single = SINGLE_FIELDS.find(needed) ?? (list ? undefined : SINGLE_FIELDS.find(present));
  if (!list) return single ? { model, single } : undefined;
  const max = properties[list].maxItems ?? Infinity;
  return { model, single, list: { field: list, required: needed(list), max } };
}

/** What the variants of a model that change images are called. */
function editVariants(model: string): string[] {
  const family = model.replace(/\/text-to-image$/, '');
  return [`${family}/edit`, `${family}/edit-image`];
}

/** Find the first of these models that takes images. */
function firstTarget(models: string[], apiKey?: string): Promise<ReferenceTarget | undefined> {
  const signal = AbortSignal.timeout(SCHEMA_TIME_LIMIT_MS);
  // In this order: the others only count when the ones before take no images.
  return firstResultSequential(models, (model) => readTarget(model, apiKey, signal));
}

/** Whether a model that takes no images itself has a variant that does. */
export async function hasEditVariant(model: string, apiKey?: string): Promise<boolean> {
  return (await firstTarget(editVariants(model), apiKey)) !== undefined;
}

/** Find who takes reference images for `model`: the model itself, or its variant for editing. */
async function findTarget(model: string, apiKey?: string): Promise<ReferenceTarget | undefined> {
  const target = targets.get(model) ?? (await firstTarget([model, ...editVariants(model)], apiKey));
  if (target) targets.set(model, target);
  return target;
}

/** Put the images into the fields that the target has for them. */
function placeImages({ single, list }: ReferenceTarget, images: string[]): Record<string, unknown> {
  const max = (single ? 1 : 0) + (list?.max ?? 0);
  if (images.length > max) throw new BadRequestError(referenceLimitMessage(max));

  const listed = single ? images.slice(1) : images;
  const placed: Record<string, unknown> = single ? { [single]: images[0] } : {};
  if (list && listed.length > 0) placed[list.field] = listed;
  // A model that needs both gets its only image twice
  else if (list?.required) placed[list.field] = images;
  return placed;
}

/**
 * Add reference images, as `data:` addresses, to what a model is asked. The
 * request may have to go to another model for it.
 */
export async function withReferences(
  request: { model: string; input: Record<string, unknown> },
  images: string[],
  apiKey?: string
): Promise<{ model: string; input: Record<string, unknown> }> {
  if (images.length === 0) return request;
  const target = await findTarget(request.model, apiKey);
  if (!target) throw new BadRequestError(NO_REFERENCES_MESSAGE);
  return { model: target.model, input: { ...request.input, ...placeImages(target, images) } };
}

/** Say what Fal.ai didn't accept, which its own message leaves out. */
export function explainRefusal(error: ValidationError): Error {
  const refused = error.fieldErrors.map(({ loc, msg, type }) => ({
    field: String(loc?.at(-1) ?? ''),
    msg,
    type,
  }));
  if (refused.some(({ type }) => type === 'content_policy_violation')) {
    return new Error(blockedMessage('Fal.ai'));
  }
  const lacksImage = refused.some(
    ({ field, type }) => type === 'missing' && [...LIST_FIELDS, ...SINGLE_FIELDS].includes(field)
  );
  if (lacksImage) {
    return new BadRequestError(
      'This model changes an image instead of making a new one. Add an element whose reference image is switched on, or choose another image profile.'
    );
  }
  const reasons = refused.map(({ field, msg }) => (field ? `${field}: ${msg}` : msg));
  return new Error(reasons.join('; ') || error.message);
}

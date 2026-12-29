/**
 * ComfyUI workflows in API format: a map of node id to node. An administrator
 * can paste their own into an image profile, with placeholders where Inkweld
 * fills in the request.
 */

export interface ComfyNode {
  class_type: string;
  inputs?: Record<string, unknown>;
  [key: string]: unknown;
}

export type ComfyWorkflow = Record<string, ComfyNode>;

/** What a workflow may ask for, written as `%name%` in any text input. */
export interface WorkflowValues {
  prompt: string;
  negative_prompt: string;
  width: number;
  height: number;
  seed: number;
  model: string;
  /** Name of the uploaded reference image, when the request has one */
  reference_image?: string;
}

const PLACEHOLDER = /%(prompt|negative_prompt|width|height|seed|model|reference_image)%/g;

/** The settings a profile without a workflow of its own can change. */
interface SamplerOptions {
  steps?: unknown;
  cfg?: unknown;
  sampler_name?: unknown;
  scheduler?: unknown;
}

const numberOr = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const textOr = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value ? value : fallback;

/** Text to image with a checkpoint (SD 1.5, SDXL and models built on them). */
function checkpointWorkflow(options: SamplerOptions): ComfyWorkflow {
  return {
    checkpoint: { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: '%model%' } },
    positive: {
      class_type: 'CLIPTextEncode',
      inputs: { text: '%prompt%', clip: ['checkpoint', 1] },
    },
    negative: {
      class_type: 'CLIPTextEncode',
      inputs: { text: '%negative_prompt%', clip: ['checkpoint', 1] },
    },
    latent: {
      class_type: 'EmptyLatentImage',
      inputs: { width: '%width%', height: '%height%', batch_size: 1 },
    },
    sampler: {
      class_type: 'KSampler',
      inputs: {
        model: ['checkpoint', 0],
        positive: ['positive', 0],
        negative: ['negative', 0],
        latent_image: ['latent', 0],
        seed: '%seed%',
        steps: numberOr(options.steps, 30),
        cfg: numberOr(options.cfg, 7),
        sampler_name: textOr(options.sampler_name, 'dpmpp_2m'),
        scheduler: textOr(options.scheduler, 'karras'),
        denoise: 1,
      },
    },
    decode: {
      class_type: 'VAEDecode',
      inputs: { samples: ['sampler', 0], vae: ['checkpoint', 2] },
    },
    save: {
      class_type: 'SaveImage',
      inputs: { images: ['decode', 0], filename_prefix: 'Inkweld' },
    },
  };
}

function isWorkflow(value: unknown): value is ComfyWorkflow {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const nodes = Object.values(value);
  return (
    nodes.length > 0 &&
    nodes.every((node) => typeof (node as ComfyNode | null)?.class_type === 'string')
  );
}

/** The workflow a profile's model config describes, or why it can't be used. */
export function resolveWorkflow(options: Record<string, unknown> = {}): ComfyWorkflow {
  const own = options['workflow'];
  if (own === undefined || own === null) return checkpointWorkflow(options);
  if (!isWorkflow(own)) {
    throw new Error(
      "The profile's workflow is not in ComfyUI's API format. Export it with File > Export (API)."
    );
  }
  if (!workflowUses(own, 'prompt')) {
    throw new Error(
      "The profile's workflow has no %prompt% placeholder, so it can't use a prompt."
    );
  }
  return own;
}

/** Whether a workflow has the placeholder for `name` anywhere in its inputs. */
export function workflowUses(workflow: ComfyWorkflow, name: keyof WorkflowValues): boolean {
  return JSON.stringify(Object.values(workflow).map((node) => node.inputs)).includes(`%${name}%`);
}

/**
 * The workflow with every placeholder in its inputs filled in. An input that
 * is only a placeholder gets the value itself, so numbers stay numbers. The
 * replaced text isn't searched again: a prompt may contain "%seed%".
 */
export function fillWorkflow(workflow: ComfyWorkflow, values: WorkflowValues): ComfyWorkflow {
  const fill = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const [whole] = value.match(PLACEHOLDER) ?? [];
      if (whole === value) return values[value.slice(1, -1) as keyof WorkflowValues] ?? '';
      return value.replace(PLACEHOLDER, (_, name: keyof WorkflowValues) =>
        String(values[name] ?? '')
      );
    }
    if (Array.isArray(value)) return value.map(fill);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fill(item)]));
    }
    return value;
  };
  return Object.fromEntries(
    Object.entries(workflow).map(([id, node]) => [
      id,
      { ...node, inputs: fill(node.inputs ?? {}) as Record<string, unknown> },
    ])
  );
}

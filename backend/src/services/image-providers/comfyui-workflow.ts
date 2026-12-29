/**
 * ComfyUI workflows in API format: a map of node id to node. An administrator
 * uploads one to an image profile and says which inputs Inkweld fills in.
 */

export interface ComfyNode {
  class_type: string;
  inputs?: Record<string, unknown>;
  [key: string]: unknown;
}

export type ComfyWorkflow = Record<string, ComfyNode>;

/**
 * What a workflow may ask for, written as `%name%` in place of an input's value.
 * The prompts and the model can also stand inside a longer text.
 */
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

const PLACEHOLDER = /^%(prompt|negative_prompt|width|height|seed|model|reference_image)%$/;

/**
 * Placeholders inside a longer text. Only these: ComfyUI has its own `%width%`
 * and `%height%` for file names, as in "castle_%width%x%height%".
 */
const PLACEHOLDER_IN_TEXT = /%(prompt|negative_prompt|model)%/g;

const ROLES = new Set<string>([
  'prompt',
  'negative_prompt',
  'width',
  'height',
  'seed',
  'model',
  'reference_image',
] satisfies (keyof WorkflowValues)[]);

function isNode(value: unknown): value is ComfyNode {
  const { class_type, inputs = {} } = (value ?? {}) as Partial<ComfyNode>;
  return (
    typeof class_type === 'string' &&
    typeof inputs === 'object' &&
    inputs !== null &&
    !Array.isArray(inputs)
  );
}

/** Whether a value has the shape of ComfyUI's API format. */
export function isWorkflow(value: unknown): value is ComfyWorkflow {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const nodes = Object.values(value);
  return nodes.length > 0 && nodes.every((node) => isNode(node));
}

/**
 * The workflow a profile's model config describes, with a placeholder in every
 * input that Inkweld fills in, or why it can't be used. `nodes` says which
 * inputs those are, as `{"prompt": [["6", "text"]]}`: node id and input name. An
 * input that already has the placeholder keeps the text around it, and one for
 * a value in `unset` keeps what the workflow has there.
 */
export function resolveWorkflow(
  options: Record<string, unknown> | null = {},
  unset: (keyof WorkflowValues)[] = []
): ComfyWorkflow {
  const own = options?.['workflow'];
  if (own === undefined || own === null) {
    throw new Error('The profile has no workflow. Upload one in the image profile.');
  }
  if (!isWorkflow(own)) {
    throw new Error(
      "The profile's workflow is not in ComfyUI's API format. Export it with File > Export (API)."
    );
  }
  const workflow = connectInputs(own, options?.['nodes'] ?? {}, unset);
  if (!workflowUses(workflow, 'prompt')) {
    throw new Error(
      "The prompt isn't connected to the profile's workflow, so every picture would show the same."
    );
  }
  return workflow;
}

function connectInputs(workflow: ComfyWorkflow, nodes: unknown, unset: string[]): ComfyWorkflow {
  const connected = structuredClone(workflow);
  const taken = new Set<string>();
  const cleared = unconnected(nodes).find((role) => workflowUses(workflow, role));
  if (cleared) {
    throw new Error(
      `"${cleared}" is connected to nothing, but the workflow has %${cleared}% in it. Connect it, or upload the workflow without that.`
    );
  }
  for (const [role, target] of readMapping(nodes)) {
    const { id, input, inputs } = findInput(connected, role, target);
    const key = JSON.stringify([id, input]);
    if (taken.has(key)) {
      throw new Error(`The input "${input}" of node ${id} is connected more than once.`);
    }
    taken.add(key);
    if (!unset.includes(role) && !asksFor(inputs[input], role)) inputs[input] = `%${role}%`;
  }
  return connected;
}

/** Every connection of a mapping, as the value's name and where it goes. */
function readMapping(nodes: unknown): [role: string, target: unknown][] {
  if (typeof nodes !== 'object' || nodes === null || Array.isArray(nodes)) {
    throw new Error("The profile's node mapping is not an object.");
  }
  return Object.entries(nodes).flatMap(([role, targets]) => {
    if (!ROLES.has(role) || !Array.isArray(targets)) {
      throw new Error(`The profile's node mapping has an unknown entry "${role}".`);
    }
    return (targets as unknown[]).map((target): [string, unknown] => [role, target]);
  });
}

/** The values that a mapping leaves out on purpose, with an empty list. */
function unconnected(nodes: unknown): (keyof WorkflowValues)[] {
  return Object.entries(nodes ?? {})
    .filter(([, targets]) => Array.isArray(targets) && targets.length === 0)
    .map(([role]) => role as keyof WorkflowValues);
}

function findInput(
  workflow: ComfyWorkflow,
  role: string,
  target: unknown
): { id: string; input: string; inputs: Record<string, unknown> } {
  const [id, input] = Array.isArray(target) ? (target as unknown[]).map(String) : [];
  const inputs = Object.hasOwn(workflow, id) ? workflow[id].inputs : undefined;
  // Setting an input the node doesn't have would change nothing, unnoticed
  if (!inputs || !Object.hasOwn(inputs, input)) {
    throw new Error(
      `"${role}" is connected to the input "${input}" of node ${id}, which the workflow doesn't have.`
    );
  }
  return { id, input, inputs };
}

/** Whether a value has the placeholder for `name`. */
function asksFor(value: unknown, name: string): boolean {
  if (typeof value === 'string') {
    return (
      value === `%${name}%` ||
      [...value.matchAll(PLACEHOLDER_IN_TEXT)].some(([, found]) => found === name)
    );
  }
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).some((item) => asksFor(item, name))
  );
}

/** Whether a workflow has the placeholder for `name` anywhere in its inputs. */
export function workflowUses(workflow: ComfyWorkflow, name: keyof WorkflowValues): boolean {
  return Object.values(workflow).some((node) => asksFor(node.inputs, name));
}

/**
 * The workflow with every placeholder in its inputs filled in. An input that
 * is only a placeholder gets the value itself, so numbers stay numbers. The
 * replaced text isn't searched again: a prompt may contain "%seed%".
 */
export function fillWorkflow(workflow: ComfyWorkflow, values: WorkflowValues): ComfyWorkflow {
  const fill = (value: unknown): unknown => {
    if (typeof value === 'string') {
      const whole = PLACEHOLDER.exec(value);
      if (whole) return values[whole[1] as keyof WorkflowValues] ?? '';
      return value.replace(
        PLACEHOLDER_IN_TEXT,
        (_, name: 'prompt' | 'negative_prompt' | 'model') => values[name]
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

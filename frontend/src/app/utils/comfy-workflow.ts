/**
 * ComfyUI workflows in API format, as ComfyUI writes them with File > Export
 * (API): reading an uploaded file, and working out which of its inputs take
 * the prompt, the size and the rest. The backend fills them in
 * (`comfyui-workflow.ts` there).
 */

export interface ComfyNode {
  class_type: string;
  inputs?: Record<string, unknown>;
  _meta?: { title?: string };
}

export type ComfyWorkflow = Record<string, ComfyNode>;

/** One input of a node: node id and input name. */
export type InputRef = [node: string, input: string];

/** What Inkweld can fill in. */
export const COMFY_ROLES = [
  'prompt',
  'negative_prompt',
  'width',
  'height',
  'seed',
  'reference_image',
] as const;
export type ComfyRole = (typeof COMFY_ROLES)[number];

/** The inputs each value goes to. */
export type NodeMapping = Partial<Record<ComfyRole, InputRef[]>>;

export type WorkflowProblem = 'invalid' | 'notApi';

/** A placeholder for the model, in workflows saved before the file lists. */
const MODEL_PLACEHOLDER = '%model%';

/** Inputs of a text encoder that hold the text, or part of it. */
const TEXT_INPUTS = ['prompt', 'text', 'text_g', 'text_l', 'clip_l', 't5xxl'];

/** Where a node that passes a value on takes it from, best first. */
const PASSED_ON = {
  string: [...TEXT_INPUTS, 'value', 'string', 'source', 'on_false', 'on_true'],
  number: ['value', 'int', 'number', 'on_false', 'on_true'],
};

/** Nodes whose width and height are not those of the new picture. */
const OTHER_SIZES = /scale|resize|crop|pad|mask|tile/i;

const MAIN_MODEL_INPUTS = new Set(['unet_name', 'ckpt_name']);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isComfyWorkflow(value: unknown): value is ComfyWorkflow {
  if (!isObject(value)) return false;
  const nodes = Object.values(value) as (Partial<ComfyNode> | null)[];
  return (
    nodes.length > 0 &&
    nodes.every(
      node =>
        typeof node?.class_type === 'string' &&
        (node.inputs === undefined || isObject(node.inputs))
    )
  );
}

/** The workflow in a file, or what is wrong with it. */
export function parseWorkflow(text: string): ComfyWorkflow | WorkflowProblem {
  try {
    const parsed: unknown = JSON.parse(text);
    return isComfyWorkflow(parsed) ? parsed : 'notApi';
  } catch {
    return 'invalid';
  }
}

export function sameInput(a: InputRef, b: InputRef): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

/** The value of an input in the workflow itself. */
export function inputValue(workflow: ComfyWorkflow, ref: InputRef): unknown {
  return workflow[ref[0]]?.inputs?.[ref[1]];
}

/** The workflow with another value in one input. */
export function withInputValue(
  workflow: ComfyWorkflow,
  [node, input]: InputRef,
  value: unknown
): ComfyWorkflow {
  const old = workflow[node];
  return {
    ...workflow,
    [node]: { ...old, inputs: { ...old.inputs, [input]: value } },
  };
}

function allInputs(workflow: ComfyWorkflow): InputRef[] {
  return Object.entries(workflow).flatMap(([id, node]) =>
    Object.keys(node.inputs ?? {}).map((input): InputRef => [id, input])
  );
}

/** Whether an input names a model file (`unet_name`, `clip_name2`…). */
function isFileInput([, input]: InputRef): boolean {
  return /_name\d*$/.test(input) && input !== 'sampler_name';
}

/** The inputs that name a model file. */
export function modelFileInputs(workflow: ComfyWorkflow): InputRef[] {
  return allInputs(workflow).filter(
    ref => isFileInput(ref) && typeof inputValue(workflow, ref) === 'string'
  );
}

/** The file of the diffusion model or checkpoint, when it is clear which. */
export function mainModel(workflow: ComfyWorkflow): string | undefined {
  const files = modelFileInputs(workflow)
    .filter(([, input]) => MAIN_MODEL_INPUTS.has(input))
    .map(ref => inputValue(workflow, ref) as string);
  return files.length === 1 ? files[0] : undefined;
}

/** The workflow with `model` in place of the placeholder older profiles use. */
export function withModel(
  workflow: ComfyWorkflow,
  model: string
): ComfyWorkflow {
  return allInputs(workflow).reduce((result, ref) => {
    const value = inputValue(workflow, ref);
    return typeof value === 'string' && value.includes(MODEL_PLACEHOLDER)
      ? withInputValue(result, ref, value.split(MODEL_PLACEHOLDER).join(model))
      : result;
  }, workflow);
}

/**
 * Whether a value has the placeholder for a role. Only the prompts can stand
 * inside a longer text: ComfyUI has its own `%width%` for file names.
 */
function isMarked(value: unknown, role: ComfyRole): boolean {
  if (typeof value !== 'string') return false;
  return role === 'prompt' || role === 'negative_prompt'
    ? value.includes(`%${role}%`)
    : value === `%${role}%`;
}

function markedInputs(workflow: ComfyWorkflow, role: ComfyRole): InputRef[] {
  return allInputs(workflow).filter(ref =>
    isMarked(inputValue(workflow, ref), role)
  );
}

/**
 * The mapping a workflow has in its placeholders, for profiles saved without
 * one. Nothing is guessed: they already work the way they are.
 */
export function placeholderMapping(workflow: ComfyWorkflow): NodeMapping {
  return Object.fromEntries(
    COMFY_ROLES.map(
      role => [role, markedInputs(workflow, role)] as const
    ).filter(([, refs]) => refs.length > 0)
  );
}

/** The inputs an administrator can pick for a role, the likely ones first. */
export function inputChoices(
  workflow: ComfyWorkflow,
  role: ComfyRole
): InputRef[] {
  const likely: Record<ComfyRole, string[]> = {
    prompt: PASSED_ON.string,
    negative_prompt: ['negative_prompt', ...PASSED_ON.string],
    width: ['width', ...PASSED_ON.number],
    height: ['height', ...PASSED_ON.number],
    seed: ['seed', 'noise_seed', ...PASSED_ON.number],
    reference_image: ['image'],
  };
  const isText =
    role === 'prompt' ||
    role === 'negative_prompt' ||
    role === 'reference_image';
  const rank = ([, input]: InputRef) => {
    const index = likely[role].indexOf(input);
    return index < 0 ? likely[role].length : index;
  };
  return allInputs(workflow)
    .filter(ref => {
      const value = inputValue(workflow, ref);
      // A connected input can be overridden, but only one that fits
      if (isLink(value)) {
        return role !== 'reference_image' && likely[role].includes(ref[1]);
      }
      if (typeof value === 'string') {
        return (isText && !isFileInput(ref)) || isMarked(value, role);
      }
      return typeof value === 'number' && !isText;
    })
    .sort((a, b) => rank(a) - rank(b));
}

/**
 * Work out which inputs take what. Follows the workflow back from the picture
 * it saves, so nodes that are switched off don't count. What it can't tell is
 * left out, for the administrator to connect.
 */
export function detectMapping(workflow: ComfyWorkflow): NodeMapping {
  const active = activeNodes(workflow);
  const { prompt, negative } = findTexts(workflow, active);
  const found: Record<ComfyRole, InputRef[]> = {
    prompt,
    negative_prompt: negative,
    ...findSize(workflow, active),
    seed: activeInputs(workflow, active, ['seed', 'noise_seed']).map(
      ref => traceValue(workflow, ref, 'number') ?? ref
    ),
    reference_image: findReference(workflow, active),
  };

  const mapping: NodeMapping = {};
  const taken: InputRef[] = [];
  for (const role of COMFY_ROLES) {
    const marked = markedInputs(workflow, role);
    const refs = unique(marked.length ? marked : found[role]).filter(
      ref => !taken.some(other => sameInput(ref, other))
    );
    if (refs.length) mapping[role] = refs;
    taken.push(...refs);
  }
  return mapping;
}

/**
 * The connected inputs that change nothing in the picture: their node is not
 * behind the image that is saved, or is behind the unused side of a switch.
 */
export function unusedInputs(
  workflow: ComfyWorkflow,
  refs: InputRef[]
): InputRef[] {
  const active = activeNodes(workflow);
  return refs.filter(
    ([id, input]) =>
      !active.has(id) || !Object.hasOwn(readInputs(workflow[id]), input)
  );
}

function isLink(value: unknown): value is [string, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'string' &&
    typeof value[1] === 'number'
  );
}

function unique(refs: InputRef[]): InputRef[] {
  return refs.filter(
    (ref, index) => refs.findIndex(other => sameInput(ref, other)) === index
  );
}

/** The inputs a node reads: a switch only reads the side it is set to. */
function readInputs(node: ComfyNode | undefined): Record<string, unknown> {
  const inputs = node?.inputs ?? {};
  if (typeof inputs['switch'] !== 'boolean') return inputs;
  const unread = inputs['switch'] ? 'on_false' : 'on_true';
  return Object.fromEntries(
    Object.entries(inputs).filter(([name]) => name !== unread)
  );
}

/** The nodes that take part in the picture that is saved. */
function activeNodes(workflow: ComfyWorkflow): Set<string> {
  const ids = Object.keys(workflow);
  const outputs = ids.filter(id =>
    /SaveImage|PreviewImage/i.test(workflow[id].class_type)
  );
  const active = new Set<string>();
  const waiting = outputs.length ? outputs : ids;
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    if (active.has(id) || !workflow[id]) continue;
    active.add(id);
    for (const value of Object.values(readInputs(workflow[id]))) {
      if (isLink(value)) waiting.push(value[0]);
    }
  }
  return active;
}

function activeInputs(
  workflow: ComfyWorkflow,
  active: Set<string>,
  names: string[]
): InputRef[] {
  return allInputs(workflow).filter(
    ([id, input]) => active.has(id) && names.includes(input)
  );
}

/** The input where a value is written down, behind the nodes that pass it on. */
function traceValue(
  workflow: ComfyWorkflow,
  ref: InputRef,
  type: 'string' | 'number',
  seen = new Set<string>()
): InputRef | undefined {
  const value = inputValue(workflow, ref);
  if (!isLink(value)) return typeof value === type ? ref : undefined;
  const [id] = value;
  if (seen.has(id)) return undefined;
  seen.add(id);
  const inputs = readInputs(workflow[id]);
  for (const input of PASSED_ON[type]) {
    if (!(input in inputs)) continue;
    const source = traceValue(workflow, [id, input], type, seen);
    if (source) return source;
  }
  return undefined;
}

type Side = 'positive' | 'negative';

function findTexts(
  workflow: ComfyWorkflow,
  active: Set<string>
): { prompt: InputRef[]; negative: InputRef[] } {
  const both = activeInputs(workflow, active, ['positive']);
  const guides = both.length
    ? both
    : activeInputs(workflow, active, ['conditioning']);
  const prompt = unique(
    guides.flatMap(ref => encodedText(workflow, ref, 'positive'))
  );
  const negative = unique(
    activeInputs(workflow, active, ['negative'])
      // At a guidance of 1 the model never looks at the negative prompt
      .filter(([id]) => workflow[id].inputs?.['cfg'] !== 1)
      .flatMap(ref => encodedText(workflow, ref, 'negative'))
  ).filter(ref => !prompt.some(other => sameInput(ref, other)));
  return { prompt, negative };
}

/** The texts behind a conditioning input, through the nodes that change it. */
function encodedText(
  workflow: ComfyWorkflow,
  ref: InputRef,
  side: Side,
  seen = new Set<string>()
): InputRef[] {
  const value = inputValue(workflow, ref);
  if (!isLink(value) || seen.has(value[0])) return [];
  const [id] = value;
  seen.add(id);
  const node = workflow[id];
  if (!node || node.class_type === 'ConditioningZeroOut') return [];
  const inputs = readInputs(node);
  // Some encoders take both texts
  const names =
    side === 'negative' && 'negative_prompt' in inputs
      ? ['negative_prompt']
      : TEXT_INPUTS.filter(input => input in inputs);
  if (names.length) {
    return names.map(
      (input): InputRef =>
        traceValue(workflow, [id, input], 'string') ?? [id, input]
    );
  }
  return Object.keys(inputs)
    .filter(input =>
      side in inputs
        ? input === side
        : /^(conditioning|on_true|on_false)/.test(input)
    )
    .flatMap(input => encodedText(workflow, [id, input], side, seen));
}

function findSize(
  workflow: ComfyWorkflow,
  active: Set<string>
): { width: InputRef[]; height: InputRef[] } {
  const nodes = [...active].filter(id => {
    const { class_type, inputs } = workflow[id];
    return (
      inputs &&
      'width' in inputs &&
      'height' in inputs &&
      !OTHER_SIZES.test(class_type)
    );
  });
  const width: InputRef[] = [];
  const height: InputRef[] = [];
  for (const id of nodes) {
    const own: InputRef[] = [
      [id, 'width'],
      [id, 'height'],
    ];
    const [w, h] = own.map(ref => traceValue(workflow, ref, 'number') ?? ref);
    // One number for both sides would keep every picture square
    const shared = sameInput(w, h);
    width.push(shared ? own[0] : w);
    height.push(shared ? own[1] : h);
  }
  return { width, height };
}

function findReference(
  workflow: ComfyWorkflow,
  active: Set<string>
): InputRef[] {
  const images = activeInputs(workflow, active, ['image']).filter(
    ([id]) => workflow[id].class_type === 'LoadImage'
  );
  return images.length === 1 ? images : [];
}

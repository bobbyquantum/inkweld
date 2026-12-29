import {
  IMAGE_EDIT_WORKFLOW,
  TEXT_TO_IMAGE_WORKFLOW,
} from '../../testing/comfy-workflows';
import {
  type ComfyWorkflow,
  detectMapping,
  inputChoices,
  mainModel,
  modelFileInputs,
  parseWorkflow,
  placeholderMapping,
  unusedInputs,
  withInputValue,
  withModel,
} from './comfy-workflow';

/** The workflow ComfyUI opens with, for a single checkpoint. */
const CLASSIC: ComfyWorkflow = {
  '3': {
    class_type: 'KSampler',
    inputs: {
      seed: 5,
      cfg: 8,
      model: ['4', 0],
      positive: ['6', 0],
      negative: ['7', 0],
      latent_image: ['5', 0],
    },
  },
  '4': {
    class_type: 'CheckpointLoaderSimple',
    inputs: { ckpt_name: 'sdxl.safetensors' },
  },
  '5': { class_type: 'EmptyLatentImage', inputs: { width: 512, height: 512 } },
  '6': { class_type: 'CLIPTextEncode', inputs: { text: 'a', clip: ['4', 1] } },
  '7': { class_type: 'CLIPTextEncode', inputs: { text: 'b', clip: ['4', 1] } },
  '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0] } },
  '9': { class_type: 'SaveImage', inputs: { images: ['8', 0] } },
};

describe('parseWorkflow', () => {
  it('reads the API format', () => {
    expect(parseWorkflow(JSON.stringify(CLASSIC))).toEqual(CLASSIC);
  });

  it.each([
    ['not json', 'invalid'],
    ['{"nodes": [], "links": []}', 'notApi'],
    ['{}', 'notApi'],
    ['[]', 'notApi'],
    ['null', 'notApi'],
    ['{"1": {"class_type": "X", "inputs": "bad"}}', 'notApi'],
  ])('says what is wrong with %s', (text, problem) => {
    expect(parseWorkflow(text)).toBe(problem);
  });
});

describe('detectMapping', () => {
  it('connects the classic workflow', () => {
    expect(detectMapping(CLASSIC)).toEqual({
      prompt: [['6', 'text']],
      negative_prompt: [['7', 'text']],
      width: [['5', 'width']],
      height: [['5', 'height']],
      seed: [['3', 'seed']],
    });
  });

  it('finds the prompt behind the switch of a real template', () => {
    // Guidance is 1, so its negative prompt would do nothing
    expect(detectMapping(TEXT_TO_IMAGE_WORKFLOW)).toEqual({
      prompt: [['459:474', 'on_false']],
      width: [['459:456', 'width']],
      height: [['459:456', 'height']],
      seed: [['459:488', 'noise_seed']],
    });
  });

  it('goes through the prompt enhancer once that is on', () => {
    const on = withInputValue(
      TEXT_TO_IMAGE_WORKFLOW,
      ['459:474', 'switch'],
      true
    );
    expect(detectMapping(on).prompt).toEqual([['459:471', 'prompt']]);
  });

  it('finds the reference image, and no size where the picture sets it', () => {
    expect(detectMapping(IMAGE_EDIT_WORKFLOW)).toEqual({
      prompt: [['459:484', 'on_false']],
      seed: [['459:504', 'noise_seed']],
      reference_image: [['470', 'image']],
    });
  });

  it('uses the negative prompt of an encoder that takes both', () => {
    const guided = withInputValue(
      TEXT_TO_IMAGE_WORKFLOW,
      ['459:489', 'cfg'],
      4
    );
    expect(detectMapping(guided).negative_prompt).toEqual([
      ['459:452', 'negative_prompt'],
    ]);
  });

  it('follows guidance and leaves out a zeroed negative (Flux)', () => {
    const flux: ComfyWorkflow = {
      ...CLASSIC,
      '3': {
        class_type: 'KSampler',
        inputs: {
          ...CLASSIC['3'].inputs,
          positive: ['10', 0],
          negative: ['11', 0],
        },
      },
      '6': {
        class_type: 'CLIPTextEncodeFlux',
        inputs: { clip_l: 'a', t5xxl: ['12', 0] },
      },
      '10': {
        class_type: 'FluxGuidance',
        inputs: { guidance: 3.5, conditioning: ['6', 0] },
      },
      '11': {
        class_type: 'ConditioningZeroOut',
        inputs: { conditioning: ['6', 0] },
      },
      '12': { class_type: 'PrimitiveString', inputs: { value: 'a' } },
    };
    const mapping = detectMapping(flux);
    expect(mapping.prompt).toEqual([
      ['6', 'clip_l'],
      ['12', 'value'],
    ]);
    expect(mapping.negative_prompt).toBeUndefined();
  });

  it('keeps width and height apart when one number feeds both', () => {
    const square: ComfyWorkflow = {
      ...CLASSIC,
      '5': {
        class_type: 'EmptyLatentImage',
        inputs: { width: ['20', 0], height: ['20', 0] },
      },
      '20': { class_type: 'PrimitiveInt', inputs: { value: 1024 } },
    };
    const mapping = detectMapping(square);
    expect(mapping.width).toEqual([['5', 'width']]);
    expect(mapping.height).toEqual([['5', 'height']]);
  });

  it('believes placeholders before anything else', () => {
    const marked = withInputValue(CLASSIC, ['7', 'text'], 'ink, %prompt%');
    const mapping = detectMapping(marked);
    expect(mapping.prompt).toEqual([['7', 'text']]);
    expect(mapping.negative_prompt).toBeUndefined();
  });

  it("is not misled by ComfyUI's placeholders for file names", () => {
    const named = withInputValue(
      CLASSIC,
      ['9', 'filename_prefix'],
      'castle_%width%x%height%'
    );
    expect(detectMapping(named)).toEqual(detectMapping(CLASSIC));
  });

  it('survives links in a circle and to nodes that are missing', () => {
    const odd: ComfyWorkflow = {
      '1': { class_type: 'KSampler', inputs: { positive: ['2', 0] } },
      '2': {
        class_type: 'ConditioningCombine',
        inputs: { conditioning_1: ['2', 0], conditioning_2: ['99', 0] },
      },
      '3': { class_type: 'SaveImage', inputs: { images: ['1', 0] } },
      '4': { class_type: 'Note' },
    };
    expect(detectMapping(odd)).toEqual({});
  });
});

describe('placeholderMapping', () => {
  it('has only what is marked, and guesses nothing', () => {
    expect(placeholderMapping(CLASSIC)).toEqual({});
    const marked = withInputValue(CLASSIC, ['6', 'text'], 'ink, %prompt%');
    expect(placeholderMapping(marked)).toEqual({ prompt: [['6', 'text']] });
  });
});

describe('unusedInputs', () => {
  it('names the inputs that change nothing in the picture', () => {
    // The enhancer and its side of the switch are off in this template
    expect(
      unusedInputs(TEXT_TO_IMAGE_WORKFLOW, [
        ['459:471', 'prompt'],
        ['459:474', 'on_true'],
        ['459:474', 'on_false'],
      ])
    ).toEqual([
      ['459:471', 'prompt'],
      ['459:474', 'on_true'],
    ]);
  });

  it.each([
    ['uploaded', CLASSIC],
    ['template', TEXT_TO_IMAGE_WORKFLOW],
    ['edit', IMAGE_EDIT_WORKFLOW],
  ])('finds none in what was connected by itself (%s)', (_, workflow) => {
    const refs = Object.values(detectMapping(workflow)).flat();
    expect(refs.length).toBeGreaterThan(0);
    expect(unusedInputs(workflow, refs)).toEqual([]);
  });
});

describe('inputChoices', () => {
  it('offers inputs that fit, the likely ones first', () => {
    expect(inputChoices(CLASSIC, 'prompt')).toEqual([
      ['6', 'text'],
      ['7', 'text'],
    ]);
    expect(inputChoices(CLASSIC, 'height')[0]).toEqual(['5', 'height']);
    expect(inputChoices(CLASSIC, 'seed')[0]).toEqual(['3', 'seed']);
    expect(inputChoices(TEXT_TO_IMAGE_WORKFLOW, 'width')[0]).toEqual([
      '459:456',
      'width',
    ]);
    expect(inputChoices(IMAGE_EDIT_WORKFLOW, 'reference_image')[0]).toEqual([
      '470',
      'image',
    ]);
  });
});

describe('model files', () => {
  it('lists every file, but not the sampler', () => {
    expect(modelFileInputs(TEXT_TO_IMAGE_WORKFLOW)).toEqual([
      ['459:451', 'unet_name'],
      ['459:453', 'clip_name'],
      ['459:454', 'vae_name'],
      ['459:473', 'clip_name'],
    ]);
  });

  it('lists the numbered encoders of a double loader', () => {
    const flux: ComfyWorkflow = {
      '1': {
        class_type: 'DualCLIPLoader',
        inputs: { clip_name1: 'clip_l', clip_name2: 't5xxl', type: 'flux' },
      },
    };
    expect(modelFileInputs(flux)).toEqual([
      ['1', 'clip_name1'],
      ['1', 'clip_name2'],
    ]);
    expect(inputChoices(flux, 'prompt')).toEqual([['1', 'type']]);
  });

  it('names the main model when there is one', () => {
    expect(mainModel(CLASSIC)).toBe('sdxl.safetensors');
    expect(mainModel({ '6': CLASSIC['6'] })).toBeUndefined();
  });

  it('puts the model of an older profile into its workflow', () => {
    const old = withInputValue(CLASSIC, ['4', 'ckpt_name'], '%model%');
    expect(withModel(old, 'sdxl.safetensors')).toEqual(CLASSIC);
  });
});

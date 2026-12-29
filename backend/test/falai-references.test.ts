import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { fal, ValidationError } from '@fal-ai/client';
import { BadRequestError } from '../src/errors';
import { FalAiImageProvider } from '../src/services/image-providers/falai-provider';
import { withReferences } from '../src/services/image-providers/falai-references';
import type { ReferenceImage } from '../src/types/image-generation';
import { TEST_API_KEYS } from './test-credentials';

interface Field {
  required?: boolean;
  maxItems?: number;
}

/** What Fal.ai publishes about a model with these input fields. */
const describeModel = (id: string, fields: Record<string, Field>) => ({
  endpoint_id: id,
  metadata: { display_name: id, category: 'text-to-image', description: '', status: 'active' },
  openapi: {
    components: {
      schemas: {
        Input: {
          properties: {
            prompt: { type: 'string' },
            ...Object.fromEntries(
              Object.entries(fields).map(([field, { maxItems }]) => [field, { maxItems }])
            ),
          },
          required: [
            'prompt',
            ...Object.keys(fields).filter((field) => fields[field].required === true),
          ],
        },
      },
    },
  },
});

/** The models that Fal.ai has, by their names. */
let catalogue: Record<string, object>;
/** The models it was asked about, in order. */
let asked: string[];
let fetchSpy: ReturnType<typeof spyOn>;

beforeEach(() => {
  catalogue = {};
  asked = [];
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(((address: string) => {
    const id = new URL(address).searchParams.get('endpoint_id') ?? '';
    asked.push(id);
    const models = catalogue[id] ? [catalogue[id]] : [];
    return Promise.resolve(Response.json({ models, has_more: false, next_cursor: null }));
  }) as never);
});

afterEach(() => {
  fetchSpy.mockRestore();
});

describe('withReferences', () => {
  let count = 0;
  /** What is known about a model stays, so every test takes a new one. */
  const newModel = () => `fal-ai/test-model-${++count}`;
  const input = { prompt: 'a lighthouse' };

  it('leaves a request without images as it is, and asks nobody', async () => {
    const request = { model: newModel(), input };
    expect(await withReferences(request, [])).toBe(request);
    expect(asked).toEqual([]);
  });

  it.each<[string, Record<string, Field>, string[], Record<string, unknown>]>([
    ['a list', { image_urls: {} }, ['a', 'b'], { image_urls: ['a', 'b'] }],
    ['a list with another name', { input_image_urls: {} }, ['a'], { input_image_urls: ['a'] }],
    ['a field for one', { image_url: {} }, ['a'], { image_url: 'a' }],
    [
      'the list, and not the optional field beside it',
      { image_url: {}, image_urls: {} },
      ['a'],
      { image_urls: ['a'] },
    ],
    [
      'the list that must be there',
      { image_urls: {}, reference_image_urls: { required: true } },
      ['a'],
      { reference_image_urls: ['a'] },
    ],
    [
      'the field that must be there, and the others in the list',
      { image_url: { required: true }, reference_image_urls: {} },
      ['a', 'b', 'c'],
      { image_url: 'a', reference_image_urls: ['b', 'c'] },
    ],
    [
      'the field that must be there, when there is one image',
      { image_url: { required: true }, reference_image_urls: {} },
      ['a'],
      { image_url: 'a' },
    ],
    [
      'both, when both must be there',
      { image_url: { required: true }, reference_image_urls: { required: true } },
      ['a'],
      { image_url: 'a', reference_image_urls: ['a'] },
    ],
  ])('fills %s', async (_, fields, images, placed) => {
    const model = newModel();
    catalogue[model] = describeModel(model, fields);

    expect(await withReferences({ model, input }, images)).toEqual({
      model,
      input: { ...input, ...placed },
    });
  });

  it.each([
    ['/text-to-image', '/edit'],
    ['', '/edit'],
    ['', '/edit-image'],
  ])('goes from a model with "%s" to its variant "%s"', async (ending, variant) => {
    const family = newModel();
    const model = `${family}${ending}`;
    catalogue[model] = describeModel(model, {});
    catalogue[`${family}${variant}`] = describeModel(`${family}${variant}`, { image_urls: {} });

    expect(await withReferences({ model, input }, ['a'])).toEqual({
      model: `${family}${variant}`,
      input: { ...input, image_urls: ['a'] },
    });
  });

  it('asks about a model only once', async () => {
    const model = newModel();
    catalogue[model] = describeModel(model, { image_urls: {} });

    await withReferences({ model, input }, ['a']);
    await withReferences({ model, input }, ['b']);
    expect(asked).toEqual([model]);
  });

  it('refuses for a model that takes none, before it costs anything', async () => {
    const model = newModel();
    catalogue[model] = describeModel(model, {});

    const failure = withReferences({ model, input }, ['a']);
    await expect(failure).rejects.toThrow(BadRequestError);
    await expect(failure).rejects.toThrow("This model can't use reference images");
    expect(asked).toEqual([model, `${model}/edit`, `${model}/edit-image`]);
  });

  it.each<[string, Record<string, Field>, string[], string]>([
    ['one', { image_url: {} }, ['a', 'b'], 'only 1 reference image.'],
    ['three', { image_urls: { maxItems: 3 } }, ['a', 'b', 'c', 'd'], 'only 3 reference images.'],
  ])('says when a model takes only %s', async (_, fields, images, message) => {
    const model = newModel();
    catalogue[model] = describeModel(model, fields);

    await expect(withReferences({ model, input }, images)).rejects.toThrow(message);
  });

  it('takes a 404 for a variant as no', async () => {
    const model = newModel();
    catalogue[model] = describeModel(model, {});
    catalogue[`${model}/edit-image`] = describeModel(`${model}/edit-image`, { image_urls: {} });
    const answer = fetchSpy.getMockImplementation() as unknown as (a: string) => Promise<Response>;
    fetchSpy.mockImplementation(((address: string) =>
      new URL(address).searchParams.get('endpoint_id') === `${model}/edit`
        ? Promise.resolve(new Response('Not found', { status: 404 }))
        : answer(address)) as never);

    expect((await withReferences({ model, input }, ['a'])).model).toBe(`${model}/edit-image`);
  });

  it('does not take an answer that cannot be read as no', async () => {
    const model = newModel();
    catalogue[model] = { ...describeModel(model, {}), openapi: { error: { code: 'timeout' } } };
    await expect(withReferences({ model, input }, ['a'])).rejects.toThrow(
      `Fal.ai does not say what ${model} takes`
    );

    fetchSpy.mockResolvedValue(new Response('', { status: 503 }) as never);
    await expect(withReferences({ model, input }, ['a'])).rejects.toThrow('Fal.ai API error: 503');

    // Nothing of this is remembered
    fetchSpy.mockImplementation((() =>
      Promise.resolve(
        Response.json({ models: [describeModel(model, { image_urls: {} })] })
      )) as never);
    expect((await withReferences({ model, input }, ['a'])).input).toHaveProperty('image_urls');
  });
});

describe('FalAiImageProvider with reference images', () => {
  let provider: FalAiImageProvider;
  let subscribe: ReturnType<typeof spyOn>;

  beforeEach(() => {
    provider = new FalAiImageProvider({ apiKey: TEST_API_KEYS.FALAI, enabled: true });
    subscribe = spyOn(fal, 'subscribe').mockResolvedValue({
      data: { images: [{ url: 'https://example.com/out.png' }] },
      requestId: 'req-1',
    } as never);
  });

  afterEach(() => {
    subscribe.mockRestore();
  });

  const reference: ReferenceImage = {
    name: 'Elara',
    type: 'Character',
    data: 'RUxB',
    mimeType: 'image/jpeg',
    source: 'media://elara.jpg',
  };

  const generate = (model: string, referenceImages: ReferenceImage[]) =>
    provider.generate({
      prompt: 'a lighthouse',
      profileId: 'p1',
      provider: 'falai',
      model,
      size: '1024x1024',
      referenceImages,
      options: { image_urls: ['https://example.com/from-the-profile.png'], seed: 7 },
    });

  it('asks the model that takes them, and names who they show', async () => {
    const edit = 'fal-ai/some-flux/edit';
    catalogue = {
      'fal-ai/some-flux': describeModel('fal-ai/some-flux', {}),
      [edit]: describeModel(edit, { image_urls: { required: true } }),
    };

    const result = await generate('fal-ai/some-flux', [reference]);

    const [model, { input }] = subscribe.mock.calls[0] as [string, { input: object }];
    expect(model).toBe(edit);
    expect(input).toMatchObject({
      prompt: expect.stringContaining('image 1 shows "Elara" (Character)'),
      image_size: { width: 1024, height: 1024 },
      image_urls: ['data:image/jpeg;base64,RUxB'],
      seed: 7,
    });
    // The log of the instance names what its administrator has set up
    expect(result.model).toBe('fal-ai/some-flux');
  });

  it('orders nothing when the model takes none', async () => {
    catalogue = { 'fal-ai/text-only': describeModel('fal-ai/text-only', {}) };

    await expect(generate('fal-ai/text-only', [reference])).rejects.toThrow(
      /^This model can't use reference images/
    );
    expect(subscribe).not.toHaveBeenCalled();
  });

  const refuse = (...detail: { loc: string[]; msg: string; type: string }[]) => {
    subscribe.mockRejectedValue(
      new ValidationError({ message: 'Unprocessable Entity', status: 422, body: { detail } })
    );
  };

  it('says that a model needs an image to change', async () => {
    refuse({ loc: ['body', 'image_urls'], msg: 'Field required', type: 'missing' });

    const failure = generate('fal-ai/changes-images', []);
    await expect(failure).rejects.toThrow(BadRequestError);
    await expect(failure).rejects.toThrow(/^This model changes an image instead of making/);
  });

  it('tells a request that the filter stopped from one that failed', async () => {
    refuse({ loc: ['body', 'prompt'], msg: 'Flagged', type: 'content_policy_violation' });

    await expect(generate('fal-ai/some-flux', [])).rejects.toThrow(
      /^MODERATION_BLOCKED: Your request was blocked by Fal\.ai's content filter/
    );
  });

  it('says what else Fal.ai did not accept', async () => {
    refuse(
      { loc: ['body', 'mask_url'], msg: 'Field required', type: 'missing' },
      { loc: ['body', 'seed'], msg: 'Input should be a valid integer', type: 'int_type' }
    );

    await expect(generate('fal-ai/needs-a-mask', [])).rejects.toThrow(
      'Failed to generate image with Fal.ai: mask_url: Field required; seed: Input should be a valid integer'
    );
  });
});

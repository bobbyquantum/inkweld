/**
 * What the server asks an AI provider for when it reviews a text, and what it
 * makes of the answers. No provider is called: `fetch` is a stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import type { ConfigKey } from '../src/db/schema/config';
import { configService } from '../src/services/config.service';
import { openAILintService, parseJsonAnswer } from '../src/services/openai-lint.service';
import type { DatabaseInstance } from '../src/types/context';
import { TEST_API_KEYS } from './test-credentials';

const db = {} as DatabaseInstance;
const ENV_FALLBACKS = ['AI_TEXT_LINT_MODEL', 'OPENAI_API_BASE'];
const OWN_SERVER = 'http://localhost:11434/v1';

const ANSWER = JSON.stringify(
  {
    corrections: [
      {
        paragraph_index: 0,
        start_pos: 3,
        end_pos: 7,
        original_text: 'dont',
        corrected_text: "doesn't",
        error_type: 'grammar',
        recommendation: 'He {she, it} takes "does".',
      },
    ],
  },
  null,
  2
);

describe('OpenAILintService', () => {
  let settings: Partial<Record<ConfigKey, string>>;
  let configSpy: ReturnType<typeof spyOn>;
  let fetchSpy: ReturnType<typeof spyOn>;
  let requests: { url: string; body: Record<string, unknown> }[];
  let answer: () => Response | Promise<Response>;
  const env = new Map(ENV_FALLBACKS.map((name) => [name, process.env[name]]));

  const says = (content: string | null) => () =>
    Response.json({ choices: [{ message: { content } }] });

  const useProvider = (provider: string, more: Partial<Record<ConfigKey, string>> = {}) => {
    settings = {
      AI_TEXT_DEFAULT_PROVIDER: provider,
      AI_OPENAI_API_KEY: TEST_API_KEYS.OPENAI,
      AI_OPENROUTER_API_KEY: TEST_API_KEYS.GENERIC,
      AI_ANTHROPIC_API_KEY: TEST_API_KEYS.GENERIC,
      ...more,
    };
  };

  const review = () =>
    openAILintService.processDocument(db, ['He dont know.'], 'general', 'medium');

  beforeEach(() => {
    for (const name of ENV_FALLBACKS) delete process.env[name];
    useProvider('openai');
    requests = [];
    answer = says(ANSWER);
    configSpy = spyOn(configService, 'getMany').mockImplementation(async (_db, keys) =>
      Object.fromEntries(
        keys.map((key) => {
          const value = settings[key];
          return [
            key,
            { key, value: value ?? '', source: value === undefined ? 'default' : 'database' },
          ];
        })
      )
    );
    fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((async (
      url: string,
      init: RequestInit
    ) => {
      requests.push({ url, body: JSON.parse(String(init.body)) });
      return answer();
    }) as typeof fetch);
  });

  afterEach(() => {
    configSpy.mockRestore();
    fetchSpy.mockRestore();
    for (const [name, value] of env) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it.each([
    ['openai', 'https://api.openai.com/v1/chat/completions', 'gpt-6-luna'],
    ['openrouter', 'https://openrouter.ai/api/v1/chat/completions', 'openai/gpt-6-luna'],
    ['anthropic', 'https://api.anthropic.com/v1/chat/completions', 'claude-haiku-5-5'],
  ])('asks %s for a model of its own when none is chosen', async (provider, url, model) => {
    useProvider(provider);

    await review();

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(url);
    expect(requests[0].body['model']).toBe(model);
  });

  it.each([
    ['openai', 'AI_TEXT_OPENAI_ENABLED'],
    ['openrouter', 'AI_TEXT_OPENROUTER_ENABLED'],
    ['anthropic', 'AI_TEXT_ANTHROPIC_ENABLED'],
  ])('sends nothing to %s while it is switched off for texts', async (provider, enabled) => {
    useProvider(provider, { [enabled]: 'false' });

    await expect(review()).rejects.toThrow('not available');
    expect(requests).toEqual([]);

    // Another provider's switch changes nothing for this one.
    useProvider(provider === 'openai' ? 'anthropic' : 'openai', { [enabled]: 'false' });
    await review();
    expect(requests).toHaveLength(1);
  });

  it('asks for the model that the administrator chose', async () => {
    useProvider('anthropic', { AI_TEXT_LINT_MODEL: 'claude-opus-5-6' });

    await review();

    expect(requests[0].body['model']).toBe('claude-opus-5-6');
  });

  it('asks for the default again once the administrator went back to it', async () => {
    process.env.AI_TEXT_LINT_MODEL = 'model-of-the-environment';
    useProvider('openai', { AI_TEXT_LINT_MODEL: '' });

    await review();

    expect(requests[0].body['model']).toBe('gpt-6-luna');
  });

  it.each([
    ['openai', {}, { response_format: { type: 'json_object' } }],
    ['openai', { AI_OPENAI_ENDPOINT: OWN_SERVER }, {}],
    ['openrouter', {}, {}],
    ['anthropic', {}, { max_completion_tokens: 32000 }],
  ])('sends %s %j only what it accepts', async (provider, more, extras) => {
    useProvider(provider, more);

    await review();

    const { model, messages, ...rest } = requests[0].body;
    expect(model).toBeString();
    expect(messages).toHaveLength(2);
    expect(rest).toEqual({ stream: false, ...extras });
  });

  it.each([
    ['bare JSON', ANSWER],
    ['JSON in a code block', `\`\`\`json\n${ANSWER}\n\`\`\``],
    ['JSON after a sentence', `Here is the analysis:\n\n${ANSWER}`],
    ['JSON before a sentence', `${ANSWER}\n\nLet me know if you want more.`],
    ['JSON after its thoughts', `<think>{"corrections": []}? No.</think>\n${ANSWER}`],
    ['JSON after thoughts without a tag before them', `He {"corrections"}?</think>\n${ANSWER}`],
    ['JSON that quotes such a tag', ANSWER.replace('takes', 'takes </think>')],
    [
      'JSON after its thoughts that quotes such a tag',
      `<think>No.</think>${ANSWER.replace('takes', 'takes </think>')}`,
    ],
  ])('reads an answer with %s', async (_what, content) => {
    answer = says(content);

    const { corrections } = await review();

    expect(corrections.map((c) => c.corrected_text)).toEqual(["doesn't"]);
  });

  it.each([
    ['is refused because the credit is used up', () => new Response('quota', { status: 429 })],
    ['is refused because the model is gone', () => new Response('no model', { status: 404 })],
    ["doesn't get through", () => Promise.reject(new TypeError('fetch failed'))],
    ['gets no choices', () => Response.json({ choices: [] })],
    ['gets an empty answer', says(null)],
    ['gets an answer that stops half-way', says(ANSWER.slice(0, 80))],
    ['gets thoughts that stop half-way', says('<think>So {"corrections": []}? No, "dont" is')],
    [
      'gets thoughts without a tag that stop half-way',
      () =>
        Response.json({
          choices: [
            { message: { content: 'So {"corrections": []}? No' }, finish_reason: 'length' },
          ],
        }),
    ],
    ['gets a sentence', says('I found no mistakes.')],
    ['gets JSON without a list of corrections', says('{"error": "too long"}')],
  ])('fails when the request %s', async (_what, failure) => {
    answer = failure;

    await expect(review()).rejects.toThrow('Failed to process document with lint API');
  });
});

describe('parseJsonAnswer', () => {
  it('names an answer without JSON', () => {
    expect(() => parseJsonAnswer('No mistakes } found {')).toThrow('No JSON in the response');
  });
});

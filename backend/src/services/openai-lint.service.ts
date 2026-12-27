import { createHash } from 'crypto';
import { configService } from './config.service';
import { logger } from './logger.service';
import { stripTrailingSlashes } from '../utils/string-utils';
import { isAiKillSwitchOn } from '../utils/ai-kill-switch';
import { defaultTextModel } from '../config/default-text-models';
import type { DatabaseInstance } from '../types/context';
import type { RejectionContext } from './auto-review-rejection.service';

export interface ElementRefContext {
  elementId: string;
  elementType: string;
  displayText: string;
  originalName: string;
}

export interface ReviewContext {
  rejections: RejectionContext[];
  elementRefs: ElementRefContext[];
}

const lintLog = logger.child('OpenAI-Lint');

/**
 * True when `endpoint` is empty (the default OpenAI API) or its host is
 * openai.com or a subdomain of it. Compares the parsed hostname so a
 * look-alike such as `https://openai.com.example.net` does not match.
 */
export function isOpenAiEndpoint(endpoint: string | undefined): boolean {
  if (!endpoint) return true;
  let hostname: string;
  try {
    hostname = new URL(endpoint).hostname.toLowerCase();
  } catch {
    return false;
  }
  return hostname === 'openai.com' || hostname.endsWith('.openai.com');
}

/** An answer that begins with its JSON, in a code block or not. */
const BEGINS_WITH_JSON = /^\s*(?:```\w*\s*)?\{/;

/**
 * The JSON object in a model's answer. Models that can't be held to bare JSON
 * put it in a code block now and then, write a sentence in front of it or
 * think aloud first, although they are told not to.
 */
export function parseJsonAnswer(content: string): unknown {
  // The text under review may hold such a tag too, and the JSON quotes it
  const answer = BEGINS_WITH_JSON.test(content) ? content : withoutThoughts(content);
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start < 0 || end < start) {
    throw new Error('No JSON in the response from lint API');
  }
  return JSON.parse(answer.slice(start, end + 1));
}

/**
 * What follows a model's thoughts. They can hold a draft of the answer, so
 * there is no answer when they break off. The tag before them can be missing.
 */
function withoutThoughts(content: string): string {
  const end = content.indexOf('</think>');
  if (end >= 0) return content.slice(end);
  return content.trimStart().startsWith('<think>') ? '' : content;
}

interface CacheEntry<T> {
  value: T;
  expiry: number;
}

interface CorrectionDto {
  paragraph_index: number;
  start_pos: number;
  end_pos: number;
  original_text: string;
  corrected_text: string;
  error_type: string;
  recommendation: string;
}

interface StyleRecommendationDto {
  suggestion: string;
  reason: string;
}

interface LintResponseDto {
  original_paragraph: string;
  corrections: CorrectionDto[];
  style_recommendations: StyleRecommendationDto[];
  source: 'openai' | 'languagetool';
}

/** A correction as the model writes it, so any part of it may be missing or wrong. */
export type DocumentCorrectionDto = Omit<CorrectionDto, 'end_pos'>;

interface DocumentLintResponseDto {
  corrections: DocumentCorrectionDto[];
  source: 'openai' | 'languagetool';
}

interface LintConfig {
  apiKey: string;
  endpoint: string;
  model: string;
  customPrompt: string;
}

const ANTHROPIC_ENDPOINT = 'https://api.anthropic.com/v1';
/** Room for the corrections of a long chapter and for what the model thinks before it writes them. */
const ANTHROPIC_MAX_TOKENS = 32000;
const CACHE_TTL = 300000; // 5 minutes

export class OpenAILintService {
  private readonly cache = new Map<string, CacheEntry<LintResponseDto>>();

  /**
   * Read the lint configuration (API key, endpoint, model, custom prompt)
   * from the database, falling back to env vars.
   */
  private async getConfig(db: DatabaseInstance): Promise<LintConfig> {
    const [providerCfg, modelCfg, promptCfg] = await Promise.all([
      configService.get(db, 'AI_TEXT_DEFAULT_PROVIDER'),
      configService.get(db, 'AI_TEXT_LINT_MODEL'),
      configService.get(db, 'AI_TEXT_LINT_PROMPT'),
    ]);

    const provider =
      providerCfg.value === 'openrouter' || providerCfg.value === 'anthropic'
        ? providerCfg.value
        : 'openai';

    // Resolve the API key + endpoint based on the configured provider.
    let apiKey: string;
    let endpoint: string;

    if (provider === 'openrouter') {
      const keyCfg = await configService.get(db, 'AI_OPENROUTER_API_KEY');
      apiKey = keyCfg.value || process.env.AI_OPENROUTER_API_KEY || '';
      endpoint = 'https://openrouter.ai/api/v1';
    } else if (provider === 'anthropic') {
      const keyCfg = await configService.get(db, 'AI_ANTHROPIC_API_KEY');
      apiKey = keyCfg.value || process.env.AI_ANTHROPIC_API_KEY || '';
      // Anthropic offers an OpenAI-compatible endpoint at /v1/chat/completions.
      // Store only the base URL; callChatCompletions appends /chat/completions.
      endpoint = ANTHROPIC_ENDPOINT;
    } else {
      // Default: OpenAI-compatible (OpenAI, Ollama, LM Studio, etc.)
      const [keyCfg, endpointCfg] = await Promise.all([
        configService.get(db, 'AI_OPENAI_API_KEY'),
        configService.get(db, 'AI_OPENAI_ENDPOINT'),
      ]);
      apiKey = keyCfg.value || process.env.OPENAI_API_KEY || '';
      endpoint = endpointCfg.value || process.env.OPENAI_API_BASE || '';
    }

    return {
      apiKey,
      endpoint,
      // Empty when an admin has gone back to the provider's default, whatever
      // the environment says. `configService` has looked there already.
      model: modelCfg.value || defaultTextModel(provider),
      customPrompt: promptCfg.value || '',
    };
  }

  /**
   * Whether auto-review is available: kill switch OFF, AI text enabled,
   * and the configured provider has an API key.
   */
  public async isAiEnabled(db: DatabaseInstance): Promise<boolean> {
    if (await isAiKillSwitchOn(db)) return false;

    // Check the AI text feature toggle
    const textEnabled = await configService.getBoolean(db, 'AI_TEXT_ENABLED');
    if (!textEnabled) return false;

    // Check that the configured provider has an API key
    const cfg = await this.getConfig(db);
    return cfg.apiKey.trim().length > 0;
  }

  private generateCacheKey(paragraph: string, style: string, level: string): string {
    return createHash('sha256').update(`${paragraph}|${style}|${level}`).digest('hex');
  }

  private cacheSet(key: string, value: LintResponseDto): void {
    this.cache.set(key, {
      value,
      expiry: Date.now() + CACHE_TTL,
    });
    this.cleanCache();
  }

  private cacheGet(key: string): LintResponseDto | undefined {
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiry) {
      this.cache.delete(key);
      return undefined;
    }
    return entry.value;
  }

  private cleanCache(): void {
    const now = Date.now();
    for (const [key, entry] of this.cache.entries()) {
      if (now > entry.expiry) {
        this.cache.delete(key);
      }
    }
  }

  private createSystemMessage(style: string, level: string, customPrompt: string): string {
    if (customPrompt) {
      return `${customPrompt}\n\nApply a ${level} level of scrutiny. Return ONLY JSON with this format:\n{\n  "original_paragraph": "the original text",\n  "corrections": [\n    {\n      "start_pos": 0,\n      "end_pos": 4,\n      "original_text": "text with error",\n      "corrected_text": "corrected text",\n      "error_type": "grammar",\n      "recommendation": "explanation of the correction"\n    }\n  ],\n  "style_recommendations": [\n    { "suggestion": "recommendation text", "reason": "reason for recommendation" }\n  ]\n}`;
    }

    return `You are a professional writing assistant specializing in ${style} style.
Your task is to analyze the provided paragraph and identify:
1. Grammar, spelling, and punctuation errors
2. Style inconsistencies with ${style} writing
3. Potential improvements to enhance the ${style} style

Apply a ${level} level of scrutiny (low: only critical errors, medium: typical errors, high: comprehensive analysis).
Return ONLY JSON with no additional text.

The JSON must follow this format:
{
  "original_paragraph": "the original text",
  "corrections": [
    {
      "start_pos": 0,
      "end_pos": 4,
      "original_text": "text with error",
      "corrected_text": "corrected text",
      "error_type": "grammar",
      "recommendation": "explanation of the correction"
    }
  ],
  "style_recommendations": [
    { "suggestion": "recommendation text", "reason": "reason for recommendation" }
  ]
}`;
  }

  /**
   * What is sent to the chat-completions endpoint. There is no `temperature`:
   * the current models of OpenAI and Anthropic answer 400 to any value but
   * their own.
   */
  private createRequestBody(
    cfg: LintConfig,
    systemMsg: string,
    userMsg: string
  ): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: cfg.model,
      messages: [
        { role: 'system', content: systemMsg },
        { role: 'user', content: userMsg },
      ],
      stream: false,
    };

    // response_format: { type: 'json_object' } is OpenAI-specific and not
    // supported by all OpenAI-compatible servers (Anthropic answers 400).
    // Only send it when the endpoint is OpenAI (no custom endpoint
    // configured, or an openai.com host).
    if (isOpenAiEndpoint(cfg.endpoint)) {
      body['response_format'] = { type: 'json_object' };
    }
    if (cfg.endpoint === ANTHROPIC_ENDPOINT) {
      body['max_completion_tokens'] = ANTHROPIC_MAX_TOKENS;
    }
    return body;
  }

  /**
   * Shared helper: call the configured OpenAI-compatible chat-completions
   * endpoint with a system+user message pair and return the parsed JSON
   * content. Handles abort/timeout, non-2xx responses, and payloads without a
   * usable answer so the two public methods (`processText`,
   * `processDocument`) can stay thin.
   */
  private async callChatCompletions<T extends LintResponseDto | DocumentLintResponseDto>(
    cfg: LintConfig,
    systemMsg: string,
    userMsg: string,
    timeoutMs: number,
    timeoutLabel: string,
    errorLabel: string
  ): Promise<T> {
    const endpoint = cfg.endpoint
      ? `${stripTrailingSlashes(cfg.endpoint)}/chat/completions`
      : 'https://api.openai.com/v1/chat/completions';

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(this.createRequestBody(cfg, systemMsg, userMsg)),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(`OpenAI-compatible API error (${res.status}): ${errorText}`);
      }

      const data = (await res.json()) as {
        choices: Array<{ message: { content: string }; finish_reason?: string }>;
      };

      if (!data.choices || data.choices.length === 0) {
        throw new Error('No choices returned from lint API');
      }

      const { message, finish_reason: finishReason } = data.choices[0];
      if (finishReason === 'length') {
        throw new Error('The model ran out of room for its answer');
      }
      const content = message.content;
      if (!content) {
        throw new Error('Empty response from lint API');
      }

      const parsed = parseJsonAnswer(content) as T;
      if (!Array.isArray(parsed.corrections)) {
        throw new TypeError('No list of corrections in the response from lint API');
      }
      parsed.source = 'openai';
      return parsed;
    } catch (error: unknown) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`Linting service timed out after ${timeoutLabel}`, {
          cause: error,
        });
      }
      const errMessage = error instanceof Error ? error.message : 'Unknown error';
      lintLog.error(`Error calling lint API: ${errMessage}`);
      throw new Error(errorLabel, { cause: error });
    }
  }

  /**
   * Lint a paragraph by calling the configured OpenAI-compatible endpoint.
   */
  public async processText(
    db: DatabaseInstance,
    paragraph: string,
    style: string,
    level: string
  ): Promise<LintResponseDto> {
    const cfg = await this.getConfig(db);

    if (!cfg.apiKey.trim()) {
      throw new Error(
        'AI linting features are not available. Please configure an OpenAI-compatible API key.'
      );
    }

    const cacheKey = this.generateCacheKey(paragraph, style, level);
    const cached = this.cacheGet(cacheKey);
    if (cached) {
      lintLog.debug('Returning cached lint results');
      return cached;
    }

    const systemMsg = this.createSystemMessage(style, level, cfg.customPrompt);
    const parsedResponse = await this.callChatCompletions<LintResponseDto>(
      cfg,
      systemMsg,
      paragraph,
      30000,
      '15 seconds',
      'Failed to process text with lint API'
    );

    this.cacheSet(cacheKey, parsedResponse);
    return parsedResponse;
  }

  /**
   * Lint an entire document in one LLM call. Each paragraph is prefixed with
   * its index so the LLM can reference it in corrections. This gives the model
   * full document context for more coherent suggestions.
   */
  public async processDocument(
    db: DatabaseInstance,
    paragraphs: string[],
    style: string,
    level: string,
    context?: ReviewContext
  ): Promise<DocumentLintResponseDto> {
    const cfg = await this.getConfig(db);

    if (!cfg.apiKey.trim()) {
      throw new Error(
        'AI auto-review is not available. Please configure an OpenAI-compatible API key.'
      );
    }

    const systemMsg = this.createDocumentSystemMessage(style, level, cfg.customPrompt, context);
    const userMsg = paragraphs.map((text, i) => `[P${i}] ${text}`).join('\n\n');

    return this.callChatCompletions<DocumentLintResponseDto>(
      cfg,
      systemMsg,
      userMsg,
      120000,
      '120 seconds',
      'Failed to process document with lint API'
    );
  }

  private createDocumentSystemMessage(
    style: string,
    level: string,
    customPrompt: string,
    context?: ReviewContext
  ): string {
    const base =
      customPrompt ||
      `You are a professional writing assistant specializing in ${style} style.
Your task is to analyze the provided document and identify:
1. Grammar, spelling, and punctuation errors
2. Style inconsistencies with ${style} writing
3. Potential improvements to enhance the ${style} style`;

    let msg = `${base}

Apply a ${level} level of scrutiny (low: only critical errors, medium: typical errors, high: comprehensive analysis).

The document is provided as numbered paragraphs prefixed with [P0], [P1], etc. A paragraph can hold line breaks.

Return ONLY JSON with no additional text in this format:
{
  "corrections": [
    {
      "paragraph_index": 0,
      "start_pos": 0,
      "original_text": "text with error",
      "corrected_text": "corrected text",
      "error_type": "grammar",
      "recommendation": "explanation of the correction"
    }
  ]
}

For every correction:
- original_text is copied from the paragraph exactly as it stands there. Quote whole words, no more than the correction needs, but enough that the quote occurs only once in the paragraph.
- corrected_text takes the place of original_text and of nothing else. To delete words, quote a neighbouring word as well. Leave corrected_text empty only for a remark that the author has to act on.
- start_pos is where original_text begins, counted in characters from the start of the paragraph.
- Do not correct the same words twice: the quotes must not overlap.`;

    // Add previously rejected suggestions so the LLM doesn't repeat them.
    if (context?.rejections && context.rejections.length > 0) {
      const rejectionList = context.rejections
        .map((r) => `- "${r.originalText}" → "${r.suggestionText}" (${r.category}: ${r.message})`)
        .join('\n');
      msg += `\n\nThe following suggestions were previously rejected by the author. Do NOT repeat these exact suggestions — the author has already decided they are wrong or intentional:\n${rejectionList}`;
    }

    // Add referenced element context (characters, locations, etc.)
    if (context?.elementRefs && context.elementRefs.length > 0) {
      const refList = context.elementRefs
        .map((r) => `- ${r.elementType}: "${r.displayText}" (original name: "${r.originalName}")`)
        .join('\n');
      msg += `\n\nThe following elements are referenced in the document using @mentions. These are proper nouns (character names, locations, etc.) — do NOT flag them as spelling errors:\n${refList}`;
    }

    return msg;
  }
}

// Singleton instance (stateless — reads config from db per request)
export const openAILintService = new OpenAILintService();

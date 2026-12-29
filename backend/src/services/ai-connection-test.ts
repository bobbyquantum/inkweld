/**
 * Asks an AI provider for something small, to tell an administrator whether its
 * address and key work. Nothing is generated, and no text of a writer is sent.
 */
import { isCloudflareWorkers } from '../config/runtime-env';
import { stripTrailingSlashes } from '../utils/string-utils';
import type { ProviderDef, ProviderNeed } from './ai-provider-definitions';
import { webUiAuthorization, webUiUrl } from './image-providers/sd-webui';
import { logger } from './logger.service';
import { isOpenAiEndpoint } from './openai-lint.service';

const testLog = logger.child('AIConnectionTest');

const TIMEOUT_MS = 10_000;

/** Why a provider can't be used. The page has a sentence for each. */
export const CONNECTION_PROBLEMS = [
  /** Not an http or https address */
  'invalidAddress',
  /** A bare IP address or localhost, which Cloudflare Workers can't call */
  'ipFromCloudflare',
  /** A name that leads Cloudflare Workers to no public server */
  'nameFromCloudflare',
  'unreachable',
  'timeout',
  /** No key was sent, and the server wants one */
  'keyNeeded',
  'keyRefused',
  /** Something answers there, but not this provider's API */
  'wrongService',
  /** Any other error status */
  'errorStatus',
] as const;
export type ConnectionProblem = (typeof CONNECTION_PROBLEMS)[number];

export interface ConnectionTest {
  ok: boolean;
  problem?: ConnectionProblem;
  /** The status it answered with, when that is what went wrong */
  status?: number;
}

/** What is set up for a provider. */
export type ProviderSettings = Partial<Record<ProviderNeed, string>>;

interface Probe {
  url: string;
  headers?: Record<string, string>;
  /** Whether an answer is one that only this API gives */
  isExpected: (answer: unknown) => boolean;
  /** A status besides 401 and 403 that means a wrong key */
  keyStatus?: number;
}

const bearer = (key: string | undefined): Record<string, string> =>
  key ? { Authorization: `Bearer ${key}` } : {};

const isObject = (answer: unknown): answer is Record<string, unknown> =>
  typeof answer === 'object' && answer !== null && !Array.isArray(answer);

/** A list of models as OpenAI, Ollama and others give it. An empty one can be null. */
const isModelList = (answer: unknown): boolean =>
  Array.isArray(answer) ||
  (isObject(answer) &&
    [answer.data, answer.models].some((list) => Array.isArray(list) || list === null));

/**
 * What to ask each provider. All of it is free, and needs the key wherever the
 * provider has one: OpenRouter and Fal.ai show their lists of models to anybody.
 */
const PROBES: Record<string, (settings: ProviderSettings) => Probe> = {
  openai: ({ apiKey, endpoint }) => ({
    url: `${stripTrailingSlashes(endpoint || 'https://api.openai.com/v1')}/models`,
    headers: bearer(apiKey),
    isExpected: isModelList,
  }),
  openrouter: ({ apiKey }) => ({
    url: 'https://openrouter.ai/api/v1/key',
    headers: bearer(apiKey),
    isExpected: isObject,
  }),
  anthropic: ({ apiKey = '' }) => ({
    url: 'https://api.anthropic.com/v1/models?limit=1',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    isExpected: isObject,
  }),
  'stable-diffusion': ({ apiKey, endpoint = '' }) => ({
    url: webUiUrl(endpoint, 'sd-models'),
    headers: webUiAuthorization(apiKey ?? null),
    isExpected: Array.isArray,
  }),
  comfyui: ({ apiKey, endpoint = '' }) => ({
    url: `${stripTrailingSlashes(endpoint)}/api/system_stats`,
    headers: bearer(apiKey),
    isExpected: (answer) => isObject(answer) && isObject(answer.system),
  }),
  falai: ({ apiKey = '' }) => ({
    url: 'https://api.fal.ai/v1/models/pricing?endpoint_id=fal-ai/flux/dev',
    headers: { Authorization: `Key ${apiKey}` },
    isExpected: isObject,
  }),
  workersai: ({ apiKey, accountId = '' }) => ({
    url: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/models/search?per_page=1`,
    headers: bearer(apiKey),
    isExpected: isObject,
    // For what doesn't have the form of a token
    keyStatus: 400,
  }),
};

const failed = (problem: ConnectionProblem, status?: number): ConnectionTest => ({
  ok: false,
  problem,
  status,
});

function parseAddress(url: string): URL | undefined {
  try {
    const parsed = new URL(url);
    // "localhost:8188" is an address too, of the scheme "localhost"
    return /^https?:$/.test(parsed.protocol) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a host is an IP address, which `URL` writes in one form, or localhost. */
const isIpOrLocalhost = ({ hostname }: URL): boolean =>
  /^[\d.]+$/.test(hostname) || hostname.startsWith('[') || /(^|\.)localhost$/.test(hostname);

/**
 * Cloudflare answers for the server when a Worker calls an address that it
 * doesn't allow: 403 for an IP address, and 530 with error 1016 for a name
 * that leads to a private address or nowhere.
 * https://developers.cloudflare.com/workers/runtime-apis/fetch/
 */
function cloudflareProblem(url: URL, status: number, body: string): ConnectionProblem | undefined {
  if (!isCloudflareWorkers()) return undefined;
  if (isIpOrLocalhost(url) && (status === 403 || status === 530)) return 'ipFromCloudflare';
  return status === 530 && body.includes('1016') ? 'nameFromCloudflare' : undefined;
}

function refusal(status: number, hasKey: boolean, keyStatus?: number): ConnectionTest {
  if ([401, 403, keyStatus].includes(status)) {
    return failed(hasKey ? 'keyRefused' : 'keyNeeded', status);
  }
  return failed(status === 404 || status === 405 ? 'wrongService' : 'errorStatus', status);
}

function readJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

async function runProbe(probe: Probe, hasKey: boolean): Promise<ConnectionTest> {
  const url = parseAddress(probe.url);
  if (!url) return failed('invalidAddress');

  try {
    const response = await fetch(url, {
      headers: probe.headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await response.text();
    const { status } = response;
    if (response.ok)
      return probe.isExpected(readJson(body)) ? { ok: true } : failed('wrongService');

    const problem = cloudflareProblem(url, status, body);
    return problem ? failed(problem, status) : refusal(status, hasKey, probe.keyStatus);
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') return failed('timeout');
    testLog.warn('No connection', { host: url.host, error: String(error) });
    return failed('unreachable');
  }
}

/**
 * Whether a provider answers with these settings. Only call it once nothing
 * that the provider needs is missing.
 */
export async function testConnection(
  { id }: ProviderDef,
  settings: ProviderSettings
): Promise<ConnectionTest> {
  const probe = PROBES[id](settings);
  const hasKey = !!settings.apiKey;
  const result = await runProbe(probe, hasKey);

  // A key of Open WebUI can be limited to its functions for images
  const maybeOpenWebUi = id === 'openai' && !isOpenAiEndpoint(settings.endpoint);
  if (maybeOpenWebUi && (result.problem === 'keyRefused' || result.problem === 'wrongService')) {
    const url = `${stripTrailingSlashes(settings.endpoint ?? '')}/images/models`;
    const images = await runProbe({ ...probe, url, isExpected: Array.isArray }, hasKey);
    if (images.ok) return images;
  }
  return result;
}

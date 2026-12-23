import {
  HttpBackend,
  HttpErrorResponse,
  type HttpEvent,
  HttpHeaders,
  type HttpRequest,
  HttpResponse,
  HttpXhrBackend,
} from '@angular/common/http';
import { inject, Injectable, InjectionToken } from '@angular/core';
import { NEVER, type Observable, of, throwError } from 'rxjs';

/** What a mocked endpoint sees of the request it answers. */
export interface StoryRequest {
  method: string;
  url: URL;
  body: unknown;
}

/** A canned answer other than a plain `200` with a JSON body. */
export class StoryResponse {
  constructor(
    readonly status: number,
    readonly body: unknown = null
  ) {}
}

/** Answer with an error status, e.g. `apiError(500)`. */
export const apiError = (status: number, error = 'Story error') =>
  new StoryResponse(status, { error });

/** Never answer, to hold a component in its loading state. */
export const API_PENDING = Symbol('story-api-pending');

/**
 * Canned server for a story: `'METHOD /path'` to the JSON body it answers
 * with (or a function of the request, a {@link StoryResponse} or
 * {@link API_PENDING}). `*` in a path matches one segment; the query string
 * is not part of the match. The first matching entry wins.
 */
export type StoryRoutes = Record<string, unknown>;

/** Route tables, the story's own first and the defaults last. */
export const STORY_ROUTES = new InjectionToken<StoryRoutes[]>('STORY_ROUTES', {
  factory: () => [],
});

/** Address of the mocked server. Nothing is ever sent to it. */
export const STORY_SERVER_URL = 'https://inkweld.example';

/** True for requests that would go to an Inkweld server. */
function isServerRequest(url: URL): boolean {
  return url.origin === STORY_SERVER_URL || url.pathname.includes('/api/');
}

function routeMatches(route: string, method: string, path: string): boolean {
  const [routeMethod, routePath] = route.split(' ');
  if (routeMethod !== method) return false;
  const expected = routePath.split('/');
  const actual = path.split('/');
  return (
    expected.length === actual.length &&
    expected.every((part, i) => part === '*' || part === actual[i])
  );
}

/** The answer to a request: a response, or {@link API_PENDING}. */
export function answerStoryRequest(
  tables: readonly StoryRoutes[],
  request: StoryRequest
): StoryResponse | typeof API_PENDING {
  const { method, url } = request;
  for (const table of tables) {
    const key = Object.keys(table).find(route =>
      routeMatches(route, method, url.pathname)
    );
    if (key === undefined) continue;
    const entry = table[key];
    const answer: unknown =
      typeof entry === 'function'
        ? (entry as (request: StoryRequest) => unknown)(request)
        : entry;
    if (answer === API_PENDING) return API_PENDING;
    return answer instanceof StoryResponse
      ? answer
      : new StoryResponse(200, answer);
  }
  console.warn(`[story] No mock for ${method} ${url.pathname}`);
  return apiError(404, 'Not mocked in this story');
}

/**
 * Answers server requests from the story's {@link STORY_ROUTES}, so no story
 * needs a backend. Static assets (icons, project templates) still load.
 */
@Injectable()
export class StoryHttpBackend implements HttpBackend {
  private readonly assets = inject(HttpXhrBackend);
  private readonly tables = inject(STORY_ROUTES);

  handle(request: HttpRequest<unknown>): Observable<HttpEvent<unknown>> {
    const url = new URL(request.urlWithParams, document.baseURI);
    if (!isServerRequest(url)) return this.assets.handle(request);

    const answer = answerStoryRequest(this.tables, {
      method: request.method,
      url,
      body: request.body,
    });
    if (answer === API_PENDING) return NEVER;
    const init = {
      status: answer.status,
      url: request.url,
      headers: new HttpHeaders({ 'content-type': 'application/json' }),
    };
    return answer.status < 400
      ? of(new HttpResponse({ ...init, body: answer.body }))
      : throwError(
          () => new HttpErrorResponse({ ...init, error: answer.body })
        );
  }
}

/**
 * Give the few services that call `fetch` directly the same canned server.
 * Returns a function that puts the real `fetch` back.
 */
export function mockApiFetch(tables: readonly StoryRoutes[]): () => void {
  const realFetch = globalThis.fetch;
  const storyFetch: typeof fetch = (input, init) => {
    const request = input instanceof Request ? input : null;
    const url = new URL(
      input instanceof Request ? input.url : input,
      document.baseURI
    );
    if (!isServerRequest(url)) return realFetch(input, init);
    const answer = answerStoryRequest(tables, {
      method: (init?.method ?? request?.method ?? 'GET').toUpperCase(),
      url,
      body: init?.body,
    });
    if (answer === API_PENDING) return new Promise(() => undefined);
    return Promise.resolve(Response.json(answer.body, answer));
  };
  globalThis.fetch = storyFetch;
  return () => {
    if (globalThis.fetch === storyFetch) globalThis.fetch = realFetch;
  };
}

/**
 * Yjs Worker Service
 *
 * A Cloudflare Workers compatible version of yjs.service.ts that accesses
 * Yjs documents via the YjsProject Durable Object's HTTP API.
 *
 * This is used by MCP tools when running on Cloudflare Workers,
 * where the normal yjsService (which uses LevelDB) cannot function.
 */

import type { DurableObjectNamespace, DurableObjectStub } from '../types/cloudflare';
import { type Element } from '../types/element.types';
import { logger } from './logger.service';
import { stripTrailingSlashes } from '../utils/string-utils';
import type { AcceptOutcome } from './auto-review.service';
import type {
  RelationshipFieldReconcile,
  RelationshipFieldReconcileResult,
} from '../utils/relationship-field-reconcile';
import { chunk } from '@inkweld/async';

/**
 * Most element documents one `GET /api/documents` request carries; the
 * Durable Object refuses a larger batch.
 */
export const MAX_BATCH_DOCUMENTS = 50;

const log = logger.child('YjsWorkerService');

/**
 * Thrown when a document could not be read from the project Durable Object
 * (rejected auth, non-2xx response, transport failure or an unparseable body).
 * A document that exists but holds no data is NOT an error: the DO answers 200
 * with an empty object and the caller gets an empty wrapper.
 */
export class YjsDocumentReadError extends Error {
  readonly docId: string;
  /** HTTP status of the DO response, when one was received. */
  readonly status?: number;

  constructor(docId: string, detail: string, options?: { status?: number; cause?: unknown }) {
    super(`Failed to read document ${docId}: ${detail}`, { cause: options?.cause });
    this.name = 'YjsDocumentReadError';
    this.docId = docId;
    this.status = options?.status;
  }
}

/**
 * Rethrow `err` when it is a failed Durable Object read. Call it first in a
 * catch block that otherwise falls back to "no data", so a failed read is
 * never reported as an empty result.
 */
export function rethrowDocumentReadError(err: unknown): void {
  if (err instanceof YjsDocumentReadError) throw err;
}

/**
 * Minimal interface matching what MCP tools need from a Yjs document
 */
export interface WorkerYjsDocument {
  doc: {
    getMap: (name: string) => WorkerYMap;
    getArray: (name: string) => WorkerYArray;
    getXmlFragment: (name: string) => WorkerXmlFragment | undefined;
    /** Names of the shared types that have contents, as `Y.Doc.share` has them. */
    share: { keys: () => Iterable<string> };
  };
}

interface WorkerYMap {
  forEach: (fn: (value: unknown, key: string) => void) => void;
  get: (key: string) => unknown;
  has: (key: string) => boolean;
}

interface WorkerYArray {
  forEach: (fn: (value: unknown, index: number) => void) => void;
  length: number;
}

interface WorkerXmlFragment {
  toString: () => string;
  length: number;
}

/**
 * Context needed to make DO calls
 */
export interface YjsWorkerContext {
  env: {
    YJS_PROJECTS: DurableObjectNamespace;
  };
  authToken: string;
}

/**
 * Helper to get the DO stub for a project
 */
function getDoStub(
  env: { YJS_PROJECTS: DurableObjectNamespace },
  username: string,
  slug: string
): DurableObjectStub {
  // Use the same ID generation logic as in yjs.routes.ts
  const projectKey = `${username}:${slug}`;
  const doId = env.YJS_PROJECTS.idFromName(projectKey);
  return env.YJS_PROJECTS.get(doId);
}

/**
 * Yjs Worker Service - calls Durable Object HTTP API for document access
 */
export class YjsWorkerService {
  private readonly ctx: YjsWorkerContext;

  constructor(ctx: YjsWorkerContext) {
    this.ctx = ctx;
  }

  /**
   * Get elements for a project
   */
  async getElements(username: string, slug: string): Promise<Element[]> {
    const docId = `${username}:${slug}:elements`;
    const stub = getDoStub(this.ctx.env, username, slug);

    const response = await stub.fetch(
      new Request(`https://yjs-do/api/elements?documentId=${encodeURIComponent(docId)}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.ctx.authToken}`,
        },
      })
    );
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to get elements from DO: ${response.status} ${errorText}`);
    }

    const text = await response.text();
    const data = JSON.parse(text) as { elements: Element[] };
    return data.elements || [];
  }

  /**
   * Get a document - returns a wrapper that mimics the yjsService interface.
   * Throws {@link YjsDocumentReadError} when the read fails, so callers can
   * tell a failed read from a document that is legitimately empty.
   */
  async getDocument(docId: string): Promise<WorkerYjsDocument> {
    // Parse docId to get project
    const parts = stripTrailingSlashes(docId).split(':');
    if (parts.length < 2) {
      throw new Error(`Invalid docId format: ${docId}`);
    }

    const username = parts[0];
    const slug = parts[1];
    const stub = getDoStub(this.ctx.env, username, slug);

    let response: Response;
    try {
      response = await stub.fetch(
        new Request(`https://yjs-do/api/document?documentId=${encodeURIComponent(docId)}`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${this.ctx.authToken}`,
          },
        })
      );
    } catch (err) {
      log.error('Error getting document from DO', err);
      throw new YjsDocumentReadError(docId, 'the Durable Object request failed', { cause: err });
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      log.error(`DO returned ${response.status} for document ${docId}`, { errorText });
      throw new YjsDocumentReadError(docId, `Durable Object responded ${response.status}`, {
        status: response.status,
      });
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch (err) {
      log.error('Could not parse document response from DO', err);
      throw new YjsDocumentReadError(docId, 'the response was not valid JSON', {
        status: response.status,
        cause: err,
      });
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new YjsDocumentReadError(docId, 'the response was not a JSON object', {
        status: response.status,
      });
    }

    // Create a wrapper that mimics the Y.Doc interface
    return this.createDocumentWrapper(data as Record<string, unknown>);
  }

  /**
   * Several element documents of one project, keyed by element id, in as few
   * Durable Object requests as the batch limit allows (one per
   * {@link MAX_BATCH_DOCUMENTS} ids) instead of one per element. Throws
   * {@link YjsDocumentReadError} when a request fails or the object could not
   * load one of the documents, matching {@link getDocument}.
   */
  async getElementDocuments(
    username: string,
    slug: string,
    elementIds: string[]
  ): Promise<Map<string, WorkerYjsDocument>> {
    const ids = [...new Set(elementIds)];
    const result = new Map<string, WorkerYjsDocument>();
    if (ids.length === 0) return result;

    const batchDocId = `${username}:${slug}:elements`;
    const stub = getDoStub(this.ctx.env, username, slug);
    const batches = chunk(ids, MAX_BATCH_DOCUMENTS);

    const pages = await Promise.all(
      batches.map(async (batch) => {
        const params = new URLSearchParams({ documentId: batchDocId });
        for (const id of batch) params.append('elementId', id);
        let response: Response;
        try {
          response = await stub.fetch(
            new Request(`https://yjs-do/api/documents?${params.toString()}`, {
              method: 'GET',
              headers: { Authorization: `Bearer ${this.ctx.authToken}` },
            })
          );
        } catch (err) {
          log.error('Error getting documents from DO', err);
          throw new YjsDocumentReadError(batchDocId, 'the Durable Object request failed', {
            cause: err,
          });
        }
        if (!response.ok) {
          const errorText = await response.text().catch(() => '');
          log.error(`DO returned ${response.status} for a batch document read`, { errorText });
          throw new YjsDocumentReadError(
            batchDocId,
            `Durable Object responded ${response.status}`,
            { status: response.status }
          );
        }
        let body: { documents?: unknown; failed?: unknown };
        try {
          body = (await response.json()) as typeof body;
        } catch (err) {
          throw new YjsDocumentReadError(batchDocId, 'the response was not valid JSON', {
            status: response.status,
            cause: err,
          });
        }
        const documents = body?.documents;
        if (!documents || typeof documents !== 'object' || Array.isArray(documents)) {
          throw new YjsDocumentReadError(batchDocId, 'the response had no documents object', {
            status: response.status,
          });
        }
        const failed = Array.isArray(body.failed) ? body.failed : [];
        if (failed.length > 0) {
          throw new YjsDocumentReadError(
            `${username}:${slug}:${String(failed[0])}`,
            'the Durable Object could not load the document',
            { status: response.status }
          );
        }
        return documents as Record<string, unknown>;
      })
    );

    for (const page of pages) {
      for (const [id, data] of Object.entries(page)) {
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          result.set(id, this.createDocumentWrapper(data as Record<string, unknown>));
        }
      }
    }
    return result;
  }

  /**
   * The document's full Yjs state (`Y.encodeStateAsUpdate`), for callers that
   * edit a local copy and send back the difference with
   * {@link applyYjsUpdate}. Throws {@link YjsDocumentReadError} when the read
   * fails.
   */
  async getDocumentState(docId: string): Promise<Uint8Array> {
    const parts = stripTrailingSlashes(docId).split(':');
    if (parts.length < 2) {
      throw new Error(`Invalid docId format: ${docId}`);
    }
    const stub = getDoStub(this.ctx.env, parts[0], parts[1]);

    let response: Response;
    try {
      response = await stub.fetch(
        new Request(`https://yjs-do/api/document-state?documentId=${encodeURIComponent(docId)}`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${this.ctx.authToken}`,
          },
        })
      );
    } catch (err) {
      log.error('Error getting document state from DO', err);
      throw new YjsDocumentReadError(docId, 'the Durable Object request failed', { cause: err });
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      log.error(`DO returned ${response.status} for document state ${docId}`, { errorText });
      throw new YjsDocumentReadError(docId, `Durable Object responded ${response.status}`, {
        status: response.status,
      });
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  /**
   * Apply updates to a document
   */
  async applyUpdates(
    docId: string,
    updates: Array<{ path: string; value: unknown }>
  ): Promise<void> {
    const parts = stripTrailingSlashes(docId).split(':');
    if (parts.length < 2) {
      throw new Error(`Invalid docId format: ${docId}`);
    }

    const username = parts[0];
    const slug = parts[1];
    const stub = getDoStub(this.ctx.env, username, slug);

    const response = await stub.fetch(
      new Request(`https://yjs-do/api/document?documentId=${encodeURIComponent(docId)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.ctx.authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ updates }),
      })
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to update document: ${response.status} ${errorText}`);
    }
  }

  /**
   * Apply a raw Yjs update (base64-encoded) to a document via the DO HTTP API.
   * This is used for updating ProseMirror XmlFragment content, which cannot be
   * expressed as simple path-based updates. `mirrorCanvas` has the DO mirror a
   * canvas onto its element afterwards: see `CommitOptions` in yjs-document-access.
   */
  async applyYjsUpdate(
    docId: string,
    base64Update: string,
    options: { mirrorCanvas?: string } = {}
  ): Promise<void> {
    const parts = stripTrailingSlashes(docId).split(':');
    if (parts.length < 2) {
      throw new Error(`Invalid docId format: ${docId}`);
    }

    const username = parts[0];
    const slug = parts[1];
    const stub = getDoStub(this.ctx.env, username, slug);

    const response = await stub.fetch(
      new Request(`https://yjs-do/api/document?documentId=${encodeURIComponent(docId)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.ctx.authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ yUpdate: base64Update, mirrorCanvas: options.mirrorCanvas }),
      })
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to apply Yjs update: ${response.status} ${errorText}`);
    }
  }

  /**
   * Replace ProseMirror content in a document via the DO HTTP API.
   * Sends the XML string to the DO which handles the Yjs operations directly.
   */
  async updateProsemirrorContent(docId: string, xmlContent: string): Promise<void> {
    const parts = stripTrailingSlashes(docId).split(':');
    if (parts.length < 2) {
      throw new Error(`Invalid docId format: ${docId}`);
    }

    const username = parts[0];
    const slug = parts[1];
    const stub = getDoStub(this.ctx.env, username, slug);

    const response = await stub.fetch(
      new Request(`https://yjs-do/api/document?documentId=${encodeURIComponent(docId)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.ctx.authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ prosemirrorXml: xmlContent }),
      })
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to update ProseMirror content: ${response.status} ${errorText}`);
    }
  }

  /**
   * Mutate the relationships Y.Array in a document via the DO HTTP API.
   * @param action 'replace' clears and sets all relationships, 'add' appends items
   */
  async mutateRelationships(
    docId: string,
    action: 'replace' | 'add',
    items: unknown[]
  ): Promise<void> {
    await this.postRelationships(docId, { action, items });
  }

  /**
   * Have the Durable Object make relationship fields link exactly the ids
   * asked for (`action: 'reconcile'`). The object plans against its shared
   * document and applies the plan in the same transaction, so concurrent
   * calls are serialised; planning on a copy here would not be.
   */
  async reconcileRelationshipFields(
    docId: string,
    fields: RelationshipFieldReconcile[]
  ): Promise<RelationshipFieldReconcileResult[]> {
    const response = await this.postRelationships(docId, { action: 'reconcile', fields });
    const body = (await response.json()) as { results?: RelationshipFieldReconcileResult[] };
    if (!Array.isArray(body.results)) {
      throw new TypeError('Failed to reconcile relationships: the response has no results');
    }
    return body.results;
  }

  private postRelationships(docId: string, relationships: unknown): Promise<Response> {
    return this.post('/api/document', docId, { relationships }, 'mutate relationships');
  }

  /**
   * Have the Durable Object put the words of an Auto-Review suggestion in
   * place of those that it marks, unless they have changed since the review.
   * The object looks at its shared document and changes it in one step, so
   * nobody's edit falls in between, as it could with a copy here.
   */
  async acceptSuggestion(
    docId: string,
    suggestionId: string,
    replacement: string
  ): Promise<AcceptOutcome> {
    const response = await this.post(
      '/api/accept-suggestion',
      docId,
      { suggestionId, replacement },
      'accept the suggestion'
    );
    return ((await response.json()) as { outcome: AcceptOutcome }).outcome;
  }

  /** Send a change to the project's Durable Object. Throws when it wasn't made. */
  private async post(path: string, docId: string, body: object, what: string): Promise<Response> {
    const parts = stripTrailingSlashes(docId).split(':');
    if (parts.length < 2) {
      throw new Error(`Invalid docId format: ${docId}`);
    }

    const username = parts[0];
    const slug = parts[1];
    const stub = getDoStub(this.ctx.env, username, slug);

    const response = await stub.fetch(
      new Request(`https://yjs-do${path}?documentId=${encodeURIComponent(docId)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.ctx.authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      })
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to ${what}: ${response.status} ${errorText}`);
    }
    return response;
  }

  /**
   * Replace all elements in a project (via DO HTTP API)
   */
  async replaceAllElements(
    username: string,
    slug: string,
    elements: unknown[],
    allowEmpty?: boolean
  ): Promise<void> {
    const docId = `${username}:${slug}:elements`;
    const stub = getDoStub(this.ctx.env, username, slug);

    const response = await stub.fetch(
      new Request(`https://yjs-do/api/elements?documentId=${encodeURIComponent(docId)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.ctx.authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'replace_all', elements, allowEmpty }),
      })
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to replace elements: ${response.status} ${errorText}`);
    }
  }

  /**
   * Insert an element at a specific position
   */
  async insertElement(
    username: string,
    slug: string,
    element: unknown,
    position?: number
  ): Promise<void> {
    const docId = `${username}:${slug}:elements`;
    const stub = getDoStub(this.ctx.env, username, slug);

    const response = await stub.fetch(
      new Request(`https://yjs-do/api/elements?documentId=${encodeURIComponent(docId)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.ctx.authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'insert', element, position }),
      })
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to insert element: ${response.status} ${errorText}`);
    }
  }

  /**
   * Update an element by ID
   */
  async updateElement(
    username: string,
    slug: string,
    elementId: string,
    element: unknown
  ): Promise<void> {
    const docId = `${username}:${slug}:elements`;
    const stub = getDoStub(this.ctx.env, username, slug);

    const response = await stub.fetch(
      new Request(`https://yjs-do/api/elements?documentId=${encodeURIComponent(docId)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.ctx.authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'update', elementId, element }),
      })
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to update element: ${response.status} ${errorText}`);
    }
  }

  /**
   * Delete an element by ID
   */
  async deleteElement(username: string, slug: string, elementId: string): Promise<void> {
    const docId = `${username}:${slug}:elements`;
    const stub = getDoStub(this.ctx.env, username, slug);

    const response = await stub.fetch(
      new Request(`https://yjs-do/api/elements?documentId=${encodeURIComponent(docId)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.ctx.authToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'delete', elementId }),
      })
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to delete element: ${response.status} ${errorText}`);
    }
  }

  /**
   * Create a wrapper around JSON data that mimics Y.Doc interface
   */
  private createDocumentWrapper(data: Record<string, unknown>): WorkerYjsDocument {
    return {
      doc: {
        getMap: (name: string): WorkerYMap => {
          const mapData = (data[name] as Record<string, unknown>) || {};
          return this.createMapWrapper(mapData);
        },
        getArray: (name: string): WorkerYArray => {
          const arrayData = (data[name] as unknown[]) || [];
          return this.createArrayWrapper(arrayData);
        },
        getXmlFragment: (name: string): WorkerXmlFragment | undefined => {
          // prosemirror content is serialized as string by the DO
          const xmlString = data[name] as string | undefined;
          if (!xmlString) return undefined;
          return this.createXmlFragmentWrapper(xmlString);
        },
        share: { keys: () => Object.keys(data) },
      },
    };
  }

  /**
   * Create a Y.Map-like wrapper around plain object
   */
  private createMapWrapper(data: Record<string, unknown>): WorkerYMap {
    return {
      forEach: (fn: (value: unknown, key: string) => void): void => {
        for (const [key, value] of Object.entries(data)) {
          fn(value, key);
        }
      },
      get: (key: string): unknown => data[key],
      has: (key: string): boolean => key in data,
    };
  }

  /**
   * Create a Y.Array-like wrapper around plain array
   */
  private createArrayWrapper(data: unknown[]): WorkerYArray {
    return {
      forEach: (fn: (value: unknown, index: number) => void): void => {
        data.forEach((value, index) => fn(value, index));
      },
      length: data.length,
    };
  }

  /**
   * Create a Y.XmlFragment-like wrapper around XML string
   */
  private createXmlFragmentWrapper(xmlString: string): WorkerXmlFragment {
    return {
      toString: (): string => xmlString,
      length: xmlString.length > 0 ? 1 : 0, // Non-zero if has content
    };
  }
}

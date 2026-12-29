/**
 * Per-document revision manifest.
 *
 * Reports the current server revision of every document in a project: the tree,
 * the chapters and the worldbuilding entries, also those in the Trash. A client
 * can skip WebSocket syncs for documents whose revision it has already seen,
 * and notices when the server has lost something that the client still has. Two
 * runtimes are supported behind one signature:
 *
 *  - **Bun/Node**: reads each document's newest LevelDB update via
 *    `yjsService.getDocumentRevisions` (one reverse scan per document, no
 *    document loaded).
 *  - **Cloudflare Workers**: asks the project's Durable Object for the same
 *    data through its HTTP API (`GET /api/revisions`), which enumerates the
 *    project's documents and reads one storage row of each.
 *
 * The token is opaque to callers — only ever compared to a token previously
 * received from the *same* deployment.
 */

import type { DocumentManifest } from '../types/document-revision.types';
import type { DurableObjectNamespace } from '../types/cloudflare';
import { listProjectDocuments } from '../utils/project-documents';

/** Minimal env bindings needed to reach the project's Durable Object. */
export interface RevisionEnv {
  YJS_PROJECTS?: DurableObjectNamespace;
}

/** True when running on Cloudflare Workers (DO bindings present). */
function isCloudflareRuntime(env?: Partial<RevisionEnv>): boolean {
  return Boolean(env?.YJS_PROJECTS);
}

/**
 * Return the revision token for every document in a project.
 *
 * A document that has never been persisted reports `revision: null`; a document
 * whose revision could not be read reports `unknown: true` so callers sync it
 * instead of skipping it. Also names the documents that could not be written.
 */
export async function getProjectDocumentRevisions(
  username: string,
  slug: string,
  env?: Partial<RevisionEnv>,
  authToken = ''
): Promise<DocumentManifest> {
  if (isCloudflareRuntime(env)) {
    return getWorkerDocumentRevisions(username, slug, env, authToken);
  }

  const { yjsService } = await import('./yjs.service');
  const projectKey = `${username}:${slug}`;
  const { doc } = await yjsService.getDocument(`${projectKey}:elements/`);
  const documentIds = listProjectDocuments(projectKey, doc);
  return {
    documents: await yjsService.getDocumentRevisions(username, slug, documentIds),
    unsaved: await yjsService.getUnsavedDocuments(username, slug),
  };
}

/**
 * Cloudflare path: one internal call to the project's Durable Object, which
 * enumerates its own `elements` doc and reports a revision row per document.
 * A single call covers the whole project, so the client never opens a socket
 * (or makes a per-document request) just to discover nothing changed.
 */
async function getWorkerDocumentRevisions(
  username: string,
  slug: string,
  env: Partial<RevisionEnv> | undefined,
  authToken: string
): Promise<DocumentManifest> {
  const namespace = env?.YJS_PROJECTS;
  if (!namespace) return { documents: [] };

  const projectKey = `${username}:${slug}`;
  const stub = namespace.get(namespace.idFromName(projectKey));
  const docId = `${username}:${slug}:elements`;

  // A failure must not look like an answer: the route turns it into a 500, and
  // the client then syncs everything and calls nothing saved.
  const response = await stub.fetch(
    new Request(`https://yjs-do/api/revisions?documentId=${encodeURIComponent(docId)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${authToken}` },
    })
  );
  if (!response.ok) {
    throw new Error(
      `Revision manifest for ${projectKey} failed: ${response.status} ${await response.text()}`
    );
  }
  const data = (await response.json()) as Partial<DocumentManifest>;
  return { ...data, documents: data.documents ?? [] };
}

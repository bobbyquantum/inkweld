import { mock, spyOn } from 'bun:test';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import type * as Y from 'yjs';
import { Y_MESSAGE_SYNC } from '../src/utils/yjs-document-utils';
import type { StorageDouble } from './do-storage-double';

/**
 * Runs the project's Durable Object under Bun: its base class comes from
 * `cloudflare:workers`, which only exists in Cloudflare's runtime.
 */

const SECRET = 'test-database-key-long-enough-for-hmac-32';

/** Who owns the project, and works on it in these tests. */
const OWNER = { userId: 'owner-1', username: 'alice' };

/** The project's id in the database. */
const PROJECT_DB_ID = 'project-1';

/** What the runtime keeps of a sleeping object's socket: "limited to 16,384 bytes (16 KB)". */
const ATTACHMENT_LIMIT = 16_384;

/** What the tests use of the Durable Object. */
export interface ProjectObject {
  fetch(request: Request): Promise<Response>;
  webSocketMessage(ws: unknown, message: ArrayBuffer | string): Promise<void>;
  webSocketClose(ws: unknown): Promise<void>;
  webSocketError(ws: unknown, error: unknown): Promise<void>;
  alarm(): Promise<void>;
}

/** A socket that the runtime kept open while the object hibernated. */
export class HibernatedSocket {
  readyState: number = WebSocket.OPEN;
  readonly sent: unknown[] = [];
  readonly closes: { code?: number; reason?: string }[] = [];
  private attachment: unknown;

  constructor(documentId: string, attachment: Record<string, unknown> = {}) {
    this.attachment = {
      documentId,
      authenticated: true,
      canWrite: true,
      projectDbId: PROJECT_DB_ID,
      ...OWNER,
      ...attachment,
    };
  }

  send(data: unknown): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closes.push({ code, reason });
    this.readyState = WebSocket.CLOSING;
  }

  serializeAttachment(attachment: unknown): void {
    const { length } = JSON.stringify(attachment);
    if (length > ATTACHMENT_LIMIT) throw new Error(`Attachment too large: ${length}`);
    this.attachment = structuredClone(attachment);
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }
}

type ProjectObjectClass = new (state: unknown, env: unknown) => ProjectObject;

/** Everything a test file needs, once in `beforeAll`; `restore()` in `afterAll`. */
export async function yjsDoHarness() {
  void mock.module('cloudflare:workers', () => ({
    DurableObject: class {
      constructor(
        readonly ctx: unknown,
        readonly env: unknown
      ) {}
    },
  }));
  (globalThis as Record<string, unknown>).WebSocketRequestResponsePair = class {
    constructor(
      readonly request: string,
      readonly response: string
    ) {}
  };

  const { projectService } = await import('../src/services/project.service');
  const { userService } = await import('../src/services/user.service');
  const { YjsProject } = (await import('../src/durable-objects/yjs-project.do')) as unknown as {
    YjsProject: ProjectObjectClass;
  };
  /** The addresses at which there is a project: all of them unless a test says otherwise. */
  const addresses: { slugs: string[] | null } = { slugs: null };
  const spies = [
    spyOn(projectService, 'findByUsernameAndSlug').mockImplementation((_db, _username, slug) =>
      Promise.resolve(
        !addresses.slugs || addresses.slugs.includes(slug)
          ? ({ id: PROJECT_DB_ID, userId: OWNER.userId } as never)
          : undefined
      )
    ),
    spyOn(userService, 'findById').mockResolvedValue({
      id: OWNER.userId,
      username: OWNER.username,
      enabled: true,
      approved: true,
      sessionsValidFrom: null,
    } as never),
  ];

  return {
    addresses,
    /** The object, just woken up over this storage, with these sockets open. */
    wake: (storage: StorageDouble, sockets: HibernatedSocket[] = []): ProjectObject =>
      new YjsProject(
        { storage, getWebSockets: () => sockets, setWebSocketAutoResponse: () => {} },
        { DATABASE_KEY: SECRET, DB: {} }
      ),
    restore: () => {
      for (const spy of spies) spy.mockRestore();
    },
  };
}

async function signJwt(payload: Record<string, unknown>): Promise<string> {
  const encoder = new TextEncoder();
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = btoa(JSON.stringify(payload));
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`${header}.${body}`));
  return `${header}.${body}.${btoa(String.fromCodePoint(...new Uint8Array(signature)))}`;
}

/** What the project's owner signs in with. */
export const ownerToken = () => signJwt({ ...OWNER, exp: Math.floor(Date.now() / 1000) + 3600 });

/** A request of the project's owner to its object. */
export async function ownerRequest(
  path: string,
  documentId: string,
  query: Record<string, string> = {},
  init: RequestInit = {}
): Promise<Request> {
  const url = new URL(`https://yjs-do${path}`);
  url.search = new URLSearchParams({ documentId, ...query }).toString();
  return new Request(url, {
    ...init,
    headers: { Authorization: `Bearer ${await ownerToken()}` },
  });
}

/** A Yjs update as an app sends it, and as it is stored. */
export function updateFrame(update: Uint8Array): Uint8Array<ArrayBuffer> {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, Y_MESSAGE_SYNC);
  syncProtocol.writeUpdate(encoder, update);
  return encoding.toUint8Array(encoder);
}

/** The frames that `change` makes of `doc`, one for each transaction. */
export function framesOf(doc: Y.Doc, change: () => void): Uint8Array<ArrayBuffer>[] {
  const frames: Uint8Array<ArrayBuffer>[] = [];
  const collect = (update: Uint8Array) => frames.push(updateFrame(update));
  doc.on('update', collect);
  change();
  doc.off('update', collect);
  return frames;
}

/** Send what `change` does to this device's copy, and let the object store it. */
export async function sendChange(
  object: ProjectObject,
  ws: HibernatedSocket,
  copy: Y.Doc,
  change: () => void
): Promise<void> {
  for (const frame of framesOf(copy, change)) await object.webSocketMessage(ws, frame.buffer);
  await Bun.sleep(1);
}

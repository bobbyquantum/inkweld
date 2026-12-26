import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';

import { serverHoldsDocument } from './server-copy';

const MESSAGE_SYNC = 0;
const SYNC_STEP_2 = 1;
const SYNC_UPDATE = 2;

// The global mock has no message handlers, and these are what is tested here.
let RealProvider: typeof WebsocketProvider;
beforeAll(async () => {
  ({ WebsocketProvider: RealProvider } =
    await vi.importActual<typeof import('y-websocket')>('y-websocket'));
});

/** A sync message as the server sends it. */
function message(kind: number, update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  encoding.writeVarUint(encoder, kind);
  encoding.writeVarUint8Array(encoder, update);
  return encoding.toUint8Array(encoder);
}

/** The server's answer to a request for everything it has of `server`. */
const copyOf = (server: Y.Doc) =>
  message(SYNC_STEP_2, Y.encodeStateAsUpdate(server));

/** Hand a message to the provider the way y-websocket does. */
function receive(
  provider: WebsocketProvider,
  data: Uint8Array,
  fromServer = true
): void {
  const decoder = decoding.createDecoder(data);
  const type = decoding.readVarUint(decoder);
  provider.messageHandlers[type](
    encoding.createEncoder(),
    decoder,
    provider,
    fromServer,
    type
  );
}

describe('serverHoldsDocument', () => {
  let doc: Y.Doc;
  let server: Y.Doc;
  let provider: WebsocketProvider;
  let send: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    doc = new Y.Doc();
    server = new Y.Doc();
    provider = new RealProvider('ws://server.test', 'room', doc, {
      connect: false,
      disableBc: true,
    });
    send = vi.fn();
    provider.ws = { send, close: vi.fn() } as unknown as WebSocket;
    doc.getText('text').insert(0, 'Chapter five');
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc));
  });

  afterEach(() => {
    provider.destroy();
    vi.useRealTimers();
  });

  it('asks for everything and is true when nothing is missing', async () => {
    server.getText('text').insert(0, 'From someone else. ');

    const held = serverHoldsDocument(provider, 1000);
    expect(send).toHaveBeenCalledWith(Uint8Array.of(0, 0, 1, 0));
    receive(provider, copyOf(server));

    await expect(held).resolves.toBe(true);
  });

  it('is false when the server lacks something written here', async () => {
    doc.getText('text').insert(0, 'Refused: ');

    const held = serverHoldsDocument(provider, 1000);
    receive(provider, copyOf(server));

    await expect(held).resolves.toBe(false);
  });

  it('is false when the server lacks a deletion', async () => {
    doc.getText('text').delete(0, 8);

    const held = serverHoldsDocument(provider, 1000);
    receive(provider, copyOf(server));

    await expect(held).resolves.toBe(false);
  });

  it("doesn't count a piece the server can't use yet", async () => {
    const before = Y.encodeStateVector(doc);
    doc.getText('text').insert(12, ' and more');
    const halfServer = new Y.Doc();
    Y.applyUpdate(halfServer, Y.encodeStateAsUpdate(doc, before));

    const held = serverHoldsDocument(provider, 1000);
    receive(provider, copyOf(halfServer));

    await expect(held).resolves.toBe(false);
  });

  it("doesn't take another tab's copy for the server's", async () => {
    doc.getText('text').insert(0, 'Refused: ');

    const held = serverHoldsDocument(provider, 1000);
    receive(provider, copyOf(doc), false);
    receive(provider, copyOf(server));

    await expect(held).resolves.toBe(false);
  });

  it('lets edits of others through while it waits', async () => {
    const before = Y.encodeStateVector(server);
    server.getText('text').insert(0, 'Live: ');

    const held = serverHoldsDocument(provider, 1000);
    receive(
      provider,
      message(SYNC_UPDATE, Y.encodeStateAsUpdate(server, before))
    );
    receive(provider, copyOf(server));

    await expect(held).resolves.toBe(true);
    expect(doc.getText('text').toJSON()).toBe('Live: Chapter five');
  });

  it('gives the messages back to the provider afterwards', async () => {
    const original = provider.messageHandlers[MESSAGE_SYNC];

    const held = serverHoldsDocument(provider, 1000);
    expect(provider.messageHandlers[MESSAGE_SYNC]).not.toBe(original);
    receive(provider, copyOf(server));
    await held;

    expect(provider.messageHandlers[MESSAGE_SYNC]).toBe(original);
  });

  it('rejects when the connection closes before the answer', async () => {
    const held = serverHoldsDocument(provider, 1000);
    provider.emit('connection-close', [null, provider]);

    await expect(held).rejects.toThrow('Connection closed');
  });

  it('rejects when there is no connection any more', async () => {
    provider.ws = null;

    await expect(serverHoldsDocument(provider, 1000)).rejects.toThrow(
      'Connection closed'
    );
  });

  it('rejects when the server never answers', async () => {
    vi.useFakeTimers();
    const held = serverHoldsDocument(provider, 1000);
    const assertion = expect(held).rejects.toThrow('in time');
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
  });
});

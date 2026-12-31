import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import {
  encodePresenceFrame,
  PRESENCE_MSG_HELLO,
  PRESENCE_MSG_LEAVE,
  PRESENCE_MSG_SNAPSHOT,
  readPresenceMessage,
  writeHello,
  writeUpdate,
  Y_MESSAGE_PRESENCE,
  type DecodedPresenceMessage,
  type PresenceSession,
  type PresenceUpdateFields,
} from '@inkweld/presence';
import { createDecoder, readVarUint } from 'lib0/decoding';
import { StorageDouble } from './do-storage-double';
import { HibernatedSocket, ownerRequest, yjsDoHarness, type ProjectObject } from './yjs-do-harness';

/**
 * Who is there, on a Cloudflare server. The object of a project sleeps after a
 * few quiet seconds and forgets everything, while the sockets stay open and
 * nobody says Hello again. `sleep()` is such a moment: a new object with the
 * same sockets.
 */

const TREE = 'alice:proj:elements';

const chapter = (elementId: string): PresenceUpdateFields => ({
  location: { kind: 'document', documentId: elementId },
});

/** What an app was told about who is there. */
function presenceMessages(sent: unknown[]): DecodedPresenceMessage[] {
  return sent.flatMap((frame) => {
    if (!(frame instanceof Uint8Array)) return [];
    const decoder = createDecoder(frame);
    return readVarUint(decoder) === Y_MESSAGE_PRESENCE ? [readPresenceMessage(decoder)] : [];
  });
}

/** An app that has the project open, and what it shows of the others. */
class Person extends HibernatedSocket {
  constructor(
    readonly name: string,
    readonly sessionId = `session-of-${name}`
  ) {
    super(TREE, { userId: `id-of-${name}`, username: name });
  }

  hello(): Uint8Array {
    return encodePresenceFrame((encoder) =>
      writeHello(encoder, {
        sessionId: this.sessionId,
        user: { id: `id-of-${this.name}`, username: this.name, color: '#123456' },
        status: 'active',
        location: { kind: 'elements' },
        lastActivityAt: 1,
      })
    );
  }

  /** The list of the others, kept from all messages as the app keeps it. */
  private others(): Map<string, PresenceSession> {
    const others = new Map<string, PresenceSession>();
    for (const message of presenceMessages(this.sent)) {
      if (message.type === PRESENCE_MSG_SNAPSHOT) {
        others.clear();
        for (const session of message.sessions) others.set(session.sessionId, session);
      } else if (message.type === PRESENCE_MSG_HELLO) {
        others.set(message.session.sessionId, message.session);
      } else if (message.type === PRESENCE_MSG_LEAVE) {
        others.delete(message.sessionId);
      } else {
        const known = others.get(message.sessionId);
        if (known)
          others.set(message.sessionId, { ...known, ...message.fields } as PresenceSession);
      }
    }
    return others;
  }

  /** Who else is there, and where: "bob@elements". */
  sees(): string[] {
    return Array.from(this.others().values(), ({ user, location }) => {
      const place = location.kind === 'document' ? location.documentId : location.kind;
      return `${user.username}@${place}`;
    }).sort((a, b) => a.localeCompare(b));
  }

  /** What `name` has selected. */
  selectionOf(name: string): PresenceSession['selection'] {
    return Array.from(this.others().values()).find(({ user }) => user.username === name)?.selection;
  }
}

describe('presence on a Cloudflare server', () => {
  let harness: Awaited<ReturnType<typeof yjsDoHarness>>;
  let sockets: HibernatedSocket[];
  let object: ProjectObject;
  let alice: Person;
  let bob: Person;

  beforeAll(async () => {
    harness = await yjsDoHarness();
  });

  afterAll(() => {
    harness.restore();
  });

  /** The object has slept, and wakes up. */
  const sleep = () => {
    object = harness.wake(new StorageDouble(), sockets);
  };

  const enter = async (person: Person) => {
    sockets.push(person);
    await object.webSocketMessage(person, person.hello().slice().buffer);
  };

  const tell = (person: Person, fields: PresenceUpdateFields) =>
    object.webSocketMessage(
      person,
      encodePresenceFrame((encoder) => writeUpdate(encoder, person.sessionId, fields)).slice()
        .buffer
    );

  /** Close a socket; the runtime doesn't list one whose end it reports. */
  const leave = (person: HibernatedSocket) => {
    person.readyState = WebSocket.CLOSED;
    sockets = sockets.filter((socket) => socket !== person);
    return person;
  };

  beforeEach(async () => {
    sockets = [];
    sleep();
    alice = new Person('alice');
    bob = new Person('bob');
    await enter(alice);
    await enter(bob);
    expect([alice.sees(), bob.sees()]).toEqual([['bob@elements'], ['alice@elements']]);
  });

  it('shows somebody who arrives after a quiet while who is there, and the others who has come', async () => {
    await tell(bob, chapter('chapter-1'));
    sleep();
    const carol = new Person('carol');

    await enter(carol);

    expect(carol.sees()).toEqual(['alice@elements', 'bob@chapter-1']);
    expect(alice.sees()).toEqual(['bob@chapter-1', 'carol@elements']);
    expect(bob.sees()).toEqual(['alice@elements', 'carol@elements']);
  });

  it('shows where somebody goes after a quiet while', async () => {
    sleep();

    await tell(bob, chapter('chapter-7'));

    expect(alice.sees()).toEqual(['bob@chapter-7']);
  });

  it.each(['webSocketClose', 'webSocketError'] as const)(
    'shows that somebody has left after a quiet while (%s)',
    async (end) => {
      leave(bob);
      sleep();

      await object[end](bob, new Error('gone'));

      expect(alice.sees()).toEqual([]);
      sleep();
      const carol = new Person('carol');
      await enter(carol);
      expect(carol.sees()).toEqual(['alice@elements']);
    }
  );

  it('forgets somebody who was removed from the project, though their app keeps the line open', async () => {
    const removal = await ownerRequest(
      '/api/revoke',
      TREE,
      {},
      { method: 'POST', body: JSON.stringify({ userId: 'id-of-bob', reason: 'removed' }) }
    );

    expect((await object.fetch(removal)).status).toBe(200);

    expect(alice.sees()).toEqual([]);
    sleep();
    const carol = new Person('carol');
    await enter(carol);
    expect(carol.sees()).toEqual(['alice@elements']);
  });

  it('keeps somebody who is back before the server has given up their old connection', async () => {
    const bobAgain = new Person('bob');
    await enter(bobAgain);
    expect(bobAgain.sees()).toEqual(['alice@elements']);
    sleep();

    await object.webSocketClose(leave(bob));

    expect(alice.sees()).toEqual(['bob@elements']);
    await tell(bobAgain, chapter('chapter-2'));
    expect(alice.sees()).toEqual(['bob@chapter-2']);
  });

  it('keeps what somebody has selected, unless it is too long to be kept', async () => {
    const cursor = {
      kind: 'prosemirror',
      documentId: 'chapter-1',
      anchor: new Uint8Array([1, 2]),
      head: new Uint8Array([3]),
    } as const;
    await tell(alice, { selection: cursor });
    await tell(bob, {
      ...chapter('chapter-3'),
      selection: {
        kind: 'canvas',
        elementId: 'map',
        selectedIds: Array.from({ length: 1000 }, () => crypto.randomUUID()),
      },
    });
    sleep();
    const carol = new Person('carol');

    await enter(carol);

    expect(carol.sees()).toEqual(['alice@elements', 'bob@chapter-3']);
    expect(carol.selectionOf('alice')).toEqual(cursor);
    expect(carol.selectionOf('bob')).toBeUndefined();
  });
});

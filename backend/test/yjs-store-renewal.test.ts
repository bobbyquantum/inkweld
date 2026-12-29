/**
 * What the server does after a write to a project's LevelDB store failed, as
 * on a full disk. LevelDB loses what it takes behind a write that broke off
 * half-way, for every document of the project, the next time it is opened. So
 * the documents stay in memory until the store was opened again and took each
 * of them whole.
 */

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

import { config } from '../src/config/env';
import { fileStorageService } from '../src/services/file-storage.service';
import { LEVELDB_COMPACT_THRESHOLD, YjsService } from '../src/services/yjs.service';
import { waitForSocket as until } from './ws-test-helper';

const USERNAME = 'diskuser';
const SLUG = 'novel';
const PROJECT_KEY = `${USERNAME}:${SLUG}`;
const docId = (name: string) => `${PROJECT_KEY}:${name}/`;

interface Store {
  getYDoc(name: string): Promise<unknown>;
  storeUpdate(name: string, update: Uint8Array): Promise<unknown>;
  flushDocument(name: string): Promise<unknown>;
  _transact(f: (db: unknown) => Promise<unknown>): Promise<unknown>;
  destroy(): Promise<unknown>;
}

interface Internals {
  docs: Map<string, unknown>;
  persistences: Map<string, Store>;
  damagedStores: Map<string, unknown>;
  getPersistenceForProject(username: string, slug: string): Promise<Store>;
}

/** The disk under the project's store. */
interface Disk {
  isFull: boolean;
  /** Its free space is reported wrongly, or somebody else takes it at once. */
  looksFree: boolean;
  opened: number;
  closed: number;
}

/**
 * A project's store on a disk that can be full. Like LevelDB, it keeps what
 * it takes after a refused write only until it is closed.
 */
function onDisk(real: Store, disk: Disk): Store {
  let isBroken = false;
  disk.opened++;
  return {
    getYDoc: (name) => real.getYDoc(name),
    storeUpdate: async (name, update) => {
      isBroken ||= disk.isFull;
      // y-leveldb logs an error and answers null.
      if (disk.isFull) return null;
      return isBroken ? 1 : real.storeUpdate(name, update);
    },
    flushDocument: (name) => real.flushDocument(name),
    _transact: (f) => real._transact(f),
    destroy: () => {
      disk.closed++;
      return real.destroy();
    },
  };
}

describe('YjsService after a write that failed', () => {
  const originalDataPath = config.dataPath;
  let tempRoot: string;
  let disk: Disk;
  let service: YjsService;

  const internals = () => service as unknown as Internals;
  const store = () => internals().persistences.get(PROJECT_KEY) as Store;
  const isRenewed = () => internals().damagedStores.size === 0;
  const lines = async (name: string) =>
    (await service.getDocument(docId(name))).doc.getArray<string>('lines');
  const write = async (name: string, text: string) => (await lines(name)).push([text]);

  /** A server whose stores are on `disk`. */
  function startServer(idleCleanupMs = 60_000): void {
    service = new YjsService(idleCleanupMs, 5);
    const open = internals().getPersistenceForProject.bind(service);
    const known = new Set<Store>();
    internals().getPersistenceForProject = async (username, slug) => {
      const opened = await open(username, slug);
      if (known.has(opened)) return opened;
      const wrapped = onDisk(opened, disk);
      known.add(wrapped);
      internals().persistences.set(`${username}:${slug}`, wrapped);
      return wrapped;
    };
  }

  /** The lines of a document that the server finds in the store after a restart. */
  async function storedLines(name: string): Promise<string[]> {
    await service.cleanup();
    startServer();
    return (await lines(name)).toArray();
  }

  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(path.join(tmpdir(), 'inkweld-yjs-renewal-'));
    config.dataPath = tempRoot;
    (fileStorageService as unknown as { basePath: string }).basePath = tempRoot;
    disk = { isFull: false, looksFree: false, opened: 0, closed: 0 };
    spyOn(fileStorageService, 'assertProjectWritable').mockImplementation(async () => {
      if (disk.isFull && !disk.looksFree) throw new Error('no space left on device');
    });
    startServer();
  });

  afterEach(async () => {
    await service.cleanup();
    (fileStorageService.assertProjectWritable as unknown as { mockRestore(): void }).mockRestore();
    config.dataPath = originalDataPath;
    (fileStorageService as unknown as { basePath: string }).basePath = originalDataPath;
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('stores every document whole once the disk has room, also one whose writes went well', async () => {
    await write('one', 'before');
    await write('two', 'before');

    disk.isFull = true;
    await write('one', 'on the full disk');
    await until(() => !isRenewed());
    disk.isFull = false;
    await write('two', 'right after');
    await until(isRenewed);
    await write('one', 'later');

    expect(await service.getUnsavedDocuments(USERNAME, SLUG)).toEqual([]);
    expect(await storedLines('one')).toEqual(['before', 'on the full disk', 'later']);
    expect((await lines('two')).toArray()).toEqual(['before', 'right after']);
  });

  it('goes on reading from the open store while the disk is full', async () => {
    await write('two', 'stored long ago');
    expect(await storedLines('one')).toEqual([]);
    disk.closed = 0;

    disk.isFull = true;
    await write('one', 'on the full disk');
    await until(() => !isRenewed());
    await Bun.sleep(30);

    expect((await lines('two')).toArray()).toEqual(['stored long ago']);
    expect(disk.closed).toBe(0);
    expect(await service.getUnsavedDocuments(USERNAME, SLUG)).toEqual([
      `${PROJECT_KEY}:one`,
      `${PROJECT_KEY}:two`,
    ]);
  });

  it('keeps an idle document in memory until it is stored', async () => {
    startServer(10);
    disk.isFull = true;
    await write('one', 'on the full disk');
    await Bun.sleep(60);
    expect(internals().docs.has(docId('one'))).toBe(true);

    disk.isFull = false;
    await until(() => internals().docs.size === 0 && internals().persistences.size === 0);
    expect(await storedLines('one')).toEqual(['on the full disk']);
  });

  it('stores what is written while the store is closed for a moment', async () => {
    await write('one', 'before');
    const close = store().destroy;
    store().destroy = async () => {
      await write('one', 'while it closes');
      return close();
    };

    disk.isFull = true;
    await write('one', 'on the full disk');
    await until(() => !isRenewed());
    disk.isFull = false;
    await until(isRenewed);

    expect(await storedLines('one')).toEqual(['before', 'on the full disk', 'while it closes']);
  });

  it('lets a document that is being loaded finish before it closes the store', async () => {
    await write('two', 'stored long ago');
    expect(await storedLines('one')).toEqual([]);
    disk.closed = 0;
    const read = store().getYDoc;
    const { promise: isReadable, resolve: letRead } = Promise.withResolvers<void>();
    store().getYDoc = async (name) => {
      await isReadable;
      return read(name);
    };

    disk.isFull = true;
    await write('one', 'on the full disk');
    await until(() => !isRenewed());
    const loading = lines('two');
    disk.isFull = false;
    await Bun.sleep(30);
    expect(disk.closed).toBe(0);

    letRead();
    expect((await loading).toArray()).toEqual(['stored long ago']);
    await until(isRenewed);
    expect(disk.closed).toBe(1);
  });

  it('tries again when the new store refuses the documents as well', async () => {
    await lines('one');
    disk.isFull = true;
    disk.looksFree = true;
    await write('one', 'on the full disk');
    await until(() => disk.opened === 3);
    expect(isRenewed()).toBe(false);

    disk.isFull = false;
    await until(isRenewed);
    expect(await storedLines('one')).toEqual(['on the full disk']);
  });

  it('renews the store after a compaction that failed', async () => {
    const one = await lines('one');
    // y-leveldb logs an error and answers null.
    store().flushDocument = () => Promise.resolve(null);
    for (let i = 0; i < LEVELDB_COMPACT_THRESHOLD; i++) one.push([`line ${i}`]);
    await until(() => disk.opened === 2 && isRenewed());

    expect(await storedLines('one')).toHaveLength(LEVELDB_COMPACT_THRESHOLD);
  });

  it('stores what is waiting when the server closes its stores', async () => {
    service = new YjsService(60_000, 60_000);
    await lines('one');
    store().storeUpdate = () => Promise.resolve(null);
    await write('one', 'on the full disk');

    expect(await storedLines('one')).toEqual(['on the full disk']);
  });

  it('renames a project only when everything of it is stored', async () => {
    await lines('one');
    disk.isFull = true;
    await write('one', 'on the full disk');

    await expect(service.renameProject(USERNAME, SLUG, 'renamed')).rejects.toThrow(
      `Changes of ${PROJECT_KEY} could not be stored yet`
    );
    expect(internals().docs.has(docId('one'))).toBe(true);

    disk.isFull = false;
    await service.renameProject(USERNAME, SLUG, 'renamed');
    expect(internals().docs.size).toBe(0);
    expect(await storedLines('one')).toEqual(['on the full disk']);
  });

  it('forgets a deleted project', async () => {
    await lines('one');
    disk.isFull = true;
    await write('one', 'on the full disk');
    await until(() => !isRenewed());

    await service.destroyProject(USERNAME, SLUG);
    expect(isRenewed()).toBe(true);
    await fs.rm(path.join(tempRoot, USERNAME, SLUG), { recursive: true });
    disk.isFull = false;
    await Bun.sleep(30);
    expect(internals().persistences.size).toBe(0);
    expect(await fs.readdir(path.join(tempRoot, USERNAME))).toEqual([]);
  });
});

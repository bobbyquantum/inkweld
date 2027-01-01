import { computed, Injectable, type OnDestroy, signal } from '@angular/core';
import { forEachSequential, mapSequential } from '@inkweld/async';
import { appUrl } from '@utils/app-base';
import { djb2Hex } from '@utils/schema-hash';
import { serverAddress } from '@utils/server-address';
import { stripTrailingSlashes } from '@utils/string-utils';
import { Subject } from 'rxjs';

import { environment } from '../../../environments/environment';

/**
 * Server version information for compatibility checking
 */
export interface ServerVersionInfo {
  /** Server version string (e.g., "0.1.0") */
  serverVersion: string;

  /** API protocol version number */
  protocolVersion: number;

  /** Minimum client version required by the server */
  minClientVersion: string;

  /** When this version info was last checked */
  lastCheckedAt: string;
}

/**
 * Cloud storage providers supported by Cloud Sync mode.
 * Each provider has its own connect flow (OAuth, or a server address plus
 * app password for self-hosted Nextcloud) and file API adapter.
 */
export type CloudProvider =
  'dropbox' | 'nextcloud' | 'google-drive' | 'onedrive';

/**
 * How the app stores and syncs data for a configuration:
 * - `local`: browser storage only (Browser mode)
 * - `cloud`: browser storage mirrored to the user's own cloud storage
 *   (Cloud Sync mode). No Inkweld server, no Inkweld account.
 * - `server`: connected to an Inkweld Server
 */
export type StorageConfigType = 'local' | 'cloud' | 'server';

/**
 * Server/mode configuration for storage isolation
 */
export interface ServerConfig {
  /**
   * Unique ID: "local", an 8-character hash for servers (see
   * {@link StorageContextService.addServerConfig}), or
   * "cloud-{provider}-{accountHash}" for cloud sync configs. Never changes
   * once assigned: it names the profile's storage prefix.
   */
  id: string;

  /** Configuration type */
  type: StorageConfigType;

  /** Server URL (undefined for local and cloud modes) */
  serverUrl?: string;

  /** Cloud storage provider (cloud mode only) */
  cloudProvider?: CloudProvider;

  /**
   * Provider account identifier (cloud mode only). Opaque provider account id,
   * used to keep two accounts on the same provider in separate storage
   * contexts. Not the user's email.
   */
  cloudAccountId?: string;

  /** Human-readable account label shown in the UI, e.g. the account email */
  cloudAccountLabel?: string;

  /** User-friendly display name, e.g., "My Writing Server" or "Work Instance" */
  displayName?: string;

  /**
   * Set on a connection whose projects were copied to another connection
   * (e.g. Browser upgraded to a server), so the history stays visible.
   */
  migratedTo?: MigrationRecord;

  /** Set on a connection that received projects from another connection */
  migratedFrom?: MigrationRecord;

  /** Cached user profile for this server/mode */
  userProfile?: {
    name: string;
    username: string;
    avatarUrl?: string;
  };

  /** Cached server version information for compatibility checking */
  versionInfo?: ServerVersionInfo;

  /** When this configuration was added */
  addedAt: string;

  /** Last time this configuration was used */
  lastUsedAt: string;
}

/**
 * App configuration with multi-server support
 */
export interface AppConfigV2 {
  /** Schema version for future migrations */
  version: 2;

  /** ID of the currently active configuration */
  activeConfigId: string;

  /** All known server/local configurations */
  configurations: ServerConfig[];
}

/**
 * True for modes with no Inkweld server behind them: local (Browser) mode and
 * cloud sync mode. Most call sites only care about this distinction, because
 * both store everything in the browser and never talk to an Inkweld API.
 */
export function isLocalOrCloudMode(
  mode: StorageConfigType | null | undefined
): boolean {
  return mode === 'local' || mode === 'cloud';
}

/** Display name for a Browser-mode connection */
export function getLocalConfigDisplayName(config: ServerConfig): string {
  return config.displayName?.trim() || 'Browser';
}

/** Human-readable provider names for display */
export function getCloudProviderDisplayName(provider: CloudProvider): string {
  switch (provider) {
    case 'dropbox':
      return 'Dropbox';
    case 'nextcloud':
      return 'Nextcloud';
    case 'google-drive':
      return 'Google Drive';
    case 'onedrive':
      return 'OneDrive';
  }
}

/** One hop in a connection's history: where projects came from or went */
export interface MigrationRecord {
  /** The other connection's id (it may since have been removed) */
  configId: string;
  /** Display name of the other connection at the time */
  displayName?: string;
  /** Username on the *destination* connection the projects were written under */
  username?: string;
  projectCount: number;
  /** ISO timestamp */
  at: string;
}

/** The day of a move, as this browser writes dates */
export function formatMigrationDate(record: MigrationRecord): string {
  const ms = Date.parse(record.at);
  if (Number.isNaN(ms)) return record.at;
  return new Date(ms).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** Outcome of {@link StorageContextService.moveProjectInContext} */
export interface ProjectMoveResult {
  /** Yjs databases copied to the new address */
  databasesMoved: number;
  /** Databases that could not be copied; their originals are kept */
  errors: string[];
}

/** What one connection (or an orphaned prefix) has stored on this device */
export interface ContextDataSummary {
  prefix: string;
  databases: string[];
  localStorageKeys: string[];
}

/** Where a project lives in a profile */
export interface ProjectAddress {
  username: string;
  slug: string;
}

/** What is read here of an entry in a profile's project list */
interface ListedProject extends ProjectAddress {
  title?: string;
  updatedDate?: string;
}

/**
 * A copy was refused because the target isn't empty: it is a profile already,
 * or still holds what an earlier profile left behind.
 */
export class ProfileNotEmptyError extends Error {
  constructor(configId: string) {
    super(`There is data stored for profile ${configId} already`);
    this.name = 'ProfileNotEmptyError';
  }
}

/**
 * Databases with the writer's own work that all projects of a profile share:
 * pictures and published files, versions, open tabs. A copy takes these and
 * no others. The rest (deletion records, sync marks, activations, caches) is
 * what this device noted about the old profile, and wrong in the new one: a
 * deletion record would delete that book from the cloud.
 */
const SHARED_CONTENT_DATABASES = new Set([
  'inkweld-media',
  'inkweld-snapshots',
  'documentCache',
]);

/** localStorage key (after the profile prefix) of a profile's project list */
const PROJECT_LIST_KEY = 'inkweld-local-projects';

/** Not copied as they are: the list is written last, the marks don't apply */
const UNCOPIED_KEYS = new Set([PROJECT_LIST_KEY, 'inkweld-migrated-projects']);

/**
 * localStorage key (after the profile prefix) that exists while a copy into a
 * profile still to be added is unfinished. What is stored next to it may be
 * thrown away; without it, nothing may.
 */
const UNFINISHED_COPY_KEY = 'inkweld-unfinished-copy';

/**
 * Pull the context prefix off a storage name: "local:", "srv:<hash>:" or
 * "cloud-<provider>-<hash>:". Returns null for unprefixed app-wide keys.
 */
export function extractContextPrefix(name: string): string | null {
  const match =
    /^(local:|local-[0-9a-f]+:|srv:[0-9a-f-]+:|cloud-[a-z0-9-]+?-[0-9a-f]+:)/.exec(
      name
    );
  return match ? match[1] : null;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB error'));
  });
}

interface StoredRecord {
  key: IDBValidKey;
  value: unknown;
}

interface StoreShape {
  name: string;
  keyPath: string | string[] | null;
  autoIncrement: boolean;
  indexes: {
    name: string;
    keyPath: string | string[];
    unique: boolean;
    multiEntry: boolean;
  }[];
}

/** Open `name` only if it already exists; never creates an empty shell */
export function openExistingDatabase(
  name: string
): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    let created = false;
    const request = indexedDB.open(name);
    request.onupgradeneeded = () => {
      // Only a database that did not exist gets here without a version bump
      created = true;
      request.transaction?.abort();
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = event => {
      if (created) {
        event.preventDefault();
        resolve(null);
      } else {
        reject(request.error ?? new Error(`Failed to open ${name}`));
      }
    };
  });
}

function createStores(db: IDBDatabase, shapes: StoreShape[]): void {
  for (const shape of shapes) {
    if (db.objectStoreNames.contains(shape.name)) continue;
    const store = db.createObjectStore(shape.name, {
      keyPath: shape.keyPath ?? undefined,
      autoIncrement: shape.autoIncrement,
    });
    for (const index of shape.indexes) {
      store.createIndex(index.name, index.keyPath, {
        unique: index.unique,
        multiEntry: index.multiEntry,
      });
    }
  }
}

/**
 * Copy an IndexedDB database to a new name: same version, same object stores
 * and indexes, every record. Records in stores with out-of-line keys keep
 * their original keys.
 *
 * If the target already exists it is merged into, never overwritten:
 * records of out-of-line autoIncrement stores (the `updates` of a document)
 * are appended under fresh keys, which is lossless for Yjs updates, and in
 * every other store a record is only added when its key is not taken.
 *
 * `pick` can change a record on its way or leave it out (null). Returns how
 * many records were copied.
 */
export async function cloneDatabase(
  sourceName: string,
  targetName: string,
  pick: (record: StoredRecord) => StoredRecord | null = record => record
): Promise<number> {
  let copied = 0;
  const source = await openExistingDatabase(sourceName);
  if (!source) throw new Error(`Database ${sourceName} is gone`);
  try {
    const shapes: StoreShape[] = Array.from(source.objectStoreNames).map(
      storeName => {
        const store = source
          .transaction(storeName, 'readonly')
          .objectStore(storeName);
        return {
          name: storeName,
          keyPath: store.keyPath,
          autoIncrement: store.autoIncrement,
          indexes: Array.from(store.indexNames).map(indexName => {
            const index = store.index(indexName);
            return {
              name: indexName,
              keyPath: index.keyPath,
              unique: index.unique,
              multiEntry: index.multiEntry,
            };
          }),
        };
      }
    );

    const existing = await openExistingDatabase(targetName);
    const merge = existing !== null;
    let version = source.version;
    if (existing) {
      const missing = shapes.some(
        shape => !existing.objectStoreNames.contains(shape.name)
      );
      version = missing ? existing.version + 1 : existing.version;
      existing.close();
    }

    const openTarget = indexedDB.open(targetName, version);
    openTarget.onupgradeneeded = () => createStores(openTarget.result, shapes);
    const target = await requestToPromise(openTarget);
    try {
      // Sequential: one readwrite transaction per store on the target database.
      await forEachSequential(shapes, async shape => {
        const records = (await readAll(source, shape.name)).flatMap(
          record => pick(record) ?? []
        );
        if (records.length === 0) return;
        await new Promise<void>((resolve, reject) => {
          const tx = target.transaction(shape.name, 'readwrite');
          const store = tx.objectStore(shape.name);
          for (const { key, value } of records) {
            if (!merge) {
              if (shape.keyPath) store.put(value);
              else store.put(value, key);
            } else if (!shape.keyPath && shape.autoIncrement) {
              store.add(value);
            } else {
              const request = shape.keyPath
                ? store.add(value)
                : store.add(value, key);
              // Key already taken: the target's own record wins
              request.onerror = event => {
                if (request.error?.name !== 'ConstraintError') return;
                event.preventDefault();
                event.stopPropagation();
              };
            }
          }
          tx.oncomplete = () => resolve();
          // Also follows a failed request, and only then has the cause
          tx.onabort = () =>
            reject(tx.error ?? new Error('IndexedDB write aborted'));
        });
        copied += records.length;
      });
    } finally {
      target.close();
    }
  } finally {
    source.close();
  }
  return copied;
}

/** Records in all stores of a database; 0 when there is no such database */
async function countRecords(dbName: string): Promise<number> {
  const db = await openExistingDatabase(dbName);
  if (!db) return 0;
  try {
    const stores = Array.from(db.objectStoreNames);
    if (stores.length === 0) return 0;
    const tx = db.transaction(stores, 'readonly');
    const counts = await Promise.all(
      stores.map(name => requestToPromise(tx.objectStore(name).count()))
    );
    return counts.reduce((sum, count) => sum + count, 0);
  } finally {
    db.close();
  }
}

/**
 * In every object store of `dbName`, move records whose string primary key is
 * `oldKey` or starts with `oldKey:` or `oldKey/` to the corresponding `newKey`
 * form, and rewrite any string field equal to `oldKey`. A missing database is
 * skipped.
 */
async function rekeyProjectRecords(
  dbName: string,
  oldKey: string,
  newKey: string
): Promise<void> {
  const names = await (async () => {
    if (!('databases' in indexedDB)) return [];
    try {
      return (await indexedDB.databases()).map(d => d.name ?? '');
    } catch {
      return [];
    }
  })();
  if (!names.includes(dbName)) return;
  const db = await requestToPromise(indexedDB.open(dbName));
  try {
    // Sequential: one transaction per store on the same database.
    await forEachSequential(
      Array.from(db.objectStoreNames),
      async storeName => {
        const records = await readAll(db, storeName);
        const moves = records.filter(
          r =>
            typeof r.key === 'string' &&
            (r.key === oldKey ||
              r.key.startsWith(`${oldKey}:`) ||
              r.key.startsWith(`${oldKey}/`))
        );
        if (moves.length === 0) return;
        const keyPath = db
          .transaction(storeName, 'readonly')
          .objectStore(storeName).keyPath;
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite');
          const store = tx.objectStore(storeName);
          for (const { key, value } of moves) {
            const nextKey = `${newKey}${(key as string).slice(oldKey.length)}`;
            const nextValue = rewriteKeyFields(
              value,
              oldKey,
              newKey,
              keyPath,
              nextKey
            );
            store.delete(key);
            if (keyPath) store.put(nextValue);
            else store.put(nextValue, nextKey);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () =>
            reject(tx.error ?? new Error('IndexedDB rekey failed'));
          tx.onabort = () =>
            reject(tx.error ?? new Error('IndexedDB rekey aborted'));
        });
      }
    );
  } finally {
    db.close();
  }
}

/** The records of a project in a database keyed like the one above. */
function recordsOf(projectKey: string): IDBKeyRange[] {
  return [`${projectKey}:`, `${projectKey}/`].map(start =>
    IDBKeyRange.bound(start, `${start}\uffff`)
  );
}

async function hasProjectRecords(
  dbName: string,
  projectKey: string
): Promise<boolean> {
  const db = await openExistingDatabase(dbName);
  if (!db) return false;
  try {
    const counts = await Promise.all(
      Array.from(db.objectStoreNames).flatMap(name =>
        recordsOf(projectKey).map(records =>
          requestToPromise(
            db.transaction(name, 'readonly').objectStore(name).count(records)
          )
        )
      )
    );
    return counts.some(count => count > 0);
  } finally {
    db.close();
  }
}

/** Delete a project's records from a database keyed like the one above. */
async function deleteProjectRecords(
  dbName: string,
  projectKey: string
): Promise<void> {
  const db = await openExistingDatabase(dbName);
  if (!db) return;
  try {
    const storeNames = Array.from(db.objectStoreNames);
    if (storeNames.length === 0) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      for (const name of storeNames) {
        for (const records of recordsOf(projectKey)) {
          tx.objectStore(name).delete(records);
        }
      }
      const fail = () =>
        reject(tx.error ?? new Error('IndexedDB delete failed'));
      tx.oncomplete = () => resolve();
      tx.onerror = fail;
      tx.onabort = fail;
    });
  } finally {
    db.close();
  }
}

/**
 * Move the cached project record (ProjectService's `projects` store, keyed by
 * `username/slug`) to its new key with the new address. A missing database or
 * record is skipped; a record already under the new key is kept.
 */
async function moveCachedProject(
  dbName: string,
  oldKey: string,
  newKey: string,
  address: ProjectAddress
): Promise<void> {
  const db = await openExistingDatabase(dbName);
  if (!db) return;
  try {
    if (!db.objectStoreNames.contains('projects')) return;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('projects', 'readwrite');
      const store = tx.objectStore('projects');
      const read = store.get(oldKey);
      read.onsuccess = () => {
        const cached = read.result as Record<string, unknown> | undefined;
        if (!cached) return;
        store.delete(oldKey);
        const write = store.add({ ...cached, ...address }, newKey);
        write.onerror = event => {
          if (write.error?.name !== 'ConstraintError') return;
          event.preventDefault();
          event.stopPropagation();
        };
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('Project cache move failed'));
      tx.onabort = () =>
        reject(tx.error ?? new Error('Project cache move aborted'));
    });
  } finally {
    db.close();
  }
}

/**
 * Move the list of a project's published files, whose files are among the
 * media, and join it with one that is there already.
 */
function movePublishedFiles(
  prefix: string,
  oldKey: string,
  newKey: string
): void {
  const read = (
    projectKey: string
  ): { id: string; projectId: string }[] | null => {
    const list = localStorage.getItem(`${prefix}${projectKey}:published-files`);
    try {
      return JSON.parse(list ?? '[]') as { id: string; projectId: string }[];
    } catch {
      return null;
    }
  };
  const files = read(oldKey);
  // Unparseable, now and at the next try: it stays where it is
  if (!files) return;
  const moved = files.map(file =>
    // In place of an id, the address says that only this device has the file
    file.projectId === oldKey ? { ...file, projectId: newKey } : file
  );
  if (moved.length > 0) {
    const others = (read(newKey) ?? []).filter(
      ({ id }) => !moved.some(file => file.id === id)
    );
    localStorage.setItem(
      `${prefix}${newKey}:published-files`,
      JSON.stringify([...others, ...moved])
    );
  }
  localStorage.removeItem(`${prefix}${oldKey}:published-files`);
}

/** How the names of what a project stores begin */
const PROJECT_NAME_FORMS: ((project: ProjectAddress) => string)[] = [
  ({ username, slug }) => `${username}/${slug}`,
  ({ username, slug }) => `${username}:${slug}`,
  ({ username, slug }) => `worldbuilding:${username}:${slug}`,
  ({ username, slug }) => projectTreeStateKey(username, slug),
];

/**
 * The name that something a project stores (a database, a key, an id) gets in
 * a copy. `renames` pairs each {@link PROJECT_NAME_FORMS} of the copied
 * projects with the new one. Null when it belongs to none of them.
 */
function nameInCopy(
  name: string,
  renames: [from: string, to: string][]
): string | null {
  for (const [from, to] of renames) {
    const rest = name.slice(from.length);
    // The next character tells "novel" from "novel-2"
    if (!name.startsWith(from) || !/^([:/]|$)/.test(rest)) continue;
    // The key of a chapter's version goes on with the chapter's id, which
    // holds the address once more
    const id = rest.slice(1);
    return `${to}${rest.slice(0, 1)}${nameInCopy(id, renames) ?? id}`;
  }
  return null;
}

/**
 * A record of one of the {@link SHARED_CONTENT_DATABASES} for the copy. Null
 * when its project isn't copied: what a deleted project left behind would
 * turn up in a project with the same address.
 */
function recordInCopy(
  { key, value }: StoredRecord,
  renames: [from: string, to: string][]
): StoredRecord | null {
  const newKey = typeof key === 'string' ? nameInCopy(key, renames) : null;
  if (newKey === null) return null;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { key: newKey, value };
  }
  const copy: Record<string, unknown> = { ...value };
  for (const field of ['id', 'projectKey', 'documentId']) {
    const name = copy[field];
    if (typeof name === 'string')
      copy[field] = nameInCopy(name, renames) ?? name;
  }
  return { key: newKey, value: copy };
}

function rewriteKeyFields(
  value: unknown,
  oldKey: string,
  newKey: string,
  keyPath: string | string[] | null,
  nextKey: string
): unknown {
  // Arrays (e.g. the saved tab list) hold no project key fields; spreading
  // one into an object would turn it into {0: …, 1: …}.
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return value;
  const out: Record<string, unknown> = {
    ...(value as Record<string, unknown>),
  };
  for (const [field, v] of Object.entries(out)) {
    if (typeof v !== 'string') continue;
    if (v === oldKey) out[field] = newKey;
    else if (v.startsWith(`${oldKey}:`))
      out[field] = `${newKey}${v.slice(oldKey.length)}`;
  }
  if (typeof keyPath === 'string') out[keyPath] = nextKey;
  return out;
}

function readAll(db: IDBDatabase, storeName: string): Promise<StoredRecord[]> {
  return new Promise((resolve, reject) => {
    const records: StoredRecord[] = [];
    const request = db
      .transaction(storeName, 'readonly')
      .objectStore(storeName)
      .openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        resolve(records);
        return;
      }
      records.push({ key: cursor.primaryKey, value: cursor.value });
      cursor.continue();
    };
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB read failed'));
  });
}

/**
 * Copy the databases of the projects in `renames` (see {@link nameInCopy})
 * from one profile prefix to another. Returns how many records each new
 * database was given.
 */
async function copyProjectDatabases(
  from: string,
  to: string,
  renames: [from: string, to: string][],
  isStopped: () => boolean
): Promise<Map<string, number>> {
  const copied = new Map<string, number>();
  const names = (await databaseNames()).filter(name => name.startsWith(from));
  // Sequential: databases are copied one at a time to bound memory use.
  await forEachSequential(names, async name => {
    const base = name.slice(from.length);
    const isShared = SHARED_CONTENT_DATABASES.has(base);
    const newBase = isShared ? base : nameInCopy(base, renames);
    if (newBase === null) return;
    const count = await cloneDatabase(
      name,
      to + newBase,
      isShared ? record => recordInCopy(record, renames) : undefined
    );
    if (isStopped()) throw new Error('Another window has started this copy');
    copied.set(to + newBase, count);
  });
  return copied;
}

/** Names of all databases. Fails when the browser can't tell. */
async function databaseNames(): Promise<string[]> {
  const all = await indexedDB.databases();
  return all.map(db => db.name).filter((n): n is string => !!n);
}

/** True when a database with this prefix has records; empty ones don't count */
async function holdsRecords(prefix: string): Promise<boolean> {
  const names = (await databaseNames()).filter(n => n.startsWith(prefix));
  // Sequential: one database open at a time.
  const counts = await mapSequential(names, name => countRecords(name));
  return counts.some(count => count > 0);
}

async function deleteDatabase(name: string): Promise<void> {
  try {
    await requireDeletion(name);
  } catch {
    console.warn(`[StorageContext] Failed to delete database ${name}`);
  }
}

/** Rejects when the browser doesn't delete the database. */
function requireDeletion(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () =>
      reject(request.error ?? new Error(`Could not delete ${name}`));
    request.onblocked = () => {
      // Another tab holds it open; the delete completes once it closes
      console.warn(`[StorageContext] Delete of ${name} blocked by an open tab`);
      resolve();
    };
  });
}

/** What the names of a project's document databases begin with */
function documentPrefixes(
  prefix: string,
  username: string,
  slug: string
): string[] {
  return [
    `${prefix}${username}:${slug}:`,
    `${prefix}worldbuilding:${username}:${slug}:`,
  ];
}

/** Databases that go, or move to other names */
export type DatabaseRemoval =
  | {
      /** The only one that goes */
      name: string;
    }
  | {
      /** What the names of all of them begin with */
      prefix: string;
      /** What takes its place, when they move */
      newPrefix?: string;
    };

/** Databases with files and snapshots of all of a profile's projects */
const PROJECT_CONTENT_DATABASES = ['inkweld-media', 'inkweld-snapshots'];

/** Storage key for app configuration */
export const APP_CONFIG_STORAGE_KEY = 'inkweld-app-config';

/**
 * Base localStorage key (before the profile prefix) for a project's tree UI
 * state on this device: expanded folders and scroll position.
 */
export function projectTreeStateKey(username: string, slug: string): string {
  return `inkweld-tree-state:${username}/${slug}`;
}

/**
 * Id of the first Browser profile. Further Browser profiles use
 * `local-<usernameHash>` (see {@link buildLocalConfigId}).
 */
export const LOCAL_CONFIG_ID = 'local';

/** Prefix shared by additional Browser profile ids */
export const LOCAL_CONFIG_ID_PREFIX = 'local-';

/** Id for a Browser profile with the given username */
export function buildLocalConfigId(username: string): string {
  return `${LOCAL_CONFIG_ID_PREFIX}${djb2Hex(username.trim().toLowerCase())}`;
}

/**
 * Id for a server profile. The first profile on a server uses the server's
 * id (`serverUrlHash`); further author profiles on the same server append a
 * hash of the username so each gets its own storage prefix and login token.
 */
export function buildServerConfigId(
  serverUrlHash: string,
  username?: string
): string {
  return username
    ? `${serverUrlHash}-${djb2Hex(username.trim().toLowerCase())}`
    : serverUrlHash;
}

/**
 * Fewest server id candidates to consider, so a server whose preferred id was
 * taken when its profile was created still finds that profile's id after
 * other profiles have been removed.
 */
const MIN_SERVER_ID_CANDIDATES = 8;

/** True for a server profile whose server has this {@link serverAddress} */
function isServerProfileFor(config: ServerConfig, address: string): boolean {
  return (
    config.type === 'server' &&
    serverAddress(config.serverUrl ?? '') === address
  );
}

/** Prefix shared by all cloud sync config IDs */
export const CLOUD_CONFIG_ID_PREFIX = 'cloud-';

/** Whether an id, also of a profile that was removed, is a Cloud Sync one's */
export function isCloudConfigId(configId: string): boolean {
  return configId.startsWith(CLOUD_CONFIG_ID_PREFIX);
}

/**
 * Build the config ID for a cloud sync configuration.
 * Stable for a given provider + account so reconnecting the same account
 * lands back in the same storage context.
 */
export function buildCloudConfigId(
  provider: CloudProvider,
  accountId: string,
  username?: string
): string {
  const base = `${CLOUD_CONFIG_ID_PREFIX}${provider}-${djb2Hex(accountId)}`;
  return username ? `${base}-${djb2Hex(username.trim().toLowerCase())}` : base;
}

/**
 * Service for managing storage context prefixes across different servers/modes.
 *
 * This service provides:
 * - Storage key prefixes based on current server context
 * - Multi-server configuration management
 *
 * Storage prefixes:
 * - "local:" for local mode
 * - "srv:{id}:" for server mode (the server profile's id, see addServerConfig)
 * - "cloud-{provider}-{hash}:" for cloud sync mode (hash of provider account id)
 *
 * @example
 * ```typescript
 * // Get prefix for current context
 * const prefix = storageContext.getPrefix(); // "local:" or "srv:a1b2c3d4:"
 *
 * // Prefix a storage key
 * const key = storageContext.prefixKey('inkweld-media'); // "local:inkweld-media"
 *
 * // Prefix a database name
 * const dbName = storageContext.prefixDbName('inkweld-snapshots');
 * ```
 */
@Injectable({
  providedIn: 'root',
})
export class StorageContextService implements OnDestroy {
  /** Current app configuration */
  private readonly configSignal = signal<AppConfigV2 | null>(null);

  /** Computed: active server config */
  readonly activeConfig = computed<ServerConfig | null>(() => {
    const config = this.configSignal();
    if (!config) return null;
    return (
      config.configurations.find(c => c.id === config.activeConfigId) ?? null
    );
  });

  /** Computed: all configurations */
  readonly configurations = computed<ServerConfig[]>(() => {
    return this.configSignal()?.configurations ?? [];
  });

  /** Computed: current storage prefix */
  readonly prefix = computed<string>(() => {
    const config = this.activeConfig();
    if (!config) return 'local:';
    return this.getPrefixForConfig(config.id);
  });

  /**
   * Computed: true when there is no Inkweld server behind the active config,
   * i.e. local (Browser) mode or cloud sync mode. Most callers use this to
   * decide between HTTP/WebSocket and browser storage, and cloud sync behaves
   * like local storage for that purpose.
   */
  readonly isLocalMode = computed<boolean>(() => {
    return isLocalOrCloudMode(this.activeConfig()?.type);
  });

  /** Computed: is in cloud sync mode */
  readonly isCloudMode = computed<boolean>(() => {
    return this.activeConfig()?.type === 'cloud';
  });

  /** Computed: is connected to an Inkweld server */
  readonly isServerMode = computed<boolean>(() => {
    return this.activeConfig()?.type === 'server';
  });

  /** Computed: is configured (has at least one config) */
  readonly isConfigured = computed<boolean>(() => {
    return (this.configSignal()?.configurations.length ?? 0) > 0;
  });

  /**
   * Set when another window moved this window's profile to a new one. What is
   * written here after the copy was made doesn't reach the new profile.
   */
  readonly movedMeanwhile = signal<MigrationRecord | null>(null);

  /** Emits before this window deletes or renames databases with documents. */
  readonly databaseRemoval$ = new Subject<DatabaseRemoval>();

  private readonly onStorage = (event: StorageEvent): void => {
    if (event.key === APP_CONFIG_STORAGE_KEY) this.followOtherWindow();
  };

  constructor() {
    this.loadConfig();
    globalThis.addEventListener('storage', this.onStorage);
  }

  ngOnDestroy(): void {
    globalThis.removeEventListener('storage', this.onStorage);
  }

  /**
   * Another window changed the profiles. Take over its list, so that saving
   * here can't drop a profile it added, but stay in this window's profile:
   * its services hold handles into that storage. If the profile was removed
   * over there, load the app again: nothing written here would be kept, and
   * those handles hold up the deletion, and any new profile in its place.
   */
  private followOtherWindow(): void {
    const current = this.activeConfig();
    const stored = this.readConfig();
    if (!current || !stored) return;
    const own = stored.configurations.find(c => c.id === current.id);
    if (!own) {
      // An older version of the app may have dropped it from the list only
      const left = this.listLocalStorageKeysForContext(current.id);
      if (left.length === 0) globalThis.location.assign(appUrl('/'));
      return;
    }
    if (own.migratedTo && own.migratedTo.at !== current.migratedTo?.at) {
      this.movedMeanwhile.set(own.migratedTo);
    }
    this.configSignal.set({ ...stored, activeConfigId: current.id });
  }

  /**
   * Load configuration from localStorage
   */
  private loadConfig(): void {
    this.configSignal.set(this.readConfig());
  }

  /** The configuration in localStorage; null when there is none to use */
  private readConfig(): AppConfigV2 | null {
    try {
      const stored = localStorage.getItem(APP_CONFIG_STORAGE_KEY);
      if (!stored) return null;

      const parsed: unknown = JSON.parse(stored);

      // Validate this is a v2 config
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'version' in parsed &&
        parsed.version === 2
      ) {
        return parsed as AppConfigV2;
      }

      // Unknown config format, reset
      console.warn('[StorageContext] Unknown config format, resetting');
      return null;
    } catch (error) {
      console.error('[StorageContext] Failed to load config:', error);
      return null;
    }
  }

  /**
   * Save configuration to localStorage
   */
  private saveConfig(config: AppConfigV2): void {
    localStorage.setItem(APP_CONFIG_STORAGE_KEY, JSON.stringify(config));
    // Somebody writes in a profile: what it holds is never up for clearing
    for (const { id } of config.configurations) {
      localStorage.removeItem(
        this.getPrefixForConfig(id) + UNFINISHED_COPY_KEY
      );
    }
  }

  /**
   * The preferred id for a server profile: a djb2 hash (8 hex characters) of
   * the URL's scheme, host and port. Every existing server profile was given
   * this id or one derived from it, so it must not change. It leaves out the
   * path and is only 32 bits, so two servers can share it: profiles are
   * matched to a server by {@link serverAddress}, never by this hash (see
   * {@link resolveServerConfigId}).
   */
  hashServerUrl(url: string): string {
    return djb2Hex(this.normalizeUrl(url));
  }

  /**
   * Normalize a URL for {@link hashServerUrl}: scheme, host and port only
   */
  private normalizeUrl(url: string): string {
    try {
      const parsed = new URL(url);
      // Remove trailing slash, lowercase, remove default ports
      let normalized = `${parsed.protocol}//${parsed.hostname}`;
      if (
        parsed.port &&
        !(
          (parsed.protocol === 'https:' && parsed.port === '443') ||
          (parsed.protocol === 'http:' && parsed.port === '80')
        )
      ) {
        normalized += `:${parsed.port}`;
      }
      return normalized.toLowerCase();
    } catch {
      // If URL parsing fails, just lowercase and trim
      return stripTrailingSlashes(url.toLowerCase());
    }
  }

  /**
   * Get a default display name from a server URL
   */
  private getDefaultDisplayName(url: string): string {
    try {
      const parsed = new URL(url);
      return parsed.hostname;
    } catch {
      return url;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PREFIX METHODS
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Get the current storage prefix based on active configuration
   */
  getPrefix(): string {
    return this.prefix();
  }

  /**
   * Get storage prefix for a specific config ID
   */
  getPrefixForConfig(configId: string): string {
    if (
      configId === LOCAL_CONFIG_ID ||
      configId.startsWith(LOCAL_CONFIG_ID_PREFIX)
    ) {
      return `${configId}:`;
    }
    if (configId.startsWith(CLOUD_CONFIG_ID_PREFIX)) return `${configId}:`;
    return `srv:${configId}:`;
  }

  /**
   * Prefix a storage key with current context
   */
  prefixKey(key: string): string {
    return `${this.getPrefix()}${key}`;
  }

  /**
   * Prefix a database name with current context
   */
  prefixDbName(dbName: string): string {
    return `${this.getPrefix()}${dbName}`;
  }

  /**
   * Prefix a Yjs document ID for IndexedDB storage
   * Note: This is only for storage keys, not WebSocket document IDs
   */
  prefixDocumentId(documentId: string): string {
    return `${this.getPrefix()}${documentId}`;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // CONFIGURATION MANAGEMENT
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Get the current app configuration
   */
  getConfig(): AppConfigV2 | null {
    return this.configSignal();
  }

  /**
   * Get the active configuration
   */
  getActiveConfig(): ServerConfig | null {
    return this.activeConfig();
  }

  /**
   * Get all configurations
   */
  getConfigurations(): ServerConfig[] {
    return this.configurations();
  }

  /**
   * Get a configuration by ID
   */
  getConfigById(configId: string): ServerConfig | undefined {
    return this.configurations().find(c => c.id === configId);
  }

  /**
   * Check if a server URL is already configured: some server profile has the
   * same address (path included)
   */
  hasServerConfig(serverUrl: string): boolean {
    const address = serverAddress(serverUrl);
    return this.configurations().some(c => isServerProfileFor(c, address));
  }

  /**
   * Add a Browser profile (or update the one with the same username) and
   * return it. Does not switch to it. Each username gets its own storage
   * prefix, so several authors can share one browser without mixing data.
   */
  addLocalConfig(userProfile?: {
    name: string;
    username: string;
  }): ServerConfig {
    const now = new Date().toISOString();
    const currentConfig = this.configSignal();
    const locals =
      currentConfig?.configurations.filter(c => c.type === 'local') ?? [];
    const wanted = userProfile?.username.trim().toLowerCase();
    const existing =
      locals.find(
        c => wanted && c.userProfile?.username.trim().toLowerCase() === wanted
      ) ??
      // A profile with no user yet can be claimed; the first Browser id too
      locals.find(c => !c.userProfile) ??
      (locals.length === 0 || !userProfile
        ? locals.find(c => c.id === LOCAL_CONFIG_ID)
        : undefined);
    const id =
      existing?.id ??
      (locals.length === 0 || !userProfile
        ? LOCAL_CONFIG_ID
        : buildLocalConfigId(userProfile.username));
    const config: ServerConfig = {
      id,
      type: 'local',
      displayName: existing?.displayName ?? 'Browser',
      userProfile: userProfile
        ? { name: userProfile.name, username: userProfile.username }
        : existing?.userProfile,
      addedAt: existing?.addedAt ?? now,
      lastUsedAt: now,
    };

    if (!currentConfig) {
      const newConfig: AppConfigV2 = {
        version: 2,
        activeConfigId: id,
        configurations: [config],
      };
      this.saveConfig(newConfig);
      this.configSignal.set(newConfig);
      return config;
    }

    const updated: AppConfigV2 = {
      ...currentConfig,
      configurations: existing
        ? currentConfig.configurations.map(c =>
            c.id === existing.id ? { ...existing, ...config } : c
          )
        : [...currentConfig.configurations, config],
    };
    this.saveConfig(updated);
    this.configSignal.set(updated);
    return updated.configurations.find(c => c.id === id) ?? config;
  }

  /**
   * Add a server configuration, or update the one this server already has,
   * and return it. Does not switch to it.
   *
   * A profile belongs to one server for good: its id names its storage
   * prefix and its login token. An existing profile is only updated for the
   * same server (same {@link serverAddress}, path included) and never moved
   * to another one. A new server whose preferred id another server's profile
   * already uses gets a different id (see {@link resolveServerConfigId}).
   */
  addServerConfig(
    serverUrl: string,
    displayName?: string,
    userProfile?: { name: string; username: string },
    options: { username?: string } = {}
  ): ServerConfig {
    // Normalize server URL: remove trailing slashes
    const normalizedUrl = stripTrailingSlashes(serverUrl);
    const now = new Date().toISOString();
    const id = this.resolveServerConfigId(
      normalizedUrl,
      options.username ?? userProfile?.username
    );
    const config: ServerConfig = {
      id,
      type: 'server',
      serverUrl: normalizedUrl,
      displayName: displayName ?? this.getDefaultDisplayName(normalizedUrl),
      userProfile: userProfile
        ? { name: userProfile.name, username: userProfile.username }
        : undefined,
      addedAt: now,
      lastUsedAt: now,
    };

    const currentConfig = this.configSignal();
    if (currentConfig) {
      // Check if server already exists
      const existingIndex = currentConfig.configurations.findIndex(
        c => c.id === id
      );
      if (existingIndex >= 0) {
        // Update existing: always this server's own profile, since
        // resolveServerConfigId never returns another server's id
        const updated = { ...currentConfig };
        updated.configurations = [...updated.configurations];
        updated.configurations[existingIndex] = {
          ...updated.configurations[existingIndex],
          serverUrl: normalizedUrl,
          displayName: displayName ?? config.displayName,
          userProfile:
            userProfile ?? updated.configurations[existingIndex].userProfile,
          lastUsedAt: now,
        };
        this.saveConfig(updated);
        this.configSignal.set(updated);
        return updated.configurations[existingIndex];
      }

      // Add new
      const updated: AppConfigV2 = {
        ...currentConfig,
        configurations: [...currentConfig.configurations, config],
      };
      this.saveConfig(updated);
      this.configSignal.set(updated);
    } else {
      // First config
      const newConfig: AppConfigV2 = {
        version: 2,
        activeConfigId: id,
        configurations: [config],
      };
      this.saveConfig(newConfig);
      this.configSignal.set(newConfig);
    }

    return config;
  }

  /**
   * Pick the config id for a server profile. Without a username this is the
   * per-server id. With one: reuse the profile on that server already bound
   * to that user, else claim a profile on that server that has no user yet,
   * else mint a user-specific id so a second author gets separate storage.
   *
   * Profiles are matched to the server by {@link serverAddress}, path
   * included. The per-server id is one this server's profile already has,
   * else the first unused {@link serverIdCandidates} entry; a minted
   * user-specific id is unused too. So an id is never shared with another
   * server's profile, and a server whose ids never collided keeps exactly the
   * ids it always had.
   */
  private resolveServerConfigId(
    normalizedUrl: string,
    username?: string
  ): string {
    const address = serverAddress(normalizedUrl);
    const candidates = this.serverIdCandidates(normalizedUrl, address);
    if (!username) {
      return (
        candidates.find(id => this.isIdOfServer(id, address)) ??
        this.firstUnusedId(candidates)
      );
    }
    const wanted = username.trim().toLowerCase();
    const onServer = this.configurations().filter(c =>
      isServerProfileFor(c, address)
    );
    const bound = onServer.find(
      c => c.userProfile?.username.trim().toLowerCase() === wanted
    );
    if (bound) return bound.id;
    const unclaimed = onServer.find(c => !c.userProfile);
    if (unclaimed) return unclaimed.id;
    return this.firstUnusedId(
      candidates.map(id => buildServerConfigId(id, username))
    );
  }

  /**
   * Ids a profile for this server may take, most preferred first: the
   * {@link hashServerUrl} id, which existing profiles were created with,
   * then hashes of the server's full address and of the address with a
   * counter. The order never depends on other profiles, so a server finds the
   * id it was given again. There are more candidates than profiles, so at
   * least one of them is unused.
   */
  private serverIdCandidates(normalizedUrl: string, address: string): string[] {
    const ids = new Set([this.hashServerUrl(normalizedUrl), djb2Hex(address)]);
    const needed = Math.max(
      this.configurations().length + 1,
      MIN_SERVER_ID_CANDIDATES
    );
    for (let n = 2; ids.size < needed && n <= needed + 64; n++) {
      ids.add(djb2Hex(`${address}#${n}`));
    }
    return [...ids];
  }

  /** True when one of this server's profiles has the id */
  private isIdOfServer(id: string, address: string): boolean {
    const owner = this.getConfigById(id);
    return !!owner && isServerProfileFor(owner, address);
  }

  /** The first of the candidates that no profile uses */
  private firstUnusedId(candidates: string[]): string {
    const unused = candidates.find(id => !this.getConfigById(id));
    if (!unused) throw new Error('No unused server profile id');
    return unused;
  }

  /**
   * Pick the config id for a cloud profile. The first author on an account
   * uses the per-account id; a further author on the same account
   * gets a username-specific id so each has its own storage and sync state.
   */
  resolveCloudConfigId(
    provider: CloudProvider,
    accountId: string,
    username?: string
  ): string {
    const base = buildCloudConfigId(provider, accountId);
    if (!username) return base;
    const wanted = username.trim().toLowerCase();
    const onAccount = this.configurations().filter(
      c =>
        c.type === 'cloud' &&
        c.cloudProvider === provider &&
        c.cloudAccountId === accountId
    );
    const bound = onAccount.find(
      c => c.userProfile?.username.trim().toLowerCase() === wanted
    );
    if (bound) return bound.id;
    const unclaimed = onAccount.find(c => !c.userProfile);
    if (unclaimed) return unclaimed.id;
    if (onAccount.length === 0) return base;
    return buildCloudConfigId(provider, accountId, username);
  }

  /**
   * Record who just logged in on the active server profile. If the profile
   * already belongs to a different user, the login is moved to its own
   * profile (found or created) and that profile becomes active, so two
   * authors on one server never share storage or a token. Returns the
   * profile now holding the login and, when a move happened, the id it moved
   * from so the caller can carry the auth token across.
   */
  adoptServerLogin(userProfile: { name: string; username: string }): {
    config: ServerConfig;
    forkedFrom: string | null;
  } {
    const active = this.activeConfig();
    if (active?.type !== 'server' || !active.serverUrl) {
      throw new Error('No active server profile to adopt the login');
    }
    const current = active.userProfile?.username.trim().toLowerCase();
    const wanted = userProfile.username.trim().toLowerCase();
    if (!current || current === wanted) {
      this.updateConfigUserProfile(active.id, userProfile);
      return {
        config: this.getConfigById(active.id) ?? active,
        forkedFrom: null,
      };
    }
    const config = this.addServerConfig(
      active.serverUrl,
      active.displayName,
      userProfile,
      { username: userProfile.username }
    );
    this.switchToConfig(config.id);
    return { config, forkedFrom: active.id };
  }

  /**
   * Add a cloud sync configuration (or update it if the same provider account
   * is already configured). Does not switch to it.
   */
  addCloudConfig(options: {
    provider: CloudProvider;
    accountId: string;
    accountLabel?: string;
    displayName?: string;
    userProfile?: { name: string; username: string; avatarUrl?: string };
  }): ServerConfig {
    const now = new Date().toISOString();
    const id = this.resolveCloudConfigId(
      options.provider,
      options.accountId,
      options.userProfile?.username
    );
    const config: ServerConfig = {
      id,
      type: 'cloud',
      cloudProvider: options.provider,
      cloudAccountId: options.accountId,
      cloudAccountLabel: options.accountLabel,
      displayName:
        options.displayName ?? getCloudProviderDisplayName(options.provider),
      userProfile: options.userProfile,
      addedAt: now,
      lastUsedAt: now,
    };

    const currentConfig = this.configSignal();
    if (!currentConfig) {
      const newConfig: AppConfigV2 = {
        version: 2,
        activeConfigId: id,
        configurations: [config],
      };
      this.saveConfig(newConfig);
      this.configSignal.set(newConfig);
      return config;
    }

    const existingIndex = currentConfig.configurations.findIndex(
      c => c.id === id
    );
    const updated: AppConfigV2 = {
      ...currentConfig,
      configurations: [...currentConfig.configurations],
    };
    if (existingIndex >= 0) {
      const existing = updated.configurations[existingIndex];
      updated.configurations[existingIndex] = {
        ...existing,
        cloudAccountLabel: options.accountLabel ?? existing.cloudAccountLabel,
        displayName: options.displayName ?? existing.displayName,
        userProfile: options.userProfile ?? existing.userProfile,
        lastUsedAt: now,
      };
      this.saveConfig(updated);
      this.configSignal.set(updated);
      return updated.configurations[existingIndex];
    }

    updated.configurations.push(config);
    this.saveConfig(updated);
    this.configSignal.set(updated);
    return config;
  }

  /**
   * Remove a configuration
   */
  removeConfig(configId: string): void {
    const currentConfig = this.configSignal();
    if (!currentConfig) return;

    const updated: AppConfigV2 = {
      ...currentConfig,
      configurations: currentConfig.configurations.filter(
        c => c.id !== configId
      ),
    };

    // If we removed the active config, switch to another one
    if (currentConfig.activeConfigId === configId) {
      updated.activeConfigId = updated.configurations[0]?.id ?? '';
    }

    this.saveConfig(updated);
    this.configSignal.set(updated);
  }

  /**
   * Switch to a different configuration
   */
  switchToConfig(configId: string): void {
    const currentConfig = this.configSignal();
    if (!currentConfig) return;

    const configExists = currentConfig.configurations.some(
      c => c.id === configId
    );
    if (!configExists) {
      console.warn(`[StorageContext] Config not found: ${configId}`);
      return;
    }

    const now = new Date().toISOString();
    const updated: AppConfigV2 = {
      ...currentConfig,
      activeConfigId: configId,
      configurations: currentConfig.configurations.map(c =>
        c.id === configId ? { ...c, lastUsedAt: now } : c
      ),
    };

    this.saveConfig(updated);
    this.configSignal.set(updated);
  }

  /**
   * Update the display name of a configuration
   */
  updateConfigDisplayName(configId: string, displayName: string): void {
    const currentConfig = this.configSignal();
    if (!currentConfig) return;

    const updated: AppConfigV2 = {
      ...currentConfig,
      configurations: currentConfig.configurations.map(c =>
        c.id === configId ? { ...c, displayName } : c
      ),
    };

    this.saveConfig(updated);
    this.configSignal.set(updated);
  }

  /**
   * Update the user profile for a configuration
   */
  updateConfigUserProfile(
    configId: string,
    userProfile: { name: string; username: string; avatarUrl?: string }
  ): void {
    const currentConfig = this.configSignal();
    if (!currentConfig) return;

    const updated: AppConfigV2 = {
      ...currentConfig,
      configurations: currentConfig.configurations.map(c =>
        c.id === configId ? { ...c, userProfile } : c
      ),
    };

    this.saveConfig(updated);
    this.configSignal.set(updated);
  }

  /**
   * Record that projects moved from one connection to another. Both ends get
   * a note so either side of the history can be read later.
   */
  recordMigration(
    fromConfigId: string,
    toConfigId: string,
    details: { username?: string; projectCount: number }
  ): void {
    const currentConfig = this.configSignal();
    if (!currentConfig) return;
    const from = currentConfig.configurations.find(c => c.id === fromConfigId);
    const to = currentConfig.configurations.find(c => c.id === toConfigId);
    if (!from || !to) return;
    const at = new Date().toISOString();
    const updated: AppConfigV2 = {
      ...currentConfig,
      configurations: currentConfig.configurations.map(c => {
        if (c.id === fromConfigId) {
          return {
            ...c,
            migratedTo: {
              configId: toConfigId,
              displayName: to.displayName,
              username: details.username,
              projectCount: details.projectCount,
              at,
            },
          };
        }
        if (c.id === toConfigId) {
          return {
            ...c,
            migratedFrom: {
              configId: fromConfigId,
              displayName: from.displayName,
              username: details.username,
              projectCount: details.projectCount,
              at,
            },
          };
        }
        return c;
      }),
    };
    this.saveConfig(updated);
    this.configSignal.set(updated);
  }

  /**
   * Clear the cached user profile for a configuration (e.g. on logout)
   */
  clearConfigUserProfile(configId: string): void {
    const currentConfig = this.configSignal();
    if (!currentConfig) return;

    const updated: AppConfigV2 = {
      ...currentConfig,
      configurations: currentConfig.configurations.map(c =>
        c.id === configId ? { ...c, userProfile: undefined } : c
      ),
    };

    this.saveConfig(updated);
    this.configSignal.set(updated);
  }

  /**
   * Update the server version info for a configuration
   */
  updateConfigVersionInfo(
    configId: string,
    versionInfo: ServerVersionInfo
  ): void {
    const currentConfig = this.configSignal();
    if (!currentConfig) return;

    const updated: AppConfigV2 = {
      ...currentConfig,
      configurations: currentConfig.configurations.map(c =>
        c.id === configId ? { ...c, versionInfo } : c
      ),
    };

    this.saveConfig(updated);
    this.configSignal.set(updated);
  }

  /**
   * Clear all configuration (for testing or reset)
   */
  clearConfig(): void {
    localStorage.removeItem(APP_CONFIG_STORAGE_KEY);
    this.configSignal.set(null);
  }

  /**
   * Force reload config from localStorage
   */
  reloadConfig(): void {
    this.loadConfig();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // HELPER METHODS
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Get the current mode (server, cloud or local)
   */
  getMode(): StorageConfigType {
    return this.activeConfig()?.type ?? 'local';
  }

  /**
   * Get the current server URL (undefined for local mode)
   */
  getServerUrl(): string | undefined {
    return this.activeConfig()?.serverUrl;
  }

  /**
   * Canonical API base URL: the runtime-configured server, falling back to
   * the build-time environment default (dev). Services must use
   * this instead of `environment.apiUrl` directly — the environment constant
   * only matches the actual server when the app happens to be deployed
   * alongside it, and silently points at the wrong origin for any server
   * configured at runtime through the setup flow.
   */
  getApiBaseUrl(): string {
    return this.getServerUrl() ?? environment.apiUrl;
  }

  /**
   * Get WebSocket URL from current server URL
   */
  getWebSocketUrl(): string | undefined {
    const serverUrl = this.getServerUrl();
    if (!serverUrl) return undefined;

    try {
      const url = new URL(serverUrl);
      const protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      // Keep a path prefix (reverse proxy, Home Assistant ingress).
      const path = stripTrailingSlashes(url.pathname);
      return `${protocol}//${url.host}${path}`;
    } catch {
      return undefined;
    }
  }

  /**
   * Every storage prefix in use: one per configuration. Anything in
   * IndexedDB or localStorage that starts with a context-shaped prefix not
   * in this list belongs to a connection that no longer exists.
   */
  getKnownPrefixes(): string[] {
    return this.configurations().map(c => this.getPrefixForConfig(c.id));
  }

  /**
   * Describe what a configuration has stored on this device: the IndexedDB
   * databases and localStorage keys under its prefix. Used to tell the user
   * what disconnecting will remove.
   */
  async describeContextData(configId: string): Promise<ContextDataSummary> {
    return {
      prefix: this.getPrefixForConfig(configId),
      databases: await this.listDatabasesForContext(configId).catch(error => {
        console.warn('[StorageContext] Failed to list databases:', error);
        return [];
      }),
      localStorageKeys: this.listLocalStorageKeysForContext(configId),
    };
  }

  /**
   * Delete everything a configuration stored on this device. Does not touch
   * the configuration entry itself, remote data, or unprefixed app-wide keys.
   */
  async clearContextData(configId: string): Promise<void> {
    await this.clearPrefixedData(this.getPrefixForConfig(configId));
  }

  /**
   * Find data left behind by connections that were removed without cleanup.
   * Returns one entry per orphaned prefix.
   */
  async findOrphanedData(): Promise<ContextDataSummary[]> {
    const known = new Set(this.getKnownPrefixes());
    const byPrefix = new Map<string, ContextDataSummary>();
    const collect = (name: string, kind: 'db' | 'key'): void => {
      const prefix = extractContextPrefix(name);
      if (!prefix || known.has(prefix)) return;
      // On its own the note is nothing to clean up; it goes with the data
      if (name === prefix + UNFINISHED_COPY_KEY) return;
      let entry = byPrefix.get(prefix);
      if (!entry) {
        entry = { prefix, databases: [], localStorageKeys: [] };
        byPrefix.set(prefix, entry);
      }
      if (kind === 'db') entry.databases.push(name);
      else entry.localStorageKeys.push(name);
    };
    const databaseNames = await this.listAllDatabaseNames();
    for (const name of databaseNames) collect(name, 'db');
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key) collect(key, 'key');
    }
    return Array.from(byPrefix.values()).sort((a, b) =>
      a.prefix.localeCompare(b.prefix)
    );
  }

  /**
   * Copy a profile's projects and settings into the storage of a profile that
   * is still to be added, mark them as downloaded there and read everything
   * back. `addressOf` gives each project its address in the copy. The source
   * is only read. Fails when the target holds data already, or when anything
   * didn't arrive; whatever was copied until then is removed again.
   *
   * Only what belongs to the projects on the list is copied, and of this
   * device's own notes nothing (see {@link SHARED_CONTENT_DATABASES}). A
   * project deleted here stays deleted, and nothing it left behind gets into
   * another project.
   *
   * Add the profile after this has returned, not before: a copy that is cut
   * off is then nobody's profile, and {@link discardUnfinishedCopy} may clear
   * it before the next try.
   */
  async cloneContextData(
    fromConfigId: string,
    toConfigId: string,
    addressOf: (project: ProjectAddress) => ProjectAddress = p => p
  ): Promise<{
    databases: number;
    localStorageKeys: number;
    projectCount: number;
  }> {
    const to = this.getPrefixForConfig(toConfigId);
    await this.discardUnfinishedCopy(toConfigId);
    if ((await holdsRecords(to)) || this.isProfile(toConfigId)) {
      throw new ProfileNotEmptyError(toConfigId);
    }
    const note = to + UNFINISHED_COPY_KEY;
    const run = `${Date.now()}-${Math.random()}`;
    localStorage.setItem(note, run);
    // Another window that starts the same copy clears this one and goes first
    const isOurs = (): boolean => localStorage.getItem(note) === run;
    try {
      return await this.copyProjects(
        fromConfigId,
        toConfigId,
        addressOf,
        isOurs
      );
    } catch (error) {
      if (isOurs()) await this.discardUnfinishedCopy(toConfigId);
      throw error;
    }
  }

  /** The copying itself, see {@link cloneContextData} */
  private async copyProjects(
    fromConfigId: string,
    toConfigId: string,
    addressOf: (project: ProjectAddress) => ProjectAddress,
    isOurs: () => boolean
  ): Promise<{
    databases: number;
    localStorageKeys: number;
    projectCount: number;
  }> {
    const from = this.getPrefixForConfig(fromConfigId);
    const to = this.getPrefixForConfig(toConfigId);
    const list = localStorage.getItem(from + PROJECT_LIST_KEY);
    const projects = this.readProjectList(fromConfigId);
    const newKeys = projects.map(project => {
      const { username, slug } = addressOf(project);
      return `${username}/${slug}`.toLowerCase();
    });
    if (new Set(newKeys).size < projects.length) {
      throw new Error('Two projects would get the same address');
    }
    // The author's picture is stored as if it belonged to a project
    const author = this.getConfigById(fromConfigId)?.userProfile?.username;
    const owners = author
      ? [...projects, { username: author, slug: '_user' }]
      : projects;
    const renames = owners.flatMap(owner =>
      PROJECT_NAME_FORMS.map((form): [string, string] => [
        form(owner),
        form(addressOf(owner)),
      ])
    );

    let localStorageKeys = 0;
    for (const key of this.listLocalStorageKeysForContext(fromConfigId)) {
      const name = key.slice(from.length);
      // Only the keys of projects have a slash in them
      const newName =
        nameInCopy(name, renames) ?? (name.includes('/') ? null : name);
      if (newName === null || UNCOPIED_KEYS.has(name)) continue;
      localStorage.setItem(to + newName, localStorage.getItem(key) ?? '');
      localStorageKeys++;
    }
    const copied = await copyProjectDatabases(
      from,
      to,
      renames,
      () => !isOurs()
    );

    // Dated now, in their old order: the account may remember that a project
    // with this address was deleted once, and would delete an older one again
    const now = Date.now();
    const dates = projects.map(p => p.updatedDate ?? '');
    dates.sort((a, b) => b.localeCompare(a));
    const copies = projects.map(p => ({
      ...p,
      ...addressOf(p),
      updatedDate: new Date(
        now - dates.indexOf(p.updatedDate ?? '')
      ).toISOString(),
    }));
    localStorage.setItem(to + PROJECT_LIST_KEY, JSON.stringify(copies));
    await this.activateProjectsInContext(toConfigId);

    // Sequential: one database open at a time.
    await forEachSequential(copied, async ([name, count]) => {
      if ((await countRecords(name)) !== count) {
        throw new Error(`Database ${name} didn't arrive completely`);
      }
    });
    const isSameList = localStorage.getItem(from + PROJECT_LIST_KEY) === list;
    if (!isSameList || !isOurs() || this.isProfile(toConfigId)) {
      throw new Error('Something changed while the projects were copied');
    }
    return {
      databases: copied.size,
      localStorageKeys,
      projectCount: projects.length,
    };
  }

  /**
   * Clear what a copy that was cut off left behind (see
   * {@link cloneContextData}). Does nothing unless the note of such a copy is
   * there and no profile has this id: anything else is somebody's work.
   */
  async discardUnfinishedCopy(configId: string): Promise<void> {
    const prefix = this.getPrefixForConfig(configId);
    const note = prefix + UNFINISHED_COPY_KEY;
    if (localStorage.getItem(note) === null || this.isProfile(configId)) return;
    // A window that is still copying stops when the note isn't its own
    localStorage.setItem(note, '');
    await this.clearPrefixedData(prefix);
    // Databases can be left when the browser fails, or when that other window
    // was in the middle of one. The note stays, so that the next try clears
    // them; adding the profile removes it.
    if (!this.isProfile(configId)) localStorage.setItem(note, '');
  }

  /** Whether a profile has this id, also one another window has just added */
  private isProfile(configId: string): boolean {
    const stored = this.readConfig()?.configurations ?? [];
    return [...this.configurations(), ...stored].some(c => c.id === configId);
  }

  /**
   * Slugs of the projects in a profile's project list, keyed by username,
   * without loading them into any service.
   */
  listProjectsForContext(
    configId: string
  ): { username: string; slug: string; title?: string }[] {
    return this.readProjectList(configId).map(p => ({
      username: p.username,
      slug: p.slug,
      title: p.title,
    }));
  }

  /** The entries of a profile's project list, with everything they hold */
  private readProjectList(configId: string): ListedProject[] {
    try {
      const raw = localStorage.getItem(
        this.getPrefixForConfig(configId) + PROJECT_LIST_KEY
      );
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (p): p is ListedProject =>
          typeof p === 'object' &&
          p !== null &&
          typeof (p as { slug?: unknown }).slug === 'string' &&
          typeof (p as { username?: unknown }).username === 'string'
      );
    } catch {
      return [];
    }
  }

  /**
   * Move what a profile stores of a project to another address, without loading
   * it. It covers:
   *
   * 1. Yjs databases: elements and prose docs (`<prefix>user:slug:id`) and
   *    worldbuilding docs (`<prefix>worldbuilding:user:slug:id`) are merged
   *    into their new name and the original deleted.
   * 2. Composite keys in the media and snapshot stores, and the saved tabs in
   *    the document cache.
   * 3. The cached project record, the project list entry, the project tree's
   *    saved state and the list of published files.
   *
   * A database that fails to copy keeps its original and is reported in
   * `errors`; the other steps still run. Only `ProjectCopiesService` calls it,
   * which moves what other services have noted about the project as well.
   */
  async moveProjectInContext(
    configId: string,
    from: ProjectAddress,
    to: ProjectAddress
  ): Promise<ProjectMoveResult> {
    const result: ProjectMoveResult = { databasesMoved: 0, errors: [] };
    const oldKey = `${from.username}/${from.slug}`;
    const newKey = `${to.username}/${to.slug}`;
    if (oldKey === newKey) return result;
    const prefix = this.getPrefixForConfig(configId);

    // 1. Yjs document databases: <prefix><user>:<slug>:... and the
    //    worldbuilding variant <prefix>worldbuilding:<user>:<slug>:...
    const oldMarkers = documentPrefixes(prefix, from.username, from.slug);
    const newMarkers = documentPrefixes(prefix, to.username, to.slug);
    this.announceMove(from, to, configId);
    // Sequential: each database is copied and then removed before the next,
    // so a failure leaves at most one database half moved.
    await forEachSequential(await this.listAllDatabaseNames(), async name => {
      const index = oldMarkers.findIndex(m => name.startsWith(m));
      if (index < 0) return;
      const target = newMarkers[index] + name.slice(oldMarkers[index].length);
      try {
        await cloneDatabase(name, target);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        result.errors.push(`Failed to copy ${name} to ${target}: ${message}`);
        return;
      }
      result.databasesMoved++;
      await deleteDatabase(name);
    });

    // 2. Composite-key stores: media, snapshots, saved tabs
    // Sequential: separate stores, but one step of the move at a time.
    await forEachSequential(
      [...PROJECT_CONTENT_DATABASES, 'documentCache'],
      base => rekeyProjectRecords(`${prefix}${base}`, oldKey, newKey)
    );

    // 3. The cached project and the project list itself
    await moveCachedProject(`${prefix}projectCache`, oldKey, newKey, to);
    const listKey = `${prefix}inkweld-local-projects`;
    try {
      const raw = localStorage.getItem(listKey);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (Array.isArray(parsed)) {
        const updated = (parsed as unknown[]).map((p): unknown =>
          typeof p === 'object' &&
          p !== null &&
          (p as { username?: string }).username === from.username &&
          (p as { slug?: string }).slug === from.slug
            ? { ...p, ...to }
            : p
        );
        localStorage.setItem(listKey, JSON.stringify(updated));
      }
    } catch {
      // Unparseable list: nothing to rename
    }
    try {
      const oldTreeKey = prefix + projectTreeStateKey(from.username, from.slug);
      const treeState = localStorage.getItem(oldTreeKey);
      if (treeState !== null) {
        localStorage.setItem(
          prefix + projectTreeStateKey(to.username, to.slug),
          treeState
        );
        localStorage.removeItem(oldTreeKey);
      }
    } catch {
      // Storage unavailable: the tree just starts collapsed
    }
    try {
      movePublishedFiles(prefix, oldKey, newKey);
    } catch (error) {
      // The storage is full: the list stays where it is until the next try
      const message = error instanceof Error ? error.message : String(error);
      result.errors.push(`Failed to move the published files: ${message}`);
    }

    return result;
  }

  /**
   * Tell those who keep documents open that the documents of a project are
   * stored under another address from now on: by {@link moveProjectInContext},
   * or because another window has moved them.
   */
  announceMove(
    from: ProjectAddress,
    to: ProjectAddress,
    configId = this.getActiveConfig()?.id
  ): void {
    if (!configId) return;
    const prefix = this.getPrefixForConfig(configId);
    const newPrefixes = documentPrefixes(prefix, to.username, to.slug);
    documentPrefixes(prefix, from.username, from.slug).forEach((old, index) =>
      this.databaseRemoval$.next({ prefix: old, newPrefix: newPrefixes[index] })
    );
  }

  /**
   * Remove what a profile stores of a project's content: its documents, files,
   * snapshots and what {@link forgetProjectInContext} removes. The project list
   * isn't changed.
   */
  async removeProjectInContext(
    configId: string,
    username: string,
    slug: string
  ): Promise<void> {
    const prefix = this.getPrefixForConfig(configId);
    const projectKey = `${username}/${slug}`;
    await this.deleteProjectDatabases(configId, username, slug);
    await forEachSequential(PROJECT_CONTENT_DATABASES, base =>
      deleteProjectRecords(`${prefix}${base}`, projectKey)
    );
    await this.forgetProjectInContext(configId, username, slug);
  }

  /** Delete the databases with a project's tree, chapters and entries. */
  async deleteProjectDatabases(
    configId: string,
    username: string,
    slug: string
  ): Promise<void> {
    const names = await this.listProjectDatabases(configId, username, slug);
    const storagePrefix = this.getPrefixForConfig(configId);
    for (const prefix of documentPrefixes(storagePrefix, username, slug)) {
      this.databaseRemoval$.next({ prefix });
    }
    await Promise.all(names.map(name => deleteDatabase(name)));
  }

  /**
   * Delete the databases of some chapters, entries or trees of this profile.
   * Rejects when the browser keeps one of them.
   */
  async deleteDocumentDatabases(documentIds: string[]): Promise<void> {
    const names = documentIds.map(id => this.prefixDocumentId(id));
    for (const name of names) this.databaseRemoval$.next({ name });
    await Promise.all(names.map(name => requireDeletion(name)));
  }

  /**
   * Remove what a profile keeps about a project next to its content: the list
   * of its published files, its open tabs and the state of its tree.
   */
  async forgetProjectInContext(
    configId: string,
    username: string,
    slug: string
  ): Promise<void> {
    const prefix = this.getPrefixForConfig(configId);
    const projectKey = `${username}/${slug}`;
    localStorage.removeItem(`${prefix}${projectKey}:published-files`);
    localStorage.removeItem(prefix + projectTreeStateKey(username, slug));
    await deleteProjectRecords(`${prefix}documentCache`, projectKey);
  }

  /**
   * Whether a profile stores any of a project's content, which
   * {@link removeProjectInContext} removes. Rejects when that can't be found
   * out.
   */
  async hasProjectInContext(
    configId: string,
    username: string,
    slug: string
  ): Promise<boolean> {
    const prefix = this.getPrefixForConfig(configId);
    const projectKey = `${username}/${slug}`;
    const databases = await this.listProjectDatabases(configId, username, slug);
    if (
      databases.length > 0 ||
      localStorage.getItem(`${prefix}${projectKey}:published-files`) !== null
    ) {
      return true;
    }
    const found = await Promise.all(
      PROJECT_CONTENT_DATABASES.map(base =>
        hasProjectRecords(`${prefix}${base}`, projectKey)
      )
    );
    return found.includes(true);
  }

  /** The databases with a project's tree, chapters and entries */
  private async listProjectDatabases(
    configId: string,
    username: string,
    slug: string
  ): Promise<string[]> {
    const prefix = this.getPrefixForConfig(configId);
    const markers = documentPrefixes(prefix, username, slug);
    return (await this.listDatabasesForContext(configId)).filter(name =>
      markers.some(marker => name.startsWith(marker))
    );
  }

  /**
   * Mark every project in a profile's list as activated on this device.
   * Browser mode never records activations (everything is local), so data
   * copied into a cloud or server profile would otherwise show as "download
   * to open". Writes straight to that profile's activation store.
   */
  async activateProjectsInContext(configId: string): Promise<number> {
    const projects = this.listProjectsForContext(configId);
    if (projects.length === 0) return 0;
    const dbName = `${this.getPrefixForConfig(configId)}inkweld-activations`;
    const open = indexedDB.open(dbName, 1);
    open.onupgradeneeded = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('activations')) {
        db.createObjectStore('activations', { keyPath: 'projectKey' });
      }
    };
    const db = await requestToPromise(open);
    try {
      if (!db.objectStoreNames.contains('activations')) return 0;
      const activatedAt = new Date().toISOString();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('activations', 'readwrite');
        const store = tx.objectStore('activations');
        for (const p of projects) {
          store.put({ projectKey: `${p.username}/${p.slug}`, activatedAt });
        }
        tx.oncomplete = () => resolve();
        // Not onerror: a full storage can show only when the write is ending
        tx.onabort = () =>
          reject(tx.error ?? new Error('Activation write failed'));
      });
      return projects.length;
    } finally {
      db.close();
    }
  }

  /** Number of projects in a profile's project list, without loading them */
  countProjectsForContext(configId: string): number {
    try {
      const raw = localStorage.getItem(
        `${this.getPrefixForConfig(configId)}inkweld-local-projects`
      );
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      return 0;
    }
  }

  /** Delete all IndexedDB databases and localStorage keys under a prefix */
  async clearPrefixedData(prefix: string): Promise<void> {
    this.databaseRemoval$.next({ prefix });
    // Sequential: one database deletion at a time.
    await forEachSequential(
      (await this.listAllDatabaseNames()).filter(name =>
        name.startsWith(prefix)
      ),
      name => deleteDatabase(name)
    );
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  }

  private async listAllDatabaseNames(): Promise<string[]> {
    if (!('databases' in indexedDB)) return [];
    try {
      return await databaseNames();
    } catch (error) {
      console.warn('[StorageContext] Failed to list databases:', error);
      return [];
    }
  }

  /**
   * List all IndexedDB databases for a given context prefix. Rejects when the
   * browser can't list them, which doesn't mean that there are none.
   */
  async listDatabasesForContext(configId: string): Promise<string[]> {
    const prefix = this.getPrefixForConfig(configId);
    if (!('databases' in indexedDB)) return [];
    const all = await indexedDB.databases();
    return all.flatMap(({ name }) => (name?.startsWith(prefix) ? [name] : []));
  }

  /**
   * List all localStorage keys for a given context prefix
   */
  listLocalStorageKeysForContext(configId: string): string[] {
    const prefix = this.getPrefixForConfig(configId);
    const keys: string[] = [];

    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) {
        keys.push(key);
      }
    }

    return keys;
  }
}

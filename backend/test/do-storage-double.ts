import { toBytes, type DoStorage, type StoredBytes } from '../src/durable-objects/do-storage';

/** Largest value the runtime of the pinned wrangler stores. Production takes 8 MB. */
const VALUE_LIMIT = 2 * 1024 * 1024;

/** Most keys one `delete` call takes. */
const DELETE_LIMIT = 128;

/**
 * What `put` stores: later changes of the array don't count, and a view of a
 * larger buffer takes all of that along.
 */
function storedCopy({ buffer, byteOffset, byteLength }: Uint8Array): Uint8Array {
  return new Uint8Array(buffer.slice(0), byteOffset, byteLength);
}

/**
 * A Durable Object's storage in memory, as strict as the real one about what
 * fits into a call, for tests of what is stored and of what is left when a
 * write is cut off.
 */
export class StorageDouble implements DoStorage {
  readonly rows: Map<string, unknown>;
  /** Bytes that the largest answer of `list` held. */
  largestList = 0;
  /** The keys that were read one by one, in order. */
  readonly reads: string[] = [];
  private writesLeft = Infinity;
  private held: { prefix: string; until: Promise<void> } | null = null;

  constructor(rows: Iterable<[string, unknown]> = []) {
    this.rows = new Map(rows);
  }

  /** Only the next `count` writes take effect: then the object is gone. */
  dieAfter(count: number): void {
    this.writesLeft = count;
  }

  /** The object runs again, with what was written before. */
  revive(): void {
    this.writesLeft = Infinity;
  }

  /**
   * Rows whose key begins with `prefix` are written and deleted only once the
   * returned function is called. Everything else goes on.
   */
  holdWrites(prefix: string): () => void {
    let release = () => {};
    const until = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.held = { prefix, until };
    return release;
  }

  /** The stored keys that begin with `prefix`, in order. */
  keys(prefix = ''): string[] {
    return [...this.rows.keys()]
      .filter((key) => key.startsWith(prefix))
      .sort((a, b) => (a < b ? -1 : 1));
  }

  /** Bytes that the rows with these keys take up together. */
  size(prefix = ''): number {
    return this.keys(prefix).reduce((sum, key) => sum + this.bytes(key), 0);
  }

  async get<T>(key: string): Promise<T | undefined> {
    this.reads.push(key);
    return this.rows.get(key) as T | undefined;
  }

  async list<T>({
    prefix,
    limit,
    startAfter = '',
    reverse,
  }: Parameters<DoStorage['list']>[0]): Promise<Map<string, T>> {
    const keys = this.keys(prefix).filter((key) => key > startAfter);
    if (reverse) keys.reverse();
    const listed = keys.slice(0, limit);
    this.largestList = Math.max(
      this.largestList,
      listed.reduce((sum, key) => sum + this.bytes(key), 0)
    );
    return new Map(listed.map((key) => [key, this.rows.get(key) as T]));
  }

  async put<T>(key: string, value: T): Promise<void> {
    if (value instanceof Uint8Array && value.buffer.byteLength > VALUE_LIMIT) {
      throw new Error('string or blob too big: SQLITE_TOOBIG');
    }
    const stored: unknown = value instanceof Uint8Array ? storedCopy(value) : value;
    await this.turnOf([key]);
    this.write(() => this.rows.set(key, stored));
  }

  async delete(keys: string | string[]): Promise<void> {
    const list = Array.isArray(keys) ? keys : [keys];
    if (list.length > DELETE_LIMIT) throw new RangeError('Maximum number of keys is 128.');
    await this.turnOf(list);
    this.write(() => {
      for (const key of list) this.rows.delete(key);
    });
  }

  deleteAll(): Promise<void> {
    return new Promise((resolve) => {
      this.write(() => this.rows.clear());
      resolve();
    });
  }

  private async turnOf(keys: string[]): Promise<void> {
    const { held } = this;
    if (held && keys.some((key) => key.startsWith(held.prefix))) await held.until;
  }

  private write(apply: () => void): void {
    if (this.writesLeft <= 0) throw new Error('The object is gone');
    this.writesLeft--;
    apply();
  }

  private bytes(key: string): number {
    const value = this.rows.get(key);
    return value instanceof Uint8Array || Array.isArray(value)
      ? toBytes(value as StoredBytes).buffer.byteLength
      : 0;
  }
}

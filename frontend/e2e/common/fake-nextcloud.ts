import {
  type BrowserContext,
  type Request,
  type Route,
} from '@playwright/test';

interface StoredFile {
  content: Buffer;
  /** Another one for each version of the file */
  etag: string;
  modifiedAt: string;
}

type Answer = NonNullable<Parameters<Route['fulfill']>[0]>;

/** Where Nextcloud has the files of an account. */
const FILES_ROOT = '/remote.php/dav/files/writer';

/** Inkweld's own folder in the account. */
const APP_FOLDER = 'Inkweld';

const parentOf = (path: string) =>
  path.slice(0, Math.max(path.lastIndexOf('/'), 0));

/** One entry of the answer to PROPFIND. */
function describe(path: string, file?: StoredFile): string {
  const href = path.split('/').map(encodeURIComponent).join('/');
  const kind = file ? '' : '<d:collection/>';
  const { content = '', etag = 'folder' } = file ?? {};
  const modified = new Date(file?.modifiedAt ?? 0).toUTCString();
  return `<d:response>
    <d:href>${FILES_ROOT}/${href}</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype>${kind}</d:resourcetype>
        <d:getetag>"${etag}"</d:getetag>
        <d:getcontentlength>${content.length}</d:getcontentlength>
        <d:getlastmodified>${modified}</d:getlastmodified>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>`;
}

/**
 * A Nextcloud in the memory of a test, for Cloud Sync. Each browser context
 * that is connected to it stands for a device of its own.
 */
export class FakeNextcloud {
  readonly url = 'https://cloud.example.com';
  readonly loginName = 'writer';
  readonly appPassword = 'app-password';

  private readonly files = new Map<string, StoredFile>();
  private readonly folders = new Set(['']);
  private readonly outOfReach = new Set<BrowserContext>();
  private versions = 0;

  /** Lets a device reach the cloud. */
  async connect(device: BrowserContext): Promise<void> {
    await device.route(`${this.url}/**`, route =>
      this.outOfReach.has(device)
        ? route.abort('internetdisconnected')
        : route.fulfill(this.answer(route.request()))
    );
  }

  /** The device can't reach the cloud until {@link bringBack}. */
  cutOff(device: BrowserContext): void {
    this.outOfReach.add(device);
  }

  bringBack(device: BrowserContext): void {
    this.outOfReach.delete(device);
  }

  /** The files in a folder of Inkweld and the ones in it, in order. */
  list(folder: string): string[] {
    const start = `${APP_FOLDER}${folder}/`;
    return [...this.files.keys()]
      .filter(path => path.startsWith(start))
      .map(path => path.slice(start.length))
      .sort((a, b) => a.localeCompare(b));
  }

  /** Whether a text that was written in one go is in one of the files. */
  holds(text: string): boolean {
    // Yjs stores such a text as it is, in the middle of a binary file.
    return [...this.files.values()].some(({ content }) =>
      content.includes(text)
    );
  }

  private answer(request: Request): Answer {
    const { pathname } = new URL(request.url());
    const path = decodeURIComponent(pathname)
      .replace(`${FILES_ROOT}/`, '')
      .replace(/\/$/, '');
    const answer = this.handle(request, path);
    return {
      ...answer,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Expose-Headers': 'ETag, OC-ETag, Last-Modified',
        ...answer.headers,
      },
    };
  }

  private handle(request: Request, path: string): Answer {
    switch (request.method()) {
      case 'PROPFIND':
        return this.find(path, request.headers()['depth'] === '1');
      case 'MKCOL':
        return this.makeFolder(path);
      case 'GET':
        return this.read(path);
      case 'PUT':
        return this.write(path, request);
      case 'DELETE':
        return this.remove(path);
      default:
        return { status: 405 };
    }
  }

  private find(path: string, withContent: boolean): Answer {
    const file = this.files.get(path);
    if (!file && !this.folders.has(path)) return { status: 404 };
    const entries = [describe(path, file)];
    if (!file && withContent) {
      const isIn = (entry: string) => entry !== '' && parentOf(entry) === path;
      for (const folder of this.folders) {
        if (isIn(folder)) entries.push(describe(folder));
      }
      for (const [name, found] of this.files) {
        if (isIn(name)) entries.push(describe(name, found));
      }
    }
    return {
      status: 207,
      contentType: 'application/xml; charset=utf-8',
      body: `<?xml version="1.0"?>
        <d:multistatus xmlns:d="DAV:">${entries.join('')}</d:multistatus>`,
    };
  }

  private makeFolder(path: string): Answer {
    if (this.folders.has(path)) return { status: 405 };
    if (!this.folders.has(parentOf(path))) return { status: 409 };
    this.folders.add(path);
    return { status: 201 };
  }

  private read(path: string): Answer {
    const file = this.files.get(path);
    if (!file) return { status: 404 };
    return {
      status: 200,
      contentType: 'application/octet-stream',
      headers: {
        'OC-ETag': `"${file.etag}"`,
        'Last-Modified': new Date(file.modifiedAt).toUTCString(),
      },
      body: file.content,
    };
  }

  private write(path: string, request: Request): Answer {
    if (!this.folders.has(parentOf(path))) return { status: 404 };
    const current = this.files.get(path);
    const expected = request.headers()['if-match'];
    if (expected && expected !== `"${current?.etag}"`) return { status: 412 };
    this.versions++;
    const etag = `version-${this.versions}`;
    this.files.set(path, {
      content: request.postDataBuffer() ?? Buffer.alloc(0),
      etag,
      modifiedAt: new Date().toISOString(),
    });
    return {
      status: current ? 204 : 201,
      headers: { 'OC-ETag': `"${etag}"` },
    };
  }

  private remove(path: string): Answer {
    if (!this.files.has(path) && !this.folders.has(path)) {
      return { status: 404 };
    }
    const isGone = (entry: string) =>
      entry === path || entry.startsWith(`${path}/`);
    for (const file of [...this.files.keys()].filter(isGone)) {
      this.files.delete(file);
    }
    for (const folder of [...this.folders].filter(isGone)) {
      this.folders.delete(folder);
    }
    return { status: 204 };
  }
}

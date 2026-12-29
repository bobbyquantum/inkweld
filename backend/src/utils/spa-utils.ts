/**
 * Pure utility functions for SPA asset serving.
 * Extracted from bun-app.ts for testability.
 */

import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { brotliDecompress } from 'node:zlib';

const decompress = promisify(brotliDecompress);

/**
 * Placeholder markers placed in the built index.html. The SPA-serving layer
 * substitutes them with the admin-configured CUSTOM_HEAD_HTML /
 * CUSTOM_BODY_HTML values at request time (see injectCustomHtml).
 */
export const CUSTOM_HEAD_MARKER = '<!-- INKWELD_HEAD_EXTRA -->';
export const CUSTOM_BODY_MARKER = '<!-- INKWELD_BODY_EXTRA -->';

/**
 * Substitute the custom-HTML markers in an index.html document with
 * admin-provided snippets.
 *
 * - An empty snippet leaves its marker untouched. The markers are plain HTML
 *   comments, and keeping them means an instance with no custom HTML serves
 *   index.html byte-for-byte as built, so it still matches the hash the
 *   Angular service worker recorded in ngsw.json.
 * - Replacement uses function replacements so `$&`, `$'` etc. in the
 *   admin's HTML are treated as literal text, not replace() patterns.
 * - Documents without the markers (older builds) are returned unchanged.
 */
export function injectCustomHtml(html: string, headExtra: string, bodyExtra: string): string {
  let result = html;

  if (headExtra && result.includes(CUSTOM_HEAD_MARKER)) {
    result = result.replace(CUSTOM_HEAD_MARKER, () => headExtra);
  }

  if (bodyExtra && result.includes(CUSTOM_BODY_MARKER)) {
    result = result.replace(CUSTOM_BODY_MARKER, () => bodyExtra);
  }

  return result;
}

/** The built document's base element (`<base href="/" />` in index.html). */
const ROOT_BASE_ELEMENT = /<base\s+href="\/"\s*\/?>/;

/** The closing head tag, where the ingress marker goes when there is no root base. */
const HEAD_CLOSE = /<\/head>/i;

/**
 * Meta tag telling the frontend it is served through Home Assistant ingress,
 * so it should configure itself for this server and sign in through
 * `POST /api/v1/auth/ingress` instead of showing setup and login.
 */
export const INGRESS_META = '<meta name="inkweld-ingress" content="home-assistant" />';

/**
 * Re-root the app under a Home Assistant ingress prefix: point `<base href>`
 * at it (Angular resolves routes and relative asset URLs against it) and add
 * {@link INGRESS_META}. `ingressPath` must already be validated (see
 * utils/ingress.ts). Returns the document unchanged when there is no prefix.
 *
 * The marker does not depend on the base being replaced: a shell built with
 * some other base keeps it, but is still marked, so the frontend's ingress
 * behaviour (sign-in, no service worker) does not hinge on the build's base.
 */
export function injectIngressBase(html: string, ingressPath: string | null): string {
  if (!ingressPath) return html;
  if (ROOT_BASE_ELEMENT.test(html)) {
    return html.replace(
      ROOT_BASE_ELEMENT,
      () => `<base href="${ingressPath}/" />\n    ${INGRESS_META}`
    );
  }
  if (html.includes(INGRESS_META) || !HEAD_CLOSE.test(html)) return html;
  return html.replace(HEAD_CLOSE, (close) => `  ${INGRESS_META}\n  ${close}`);
}

/**
 * Point the service worker manifest's index.html hash at the document the
 * server actually serves.
 *
 * The Angular service worker downloads every prefetched file and rejects the
 * whole app version if one doesn't match its SHA-1 in `ngsw.json`. Injecting
 * custom HTML changes index.html after the build, so without this new
 * installs never finish caching the app and existing ones never update.
 *
 * Returns the manifest text unchanged when the hash already matches (no
 * custom HTML), when the manifest has no entry for /index.html, or when it
 * cannot be parsed — so the default case keeps serving the built bytes.
 */
export function patchNgswIndexHash(ngswJson: string, servedIndexHtml: string): string {
  let manifest: { hashTable?: Record<string, string> };
  try {
    manifest = JSON.parse(ngswJson) as typeof manifest;
  } catch {
    return ngswJson;
  }

  const hashTable = manifest.hashTable;
  if (!hashTable || typeof hashTable['/index.html'] !== 'string') {
    return ngswJson;
  }

  const hash = createHash('sha1').update(servedIndexHtml, 'utf8').digest('hex');
  if (hashTable['/index.html'] === hash) {
    return ngswJson;
  }

  hashTable['/index.html'] = hash;
  return JSON.stringify(manifest, null, 2);
}

/**
 * Sanitize a URL pathname into a safe relative file path.
 * Returns 'index.html' for empty or root paths.
 */
export function sanitizeSpaPath(pathname: string): string {
  if (!pathname || pathname === '/') {
    return 'index.html';
  }

  const safeSegments = pathname
    .split('/')
    .map((segment) => {
      const trimmed = segment.trim();
      try {
        return decodeURIComponent(trimmed).trim();
      } catch {
        return trimmed;
      }
    })
    .filter(
      (segment) =>
        segment &&
        segment !== '.' &&
        segment !== '..' &&
        !segment.includes('/') &&
        !segment.includes('\\')
    );

  if (safeSegments.length === 0) {
    return 'index.html';
  }

  return safeSegments.join('/');
}

/**
 * Determine whether a pathname should bypass the SPA handler
 * (i.e. it matches one of the API prefixes).
 */
export function shouldBypassSpa(pathname: string, prefixes: string[]): boolean {
  // Normalize path by collapsing multiple slashes (e.g., "//api/v1/health" -> "/api/v1/health")
  const normalizedPath = pathname.replaceAll(/\/+/g, '/');
  return prefixes.some(
    (prefix) => normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`)
  );
}

/**
 * Look up a file in an embedded files map by exact path, then by basename fallback.
 * Returns the file entry or undefined.
 */
export function findEmbeddedFile<T>(
  embeddedFiles: Map<string, T>,
  relativePath: string
): { file: T; matchedPath: string; foundByBasename: boolean } | undefined {
  const file = embeddedFiles.get(relativePath);
  if (file !== undefined) {
    return { file, matchedPath: relativePath, foundByBasename: false };
  }

  // Try without leading paths
  const basename = relativePath.split('/').pop() || '';
  const basenameFile = embeddedFiles.get(basename);
  if (basenameFile !== undefined) {
    return { file: basenameFile, matchedPath: basename, foundByBasename: true };
  }
  return undefined;
}

/**
 * Guess a MIME type from a file path extension.
 */
export function guessMimeType(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase();
  const mimeTypes: Record<string, string> = {
    html: 'text/html',
    css: 'text/css',
    js: 'application/javascript',
    json: 'application/json',
    webmanifest: 'application/manifest+json',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    svg: 'image/svg+xml',
    ico: 'image/x-icon',
    webp: 'image/webp',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    wasm: 'application/wasm',
  };
  return mimeTypes[ext || ''] || 'application/octet-stream';
}

/**
 * How the files begin that `frontend/scripts/compress-wasm.js` replaces with
 * their Brotli-compressed bytes, by file ending.
 */
const COMPRESSED_ASSETS: Readonly<Record<string, readonly number[]>> = {
  wasm: [0x00, 0x61, 0x73, 0x6d], // "\0asm"
  ttf: [0x00, 0x01, 0x00, 0x00],
};

/** The part of Blob / BunFile this needs (the backend tsconfig's Blob type lacks slice). */
interface SliceableFile {
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

/**
 * The Content-Encoding an asset needs. `frontend/scripts/compress-wasm.js`
 * replaces every WASM file (Cloudflare Pages has a 25 MB file limit) and every
 * font for PDFs with its Brotli-compressed bytes, but builds that skip the
 * script ship them as they are. Such a file always starts with the same four
 * bytes, so anything else is the compressed copy.
 */
export async function assetContentEncoding(
  relativePath: string,
  file: Blob | SliceableFile
): Promise<'br' | undefined> {
  const start = COMPRESSED_ASSETS[relativePath.split('.').pop() ?? ''];
  if (!start) return undefined;
  // Every Blob has slice() at runtime; the narrowing is only for the typing.
  const sliceable = file as SliceableFile;
  const head = new Uint8Array(await sliceable.slice(0, start.length).arrayBuffer());
  const isPlain = head.length === start.length && start.every((byte, i) => head[i] === byte);
  return isPlain ? undefined : 'br';
}

/**
 * Files that change with every release under a fixed name, so browsers must
 * revalidate them (frontend/public/_headers does the same on Cloudflare).
 */
const REVALIDATED_ASSETS = new Set([
  'index.html',
  'manifest.webmanifest',
  'assets/CHANGELOG.md',
  'assets/version.txt',
]);

/**
 * Folders whose files keep their names from release to release. A cached
 * translation file would show raw text keys after an update, and a cached list
 * of project templates would lack the new ones.
 */
const REVALIDATED_FOLDERS = ['assets/i18n/', 'assets/project-templates/'];

function mustRevalidate(relativePath: string): boolean {
  return (
    REVALIDATED_ASSETS.has(relativePath) ||
    REVALIDATED_FOLDERS.some((folder) => relativePath.startsWith(folder))
  );
}

/**
 * Build response headers for an asset, including content-type, optional encoding,
 * and cache-control (no-cache for files that change under a fixed name,
 * immutable for everything else).
 */
export function buildAssetHeaders(
  contentType: string,
  relativePath: string,
  encoding?: string
): Headers {
  const headers = new Headers();
  headers.set('Content-Type', contentType);
  headers.set('Vary', 'Accept-Encoding');
  if (encoding) {
    headers.set('Content-Encoding', encoding);
  }
  headers.set(
    'Cache-Control',
    mustRevalidate(relativePath) ? 'no-cache' : 'public, max-age=31536000, immutable'
  );
  return headers;
}

/** Browsers accept Brotli over https and from the same machine, but not over plain http. */
export function acceptsBrotli(acceptEncoding: string | undefined): boolean {
  return acceptEncoding?.includes('br') ?? false;
}

/**
 * The response with an asset. A file that the build replaced with its compressed
 * bytes is decompressed for a browser that doesn't accept Brotli. Chromium
 * refuses it otherwise, and then nobody can make a PDF on a server that is
 * reached over plain http, such as one in a home network.
 */
export async function assetResponse(
  relativePath: string,
  contentType: string,
  file: Blob,
  acceptEncoding: string | undefined
): Promise<Response> {
  const encoding = await assetContentEncoding(relativePath, file);
  if (encoding && !acceptsBrotli(acceptEncoding)) {
    return new Response(await decompress(await file.arrayBuffer()), {
      headers: buildAssetHeaders(contentType, relativePath),
    });
  }
  return new Response(file, { headers: buildAssetHeaders(contentType, relativePath, encoding) });
}

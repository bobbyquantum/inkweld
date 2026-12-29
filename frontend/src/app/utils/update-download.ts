import { forEachConcurrent } from '@inkweld/async';

/**
 * How many files to fetch at once. The worker asks for one more itself, and a
 * browser opens six connections to an HTTP/1.1 server, so this leaves the
 * app's own requests room.
 */
const PARALLEL_DOWNLOADS = 5;

/** Built files at the root have a hash of their content in their name. */
const HASHED_FILE = /^\/[^/]+-[\w-]{8}\.(?:js|css)$/;

/** The code and stylesheets a build's `ngsw.json` lists. */
function hashedFiles(manifest: unknown): string[] {
  const groups = (manifest as { assetGroups?: unknown } | null)?.assetGroups;
  if (!Array.isArray(groups)) return [];
  return groups
    .flatMap(group => (group as { urls?: unknown } | null)?.urls ?? [])
    .filter(
      (url): url is string => typeof url === 'string' && HASHED_FILE.test(url)
    );
}

/**
 * Fetch the new build's code into the browser's HTTP cache, several files at a
 * time. Angular's service worker downloads an update one file after another,
 * and nearly every one of its 200-odd files has a new name in each release, so
 * the network's round trips add up to minutes. The worker still installs and
 * verifies the update; it finds the files in the HTTP cache instead. A file
 * that fails here is left to the worker.
 *
 * @param onProgress told how many of the files are here, first with those that
 *   need no download
 */
export async function prefetchUpdate(
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void
): Promise<void> {
  // The running worker belongs to the old build: go past it.
  const headers = { 'ngsw-bypass': 'true' };
  const response = await fetch(new URL('ngsw.json', document.baseURI), {
    cache: 'no-store',
    headers,
    signal,
  });
  if (!response.ok) return;
  const files = hashedFiles(await response.json());
  // The name says what is in it, so a copy in any worker cache will do.
  const cached = await Promise.all(files.map(url => caches.match(url)));
  const missing = files.filter((_, index) => !cached[index]);

  let done = files.length - missing.length;
  onProgress(done, files.length);
  await forEachConcurrent(missing, PARALLEL_DOWNLOADS, async url => {
    if (signal.aborted) return;
    try {
      const file = await fetch(url, { headers, signal, priority: 'low' });
      // Only a body that was read to its end is cached.
      await file.arrayBuffer();
    } catch {
      return;
    }
    done++;
    onProgress(done, files.length);
  });
}

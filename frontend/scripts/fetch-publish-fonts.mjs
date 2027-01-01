#!/usr/bin/env node
/**
 * Downloads the fonts that PDFs are set in to `public/assets/fonts/`.
 *
 * Typst, which sets them, reads only TTF and OTF files. The `@fontsource`
 * packages, which have the app's fonts for the screen, contain only WOFF2.
 *
 * `publish-fonts.json` names every file, its address at Google Fonts and its
 * SHA-256 digest. A new version of a font gets a new address there, so what
 * stands at one stays the same. For the address of another font, ask as a
 * program that doesn't know WOFF2:
 *
 *   curl "https://fonts.googleapis.com/css?family=Noto+Serif+Thai:400,700&subset=thai"
 *
 * and take the digest of the downloaded file with `sha256sum`. Which fonts a
 * book gets is decided in `src/app/services/publish/typst-fonts.ts`.
 *
 * `bun install` runs this every time. A file that is there already isn't
 * downloaded again. Without a connection it only prints a warning, because all
 * of the app but its PDFs works without these files. With `--required`, which
 * the builds use, and in CI, which deploys what it builds, a missing font is an
 * error. A file with another digest is one everywhere, because the fonts end up
 * in every PDF that people publish.
 *
 * Usage: fetch-publish-fonts.mjs [--required] [<list> <folder>]
 */

import { createHash } from 'node:crypto';
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const PARALLEL_DOWNLOADS = 8;
const ATTEMPTS = 3;
/** The largest file has 10 MB, and on a slow line several share it. */
const TIME_LIMIT_MS = 180_000;

/** The file isn't the one that the list means. */
class IntegrityError extends Error {}

const scripts = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const required = args.includes('--required') || process.env.CI === 'true';
const [
  listPath = path.join(scripts, 'publish-fonts.json'),
  folder = path.join(scripts, '../public/assets/fonts'),
] = args.filter(arg => arg !== '--required');

const log = message => console.log(`[fetch-publish-fonts] ${message}`);
const digestOf = bytes => createHash('sha256').update(bytes).digest('hex');

async function hasFile({ name, sha256 }) {
  try {
    return digestOf(await readFile(path.join(folder, name))) === sha256;
  } catch {
    return false;
  }
}

async function download({ name, url, sha256 }, attempt = 1) {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(TIME_LIMIT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const digest = digestOf(bytes);
    if (digest !== sha256) {
      throw new IntegrityError(
        `${url} has the digest ${digest}, not ${sha256}`
      );
    }
    // Another install may be at work, and this one may be stopped halfway.
    const unfinished = path.join(folder, `${name}.${process.pid}.part`);
    await writeFile(unfinished, bytes);
    await rename(unfinished, path.join(folder, name));
  } catch (error) {
    if (error instanceof IntegrityError || attempt === ATTEMPTS) throw error;
    await sleep(attempt * 300);
    await download({ name, url, sha256 }, attempt + 1);
  }
}

/** Downloads several files at a time, until all are there or one fails. */
async function downloadAll(files) {
  const waiting = [...files];
  let failed = false;
  const next = async () => {
    const file = failed ? undefined : waiting.shift();
    if (!file) return;
    try {
      await download(file);
    } catch (error) {
      failed = true;
      throw error;
    }
    await next();
  };
  const results = await Promise.allSettled(
    Array.from({ length: PARALLEL_DOWNLOADS }, next)
  );
  const errors = results.flatMap(({ reason }) => reason ?? []);
  const worst = errors.find(error => error instanceof IntegrityError);
  if (worst ?? errors[0]) throw worst ?? errors[0];
}

/** Whether this is the unfinished file of an install that is still running. */
function isInUse(name) {
  const [, pid] = /\.(\d+)\.part$/.exec(name) ?? [];
  if (!pid) return false;
  try {
    // This sends nothing, it only looks whether the process is there.
    process.kill(Number(pid), 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/**
 * Removes fonts that the list doesn't have any more, and what is left of a
 * download that was cut off, so that no build ships them.
 */
async function removeOthers(files) {
  const wanted = new Set(files.map(({ name }) => name));
  const others = (await readdir(folder)).filter(
    name => /\.(?:ttf|part)$/.test(name) && !wanted.has(name) && !isInUse(name)
  );
  await Promise.all(
    // Another install may be removing the same ones.
    others.map(name => rm(path.join(folder, name), { force: true }))
  );
  if (others.length > 0) log(`removed ${others.length} old files`);
}

async function main() {
  const families = JSON.parse(await readFile(listPath, 'utf8'));
  const files = Object.values(families).flatMap(family =>
    Object.entries(family.files).map(([name, source]) => ({ name, ...source }))
  );
  await mkdir(folder, { recursive: true });
  await removeOthers(files);

  const present = await Promise.all(files.map(hasFile));
  const missing = files.filter((_, index) => !present[index]);
  if (missing.length === 0) return;
  log(`downloading ${missing.length} of ${files.length} files`);
  await downloadAll(missing);
  log('done');
}

try {
  await main();
} catch (error) {
  const reason = error.cause?.message ?? error.message;
  if (required || error instanceof IntegrityError) {
    console.error(`[fetch-publish-fonts] ${reason}`);
    process.exit(1);
  }
  console.warn(
    `[fetch-publish-fonts] ${reason}. The PDFs of this installation will lack fonts until \`bun install\` runs with a connection.`
  );
}

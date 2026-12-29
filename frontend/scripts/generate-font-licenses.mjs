#!/usr/bin/env node
/**
 * Writes the notice of the fonts that we pass on to
 * `public/assets/fonts/LICENSE.txt`, next to the fonts themselves.
 *
 * All of them are under the SIL Open Font License 1.1, which asks that its text
 * and the copyright notice go with every copy. We pass fonts on in two ways:
 *
 *  - as `.woff2`, for the screen (`_bundled-fonts.scss`, and Roboto through
 *    `styles` in `angular.json`), from the `@fontsource` packages
 *  - as `.ttf`, which end up in published PDFs. `publish-fonts.json` lists them,
 *    and `fetch-publish-fonts.mjs` downloads them.
 *
 * `3rdpartylicenses.txt` has only packages that a script or a stylesheet of the
 * build imports, and of these fonts that is Roboto alone.
 *
 * The packages' licenses are copied as they are. Some of their headers have a
 * line for each face and some only the name of a company, so there is no pattern
 * by which to shorten them safely.
 *
 * `bun install` runs this every time, because git ignores the folder. A missing
 * notice is an error: we may not pass on a font without it.
 *
 * Usage: generate-font-licenses.mjs [<folder>]
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The packages with the fonts for the screen. */
const SCREEN_FONTS = [
  { slug: 'roboto', name: 'Roboto' },
  { slug: 'eb-garamond', name: 'EB Garamond' },
  { slug: 'source-serif-4', name: 'Source Serif 4' },
  { slug: 'source-sans-3', name: 'Source Sans 3' },
  { slug: 'lato', name: 'Lato' },
  { slug: 'source-code-pro', name: 'Source Code Pro' },
  { slug: 'courier-prime', name: 'Courier Prime' },
];

/** The beginning of the license, right after the copyright notice. */
const OFL_MARKER =
  'This Font Software is licensed under the SIL Open Font License, Version 1.1.';

const RULE = `\n${'-'.repeat(78)}\n\n`;

const frontendRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const outputDir = path.resolve(
  frontendRoot,
  process.argv[2] ?? path.join('public', 'assets', 'fonts')
);

const section = (title, text) =>
  `${title}\n${'='.repeat(title.length)}\n\n${text.trim()}\n`;

async function readLicense({ slug, name }) {
  const file = path.join('node_modules', '@fontsource', slug, 'LICENSE');
  let text;
  try {
    text = await readFile(path.join(frontendRoot, file), 'utf8');
  } catch {
    throw new Error(`no LICENSE in @fontsource/${slug}, so ${name} has none`);
  }
  if (!text.includes(OFL_MARKER)) {
    throw new Error(
      `${file} isn't the SIL Open Font License 1.1 any more; read it before shipping ${name}`
    );
  }
  return { name, text };
}

/** The notices of the fonts for PDFs, and the license once for all of them. */
async function describePdfFonts(license) {
  const list = path.join(frontendRoot, 'scripts', 'publish-fonts.json');
  const families = Object.entries(JSON.parse(await readFile(list, 'utf8')));
  const notices = families.map(([name, { copyright }]) => {
    if (!copyright) throw new Error(`${name} has no copyright notice`);
    return `${name}\n${copyright}`;
  });
  const text = `Each of these comes from Google Fonts and has the notice below its name. The
license after the last one is that of all of them.

${notices.join('\n\n')}

${license}`;
  return { count: families.length, text };
}

async function main() {
  const screen = await Promise.all(SCREEN_FONTS.map(readLicense));
  const [{ text: first }] = screen;
  const pdf = await describePdfFonts(first.slice(first.indexOf(OFL_MARKER)));

  const content = `${section(
    'Licenses of the fonts in Inkweld',
    `Inkweld comes with the fonts listed below. Each is licensed under the SIL Open
Font License, Version 1.1.

The first part has the fonts for the screen, which come from the @fontsource
packages, with their licenses as they are there. The second part has the fonts
that published PDFs are set in.

The licenses of all other software in Inkweld are at /3rdpartylicenses.txt.`
  )}${RULE}${screen
    .map(({ name, text }) => section(name, text))
    .join(RULE)}${RULE}${section('Fonts for PDFs', pdf.text)}`;

  await mkdir(outputDir, { recursive: true });
  await writeFile(path.join(outputDir, 'LICENSE.txt'), content);
  console.log(
    `[generate-font-licenses] wrote LICENSE.txt for ${screen.length} fonts for the screen and ${pdf.count} for PDFs`
  );
}

try {
  await main();
} catch (error) {
  console.error(`[generate-font-licenses] ${error.message}`);
  process.exit(1);
}

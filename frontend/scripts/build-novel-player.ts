/**
 * Bundle the visual novel player (`src/vn-player/main.ts`) into one script,
 * `public/assets/visual-novel/player.js` (gitignored). Exporting a novel
 * fetches it and puts it inside the page, so the page needs nothing else.
 *
 * Runs on `bun install` and before builds and `npm start`. The designer's
 * preview does not use it: there the player is part of the app.
 *
 * Next to it go the typefaces of the themes, one file for each weight and
 * range of letters, such as `fonts/nunito-latin-400.woff2`. The preview loads
 * them from there, and an exported page holds the ones that it uses.
 */
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

import { NOVEL_FONT_IDS, NOVEL_FONTS } from '@inkweld/visual-novel';

const root = resolve(import.meta.dir, '..');

const result = await Bun.build({
  entrypoints: [join(root, 'src/vn-player/main.ts')],
  target: 'browser',
  format: 'iife',
  minify: true,
  tsconfig: join(root, 'tsconfig.json'),
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
const [output] = result.outputs;
const target = join(root, 'public/assets/visual-novel/player.js');
await Bun.write(target, output);
console.log(
  `[build-novel-player] ${target} (${Math.round(output.size / 1024)} KB)`
);

const packages = createRequire(join(root, 'package.json'));
const fonts = join(root, 'public/assets/visual-novel/fonts');
await rm(fonts, { recursive: true, force: true });
await mkdir(fonts, { recursive: true });
const files = NOVEL_FONT_IDS.flatMap(id => {
  const { weights, extended } = NOVEL_FONTS[id];
  const source = join(
    dirname(packages.resolve(`@fontsource/${id}/package.json`)),
    'files'
  );
  return (extended ? ['latin', 'latin-ext'] : ['latin']).flatMap(subset =>
    weights.map(weight => ({
      from: join(source, `${id}-${subset}-${weight}-normal.woff2`),
      to: join(fonts, `${id}-${subset}-${weight}.woff2`),
    }))
  );
});
await Promise.all(files.map(({ from, to }) => copyFile(from, to)));
console.log(`[build-novel-player] ${files.length} font files`);

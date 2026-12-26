/**
 * Bundle the visual novel player (`src/vn-player/main.ts`) into one script,
 * `public/assets/visual-novel/player.js` (gitignored). Exporting a novel
 * fetches it and puts it inside the page, so the page needs nothing else.
 *
 * Runs on `bun install` and before builds and `npm start`. The designer's
 * preview does not use it: there the player is part of the app.
 */
import { join, resolve } from 'node:path';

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

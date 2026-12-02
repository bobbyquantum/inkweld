// `npm test`: Angular unit tests, then every story as a browser test.
// Arguments go to `ng test` only (e.g. `npm test -- --include=<path>`), so
// story tests always run the full set. Stops at the first failing step.
import { spawnSync } from 'node:child_process';

const run = (cmd, args) => {
  const result = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
};

run('ng', ['test', '--watch=false', '--no-coverage', ...process.argv.slice(2)]);
run('npm', ['run', 'test:stories']);

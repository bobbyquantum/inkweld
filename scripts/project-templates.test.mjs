import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const APP = join(import.meta.dir, '..', 'frontend');
const TEMPLATES = join(APP, 'public', 'assets', 'project-templates');
const { templates } = JSON.parse(
  readFileSync(join(TEMPLATES, 'index.json'), 'utf8'),
);
const loader = readFileSync(
  join(APP, 'src/app/services/project/project-template.service.ts'),
  'utf8',
);
const loadedFiles = [...loader.matchAll(/'([\w-]+\.json)'/g)].map((m) => m[1]);

describe('project templates', () => {
  test('the loader names its files', () => {
    expect(loadedFiles).toContain('elements.json');
    expect(loadedFiles).toContain('time-systems.json');
  });

  // A missing file loads as empty, but the request for it fails first: a 404
  // in the console for every project created from the template.
  test.each(templates.map((t) => t.folder))('%s ships every file the app loads', (folder) => {
    const missing = loadedFiles.filter((file) => !existsSync(join(TEMPLATES, folder, file)));
    expect(missing).toEqual([]);
  });
});

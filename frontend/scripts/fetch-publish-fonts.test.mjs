import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(import.meta.dir, 'fetch-publish-fonts.mjs');

const sha256 = content => createHash('sha256').update(content).digest('hex');

describe('fetch-publish-fonts', () => {
  let home;
  let folder;
  let server;
  /** What the server has, by path, and how often it was asked for it. */
  let contents;
  let requests;

  const urlOf = name => `http://localhost:${server.port}/${name}`;
  const font = (name, digest = sha256(name)) => ({
    [name]: { url: urlOf(name), sha256: digest },
  });
  const read = name => readFileSync(join(folder, name), 'utf8');

  /** Runs the script. Not in one go, because the server is in this process. */
  async function fetchFonts(files, { required = false, env = {} } = {}) {
    const list = join(home, 'fonts.json');
    writeFileSync(list, JSON.stringify({ Test: { files } }));
    const args = [SCRIPT, ...(required ? ['--required'] : []), list, folder];
    const child = spawn('node', args, {
      env: { ...process.env, CI: '', ...env },
    });
    let output = '';
    child.stdout.on('data', text => (output += text));
    child.stderr.on('data', text => (output += text));
    const code = await new Promise(resolve => child.on('close', resolve));
    return { code, output };
  }

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'fetch-publish-fonts-'));
    folder = join(home, 'fonts');
    contents = {};
    requests = [];
    server = Bun.serve({
      port: 0,
      fetch(request) {
        const name = new URL(request.url).pathname.slice(1);
        requests.push(name);
        const content = contents[name];
        return typeof content === 'function'
          ? content()
          : new Response(content ?? 'gone', { status: content ? 200 : 404 });
      },
    });
  });

  afterEach(async () => {
    await server.stop(true);
    rmSync(home, { recursive: true, force: true });
  });

  it('downloads every file of the list', async () => {
    const names = Array.from({ length: 20 }, (_, index) => `font-${index}.ttf`);
    for (const name of names) contents[name] = name;

    const { code } = await fetchFonts(
      Object.assign({}, ...names.map(name => font(name)))
    );

    expect(code).toBe(0);
    expect(readdirSync(folder).sort()).toEqual([...names].sort());
    for (const name of names) expect(read(name)).toBe(name);
  });

  it('downloads only what is missing or damaged', async () => {
    mkdirSync(folder);
    writeFileSync(join(folder, 'there.ttf'), 'there.ttf');
    writeFileSync(join(folder, 'cut-off.ttf'), 'cut');
    contents['cut-off.ttf'] = 'cut-off.ttf';
    const files = { ...font('there.ttf'), ...font('cut-off.ttf') };

    expect((await fetchFonts(files)).code).toBe(0);
    expect(read('cut-off.ttf')).toBe('cut-off.ttf');
    expect(requests).toEqual(['cut-off.ttf']);

    expect(await fetchFonts(files)).toEqual({ code: 0, output: '' });
    expect(requests).toEqual(['cut-off.ttf']);
  });

  it('removes fonts that the list no longer has, and nothing else', async () => {
    mkdirSync(folder);
    const { pid } = spawnSync(process.execPath, ['--version']);
    writeFileSync(join(folder, 'old.ttf'), 'old');
    writeFileSync(join(folder, `new.ttf.${pid}.part`), 'cut off');
    writeFileSync(join(folder, 'LICENSE.txt'), 'license');
    contents['new.ttf'] = 'new.ttf';

    await fetchFonts(font('new.ttf'));

    expect(readdirSync(folder).sort()).toEqual(['LICENSE.txt', 'new.ttf']);
  });

  it('leaves the files of an install alone that is still running', async () => {
    mkdirSync(folder);
    const unfinished = `new.ttf.${process.pid}.part`;
    writeFileSync(join(folder, unfinished), 'half of it');
    contents['new.ttf'] = 'new.ttf';

    expect((await fetchFonts(font('new.ttf'))).code).toBe(0);

    expect(readdirSync(folder).sort()).toEqual(['new.ttf', unfinished]);
  });

  it('works beside other installs', async () => {
    mkdirSync(folder);
    for (let index = 0; index < 500; index++) {
      writeFileSync(join(folder, `old-${index}.ttf`), 'old');
    }
    const names = Array.from({ length: 20 }, (_, index) => `new-${index}.ttf`);
    for (const name of names) contents[name] = name;
    const files = Object.assign({}, ...names.map(name => font(name)));

    const installs = await Promise.all(
      Array.from({ length: 4 }, () => fetchFonts(files, { required: true }))
    );

    expect(installs.map(({ code }) => code)).toEqual([0, 0, 0, 0]);
    expect(readdirSync(folder).sort()).toEqual([...names].sort());
  });

  it('tries again when a download fails', async () => {
    let failures = 2;
    contents['a.ttf'] = () =>
      failures-- > 0
        ? new Response('busy', { status: 503 })
        : new Response('a.ttf');

    expect((await fetchFonts(font('a.ttf'))).code).toBe(0);
    expect(read('a.ttf')).toBe('a.ttf');
  });

  it('refuses a file with another digest', async () => {
    contents['a.ttf'] = 'something else';

    const { code, output } = await fetchFonts(font('a.ttf'));

    expect(code).toBe(1);
    expect(output).toContain(sha256('something else'));
    expect(existsSync(join(folder, 'a.ttf'))).toBe(false);
    // The file won't be another one the next time.
    expect(requests).toEqual(['a.ttf']);
  });

  it('lets an install go on without a connection', async () => {
    const files = Object.assign(
      {},
      ...Array.from({ length: 30 }, (_, index) => font(`${index}.ttf`))
    );
    await server.stop(true);

    const { code, output } = await fetchFonts(files);

    expect(code).toBe(0);
    expect(output).toContain('The PDFs of this installation will lack fonts');
  });

  it.each([
    ['a build', { required: true }],
    ['CI', { env: { CI: 'true' } }],
  ])('stops %s that lacks a font', async (_name, options) => {
    const { code, output } = await fetchFonts(font('a.ttf'), options);

    expect(code).toBe(1);
    expect(output).toContain('HTTP 404');
  });
});

import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { envFileContent } from './deploy-wizard';

const compose = Bun.YAML.parse(
  readFileSync(join(import.meta.dir, '..', 'compose.yaml'), 'utf8'),
);
const { environment, ports, healthcheck } = compose.services.inkweld;

describe('compose.yaml', () => {
  // PORT in .env picks the host port only. The container has to keep listening
  // on the port that the mapping and the health check use.
  it('keeps the container port fixed when PORT picks another host port', () => {
    const listener = environment.find((entry) => entry.startsWith('PORT='));
    expect(listener).toBe('PORT=8333');
    expect(ports).toEqual(['${PORT:-8333}:8333']);
    expect(healthcheck.test.join(' ')).toContain('http://localhost:8333/');
  });
});

// `docker run --env-file .env` and Compose hand a copy of this file to the
// container, where ./data is outside the volume and is deleted by an update.
describe('.env.example', () => {
  it('leaves the data paths to the image', () => {
    const example = readFileSync(
      join(import.meta.dir, '..', '.env.example'),
      'utf8',
    );
    expect(example).not.toMatch(/^(DATA_PATH|DB_PATH)=/m);
  });
});

// The script only has to run in the image, so not on macOS or Windows.
describe.skipIf(process.platform !== 'linux')('docker-entrypoint.sh', () => {
  const start = (env) => {
    const { exitCode, stdout, stderr } = Bun.spawnSync(
      [
        'sh',
        join(import.meta.dir, '../backend/scripts/docker-entrypoint.sh'),
        'sh',
        '-c',
        'echo "$DATA_PATH, $DB_PATH"',
      ],
      {
        // Stands for /app: a folder of the container itself.
        cwd: '/etc',
        env: {
          PATH: process.env.PATH,
          SESSION_SECRET: 'not used here',
          WEBAUTHN_RP_ID: 'localhost',
          DATA_PATH: '/data/yjs',
          DB_PATH: '/data/sqlite.db',
          ...env,
        },
      },
    );
    return {
      exitCode,
      paths: stdout.toString().trim(),
      message: stderr.toString().trim(),
    };
  };

  it('starts with the paths of the image without a word', () => {
    expect(start({})).toEqual({
      exitCode: 0,
      paths: '/data/yjs, /data/sqlite.db',
      message: '',
    });
  });

  it('keeps other paths in a volume', () => {
    // /proc is a mount on every Linux.
    const { paths, message } = start({
      DATA_PATH: '/data/projects',
      DB_PATH: '/proc/accounts.db',
    });
    expect(paths).toBe('/data/projects, /proc/accounts.db');
    expect(message).toBe('');
  });

  it('keeps a relative path that is in a volume', () => {
    const { paths, message } = start({ DATA_PATH: '../proc/texts' });
    expect(paths).toBe('../proc/texts, /data/sqlite.db');
    expect(message).toBe('');
  });

  it.each(['./data', 'data', ''])(
    'keeps texts in the volume when DATA_PATH is "%s"',
    (path) => {
      const { paths, message } = start({ DATA_PATH: path });
      expect(paths).toBe('/data/yjs, /data/sqlite.db');
      expect(message).toContain('Using /data/yjs instead');
    },
  );

  it('keeps the accounts in the volume when DB_PATH is relative', () => {
    const { paths, message } = start({ DB_PATH: './data/inkweld.db' });
    expect(paths).toBe('/data/yjs, /data/sqlite.db');
    expect(message).toContain('DB_PATH=./data/inkweld.db is not in a volume');
  });

  it('leaves an empty DB_PATH to the server, which puts it in DATA_PATH', () => {
    expect(start({ DB_PATH: '' }).paths).toBe('/data/yjs,');
  });

  it('does not start with any other path outside a volume', () => {
    const { exitCode, paths, message } = start({ DATA_PATH: '/etc/texts' });
    expect(exitCode).toBe(1);
    expect(paths).toBe('');
    expect(message).toContain('DATA_PATH=/etc/texts is not in a volume');
  });
});

describe('the deployment wizard', () => {
  it('writes an .env file for SQLite, on the chosen port', () => {
    const lines = envFileContent({ PORT: '9000' }).split('\n');
    expect(lines).toContain('PORT=9000');
    expect(lines).toContain('DB_TYPE=sqlite');
    expect(lines.filter((line) => line.startsWith('DATABASE_URL'))).toEqual([]);
  });
});

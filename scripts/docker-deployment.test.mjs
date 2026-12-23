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

describe('the deployment wizard', () => {
  it('writes an .env file for SQLite, on the chosen port', () => {
    const lines = envFileContent({ PORT: '9000' }).split('\n');
    expect(lines).toContain('PORT=9000');
    expect(lines).toContain('DB_TYPE=sqlite');
    expect(lines.filter((line) => line.startsWith('DATABASE_URL'))).toEqual([]);
  });
});

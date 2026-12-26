import { describe, it, expect } from 'bun:test';
import {
  sanitizeSpaPath,
  shouldBypassSpa,
  findEmbeddedFile,
  guessMimeType,
  buildAssetHeaders,
  injectIngressBase,
  INGRESS_META,
} from '../src/utils/spa-utils';

describe('spa-utils', () => {
  describe('sanitizeSpaPath', () => {
    it('should return index.html for empty string', () => {
      expect(sanitizeSpaPath('')).toBe('index.html');
    });

    it('should return index.html for root path', () => {
      expect(sanitizeSpaPath('/')).toBe('index.html');
    });

    it('should return index.html for path with only slashes', () => {
      expect(sanitizeSpaPath('///')).toBe('index.html');
    });

    it('should strip leading slashes and return relative path', () => {
      expect(sanitizeSpaPath('/assets/main.js')).toBe('assets/main.js');
    });

    it('should filter out dot segments for path traversal prevention', () => {
      expect(sanitizeSpaPath('/../../../etc/passwd')).toBe('etc/passwd');
    });

    it('should filter out single dot segments', () => {
      expect(sanitizeSpaPath('/./assets/./main.js')).toBe('assets/main.js');
    });

    it('should decode URI-encoded segments', () => {
      expect(sanitizeSpaPath('/assets/my%20file.js')).toBe('assets/my file.js');
    });

    it('should handle invalid URI encoding gracefully', () => {
      expect(sanitizeSpaPath('/assets/%ZZinvalid')).toBe('assets/%ZZinvalid');
    });

    it('should trim whitespace from segments', () => {
      expect(sanitizeSpaPath('/ assets / main.js ')).toBe('assets/main.js');
    });

    it('should block encoded dot-dot traversal segments', () => {
      expect(sanitizeSpaPath('/%2e%2e/%2e%2e/etc/passwd')).toBe('etc/passwd');
    });

    it('should block traversal injected via encoded slashes', () => {
      expect(sanitizeSpaPath('/%2e%2e%2fetc/passwd')).toBe('passwd');
    });

    it('should block mixed-case encoded traversal', () => {
      expect(sanitizeSpaPath('/%2E%2E/%2E%2E/secret')).toBe('secret');
    });
  });

  describe('shouldBypassSpa', () => {
    const prefixes = ['/api', '/health', '/lint'];

    it('should bypass exact prefix match', () => {
      expect(shouldBypassSpa('/api', prefixes)).toBe(true);
      expect(shouldBypassSpa('/health', prefixes)).toBe(true);
    });

    it('should bypass paths starting with prefix/', () => {
      expect(shouldBypassSpa('/api/v1/users', prefixes)).toBe(true);
      expect(shouldBypassSpa('/health/check', prefixes)).toBe(true);
    });

    it('should not bypass non-matching paths', () => {
      expect(shouldBypassSpa('/dashboard', prefixes)).toBe(false);
      expect(shouldBypassSpa('/about', prefixes)).toBe(false);
    });

    it('should not bypass partial prefix matches without slash', () => {
      expect(shouldBypassSpa('/api-docs', prefixes)).toBe(false);
      expect(shouldBypassSpa('/healthy', prefixes)).toBe(false);
    });

    it('should normalize multiple slashes', () => {
      expect(shouldBypassSpa('//api/v1/health', prefixes)).toBe(true);
      expect(shouldBypassSpa('///health///check', prefixes)).toBe(true);
    });
  });

  describe('findEmbeddedFile', () => {
    const files = new Map<string, string>([
      ['index.html', '<html>'],
      ['assets/main.js', 'console.log("hi")'],
      ['assets/style.css', 'body {}'],
    ]);

    it('should find file by exact path and return matchedPath', () => {
      const result = findEmbeddedFile(files, 'assets/main.js');
      expect(result).toBeDefined();
      expect(result?.file).toBe('console.log("hi")');
      expect(result?.matchedPath).toBe('assets/main.js');
      expect(result?.foundByBasename).toBe(false);
    });

    it('should find file by basename fallback and return matched basename', () => {
      const result = findEmbeddedFile(files, 'dist/assets/index.html');
      expect(result).toBeDefined();
      expect(result?.file).toBe('<html>');
      expect(result?.matchedPath).toBe('index.html');
      expect(result?.foundByBasename).toBe(true);
    });

    it('should return undefined for non-existent file', () => {
      expect(findEmbeddedFile(files, 'missing.txt')).toBeUndefined();
    });
  });

  describe('guessMimeType', () => {
    it('should return correct MIME type for known extensions', () => {
      expect(guessMimeType('file.html')).toBe('text/html');
      expect(guessMimeType('file.css')).toBe('text/css');
      expect(guessMimeType('file.js')).toBe('application/javascript');
      expect(guessMimeType('file.json')).toBe('application/json');
      expect(guessMimeType('file.png')).toBe('image/png');
      expect(guessMimeType('file.jpg')).toBe('image/jpeg');
      expect(guessMimeType('file.jpeg')).toBe('image/jpeg');
      expect(guessMimeType('file.svg')).toBe('image/svg+xml');
      expect(guessMimeType('file.ico')).toBe('image/x-icon');
      expect(guessMimeType('file.webp')).toBe('image/webp');
      expect(guessMimeType('file.woff')).toBe('font/woff');
      expect(guessMimeType('file.woff2')).toBe('font/woff2');
      expect(guessMimeType('file.ttf')).toBe('font/ttf');
      expect(guessMimeType('file.wasm')).toBe('application/wasm');
      expect(guessMimeType('site.webmanifest')).toBe('application/manifest+json');
    });

    it('should return octet-stream for unknown extensions', () => {
      expect(guessMimeType('file.xyz')).toBe('application/octet-stream');
      expect(guessMimeType('file.bin')).toBe('application/octet-stream');
    });

    it('should handle paths with directories', () => {
      expect(guessMimeType('assets/css/style.css')).toBe('text/css');
    });

    it('should be case-insensitive for extensions', () => {
      expect(guessMimeType('file.HTML')).toBe('text/html');
      expect(guessMimeType('file.JS')).toBe('application/javascript');
    });
  });

  describe('buildAssetHeaders', () => {
    it('should set Content-Type header', () => {
      const headers = buildAssetHeaders('text/css', 'style.css');
      expect(headers.get('Content-Type')).toBe('text/css');
    });

    it('should set immutable cache for non-index files', () => {
      const headers = buildAssetHeaders('application/javascript', 'assets/main.js');
      expect(headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    });

    it('should set no-cache for index.html', () => {
      const headers = buildAssetHeaders('text/html', 'index.html');
      expect(headers.get('Cache-Control')).toBe('no-cache');
    });

    it('should set no-cache for the changelog and version files', () => {
      expect(buildAssetHeaders('text/markdown', 'assets/CHANGELOG.md').get('Cache-Control')).toBe(
        'no-cache'
      );
      expect(buildAssetHeaders('text/plain', 'assets/version.txt').get('Cache-Control')).toBe(
        'no-cache'
      );
    });

    it('should set no-cache for other files that keep their names between releases', () => {
      for (const path of [
        'assets/i18n/en/media.json',
        'assets/project-templates/index.json',
        'assets/visual-novel/player.js',
        'manifest.webmanifest',
      ]) {
        expect(buildAssetHeaders('text/plain', path).get('Cache-Control')).toBe('no-cache');
      }
    });

    it('should set Content-Encoding when encoding is provided', () => {
      const headers = buildAssetHeaders('application/wasm', 'file.wasm', 'br');
      expect(headers.get('Content-Encoding')).toBe('br');
    });

    it('should not set Content-Encoding when encoding is undefined', () => {
      const headers = buildAssetHeaders('text/css', 'style.css');
      expect(headers.get('Content-Encoding')).toBeNull();
    });
  });

  describe('injectIngressBase', () => {
    const html = '<head>\n    <base href="/" />\n  </head>';

    it('re-roots the base element under the ingress prefix and marks the page', () => {
      const out = injectIngressBase(html, '/api/hassio_ingress/abc_DEF-123');
      expect(out).toContain('<base href="/api/hassio_ingress/abc_DEF-123/" />');
      expect(out).toContain(INGRESS_META);
      expect(out).not.toContain('<base href="/" />');
    });

    it('leaves the document unchanged without a prefix', () => {
      expect(injectIngressBase(html, null)).toBe(html);
    });

    it('marks documents without a root base element but keeps their base', () => {
      const other = '<head><base href="./" /></head>';
      const out = injectIngressBase(other, '/api/hassio_ingress/abc');
      expect(out).toContain('<base href="./" />');
      expect(out).toContain(INGRESS_META);
      expect(out.indexOf(INGRESS_META)).toBeLessThan(out.indexOf('</head>'));
    });

    it('does not add a second marker to a document that already has one', () => {
      const marked = `<head><base href="./" />${INGRESS_META}</head>`;
      expect(injectIngressBase(marked, '/api/hassio_ingress/abc')).toBe(marked);
    });

    it('leaves documents with neither a root base nor a head unchanged', () => {
      const fragment = '<div>no head here</div>';
      expect(injectIngressBase(fragment, '/api/hassio_ingress/abc')).toBe(fragment);
    });

    it('matches the base element written without a self-closing slash', () => {
      const out = injectIngressBase('<base href="/">', '/api/hassio_ingress/abc');
      expect(out).toContain('<base href="/api/hassio_ingress/abc/" />');
    });
  });
});

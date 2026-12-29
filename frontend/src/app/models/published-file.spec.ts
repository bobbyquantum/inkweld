/**
 * Tests for Published File utility functions
 */
import { describe, expect, it } from 'vitest';

import { PublishFormat } from './publish-plan';
import {
  getExtensionForFormat,
  getFormatDisplayName,
  getFormatIcon,
  getMimeTypeForFormat,
} from './published-file';

describe('Published File Utilities', () => {
  it.each([
    [PublishFormat.EPUB, 'application/epub+zip', '.epub', 'EPUB'],
    [PublishFormat.PDF_SIMPLE, 'application/pdf', '.pdf', 'PDF'],
    [PublishFormat.HTML, 'text/html', '.html', 'HTML'],
    [PublishFormat.MARKDOWN, 'text/markdown', '.md', 'Markdown'],
    [PublishFormat.HTML_SITE, 'application/zip', '.zip', 'Website'],
    [PublishFormat.VISUAL_NOVEL, 'text/html', '.html', 'Visual novel'],
  ])(
    'should map %s to its MIME type, extension and name',
    (format, mimeType, extension, name) => {
      expect(getMimeTypeForFormat(format)).toBe(mimeType);
      expect(getExtensionForFormat(format)).toBe(extension);
      expect(getFormatDisplayName(format)).toBe(name);
    }
  );

  describe('getMimeTypeForFormat', () => {
    it('should return octet-stream for unknown format', () => {
      expect(getMimeTypeForFormat('unknown' as PublishFormat)).toBe(
        'application/octet-stream'
      );
    });
  });

  describe('getExtensionForFormat', () => {
    it('should return empty string for unknown format', () => {
      expect(getExtensionForFormat('unknown' as PublishFormat)).toBe('');
    });
  });

  describe('getFormatDisplayName', () => {
    it('should return format string for unknown format', () => {
      expect(getFormatDisplayName('custom' as PublishFormat)).toBe('custom');
    });
  });

  describe('getFormatIcon', () => {
    it('should return insert_drive_file icon for unknown format', () => {
      expect(getFormatIcon('unknown' as PublishFormat)).toBe(
        'insert_drive_file'
      );
    });
  });
});

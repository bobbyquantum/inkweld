import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { FileStorageService } from '../src/services/file-storage.service';
import { config } from '../src/config/env';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

describe('FileStorageService', () => {
  let service: FileStorageService;
  // Use the actual config data path since env var doesn't work after config is loaded
  const actualDataPath = config.dataPath;

  beforeEach(async () => {
    // Clean up test user data from the actual data path
    await fs.rm(path.join(actualDataPath, 'testuser'), { recursive: true, force: true });

    service = new FileStorageService();
  });

  afterEach(async () => {
    // Clean up after tests
    await fs.rm(path.join(actualDataPath, 'testuser'), { recursive: true, force: true });
  });

  describe('listProjectFiles', () => {
    it('should list all files in a project directory', async () => {
      const username = 'testuser';
      const projectSlug = 'test-project';

      await service.saveProjectFile(username, projectSlug, 'doc1.txt', 'content1');
      await service.saveProjectFile(username, projectSlug, 'doc2.txt', 'content2');
      await service.saveProjectFile(
        username,
        projectSlug,
        'image.png',
        Buffer.from([0x89, 0x50, 0x4e, 0x47])
      );

      const files = await service.listProjectFiles(username, projectSlug);

      expect(files).toHaveLength(3);
      const filenames = files.map((f) => f.filename).sort();
      expect(filenames).toEqual(['doc1.txt', 'doc2.txt', 'image.png']);
    });

    it('should include file metadata', async () => {
      const username = 'testuser';
      const projectSlug = 'test-project';
      const content = 'Hello, World!';

      await service.saveProjectFile(username, projectSlug, 'test.txt', content);

      const files = await service.listProjectFiles(username, projectSlug);

      expect(files).toHaveLength(1);
      expect(files[0].filename).toBe('test.txt');
      expect(files[0].size).toBe(content.length);
      expect(files[0].mimeType).toBe('text/plain');
      expect(files[0].uploadedAt).toBeInstanceOf(Date);
    });

    it('should skip .level files', async () => {
      const username = 'testuser';
      const projectSlug = 'test-project';

      await service.saveProjectFile(username, projectSlug, 'data.level', 'level data');
      await service.saveProjectFile(username, projectSlug, 'document.txt', 'document content');

      const files = await service.listProjectFiles(username, projectSlug);

      expect(files).toHaveLength(1);
      expect(files[0].filename).toBe('document.txt');
    });

    it('should detect mime types correctly', async () => {
      const username = 'testuser';
      const projectSlug = 'test-project';

      await service.saveProjectFile(username, projectSlug, 'image.jpg', Buffer.from([0xff, 0xd8]));
      await service.saveProjectFile(username, projectSlug, 'script.js', 'console.log("hi")');
      await service.saveProjectFile(username, projectSlug, 'styles.css', 'body { }');

      const files = await service.listProjectFiles(username, projectSlug);
      const fileMap = new Map(files.map((f) => [f.filename, f.mimeType]));

      expect(fileMap.get('image.jpg')).toBe('image/jpeg');
      expect(fileMap.get('script.js')).toBe('text/javascript');
      expect(fileMap.get('styles.css')).toBe('text/css');
    });
  });
});

import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { type Element, ElementType, type Project } from '@inkweld/index';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { ProjectStateService } from '../project/project-state.service';
import { RecentFilesService } from '../project/recent-files.service';
import { CommandRegistryService } from './command-registry.service';
import {
  PROJECT_COMMAND_CONTEXT,
  QuickOpenService,
} from './quick-open.service';

describe('QuickOpenService', () => {
  let service: QuickOpenService;
  let mockDialog: { open: ReturnType<typeof vi.fn> };
  let mockProjectState: {
    project: ReturnType<typeof vi.fn>;
    elements: ReturnType<typeof vi.fn>;
  };
  let mockRecentFilesService: {
    getRecentFilesForProject: ReturnType<typeof vi.fn>;
  };
  let mockDialogRef: {
    close: ReturnType<typeof vi.fn>;
    afterClosed: ReturnType<typeof vi.fn>;
  };
  let afterClosedSubject: Subject<unknown>;

  // Mock project and elements
  const mockProject: Project = {
    id: 'project-1',
    title: 'Test Project',
    slug: 'test-project',
    username: 'testuser',
  } as Project;

  const mockElements: Element[] = [
    {
      id: 'folder-1',
      name: 'Chapter 1',
      type: ElementType.Folder,
      level: 0,
      parentId: null,
      expandable: true,
      order: 0,
      version: 1,
      metadata: {},
    },
    {
      id: 'doc-1',
      name: 'Introduction',
      type: ElementType.Item,
      level: 1,
      parentId: 'folder-1',
      expandable: false,
      order: 0,
      version: 1,
      metadata: {},
    },
    {
      id: 'doc-2',
      name: 'The Beginning',
      type: ElementType.Item,
      level: 1,
      parentId: 'folder-1',
      expandable: false,
      order: 1,
      version: 1,
      metadata: {},
    },
    {
      id: 'wb-1',
      name: 'Main Character',
      type: ElementType.Worldbuilding,
      level: 0,
      parentId: null,
      expandable: false,
      order: 2,
      version: 1,
      schemaId: 'character-v1',
      metadata: {},
    },
    {
      id: 'doc-3',
      name: 'Final Chapter',
      type: ElementType.Item,
      level: 0,
      parentId: null,
      expandable: false,
      order: 3,
      version: 1,
      metadata: {},
    },
  ];

  beforeEach(() => {
    // Create a subject that we can control when afterClosed emits
    afterClosedSubject = new Subject<unknown>();

    mockDialogRef = {
      close: vi.fn(),
      afterClosed: vi.fn().mockReturnValue(afterClosedSubject.asObservable()),
    };

    mockDialog = {
      open: vi.fn().mockReturnValue(mockDialogRef),
    };

    mockProjectState = {
      project: vi.fn().mockReturnValue(mockProject),
      elements: vi.fn().mockReturnValue(mockElements),
    };

    mockRecentFilesService = {
      getRecentFilesForProject: vi
        .fn()
        .mockReturnValue([
          { id: 'doc-1', name: 'Introduction', timestamp: Date.now() },
        ]),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        QuickOpenService,
        { provide: MatDialog, useValue: mockDialog },
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: RecentFilesService, useValue: mockRecentFilesService },
      ],
    });

    service = TestBed.inject(QuickOpenService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  describe('dialog management', () => {
    it('should open dialog in files mode by default', async () => {
      await service.open();
      expect(mockDialog.open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          data: { mode: 'files' },
          restoreFocus: true,
        })
      );
      expect(service.isOpen()).toBe(true);
    });

    it('should open dialog in commands mode', async () => {
      await service.open('commands');
      expect(mockDialog.open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ data: { mode: 'commands' } })
      );
    });

    it('should switch the open dialog to the requested mode instead of opening another', async () => {
      const setMode = vi.fn();
      (
        mockDialogRef as unknown as { componentInstance: unknown }
      ).componentInstance = { setMode };
      await service.open();
      expect(service.isOpen()).toBe(true);
      await service.open('commands');
      expect(mockDialog.open).toHaveBeenCalledTimes(1);
      expect(setMode).toHaveBeenCalledWith('commands');
    });

    it('should open in the latest mode requested while the dialog is still loading', async () => {
      const first = service.open('files');
      const second = service.open('commands');
      await Promise.all([first, second]);
      expect(mockDialog.open).toHaveBeenCalledTimes(1);
      expect(mockDialog.open).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ data: { mode: 'commands' } })
      );
    });

    it('should close dialog', async () => {
      await service.open();
      service.close();
      expect(mockDialogRef.close).toHaveBeenCalled();
    });

    it('should set isOpen to false when dialog closes', async () => {
      await service.open();
      expect(service.isOpen()).toBe(true);
      // Simulate the dialog closing
      afterClosedSubject.next(undefined);
      afterClosedSubject.complete();
      expect(service.isOpen()).toBe(false);
    });

    it('should run the chosen command after the dialog closes and record it as recent', async () => {
      const registry = TestBed.inject(CommandRegistryService);
      const run = vi.fn();
      const unregister = registry.register({
        id: 'test.quickOpenRun',
        labelKey: 'close',
        category: 'general',
        run,
      });
      await service.open('commands');
      expect(run).not.toHaveBeenCalled();
      afterClosedSubject.next({ commandId: 'test.quickOpenRun' });
      expect(run).toHaveBeenCalledOnce();
      expect(registry.recentCommandIds()[0]).toBe('test.quickOpenRun');
      unregister();
    });

    it('should reset isOpen when the dialog fails to open', async () => {
      mockDialog.open.mockImplementationOnce(() => {
        throw new Error('boom');
      });
      await expect(service.open()).rejects.toThrow('boom');
      expect(service.isOpen()).toBe(false);
    });
  });

  describe('hasProject', () => {
    it('should be false until the project page enters the project context', () => {
      const registry = TestBed.inject(CommandRegistryService);
      expect(service.hasProject()).toBe(false);
      const leave = registry.enterContext(PROJECT_COMMAND_CONTEXT);
      expect(service.hasProject()).toBe(true);
      leave();
      expect(service.hasProject()).toBe(false);
    });

    it('should be false without a loaded project', () => {
      const registry = TestBed.inject(CommandRegistryService);
      const leave = registry.enterContext(PROJECT_COMMAND_CONTEXT);
      mockProjectState.project.mockReturnValue(undefined);
      expect(service.hasProject()).toBe(false);
      leave();
    });
  });

  describe('search', () => {
    it('should return recent files when query is empty', () => {
      const results = service.search('');
      // Should include recent file first
      expect(results.length).toBeGreaterThan(0);
      expect(results[0].isRecent).toBe(true);
    });

    it('should filter out folders from results', () => {
      const results = service.search('Chapter');
      // Chapter 1 is a folder, should not appear
      expect(results.find(r => r.element.id === 'folder-1')).toBeUndefined();
    });

    it('should find exact matches', () => {
      const results = service.search('Introduction');
      expect(results.length).toBeGreaterThan(0);
      expect(results[0].element.name).toBe('Introduction');
    });

    it('should perform fuzzy matching', () => {
      const results = service.search('intro');
      expect(results.find(r => r.element.name === 'Introduction')).toBeTruthy();
    });

    it('should match partial strings', () => {
      const results = service.search('begin');
      expect(
        results.find(r => r.element.name === 'The Beginning')
      ).toBeTruthy();
    });

    it('should include match positions for highlighting', () => {
      const results = service.search('intro');
      const introResult = results.find(r => r.element.name === 'Introduction');
      expect(introResult).toBeTruthy();
      expect(introResult!.matchPositions.length).toBeGreaterThan(0);
    });

    it('should build element path correctly', () => {
      const results = service.search('Introduction');
      const introResult = results.find(r => r.element.name === 'Introduction');
      expect(introResult).toBeTruthy();
      expect(introResult!.path).toBe('Chapter 1');
    });

    it('should return empty array when no project is loaded', () => {
      mockProjectState.project.mockReturnValue(undefined);
      const results = service.search('test');
      expect(results).toEqual([]);
    });

    it('should return empty array when no elements exist', () => {
      mockProjectState.elements.mockReturnValue([]);
      const results = service.search('test');
      expect(results).toEqual([]);
    });

    it('should prioritize recent files in scoring', () => {
      const results = service.search('tion'); // matches Introduction and potentially others
      const introResult = results.find(r => r.element.name === 'Introduction');
      expect(introResult).toBeTruthy();
      expect(introResult!.isRecent).toBe(true);
      // Recent files should have a higher score
      expect(introResult!.score).toBeGreaterThan(50);
    });

    it('should include worldbuilding elements', () => {
      const results = service.search('Character');
      expect(
        results.find(r => r.element.name === 'Main Character')
      ).toBeTruthy();
    });

    it('should limit results to 50', () => {
      // Create many elements
      const manyElements: Element[] = [];
      for (let i = 0; i < 100; i++) {
        manyElements.push({
          id: `doc-${i}`,
          name: `Document ${i}`,
          type: ElementType.Item,
          level: 0,
          parentId: null,
          expandable: false,
          order: i,
          version: 1,
          metadata: {},
        });
      }
      mockProjectState.elements.mockReturnValue(manyElements);

      const results = service.search('Document');
      expect(results.length).toBeLessThanOrEqual(50);
    });
  });

  describe('fuzzy matching', () => {
    it('should match characters in order', () => {
      const results = service.search('intr');
      expect(results.find(r => r.element.name === 'Introduction')).toBeTruthy();
    });

    it('should not match when characters are out of order', () => {
      const results = service.search('rtni');
      expect(
        results.find(r => r.element.name === 'Introduction')
      ).toBeUndefined();
    });

    it('should boost score for word boundary matches', () => {
      // "Main" starts with M which is a word boundary
      const resultsMain = service.search('main');
      const resultsAin = service.search('ain');

      const mainResult = resultsMain.find(
        r => r.element.name === 'Main Character'
      );
      const ainResult = resultsAin.find(
        r => r.element.name === 'Main Character'
      );

      expect(mainResult).toBeTruthy();
      expect(ainResult).toBeTruthy();
      // Word boundary match should score higher
      expect(mainResult!.score).toBeGreaterThan(ainResult!.score);
    });

    it('should boost score for exact matches', () => {
      const results = service.search('Final Chapter');
      const exactMatch = results.find(r => r.element.name === 'Final Chapter');
      expect(exactMatch).toBeTruthy();
      expect(exactMatch!.score).toBeGreaterThan(100);
    });
  });
});

import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Project } from '@inkweld/index';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { SetupService } from '../core/setup.service';
import { StorageContextService } from '../core/storage-context.service';
import { LocalProjectService } from './local-project.service';
import { LocalProjectElementsService } from './local-project-elements.service';
import { ProjectActivationService } from './project-activation.service';
import { ProjectSyncService } from './project-sync.service';

type MockedObject<T> = {
  [K in keyof T]: T[K] extends (...args: any[]) => any
    ? ReturnType<typeof vi.fn> & T[K]
    : T[K];
};

describe('LocalProjectService', () => {
  let service: LocalProjectService;
  let mockSetupService: MockedObject<SetupService>;
  let mockElementsService: MockedObject<LocalProjectElementsService>;
  let mockStorageContext: MockedObject<StorageContextService>;
  let mockProjectSyncService: MockedObject<ProjectSyncService>;
  let prefixSignal: ReturnType<typeof signal<string>>;

  // The prefixed key that will be used in storage
  const PREFIXED_PROJECTS_KEY = 'local:inkweld-local-projects';

  // Mock localStorage
  const mockLocalStorage = {
    getItem: vi.fn(),
    setItem: vi.fn(),
    removeItem: vi.fn(),
    clear: vi.fn(),
  };

  const mockUserProfile = {
    id: 'test-user-id',
    username: 'testuser',
    name: 'Test User',
    enabled: true,
  };

  const originalLocalStorage = window.localStorage;

  beforeEach(() => {
    // Setup localStorage mock
    Object.defineProperty(window, 'localStorage', {
      value: mockLocalStorage,
      writable: true,
    });

    // Create mocked services
    mockSetupService = {
      getLocalUserProfile: vi.fn().mockReturnValue(mockUserProfile),
    } as any;

    mockElementsService = {} as any;

    // Mock StorageContextService to return predictable prefixed keys.
    // `prefix` is a real writable signal so tests can drive context switches
    // (the service reloads its lists reactively when the prefix changes).
    prefixSignal = signal('local:');
    mockStorageContext = {
      prefix: prefixSignal,
      prefixKey: vi.fn((key: string) => `${prefixSignal()}${key}`),
      prefixDbName: vi.fn((name: string) => `${prefixSignal()}${name}`),
      prefixDocumentId: vi.fn((id: string) => `${prefixSignal()}${id}`),
      getPrefix: vi.fn(() => prefixSignal()),
      getPrefixForConfig: vi.fn((configId: string) =>
        configId === 'local' || configId.startsWith('local-')
          ? `${configId}:`
          : `srv:${configId}:`
      ),
      getActiveConfig: vi.fn(() => ({ id: 'local', type: 'local' })),
    } as any;

    // Mock ProjectSyncService
    mockProjectSyncService = {
      createTombstone: vi.fn().mockResolvedValue(undefined),
    } as any;

    // Reset mocks
    mockLocalStorage.getItem.mockReset();
    mockLocalStorage.setItem.mockReset();
    mockSetupService.getLocalUserProfile.mockReset();

    // Set default localStorage return value
    mockLocalStorage.getItem.mockReturnValue('[]');

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        LocalProjectService,
        { provide: SetupService, useValue: mockSetupService },
        { provide: StorageContextService, useValue: mockStorageContext },
        {
          provide: LocalProjectElementsService,
          useValue: mockElementsService,
        },
        {
          provide: ProjectSyncService,
          useValue: mockProjectSyncService,
        },
      ],
    });

    // Reset mock implementation for each test to return the user profile
    mockSetupService.getLocalUserProfile.mockReturnValue(mockUserProfile);

    service = TestBed.inject(LocalProjectService);
  });

  afterEach(() => {
    vi.clearAllMocks();
    // Restore original localStorage to prevent leaking mock to other tests (isolate: false)
    Object.defineProperty(window, 'localStorage', {
      value: originalLocalStorage,
      writable: true,
    });
  });

  describe('loadProjects', () => {
    it('should only load projects once when called multiple times', () => {
      // Reset the service state
      (service as any).initialized.set(false);
      mockLocalStorage.getItem.mockClear();

      service.loadProjects();
      service.loadProjects();
      service.loadProjects();

      // One read each of the projects and the migrated projects
      expect(mockLocalStorage.getItem).toHaveBeenCalledTimes(2);
      expect(service['initialized']()).toBe(true);
    });
  });

  describe('reloadProjects', () => {
    it('should force reload projects from localStorage', () => {
      const newProjects: Project[] = [
        {
          id: 'new-project-id',
          title: 'New Project',
          slug: 'new-project',
          username: 'testuser',
          description: '',
          createdDate: new Date().toISOString(),
          updatedDate: new Date().toISOString(),
        },
      ];

      mockLocalStorage.getItem.mockReturnValue(JSON.stringify(newProjects));
      mockLocalStorage.getItem.mockClear();

      service.reloadProjects();

      expect(mockLocalStorage.getItem).toHaveBeenCalledWith(
        PREFIXED_PROJECTS_KEY
      );
      expect(service.projects()).toEqual(newProjects);
    });
  });

  describe('createProject', () => {
    beforeEach(() => {
      // Initialize with empty projects for each test
      service.projects.set([]);
    });

    it('should create project with default structure', async () => {
      const projectData = {
        title: 'Test Project',
        description: 'Test Description',
      };

      const result = await service.createProject(projectData);

      expect(result).toMatchObject({
        title: 'Test Project',
        description: 'Test Description',
        username: 'testuser',
        slug: 'test-project',
      });

      expect(result.createdDate).toBeDefined();
      expect(result.updatedDate).toBeDefined();

      // Should save to localStorage
      expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
        PREFIXED_PROJECTS_KEY,
        expect.stringContaining('Test Project')
      );
    });

    it('should generate slug from title', async () => {
      const projectData = {
        title: 'My Amazing Project!!!',
      };

      const result = await service.createProject(projectData);

      expect(result.slug).toBe('my-amazing-project');
    });

    it('should use provided slug', async () => {
      const projectData = {
        title: 'Test Project',
        slug: 'custom-slug',
      };

      const result = await service.createProject(projectData);

      expect(result.slug).toBe('custom-slug');
    });

    it('should prevent duplicate slugs', async () => {
      const existingProject: Project = {
        id: 'existing-project-id',
        title: 'Existing Project',
        slug: 'test-project',
        username: 'testuser',
        description: '',
        createdDate: new Date().toISOString(),
        updatedDate: new Date().toISOString(),
      };

      mockLocalStorage.getItem.mockReturnValue(
        JSON.stringify([existingProject])
      );

      const projectData = {
        title: 'Test Project',
        slug: 'test-project',
      };

      await expect(service.createProject(projectData)).rejects.toMatchObject({
        code: 'SLUG_TAKEN',
        message: 'A project with this slug already exists',
      });
    });

    it('should handle missing user profile', async () => {
      mockSetupService.getLocalUserProfile.mockReturnValue(null);

      const projectData = {
        title: 'Test Project',
      };

      await expect(service.createProject(projectData)).rejects.toThrow(
        'No local user profile found'
      );
    });

    it('should handle localStorage errors', async () => {
      mockLocalStorage.setItem.mockImplementation(() => {
        throw new Error('Storage quota exceeded');
      });

      const projectData = {
        title: 'Test Project',
      };

      await expect(service.createProject(projectData)).rejects.toThrow(
        'Storage quota exceeded'
      );
    });
  });

  describe('getProject', () => {
    beforeEach(() => {
      const projects: Project[] = [
        {
          id: 'project-1-id',
          title: 'Project 1',
          slug: 'project-1',
          username: 'testuser',
          description: 'Description 1',
          createdDate: new Date().toISOString(),
          updatedDate: new Date().toISOString(),
        },
        {
          id: 'project-2-id',
          title: 'Project 2',
          slug: 'project-2',
          username: 'otheruser',
          description: 'Description 2',
          createdDate: new Date().toISOString(),
          updatedDate: new Date().toISOString(),
        },
      ];
      service.projects.set(projects);
    });

    it('should return project by username and slug', () => {
      const result = service.getProject('testuser', 'project-1');

      expect(result).toMatchObject({
        title: 'Project 1',
        slug: 'project-1',
        username: 'testuser',
      });
    });

    it('should return null for non-existent project', () => {
      const result = service.getProject('testuser', 'non-existent');

      expect(result).toBeNull();
    });

    it('should respect username isolation', () => {
      const result = service.getProject('testuser', 'project-2');

      expect(result).toBeNull();
    });
  });

  describe('updateProject', () => {
    beforeEach(() => {
      const projects: Project[] = [
        {
          id: 'test-project-id',
          title: 'Original Title',
          slug: 'test-project',
          username: 'testuser',
          description: 'Original Description',
          createdDate: '2023-01-01T00:00:00.000Z',
          updatedDate: '2023-01-01T00:00:00.000Z',
        },
      ];
      service.projects.set(projects);
      mockLocalStorage.getItem.mockReturnValue(JSON.stringify(projects));
    });

    it('should update existing project', () => {
      const updates = {
        title: 'Updated Title',
        description: 'Updated Description',
      };

      const result = service.updateProject('testuser', 'test-project', updates);

      expect(result).toMatchObject({
        title: 'Updated Title',
        description: 'Updated Description',
        slug: 'test-project',
        username: 'testuser',
        createdDate: '2023-01-01T00:00:00.000Z',
      });

      expect(result.updatedDate).not.toBe('2023-01-01T00:00:00.000Z');
      expect(mockLocalStorage.setItem).toHaveBeenCalled();
    });

    it('should throw error for non-existent project', () => {
      expect(() =>
        service.updateProject('testuser', 'non-existent', { title: 'New' })
      ).toThrow('Project not found');
    });

    it('dates a change after the one before, which may come from a faster clock', () => {
      const [project] = service.projects();
      mockLocalStorage.getItem.mockReturnValue(
        JSON.stringify([
          { ...project, updatedDate: '2999-01-01T00:00:00.000Z' },
        ])
      );

      const updated = service.updateProject('testuser', project.slug, {
        title: 'New',
      });

      expect(updated.updatedDate).toBe('2999-01-01T00:00:00.001Z');
    });

    it('reloads the project list when the storage-context prefix changes', () => {
      const serverProjects: Project[] = [
        {
          id: 'server-project-id',
          title: 'Server Project',
          slug: 'server-project',
          username: 'serveruser',
          description: '',
          createdDate: '2023-01-01T00:00:00.000Z',
          updatedDate: '2023-01-01T00:00:00.000Z',
        },
      ];
      mockLocalStorage.getItem.mockImplementation((key: string) =>
        key.startsWith('srv:abc:') ? JSON.stringify(serverProjects) : '[]'
      );

      // Switch context: setup completing / server switch changes the prefix.
      prefixSignal.set('srv:abc:');
      TestBed.flushEffects();

      expect(service.getProject('serveruser', 'server-project')).toEqual(
        serverProjects[0]
      );
    });
  });

  describe('deleteProject', () => {
    beforeEach(() => {
      const projects: Project[] = [
        {
          id: 'project-1-id',
          title: 'Project 1',
          slug: 'project-1',
          username: 'testuser',
          description: '',
          createdDate: new Date().toISOString(),
          updatedDate: new Date().toISOString(),
        },
        {
          id: 'project-2-id',
          title: 'Project 2',
          slug: 'project-2',
          username: 'testuser',
          description: '',
          createdDate: new Date().toISOString(),
          updatedDate: new Date().toISOString(),
        },
      ];
      service.projects.set(projects);
      // Keep localStorage consistent with the signal so the self-heal
      // re-read (triggered when a lookup misses) sees the same list.
      mockLocalStorage.getItem.mockReturnValue(JSON.stringify(projects));
    });

    it('should delete project', () => {
      service.deleteProject('testuser', 'project-1');

      const remaining = service.projects();
      expect(remaining).toHaveLength(1);
      expect(remaining[0].slug).toBe('project-2');
      expect(mockLocalStorage.setItem).toHaveBeenCalled();
    });

    it('should handle non-existent project gracefully', () => {
      const originalCount = service.projects().length;

      service.deleteProject('testuser', 'non-existent');

      expect(service.projects()).toHaveLength(originalCount);
    });

    it('should create a tombstone when deleting a project', () => {
      service.deleteProject('testuser', 'project-1');

      expect(mockProjectSyncService.createTombstone).toHaveBeenCalledWith(
        'testuser/project-1',
        expect.any(String)
      );
    });

    it('dates the deletion after the last change, which may come from a faster clock', () => {
      service.projects.update(([first, ...rest]) => [
        { ...first, updatedDate: '2999-01-01T00:00:00.000Z' },
        ...rest,
      ]);

      service.deleteProject('testuser', 'project-1');

      expect(mockProjectSyncService.createTombstone).toHaveBeenCalledWith(
        'testuser/project-1',
        '2999-01-01T00:00:00.001Z'
      );
    });

    it('should not create a tombstone when createTombstone option is false', () => {
      service.deleteProject('testuser', 'project-1', {
        createTombstone: false,
      });

      expect(mockProjectSyncService.createTombstone).not.toHaveBeenCalled();
    });

    it('tells which one was deleted here, once that is noted', async () => {
      const deleted: string[] = [];
      service.deleted$.subscribe(key => deleted.push(key));
      let note: () => void = () => undefined;
      const noted = new Promise<void>(resolve => (note = resolve));
      mockProjectSyncService.createTombstone.mockReturnValue(noted);

      service.deleteProject('testuser', 'project-2', {
        createTombstone: false,
      });
      service.deleteProject('testuser', 'project-1');
      await Promise.resolve();
      expect(deleted).toEqual([]);

      note();
      await noted;
      expect(deleted).toEqual(['testuser/project-1']);
    });
  });

  describe('while another tab changes the same list', () => {
    const project = (slug: string): Project => ({
      id: slug,
      title: slug,
      slug,
      username: 'testuser',
      createdDate: '2023-01-01T00:00:00.000Z',
      updatedDate: '2023-01-01T00:00:00.000Z',
    });
    let stored: string;

    const store = (...slugs: string[]) => {
      stored = JSON.stringify(slugs.map(project));
    };
    const slugs = (list: Project[]) => list.map(({ slug }) => slug);
    const storedSlugs = () => slugs(JSON.parse(stored) as Project[]);

    beforeEach(() => {
      mockLocalStorage.getItem.mockImplementation((key: string) =>
        key === PREFIXED_PROJECTS_KEY ? stored : null
      );
      mockLocalStorage.setItem.mockImplementation(
        (_key: string, value: string) => {
          stored = value;
        }
      );
      store('first');
      service.reloadProjects();
      // The other tab makes a book, of which nothing tells this one yet.
      store('first', 'made-elsewhere');
    });

    it.each([
      [
        'a new book',
        () => void service.createProject({ title: 'Third', slug: 'third' }),
        ['first', 'made-elsewhere', 'third'],
      ],
      [
        'a new title',
        () => service.updateProject('testuser', 'first', { title: 'Renamed' }),
        ['first', 'made-elsewhere'],
      ],
      [
        'a deletion',
        () => service.deleteProject('testuser', 'first'),
        ['made-elsewhere'],
      ],
      [
        'an import',
        () => service.importProjects([project('imported')]),
        ['first', 'made-elsewhere', 'imported'],
      ],
    ])('keeps its book with %s', (_change, change: () => void, expected) => {
      change();

      expect(storedSlugs()).toEqual(expected);
      expect(slugs(service.projects())).toEqual(expected);
    });

    it('dates a deletion after a change made in the other tab', () => {
      store('novel');
      service.projects.set([project('novel')]);
      stored = JSON.stringify([
        { ...project('novel'), updatedDate: '2999-01-01T00:00:00.000Z' },
      ]);

      service.deleteProject('testuser', 'novel');

      expect(mockProjectSyncService.createTombstone).toHaveBeenCalledWith(
        'testuser/novel',
        '2999-01-01T00:00:00.001Z'
      );
    });

    it('does not bring back a book that was deleted there', () => {
      store('made-elsewhere');

      expect(() =>
        service.updateProject('testuser', 'first', { title: 'Renamed' })
      ).toThrow('Project not found');
      expect(storedSlugs()).toEqual(['made-elsewhere']);
    });

    it('shows its book as soon as the browser tells', () => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'other' }));
      expect(slugs(service.projects())).toEqual(['first']);

      window.dispatchEvent(
        new StorageEvent('storage', { key: PREFIXED_PROJECTS_KEY })
      );
      expect(slugs(service.projects())).toEqual(['first', 'made-elsewhere']);
    });

    it('goes on with its own list when the stored one cannot be read', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      stored = '[{';

      service.deleteProject('testuser', 'unknown');

      expect(storedSlugs()).toEqual(['first']);
    });

    it('keeps its list as it is when nothing can be saved', async () => {
      mockLocalStorage.setItem.mockImplementation(() => {
        throw new Error('Storage quota exceeded');
      });

      await expect(service.createProject({ title: 'Third' })).rejects.toThrow(
        'Storage quota exceeded'
      );

      expect(slugs(service.projects())).toEqual(['first']);
    });
  });

  describe('a copy that gets another address', () => {
    const DATE = '2026-01-01T00:00:00.000Z';
    let first: Project;
    let second: Project;

    beforeEach(() => {
      const make = (slug: string): Project => ({
        id: `${slug}-id`,
        title: slug,
        slug,
        username: 'testuser',
        createdDate: DATE,
        updatedDate: DATE,
      });
      first = make('first');
      second = make('second');
      let stored = JSON.stringify([first, second]);
      mockLocalStorage.getItem.mockImplementation(key =>
        key === PREFIXED_PROJECTS_KEY ? stored : null
      );
      mockLocalStorage.setItem.mockImplementation((_, value) => {
        stored = value;
      });
      service.reloadProjects();
    });

    it('is listed there, with its old date', () => {
      service.followCopy('first-id', 'testuser/first', 'testuser/first-2');

      expect(service.projects()).toEqual([
        { ...first, slug: 'first-2' },
        second,
      ]);
    });

    it('is found also when another window has listed it', () => {
      const third = { ...first, id: 'third-id', slug: 'third' };
      mockLocalStorage.setItem(PREFIXED_PROJECTS_KEY, JSON.stringify([third]));

      service.followCopy('third-id', 'testuser/third', 'testuser/third-2');

      expect(service.projects()).toEqual([{ ...third, slug: 'third-2' }]);
    });

    it('is not listed any more when it is set aside', () => {
      service.followCopy('first-id', 'testuser/first', 'testuser/~first-id');

      expect(service.projects()).toEqual([second]);
    });

    it('leaves another project alone that has its address by now', () => {
      service.followCopy('old-id', 'testuser/first', 'testuser/~old-id');
      service.followCopy('second-id', 'testuser/first', 'testuser/first-2');

      expect(service.projects()).toEqual([first, second]);
    });

    it('keeps its old address until all of it has left', async () => {
      vi.spyOn(
        TestBed.inject(ProjectActivationService),
        'isBeingLeft'
      ).mockImplementation(key => key === 'testuser/third');

      await expect(service.createProject({ title: 'Third' })).rejects.toThrow(
        'already exists'
      );
      await expect(
        service.createProject({ title: 'Fourth' })
      ).resolves.toMatchObject({ slug: 'fourth' });
    });
  });

  describe('deleteProjectInConfig', () => {
    const mockProjects: Project[] = [
      {
        id: 'project-1-id',
        title: 'Project 1',
        slug: 'project-1',
        username: 'testuser',
        description: '',
        createdDate: new Date().toISOString(),
        updatedDate: new Date().toISOString(),
      },
      {
        id: 'project-2-id',
        title: 'Project 2',
        slug: 'project-2',
        username: 'testuser',
        description: '',
        createdDate: new Date().toISOString(),
        updatedDate: new Date().toISOString(),
      },
    ];

    it('should delete project from local-mode storage', () => {
      mockLocalStorage.getItem.mockReturnValue(JSON.stringify(mockProjects));

      service.deleteProjectInConfig('local', 'testuser', 'project-1');

      expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
        'local:inkweld-local-projects',
        expect.any(String)
      );
      const savedData = JSON.parse(
        mockLocalStorage.setItem.mock.calls[0][1] as string
      ) as Project[];
      expect(savedData).toHaveLength(1);
      expect(savedData[0].slug).toBe('project-2');
    });

    it('should handle non-existent project gracefully', () => {
      mockLocalStorage.getItem.mockReturnValue(JSON.stringify(mockProjects));

      service.deleteProjectInConfig('local', 'testuser', 'non-existent');

      expect(mockLocalStorage.setItem).toHaveBeenCalled();
      const savedData = JSON.parse(
        mockLocalStorage.setItem.mock.calls[0][1] as string
      ) as Project[];
      expect(savedData).toHaveLength(2); // No projects deleted
    });

    it('deletes from the named profile even when another one is active', () => {
      mockStorageContext.getActiveConfig.mockReturnValue({
        id: 'srv1',
        type: 'server',
      } as any);
      service.projects.set([]);
      mockLocalStorage.getItem.mockImplementation((key: string) =>
        key === 'local-abc:inkweld-local-projects'
          ? JSON.stringify(mockProjects)
          : null
      );

      service.deleteProjectInConfig('local-abc', 'testuser', 'project-1');

      expect(mockLocalStorage.setItem).toHaveBeenCalledTimes(1);
      expect(mockLocalStorage.setItem.mock.calls[0][0]).toBe(
        'local-abc:inkweld-local-projects'
      );
      // The active (server) profile's list is left alone
      expect(service.projects()).toEqual([]);
    });

    it('should handle empty storage gracefully', () => {
      mockLocalStorage.getItem.mockReturnValue(null);

      service.deleteProjectInConfig('local', 'testuser', 'project-1');

      // Should not throw, and should not call setItem since there's nothing to update
      expect(mockLocalStorage.setItem).not.toHaveBeenCalled();
    });
  });

  describe('getProjectsByUsername', () => {
    beforeEach(() => {
      const projects: Project[] = [
        {
          id: 'user1-project-1-id',
          title: 'User1 Project 1',
          slug: 'user1-project-1',
          username: 'user1',
          description: '',
          createdDate: new Date().toISOString(),
          updatedDate: new Date().toISOString(),
        },
        {
          id: 'user1-project-2-id',
          title: 'User1 Project 2',
          slug: 'user1-project-2',
          username: 'user1',
          description: '',
          createdDate: new Date().toISOString(),
          updatedDate: new Date().toISOString(),
        },
        {
          id: 'user2-project-1-id',
          title: 'User2 Project 1',
          slug: 'user2-project-1',
          username: 'user2',
          description: '',
          createdDate: new Date().toISOString(),
          updatedDate: new Date().toISOString(),
        },
      ];
      service.projects.set(projects);
    });

    it('should return projects for specific user', () => {
      const result = service.getProjectsByUsername('user1');

      expect(result).toHaveLength(2);
      expect(result.every(p => p.username === 'user1')).toBe(true);
    });

    it('should return empty array for user with no projects', () => {
      const result = service.getProjectsByUsername('nonexistent');

      expect(result).toEqual([]);
    });
  });

  describe('importProjects', () => {
    beforeEach(() => {
      service.projects.set([]);
      mockLocalStorage.getItem.mockReturnValue('[]');
    });

    it('should import projects for current user', () => {
      const importedProjects: Project[] = [
        {
          id: 'imported-project-id',
          title: 'Imported Project',
          slug: 'imported-project',
          username: 'originaluser',
          description: 'Imported',
          createdDate: '2023-01-01T00:00:00.000Z',
          updatedDate: '2023-01-01T00:00:00.000Z',
        },
      ];

      service.importProjects(importedProjects);

      const projects = service.projects();
      expect(projects).toHaveLength(1);
      expect(projects[0]).toMatchObject({
        title: 'Imported Project',
        slug: 'imported-project',
        username: 'testuser', // Should be updated to current user
        // The date of the change itself: Cloud Sync compares it with others
        updatedDate: '2023-01-01T00:00:00.000Z',
      });
    });

    it('should handle duplicate imports by updating', () => {
      const existingProject: Project = {
        id: 'existing-project-id',
        title: 'Existing Project',
        slug: 'test-project',
        username: 'testuser',
        description: 'Original',
        createdDate: new Date().toISOString(),
        updatedDate: new Date().toISOString(),
      };

      service.projects.set([existingProject]);

      const importedProjects: Project[] = [
        {
          id: 'updated-project-id',
          title: 'Updated Project',
          slug: 'test-project',
          username: 'originaluser',
          description: 'Updated',
          createdDate: '2023-01-01T00:00:00.000Z',
          updatedDate: '2023-01-01T00:00:00.000Z',
        },
      ];

      service.importProjects(importedProjects);

      const projects = service.projects();
      expect(projects).toHaveLength(1);
      expect(projects[0]).toMatchObject({
        title: 'Updated Project',
        description: 'Updated',
        username: 'testuser',
      });
    });
  });

  describe('localStorage persistence', () => {
    it('should load projects from localStorage on initialization', () => {
      const storedProjects: Project[] = [
        {
          id: 'stored-project-id',
          title: 'Stored Project',
          slug: 'stored-project',
          username: 'testuser',
          description: '',
          createdDate: new Date().toISOString(),
          updatedDate: new Date().toISOString(),
        },
      ];

      // Set up a new TestBed with the stored data
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          LocalProjectService,
          { provide: SetupService, useValue: mockSetupService },
          {
            provide: LocalProjectElementsService,
            useValue: mockElementsService,
          },
        ],
      });

      // Configure mock to return stored data
      mockLocalStorage.getItem.mockReturnValue(JSON.stringify(storedProjects));

      const newService = TestBed.inject(LocalProjectService);

      expect(newService.projects()).toEqual(storedProjects);
    });

    it('should handle corrupted localStorage data', () => {
      // Set up a new TestBed for this test
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          LocalProjectService,
          { provide: SetupService, useValue: mockSetupService },
          {
            provide: LocalProjectElementsService,
            useValue: mockElementsService,
          },
        ],
      });

      mockLocalStorage.getItem.mockReturnValue('invalid-json');
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      const newService = TestBed.inject(LocalProjectService);

      expect(newService.projects()).toEqual([]);
      expect(consoleSpy).toHaveBeenCalledWith(
        'Failed to load local projects:',
        expect.any(Error)
      );

      consoleSpy.mockRestore();
    });
  });

  describe('migration tracking', () => {
    const PREFIXED_MIGRATED_KEY = 'local:inkweld-migrated-projects';

    beforeEach(() => {
      // Reset migrated projects storage
      mockLocalStorage.getItem.mockImplementation((key: string) => {
        if (key === PREFIXED_PROJECTS_KEY) {
          return '[]';
        }
        if (key === PREFIXED_MIGRATED_KEY) {
          return '[]';
        }
        return null;
      });
    });

    it('should mark a project as migrated', () => {
      service.markProjectAsMigrated(
        'local',
        'old-slug',
        'new-slug',
        'http://localhost:8333',
        'testuser'
      );

      expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
        PREFIXED_MIGRATED_KEY,
        expect.any(String)
      );

      const calls = mockLocalStorage.setItem.mock.calls as Array<
        [string, string]
      >;
      const savedData = JSON.parse(
        calls.find(call => call[0] === PREFIXED_MIGRATED_KEY)?.[1] || '[]'
      );

      expect(savedData).toHaveLength(1);
      expect(savedData[0].originalSlug).toBe('old-slug');
      expect(savedData[0].migratedSlug).toBe('new-slug');
      expect(savedData[0].serverUrl).toBe('http://localhost:8333');
      expect(savedData[0].migratedUsername).toBe('testuser');
      expect(service.isProjectMigrated('old-slug')).toBe(true);
    });

    it('records the move in the source profile while a server profile is active', () => {
      mockStorageContext.getActiveConfig.mockReturnValue({
        id: 'srv1',
        type: 'server',
      } as any);

      service.markProjectAsMigrated(
        'local-abc',
        'novel',
        'novel',
        'http://localhost:8333',
        'bobby'
      );

      const calls = mockLocalStorage.setItem.mock.calls as [string, string][];
      expect(calls.map(c => c[0])).toEqual([
        'local-abc:inkweld-migrated-projects',
      ]);
      // Not mixed into the active profile's list
      expect(service.isProjectMigrated('novel')).toBe(false);
    });

    it('reads the projects of the profile it is asked about', () => {
      const project: Project = {
        id: '3',
        title: 'Second Browser Novel',
        slug: 'second',
        username: 'bobby',
        createdDate: '2024-01-01',
        updatedDate: '2024-01-01',
      };
      mockLocalStorage.getItem.mockImplementation((key: string) =>
        key === 'local-abc:inkweld-local-projects'
          ? JSON.stringify([project])
          : '[]'
      );

      expect(service.getProjectsInConfig('local-abc')).toEqual([project]);
      expect(service.getProjectsInConfig('local')).toEqual([]);
    });

    it('treats an unreadable list as empty', () => {
      mockLocalStorage.getItem.mockReturnValue('{"not":"a list"}');

      expect(service.getProjectsInConfig('local')).toEqual([]);
      expect(service.getMigratedProjectsInConfig('local')).toEqual([]);
    });

    it('should get migration info for a migrated project', () => {
      mockLocalStorage.getItem.mockImplementation((key: string) => {
        if (key === PREFIXED_MIGRATED_KEY) {
          return JSON.stringify([
            {
              originalSlug: 'test-project',
              migratedSlug: 'new-project',
              serverUrl: 'http://localhost:8333',
              migratedAt: '2024-01-15T10:00:00.000Z',
              migratedUsername: 'newuser',
            },
          ]);
        }
        return '[]';
      });

      // Create new service to load from storage
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          LocalProjectService,
          { provide: SetupService, useValue: mockSetupService },
          { provide: StorageContextService, useValue: mockStorageContext },
          {
            provide: LocalProjectElementsService,
            useValue: mockElementsService,
          },
        ],
      });

      const newService = TestBed.inject(LocalProjectService);

      const info = newService.getMigrationInfo('test-project');
      expect(info).toBeDefined();
      expect(info?.originalSlug).toBe('test-project');
      expect(info?.migratedSlug).toBe('new-project');
      expect(info?.migratedUsername).toBe('newuser');
    });

    it('should return null for non-migrated project migration info', () => {
      const info = service.getMigrationInfo('non-existent');
      expect(info).toBeNull();
    });

    describe('createProjectInConfig', () => {
      const mockProject: Project = {
        id: 'local-123',
        title: 'Test Project',
        slug: 'test-project',
        username: 'olduser',
        createdDate: '2024-01-01',
        updatedDate: '2024-01-01',
      };

      it('should create project in target config storage', () => {
        const targetConfigId = 'server-config-123';
        const targetKey = `srv:${targetConfigId}:inkweld-local-projects`;

        // Empty target storage
        mockLocalStorage.getItem.mockImplementation((key: string) => {
          if (key === targetKey) {
            return '[]';
          }
          return null;
        });

        service.createProjectInConfig(
          mockProject,
          targetConfigId,
          'newuser',
          'new-slug'
        );

        expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
          targetKey,
          expect.any(String)
        );

        const calls = mockLocalStorage.setItem.mock.calls as Array<
          [string, string]
        >;
        const savedData = JSON.parse(
          calls.find(call => call[0] === targetKey)?.[1] || '[]'
        );

        expect(savedData).toHaveLength(1);
        expect(savedData[0].slug).toBe('new-slug');
        expect(savedData[0].username).toBe('newuser');
        expect(savedData[0].title).toBe('Test Project');
      });

      it('should update existing project if it already exists in target', () => {
        const targetConfigId = 'server-config-123';
        const targetKey = `srv:${targetConfigId}:inkweld-local-projects`;

        // Target storage with existing project
        const existingProject = {
          ...mockProject,
          slug: 'existing-slug',
          username: 'newuser',
          title: 'Old Title',
        };
        mockLocalStorage.getItem.mockImplementation((key: string) => {
          if (key === targetKey) {
            return JSON.stringify([existingProject]);
          }
          return null;
        });

        const updatedProject = {
          ...mockProject,
          title: 'Updated Title',
        };

        service.createProjectInConfig(
          updatedProject,
          targetConfigId,
          'newuser',
          'existing-slug'
        );

        const calls = mockLocalStorage.setItem.mock.calls as Array<
          [string, string]
        >;
        const savedData = JSON.parse(
          calls.find(call => call[0] === targetKey)?.[1] || '[]'
        );

        expect(savedData).toHaveLength(1);
        expect(savedData[0].title).toBe('Updated Title');
      });

      it('should use local prefix when configId is local', () => {
        const targetKey = 'local:inkweld-local-projects';

        mockLocalStorage.getItem.mockImplementation((key: string) => {
          if (key === targetKey) {
            return '[]';
          }
          return null;
        });

        service.createProjectInConfig(mockProject, 'local', 'newuser');

        // Without a new slug the project keeps its own
        expect(mockLocalStorage.setItem).toHaveBeenCalledWith(
          targetKey,
          expect.stringContaining('"slug":"test-project"')
        );
      });
    });
  });
});

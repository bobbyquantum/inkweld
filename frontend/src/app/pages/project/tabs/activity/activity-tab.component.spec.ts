import {
  computed,
  provideZonelessChangeDetection,
  type Signal,
  signal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ElementType } from '@inkweld/index';
import type {
  ProjectActivityEvent,
  ProjectActivityResponse,
} from '@models/activity-event';
import { LoggerService } from '@services/core/logger.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { ActivityFeedService } from '@services/stats/activity-feed.service';
import { WritingStatsService } from '@services/stats/writing-stats.service';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockDeep } from 'vitest-mock-extended';

import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { ActivityTabComponent } from './activity-tab.component';

const makeEvent = (
  id: string,
  overrides: Partial<ProjectActivityEvent> = {}
): ProjectActivityEvent => ({
  id,
  projectId: 'p-1',
  userId: 'u-1',
  username: 'alice',
  eventType: 'document_edit',
  entityId: 'e-1',
  entityName: 'Chapter 1',
  metadata: null,
  createdAt: 1_700_000_000_000,
  ...overrides,
});

describe('ActivityTabComponent', () => {
  let fixture: ComponentFixture<ActivityTabComponent>;
  let component: ActivityTabComponent;
  let activityFeed: ReturnType<typeof mockDeep<ActivityFeedService>>;
  let statsService: ReturnType<typeof mockDeep<WritingStatsService>>;
  let projectState: {
    project: ReturnType<typeof signal<object | null>>;
    projectKey: Signal<string | null>;
    elements: ReturnType<typeof signal<object[]>>;
    openDocument: ReturnType<typeof vi.fn>;
    showActivity: ReturnType<typeof signal<boolean>>;
  };
  let logger: ReturnType<typeof mockDeep<LoggerService>>;
  let isLocalMode: ReturnType<typeof signal<boolean>>;

  const project = { id: 'p-1', username: 'alice', slug: 'my-book' };

  const setup = async (
    initial?: ProjectActivityResponse | Error,
    proj: { username?: string; slug?: string } | null = project,
    localMode = false,
    showActivity = true
  ) => {
    activityFeed = mockDeep<ActivityFeedService>();
    statsService = mockDeep<WritingStatsService>();
    statsService.getProjectStats.mockReturnValue(
      of({
        projectId: 'p-1',
        windowDays: 30,
        totalWords: 0,
        daily: [],
        contributors: [],
      })
    );
    logger = mockDeep<LoggerService>();
    const open = signal(proj);
    projectState = {
      project: open,
      projectKey: computed(() => {
        const key = open();
        return key && `${key.username}/${key.slug}`;
      }),
      elements: signal<object[]>([]),
      openDocument: vi.fn(),
      showActivity: signal(showActivity),
    };
    isLocalMode = signal(localMode);

    if (initial instanceof Error) {
      activityFeed.getProjectActivity.mockReturnValue(
        throwError(() => initial)
      );
    } else if (initial !== undefined) {
      activityFeed.getProjectActivity.mockReturnValue(of(initial));
    }

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), ActivityTabComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([{ path: '**', children: [] }]),
        { provide: ActivityFeedService, useValue: activityFeed },
        { provide: WritingStatsService, useValue: statsService },
        { provide: ProjectStateService, useValue: projectState },
        { provide: LoggerService, useValue: logger },
        { provide: StorageContextService, useValue: { isLocalMode } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ActivityTabComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  afterEach(() => {
    fixture?.destroy();
    vi.restoreAllMocks();
  });

  it('creates and loads the initial page on init', async () => {
    await setup({
      events: [makeEvent('a'), makeEvent('b')],
      nextBefore: 1_699_000_000_000,
    });

    expect(component).toBeTruthy();
    expect(activityFeed.getProjectActivity).toHaveBeenCalledWith(
      'alice',
      'my-book',
      { limit: 50 }
    );
    expect((component as any).events()).toHaveLength(2);
    expect((component as any).hasMore()).toBe(true);
    expect((component as any).loading()).toBe(false);

    const items = fixture.nativeElement.querySelectorAll('.event-item');
    expect(items).toHaveLength(2);
  });

  it('does nothing when no project is loaded', async () => {
    await setup(undefined, null);
    expect(activityFeed.getProjectActivity).not.toHaveBeenCalled();
  });

  it('never asks the server for a Browser or Cloud Sync profile', async () => {
    await setup({ events: [makeEvent('a')], nextBefore: 1 }, project, true);
    expect(activityFeed.getProjectActivity).not.toHaveBeenCalled();
    expect(statsService.getProjectStats).not.toHaveBeenCalled();
  });

  it("doesn't ask for a feed a public link doesn't share", async () => {
    await setup(
      { events: [makeEvent('a')], nextBefore: 1 },
      project,
      false,
      false
    );
    expect(activityFeed.getProjectActivity).not.toHaveBeenCalled();
  });

  it('shows the empty state when there are no events', async () => {
    await setup({ events: [], nextBefore: null });

    expect((component as any).isEmpty()).toBe(true);
    expect(fixture.nativeElement.querySelector('.empty-state')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.event-list')).toBeFalsy();
  });

  it('surfaces an error and logs when the request fails', async () => {
    const err = new Error('boom');
    await setup(err);

    expect((component as any).error()).toBe(
      'Check your connection and try again.'
    );
    expect(logger.error).toHaveBeenCalledWith(
      'ActivityTab',
      'Failed to load activity feed',
      err
    );
    expect(fixture.nativeElement.querySelector('.error-state')).toBeTruthy();
  });

  it('hides the load-more button when there is no next cursor', async () => {
    await setup({ events: [makeEvent('a')], nextBefore: null });
    expect((component as any).hasMore()).toBe(false);
    expect(fixture.nativeElement.querySelector('.load-more')).toBeFalsy();
  });

  it('appends additional events when loadMore() is invoked', async () => {
    await setup({
      events: [makeEvent('a')],
      nextBefore: 1_699_000_000_000,
    });

    activityFeed.getProjectActivity.mockReturnValue(
      of({ events: [makeEvent('b'), makeEvent('c')], nextBefore: null })
    );

    await (component as any).loadMore();
    fixture.detectChanges();

    expect(activityFeed.getProjectActivity).toHaveBeenLastCalledWith(
      'alice',
      'my-book',
      { limit: 50, before: 1_699_000_000_000 }
    );
    expect((component as any).events()).toHaveLength(3);
    expect((component as any).hasMore()).toBe(false);
    expect((component as any).loadingMore()).toBe(false);
  });

  it('goes on after the last event shown, also when others are of its moment', async () => {
    await setup({
      events: [makeEvent('a')],
      nextBefore: 1_699_000_000_000,
      nextBeforeId: 'a',
    });
    activityFeed.getProjectActivity.mockReturnValue(
      of({
        events: [makeEvent('b')],
        nextBefore: 1_699_000_000_000,
        nextBeforeId: 'b',
      })
    );

    await (component as any).loadMore();
    await (component as any).loadMore();

    const pages = activityFeed.getProjectActivity.mock.calls.slice(1);
    expect(pages.map(([, , page]) => page)).toEqual([
      { limit: 50, before: 1_699_000_000_000, beforeId: 'a' },
      { limit: 50, before: 1_699_000_000_000, beforeId: 'b' },
    ]);
  });

  it('drops a page that comes after the list was loaded anew', async () => {
    await setup({ events: [makeEvent('a')], nextBefore: 2 });
    const older = new Subject<ProjectActivityResponse>();
    activityFeed.getProjectActivity.mockReturnValueOnce(older);
    const paging = (component as any).loadMore();
    expect((component as any).loadingMore()).toBe(true);

    activityFeed.getProjectActivity.mockReturnValueOnce(
      of({ events: [makeEvent('new'), makeEvent('a')], nextBefore: 3 })
    );
    await (component as any).loadInitial();
    expect((component as any).loadingMore()).toBe(false);
    const newer = new Subject<ProjectActivityResponse>();
    activityFeed.getProjectActivity.mockReturnValueOnce(newer);
    const pagingAnew = (component as any).loadMore();

    older.next({ events: [makeEvent('b')], nextBefore: null });
    older.complete();
    await paging;
    const ids = () => (component as any).events().map((e: any) => e.id);
    expect(ids()).toEqual(['new', 'a']);
    expect((component as any).hasMore()).toBe(true);
    expect((component as any).loadingMore()).toBe(true);

    newer.next({ events: [makeEvent('c')], nextBefore: null });
    newer.complete();
    await pagingAnew;
    expect(ids()).toEqual(['new', 'a', 'c']);
    expect((component as any).loadingMore()).toBe(false);
  });

  it.each<[string, (request: Subject<ProjectActivityResponse>) => void]>([
    [
      'answers',
      request => {
        request.next({ events: [makeEvent('late')], nextBefore: 2 });
        request.complete();
      },
    ],
    ['fails', request => request.error(new Error('late'))],
  ])(
    'waits for the last request when an earlier one %s',
    async (_what, end) => {
      await setup({ events: [makeEvent('a')], nextBefore: 2 });
      const earlier = new Subject<ProjectActivityResponse>();
      const last = new Subject<ProjectActivityResponse>();
      activityFeed.getProjectActivity
        .mockReturnValueOnce(earlier)
        .mockReturnValueOnce(last);
      const tab = component as any;
      const loads = [tab.loadInitial(), tab.loadInitial()];

      end(earlier);
      await loads[0];
      expect(tab.loading()).toBe(true);
      expect(tab.error()).toBeNull();
      expect(tab.events()).toEqual([]);
      expect(tab.hasMore()).toBe(false);

      last.next({ events: [makeEvent('new')], nextBefore: null });
      last.complete();
      await loads[1];
      expect(tab.loading()).toBe(false);
      expect(tab.events().map((event: any) => event.id)).toEqual(['new']);
    }
  );

  it("keeps its place when the project's details change", async () => {
    await setup({ events: [makeEvent('a')], nextBefore: 2 });
    activityFeed.getProjectActivity.mockReturnValue(
      of({ events: [makeEvent('b')], nextBefore: null })
    );
    await (component as any).loadMore();
    activityFeed.getProjectActivity.mockClear();

    // As at every pin, new title, cover or check of the access rights
    projectState.project.set({ ...project, title: 'Another title' });
    projectState.elements.set([{ id: 'e-1', name: 'Chapter 1' }]);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(activityFeed.getProjectActivity).not.toHaveBeenCalled();
    expect((component as any).events()).toHaveLength(2);
  });

  it('loads the feed of another project', async () => {
    await setup({ events: [makeEvent('a')], nextBefore: null });
    activityFeed.getProjectActivity.mockClear();

    projectState.project.set({ id: 'p-2', username: 'bob', slug: 'other' });
    fixture.detectChanges();
    await fixture.whenStable();

    expect(activityFeed.getProjectActivity.mock.calls).toEqual([
      ['bob', 'other', { limit: 50 }],
    ]);
  });

  it('loads the feed once the owner turns out to share it', async () => {
    await setup(
      { events: [makeEvent('a')], nextBefore: null },
      project,
      false,
      false
    );
    projectState.showActivity.set(true);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(activityFeed.getProjectActivity).toHaveBeenCalledTimes(1);
    expect((component as any).events()).toHaveLength(1);
  });

  it('loads the feed once the project has moved to a server', async () => {
    await setup({ events: [makeEvent('a')], nextBefore: null }, project, true);
    expect(activityFeed.getProjectActivity).not.toHaveBeenCalled();

    isLocalMode.set(false);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(activityFeed.getProjectActivity).toHaveBeenCalledOnce();
  });

  it('loadMore() is a no-op when nextBefore is null', async () => {
    await setup({ events: [makeEvent('a')], nextBefore: null });
    activityFeed.getProjectActivity.mockClear();

    await (component as any).loadMore();

    expect(activityFeed.getProjectActivity).not.toHaveBeenCalled();
  });

  it('logs but does not surface an error when loadMore() fails', async () => {
    await setup({
      events: [makeEvent('a')],
      nextBefore: 1_699_000_000_000,
    });

    const err = new Error('paginate failed');
    activityFeed.getProjectActivity.mockReturnValue(throwError(() => err));

    await (component as any).loadMore();

    expect(logger.error).toHaveBeenCalledWith(
      'ActivityTab',
      'Failed to load more activity',
      err
    );
    expect((component as any).error()).toBeNull();
    expect((component as any).loadingMore()).toBe(false);
  });

  it('renders the stats summary above the feed and refreshes both together', async () => {
    await setup({ events: [makeEvent('a')], nextBefore: null });

    expect(
      fixture.nativeElement.querySelector('app-project-stats-summary')
    ).toBeTruthy();
    expect(statsService.getProjectStats).toHaveBeenCalledWith(
      'alice',
      'my-book',
      30
    );

    activityFeed.getProjectActivity.mockClear();
    statsService.getProjectStats.mockClear();

    fixture.nativeElement
      .querySelector('[data-testid="activity-refresh-button"]')
      .click();
    await fixture.whenStable();

    expect(activityFeed.getProjectActivity).toHaveBeenCalledTimes(1);
    expect(statsService.getProjectStats).toHaveBeenCalledTimes(1);
  });

  it('describeSegments() produces a sensible string for each known event type', async () => {
    await setup({ events: [], nextBefore: null });

    const types = [
      'document_edit',
      'snapshot_created',
      'comment_thread_created',
      'comment_reply_added',
      'file_published',
      'collaborator_invited',
      'collaborator_joined',
      'collaborator_role_changed',
      'collaborator_removed',
      'element_created',
      'element_renamed',
      'element_deleted',
      'elements_reorganized',
      'element_tagged',
      'worldbuilding_updated',
      'relationship_created',
      'relationship_deleted',
    ] as const;

    for (const t of types) {
      const segments = (component as any).describeSegments(
        makeEvent('x', { eventType: t })
      );
      const text = segments.map((s: any) => s.text).join('');
      expect(text).toContain('alice');
      expect(text.length).toBeGreaterThan(5);
    }
  });

  it('describeSegments() falls back when username/entityName are missing', async () => {
    await setup({ events: [], nextBefore: null });

    const segments = (component as any).describeSegments(
      makeEvent('x', { username: null, entityName: null })
    );
    const text = segments.map((s: any) => s.text).join('');
    expect(text).toContain('Someone');
  });

  it('renders a clickable element link for events referencing a live element', async () => {
    const element = {
      id: 'e-1',
      name: 'Chapter 1',
      type: ElementType.Item,
    };

    await setup({
      events: [
        makeEvent('a', {
          eventType: 'element_created',
          entityId: 'e-1',
          entityName: 'Chapter 1',
        }),
      ],
      nextBefore: null,
    });

    projectState.elements.set([element]);
    fixture.detectChanges();

    const link = fixture.nativeElement.querySelector(
      '[data-testid="event-element-link"]'
    );
    expect(link).toBeTruthy();
    expect(link.textContent.trim()).toBe('Chapter 1');
    expect(link.classList.contains('element-ref')).toBe(true);

    link.click();
    expect(projectState.openDocument).toHaveBeenCalledWith(element);
  });

  it.each([
    ['comment_thread_created', null, 'alice started a comment thread on Two'],
    ['comment_reply_added', null, 'alice replied to a comment on Two'],
    [
      'snapshot_created',
      'Before the big cut',
      'alice saved the snapshot "Before the big cut" of Two',
    ],
  ] as const)(
    'names and links the chapter of a %s',
    async (eventType, entityName, sentence) => {
      const chapter = { id: 'e-2', name: 'Two', type: ElementType.Item };
      await setup({
        events: [
          makeEvent('a', {
            eventType,
            entityId: 'an-id-of-its-own',
            entityName,
            metadata: { documentId: 'alice:my-book:e-2' },
          }),
        ],
        nextBefore: null,
      });
      projectState.elements.set([chapter]);
      fixture.detectChanges();

      const text = fixture.nativeElement.querySelector('.event-text');
      expect(text.textContent.replace(/\s+/g, ' ').trim()).toBe(sentence);
      const link = text.querySelector('[data-testid="event-element-link"]');
      expect(link.textContent.trim()).toBe('Two');
      link.click();
      expect(projectState.openDocument).toHaveBeenCalledWith(chapter);
    }
  );

  it('says only that somebody commented when the chapter is gone', async () => {
    await setup({
      events: [
        makeEvent('a', {
          eventType: 'comment_thread_created',
          entityId: 'thread-1',
          entityName: null,
          metadata: { documentId: 'alice:my-book:e-2' },
        }),
      ],
      nextBefore: null,
    });

    const text = fixture.nativeElement.querySelector('.event-text');
    expect(text.textContent.trim()).toBe('alice started a comment thread');
    expect(text.querySelector('a')).toBeNull();
  });

  it('does not render a link for events referencing a missing element', async () => {
    projectState.elements.set([]);
    await setup({
      events: [
        makeEvent('a', {
          eventType: 'element_created',
          entityId: 'e-1',
          entityName: 'Chapter 1',
        }),
      ],
      nextBefore: null,
    });

    const link = fixture.nativeElement.querySelector(
      '[data-testid="event-element-link"]'
    );
    expect(link).toBeFalsy();
    const text = fixture.nativeElement.querySelector('.event-text');
    expect(text.textContent).toContain('Chapter 1');
  });

  it('renders a clickable link for document_edit referencing a live element', async () => {
    await setup({
      events: [makeEvent('a')],
      nextBefore: null,
    });

    projectState.elements.set([
      { id: 'e-1', name: 'Chapter 1', type: ElementType.Item },
    ]);
    fixture.detectChanges();

    const link = fixture.nativeElement.querySelector(
      '[data-testid="event-element-link"]'
    );
    expect(link).toBeTruthy();
  });

  it('openElement() navigates to the referenced element via ElementNavigationService', async () => {
    const element = {
      id: 'e-1',
      name: 'Chapter 1',
      type: ElementType.Folder,
    };

    await setup({ events: [], nextBefore: null });

    projectState.elements.set([element]);
    fixture.detectChanges();

    const navigation = TestBed.inject(ElementNavigationService);
    const openSpy = vi
      .spyOn(navigation, 'openElement')
      .mockImplementation(() => {});
    const mouseEvent = new MouseEvent('click', { cancelable: true });

    (component as any).openElement(
      makeEvent('a', {
        eventType: 'element_created',
        entityId: 'e-1',
        entityName: 'Chapter 1',
      }),
      mouseEvent
    );

    expect(mouseEvent.defaultPrevented).toBe(true);
    expect(openSpy).toHaveBeenCalledWith(element);
  });

  it('elementTypeClass() mirrors the editor class for element type', async () => {
    await setup({ events: [], nextBefore: null });

    projectState.elements.set([
      { id: 'e-1', name: 'W', type: ElementType.Worldbuilding },
    ]);
    fixture.detectChanges();

    expect(
      (component as any).elementTypeClass(makeEvent('a', { entityId: 'e-1' }))
    ).toBe('worldbuilding');
  });
});

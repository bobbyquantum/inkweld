import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { type Element } from '@inkweld/index';
import {
  createDefaultPublishPlan,
  createNovelPublishPlan,
  PublishFormat,
  type PublishPlan,
} from '@models/publish-plan';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { PublishedFilesService } from '@services/publish/published-files.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../../testing/transloco-test-provider';
import { novelWith } from '../../../../../testing/visual-novel-testing';
import { PublishPlansListTabComponent } from './publish-plans-list-tab.component';

describe('PublishPlansListTabComponent', () => {
  let component: PublishPlansListTabComponent;
  let fixture: ComponentFixture<PublishPlansListTabComponent>;
  let testPlan: PublishPlan;

  const mockProjectState = {
    canWrite: signal(true),
    publishPlans: signal<PublishPlan[]>([]),
    elements: signal<Element[]>([]),
    project: signal<unknown>({
      title: 'Test',
      username: 'user',
      slug: 'proj',
      coverImage: null,
    }),
    createPublishPlan: vi.fn(),
    openPublishPlan: vi.fn(),
    deletePublishPlan: vi.fn(),
  };

  const mockPublishedFilesService = {
    loadFiles: vi.fn().mockResolvedValue([]),
  };

  const mockDialogGateway = {
    openConfirmationDialog: vi.fn().mockResolvedValue(false),
  };

  const mockRouter = {
    navigate: vi.fn().mockResolvedValue(true),
  };

  beforeEach(async () => {
    mockProjectState.canWrite.set(true);
    testPlan = createDefaultPublishPlan('Test Project', 'Test Author');
    mockProjectState.publishPlans.set([testPlan]);
    vi.clearAllMocks();

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), PublishPlansListTabComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProjectStateService, useValue: mockProjectState },
        { provide: PublishedFilesService, useValue: mockPublishedFilesService },
        { provide: DialogGatewayService, useValue: mockDialogGateway },
        { provide: MatSnackBar, useValue: { open: vi.fn() } },
        { provide: Router, useValue: mockRouter },
        {
          provide: UnifiedUserService,
          useValue: {
            currentUser: () => ({ username: 'tester', name: 'Test Novelist' }),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PublishPlansListTabComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }, 10000);

  it('should display plan cards', () => {
    const cards = fixture.nativeElement.querySelectorAll(
      '[data-testid="publish-plan-card"]'
    );
    expect(cards).toHaveLength(1);
  });

  it('names the visual novel of a plan instead of counting items', () => {
    const novel = novelWith({});
    mockProjectState.elements.set([novel]);
    mockProjectState.publishPlans.set([createNovelPublishPlan(novel, 'Mira')]);
    fixture.detectChanges();
    const shown = () =>
      (fixture.nativeElement as HTMLElement)
        .querySelector('[data-testid="plan-novel"]')
        ?.textContent?.trim();
    expect(shown()).toBe('The Harbour');

    mockProjectState.elements.set([]);
    fixture.detectChanges();
    expect(shown()).toBe('No visual novel');
  });

  it('offers a plan for a visual novel that has none', () => {
    const novel = novelWith({});
    mockProjectState.elements.set([novel]);
    fixture.detectChanges();
    const offer = () =>
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
        '[data-testid="create-novel-plan-button"]'
      );
    offer()!.click();
    const plan = mockProjectState.createPublishPlan.mock
      .lastCall?.[0] as PublishPlan;
    expect(plan).toMatchObject({
      name: 'The Harbour',
      format: PublishFormat.VISUAL_NOVEL,
      novelId: 'novel',
    });
    expect(mockProjectState.openPublishPlan).toHaveBeenCalledWith(plan);

    mockProjectState.publishPlans.set([plan]);
    fixture.detectChanges();
    expect(offer()).toBeNull();

    mockProjectState.publishPlans.set([]);
    mockProjectState.canWrite.set(false);
    fixture.detectChanges();
    expect(offer()).toBeNull();
  });

  it('should show empty state when no plans', () => {
    mockProjectState.publishPlans.set([]);
    fixture.detectChanges();

    const empty = fixture.nativeElement.querySelector(
      '[data-testid="empty-plans-state"]'
    );
    expect(empty).toBeTruthy();
  });

  it('should create a new plan', () => {
    component.createPublishPlan();

    expect(mockProjectState.createPublishPlan).toHaveBeenCalled();
    expect(mockProjectState.openPublishPlan).toHaveBeenCalled();
    expect(mockRouter.navigate).toHaveBeenCalled();
  });

  it('gives a new plan a name no other plan has', () => {
    mockProjectState.publishPlans.set([
      { ...testPlan, name: 'Default Export' },
      { ...testPlan, id: 'other', name: 'Default Export 2' },
    ]);
    mockProjectState.createPublishPlan.mockClear();

    component.createPublishPlan();

    const [created] = mockProjectState.createPublishPlan.mock.calls[0] as [
      PublishPlan,
    ];
    expect(created.name).toBe('Default Export 3');
  });

  it('should open a plan', () => {
    component.openPublishPlan(testPlan);

    expect(mockProjectState.openPublishPlan).toHaveBeenCalledWith(testPlan);
    expect(mockRouter.navigate).toHaveBeenCalledWith([
      '/',
      'user',
      'proj',
      'publish-plan',
      testPlan.id,
    ]);
  });

  it('should delete a plan after confirmation', async () => {
    mockDialogGateway.openConfirmationDialog.mockResolvedValue(true);
    const event = new Event('click');

    await component.deletePublishPlan(event, testPlan);

    expect(mockProjectState.deletePublishPlan).toHaveBeenCalledWith(
      testPlan.id
    );
  });

  it('should not delete a plan when cancelled', async () => {
    mockDialogGateway.openConfirmationDialog.mockResolvedValue(false);
    const event = new Event('click');

    await component.deletePublishPlan(event, testPlan);

    expect(mockProjectState.deletePublishPlan).not.toHaveBeenCalled();
  });

  it('should toggle history', () => {
    expect(component['expandedPlanId']()).toBeNull();

    component.toggleHistory('plan-1');
    expect(component['expandedPlanId']()).toBe('plan-1');

    component.toggleHistory('plan-1');
    expect(component['expandedPlanId']()).toBeNull();
  });

  it('should load publish history with a slash-form project key', () => {
    expect(mockPublishedFilesService.loadFiles).toHaveBeenCalledWith(
      'user/proj'
    );
  });

  it('loads the history when the project arrives after the tab', () => {
    const project = mockProjectState.project();
    mockProjectState.project.set(undefined);
    fixture.detectChanges();
    mockPublishedFilesService.loadFiles.mockClear();

    mockProjectState.project.set(project);
    fixture.detectChanges();

    expect(mockPublishedFilesService.loadFiles).toHaveBeenCalledTimes(1);
  });

  it('should group history by plan id and fall back to plan name', async () => {
    const files = [
      {
        id: 'f-old',
        planName: testPlan.name,
        createdAt: '2024-01-01T00:00:00.000Z',
        filename: 'old.epub',
        size: 1,
      },
      {
        id: 'f-new',
        planId: testPlan.id,
        planName: testPlan.name,
        createdAt: '2024-06-01T00:00:00.000Z',
        filename: 'new.epub',
        size: 2,
      },
    ];
    mockPublishedFilesService.loadFiles.mockResolvedValueOnce(files);
    await component['loadPublishHistory']('user/proj');

    const history = component.getHistoryForPlan(testPlan.id);
    expect(history.map(f => f.id)).toEqual(['f-new', 'f-old']);
    expect(component.lastPublished(testPlan.id)?.id).toBe('f-new');
  });

  it('should not map legacy files by name when two plans share it', async () => {
    const twin = { ...createDefaultPublishPlan('T', 'A'), name: testPlan.name };
    mockProjectState.publishPlans.set([testPlan, twin]);
    mockPublishedFilesService.loadFiles.mockResolvedValueOnce([
      {
        id: 'f-old',
        planName: testPlan.name,
        createdAt: '2024-01-01T00:00:00.000Z',
        filename: 'old.epub',
        size: 1,
      },
    ]);
    await component['loadPublishHistory']('user/proj');

    expect(component.getHistoryForPlan(testPlan.id)).toEqual([]);
    expect(component.getHistoryForPlan(twin.id)).toEqual([]);
    expect(component.getHistoryForPlan(testPlan.name)).toHaveLength(1);
  });

  it('should report null when a plan was never published', () => {
    expect(component.lastPublished(testPlan.id)).toBeNull();
    const badge = fixture.nativeElement.querySelector(
      '[data-testid="plan-never-published"]'
    );
    expect(badge).toBeTruthy();
  });

  it('should render a single create button in each state', () => {
    let buttons = fixture.nativeElement.querySelectorAll(
      '[data-testid="create-publish-plan-button"]'
    );
    expect(buttons).toHaveLength(1);

    mockProjectState.publishPlans.set([]);
    fixture.detectChanges();
    buttons = fixture.nativeElement.querySelectorAll(
      '[data-testid="create-publish-plan-button"]'
    );
    expect(buttons).toHaveLength(1);
  });

  it('does not expose mutations to a read-only visitor', async () => {
    mockProjectState.canWrite.set(false);
    fixture.detectChanges();
    component.createPublishPlan();
    await component.deletePublishPlan(new Event('click'), testPlan);
    expect(mockProjectState.createPublishPlan).not.toHaveBeenCalled();
    expect(mockProjectState.deletePublishPlan).not.toHaveBeenCalled();
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="create-publish-plan-button"]'
      )
    ).toBeNull();
    expect(
      fixture.nativeElement.querySelector('[data-testid="delete-plan-button"]')
        .disabled
    ).toBe(true);
  });
});

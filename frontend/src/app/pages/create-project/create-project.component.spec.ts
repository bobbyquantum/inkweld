import { provideLocationMocks } from '@angular/common/testing';
import {
  CUSTOM_ELEMENTS_SCHEMA,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  Router,
} from '@angular/router';
import { type Project } from '@inkweld/index';
import { TutorialService } from '@services/core/tutorial.service';
import { ProjectActivationService } from '@services/local/project-activation.service';
import { UnifiedProjectService } from '@services/local/unified-project.service';
import { ProjectTemplateService } from '@services/project/project-template.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { of } from 'rxjs';
import { type MockedObject, vi } from 'vitest';

import homeEn from '../../../../public/assets/i18n/en/home.json';
import templateIndex from '../../../../public/assets/project-templates/index.json';
import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import {
  ProjectServiceError,
  slugTakenError,
} from '../../services/project/project-service-error';
import { StorageUsageService } from '../../services/user/storage-usage.service';
import { CreateProjectComponent } from './create-project.component';

describe('CreateProjectComponent', () => {
  let component: CreateProjectComponent;
  let fixture: ComponentFixture<CreateProjectComponent>;
  let userService: Partial<UnifiedUserService>;
  let projectService: MockedObject<UnifiedProjectService>;
  let templateService: MockedObject<ProjectTemplateService>;
  let snackBar: MockedObject<MatSnackBar>;
  let storageUsage: { load: ReturnType<typeof vi.fn> };
  let router: MockedObject<Router>;

  const mockUser = {
    username: 'testuser',
    name: 'Test User',
    email: 'test@example.com',
    firstName: 'Test',
    lastName: 'User',
    id: 'test-id',
    enabled: true,
  };

  const mockCatalog = {
    groups: [
      {
        id: 'novel',
        name: 'Novel',
        description: 'Write a book',
        icon: 'menu_book',
      },
      {
        id: 'worldbuilding',
        name: 'Worldbuilding',
        description: 'Worlds and lore',
        icon: 'public',
      },
      {
        id: 'tabletop-rpg',
        name: 'Tabletop RPG',
        description: 'Run a campaign',
        icon: 'casino',
      },
      {
        id: 'script',
        name: 'Script',
        description: 'Write scenes',
        icon: 'theater_comedy',
      },
    ],
    templates: [
      {
        id: 'novel-demo',
        name: 'Novel (Demo)',
        description: 'The Night Ferry',
        icon: 'auto_stories',
        folder: 'novel-demo',
        group: 'novel',
        variant: 'demo',
      },
      {
        id: 'novel-empty',
        name: 'Novel (Empty)',
        description: 'Chapters and planning',
        icon: 'menu_book',
        folder: 'novel-empty',
        group: 'novel',
        variant: 'starter',
      },
      {
        id: 'script-demo',
        name: 'Script (Demo)',
        description: 'A short film',
        icon: 'theater_comedy',
        folder: 'script-demo',
        group: 'script',
        variant: 'demo',
      },
      {
        id: 'worldbuilding-demo',
        name: 'Worldbuilding (Demo)',
        description: 'Sample world',
        icon: 'auto_stories',
        folder: 'worldbuilding-demo',
        group: 'worldbuilding',
        variant: 'demo',
      },
      {
        id: 'worldbuilding-empty',
        name: 'Worldbuilding (Empty)',
        description: 'Ready for worldbuilding',
        icon: 'public',
        folder: 'worldbuilding-empty',
        group: 'worldbuilding',
        variant: 'starter',
      },
      {
        id: 'ttrpg-empty',
        name: 'Tabletop RPG (Empty)',
        description: 'Folders and element types',
        icon: 'casino',
        folder: 'ttrpg-empty',
        group: 'tabletop-rpg',
        variant: 'starter',
      },
      {
        id: 'ttrpg-demo',
        name: 'Tabletop RPG (Demo)',
        description: 'The Drowned Lantern',
        icon: 'sailing',
        folder: 'ttrpg-demo',
        group: 'tabletop-rpg',
        variant: 'demo',
      },
    ],
  };

  const activate = vi.fn<ProjectActivationService['activate']>();

  const mockProject: Project = {
    id: '1',
    title: 'Test Project',
    slug: 'test-project',
    description: 'Test Description',
    username: 'testuser',
    createdDate: new Date().toISOString(),
    updatedDate: new Date().toISOString(),
  };

  beforeEach(async () => {
    userService = {
      currentUser: signal(mockUser),
      getMode: vi.fn().mockReturnValue('local'),
    };

    activate.mockReset().mockResolvedValue();
    projectService = {
      createProject: vi.fn().mockResolvedValue(mockProject),
    } as unknown as MockedObject<UnifiedProjectService>;

    templateService = {
      getCatalog: vi.fn().mockResolvedValue(mockCatalog),
    } as unknown as MockedObject<ProjectTemplateService>;

    snackBar = {
      open: vi.fn(),
    } as unknown as MockedObject<MatSnackBar>;
    storageUsage = { load: vi.fn().mockResolvedValue(undefined) };

    router = {
      navigate: vi.fn().mockResolvedValue(true),
    } as unknown as MockedObject<Router>;

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        CreateProjectComponent,
        MatButtonModule,
        MatIconModule,
        MatFormFieldModule,
        MatInputModule,
        MatCardModule,
        MatProgressBarModule,
      ],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([
          { path: 'create-project', component: CreateProjectComponent },
        ]),
        provideLocationMocks(),
        { provide: UnifiedUserService, useValue: userService },
        { provide: UnifiedProjectService, useValue: projectService },
        { provide: ProjectTemplateService, useValue: templateService },
        { provide: MatSnackBar, useValue: snackBar },
        { provide: Router, useValue: router },
        { provide: StorageUsageService, useValue: storageUsage },
        {
          provide: TutorialService,
          useValue: { start: vi.fn().mockReturnValue(true) },
        },
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(convertToParamMap({})) },
        },
        {
          provide: ProjectActivationService,
          useValue: { activate },
        },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    }).compileComponents();

    fixture = TestBed.createComponent(CreateProjectComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }, 10000);

  describe('choosing a template', () => {
    beforeEach(async () => {
      // the catalog loads after the first render
      await fixture.whenStable();
      fixture.detectChanges();
    });

    const click = (testId: string) => {
      const input = fixture.nativeElement.querySelector(
        `[data-testid="${testId}"] input`
      ) as HTMLInputElement;
      input.click();
      fixture.detectChanges();
    };

    it('offers one card per kind of project, not one per template', () => {
      const cards = fixture.nativeElement.querySelectorAll(
        '[data-testid^="template-group-"]'
      );
      expect([...cards].map(c => c.textContent)).toEqual([
        expect.stringContaining('Novel'),
        expect.stringContaining('Worldbuilding'),
        expect.stringContaining('Tabletop RPG'),
        expect.stringContaining('Script'),
      ]);
    });

    it('starts on the novel starter and lists its variants, starter first', () => {
      expect(component.selectedGroupId()).toBe('novel');
      expect(component.selectedTemplateId()).toBe('novel-empty');
      expect(component.groupTemplates().map(t => t.id)).toEqual([
        'novel-empty',
        'novel-demo',
      ]);
      expect(
        fixture.nativeElement.querySelector('[data-testid="variant-picker"]')
      ).toBeTruthy();
    });

    it('keeps a demo a demo when another kind of project is picked', () => {
      click('template-group-worldbuilding');
      click('template-worldbuilding-demo');
      expect(component.selectedTemplateId()).toBe('worldbuilding-demo');

      click('template-group-tabletop-rpg');

      expect(component.selectedGroupId()).toBe('tabletop-rpg');
      expect(component.selectedTemplateId()).toBe('ttrpg-demo');
    });

    it('falls back to what the new kind has when it lacks the chosen variant', () => {
      click('template-group-tabletop-rpg');
      click('template-ttrpg-empty');

      // the script kind has only a demo
      click('template-group-script');
      expect(component.selectedTemplateId()).toBe('script-demo');

      // ...and a demo then carries over to the next kind
      click('template-group-worldbuilding');
      expect(component.selectedTemplateId()).toBe('worldbuilding-demo');
    });

    it('shows the kinds of project in the active language', () => {
      const novel = fixture.nativeElement.querySelector(
        '[data-testid="template-group-novel"]'
      ) as HTMLElement;
      // The translation, not the catalogue's own text ("Write a book")
      expect(novel.textContent).toContain('Write a book chapter by chapter');
    });

    it("keeps a template's own text when no translation covers it", () => {
      const custom = {
        id: 'server-custom',
        name: 'Custom Kind',
        description: 'Added on a server',
      };
      expect(component.catalogText('groups', custom, 'name')).toBe(
        'Custom Kind'
      );
      expect(component.catalogText('templates', custom, 'description')).toBe(
        'Added on a server'
      );
    });

    it('shows a note instead of a choice when a kind has a single template', () => {
      click('template-group-script');

      expect(
        fixture.nativeElement.querySelector('[data-testid="variant-picker"]')
      ).toBeNull();
      expect(
        fixture.nativeElement.querySelector('[data-testid="template-note"]')
          .textContent
      ).toContain('A short film');
    });

    it('creates the project from the chosen template', async () => {
      click('template-group-tabletop-rpg');
      click('template-ttrpg-demo');
      component.model.set({
        title: 'Test Project',
        slug: 'test-project',
        description: '',
      });

      await component.onSubmit();

      expect(projectService.createProject).toHaveBeenCalledWith(
        expect.objectContaining({ slug: 'test-project' }),
        'ttrpg-demo'
      );
    });
  });

  it('keeps the new project on this device, with the id it was given', async () => {
    projectService.createProject.mockResolvedValue({
      id: 'project-1',
      username: 'testuser',
      slug: 'test-project',
      title: 'Test Project',
    } as Project);
    component.model.set({
      title: 'Test Project',
      slug: 'test-project',
      description: '',
    });

    await component.onSubmit();

    expect(activate).toHaveBeenCalledWith('testuser/test-project', 'project-1');
  });

  it('should generate slug from title', () => {
    const title = 'My Test Project!';
    const expectedSlug = 'my-test-project';
    const result = component.generateSlug(title);
    expect(result).toBe(expectedSlug);
  });

  it('should keep accented letters in the generated slug', () => {
    expect(component.generateSlug('Café Dragons 🐉 Saga')).toBe(
      'cafe-dragons-saga'
    );
  });

  it('should update slug when title changes', () => {
    const title = 'My Test Project';

    component.projectForm.title().value.set(title);
    fixture.detectChanges();

    expect(component.projectForm.slug().value()).toBe('my-test-project');
  });

  it('should always float the slug label so a generated value does not overlap it', () => {
    component.step.set(2);
    component.projectForm.title().value.set('My Test Project');
    fixture.detectChanges();
    const field = fixture.nativeElement
      .querySelector('[data-testid="project-slug-input"]')
      .closest('mat-form-field');
    expect(field.classList).toContain('mat-mdc-form-field-label-always-float');
  });

  it('should update project URL when slug changes', () => {
    const baseUrl = window.location.origin;
    const username = 'testuser';
    const slug = 'test-project';

    component.username = username; // Set the username directly
    component.projectForm.slug().value.set(slug);
    component.updateProjectUrl();
    fixture.detectChanges();

    expect(component.projectUrl()).toBe(`${baseUrl}/${username}/${slug}`);
  });

  it('should validate required fields', () => {
    expect(component.projectForm().valid()).toBeFalsy();

    component.model.set({
      title: 'Test Project',
      slug: 'test-project',
      description: '',
    });

    expect(component.projectForm().valid()).toBeTruthy();
  });

  it('should validate slug format', () => {
    component.projectForm.slug().value.set('invalid slug');
    expect(component.projectForm.slug().valid()).toBeFalsy();

    component.projectForm.slug().value.set('valid-slug');
    expect(component.projectForm.slug().valid()).toBeTruthy();

    component.projectForm.slug().value.set('123-valid-slug');
    expect(component.projectForm.slug().valid()).toBeTruthy();
  });

  it('should require a slug of at least 3 characters, like the server', () => {
    component.projectForm.title().value.set('Io');
    fixture.detectChanges();

    expect(component.projectForm.slug().value()).toBe('io');
    expect(component.projectForm.slug().valid()).toBeFalsy();
    expect(component.projectForm.slug().errors()[0].message).toBe(
      'The URL name needs at least 3 characters'
    );

    component.projectForm.slug().value.set('io-moon');
    expect(component.projectForm.slug().valid()).toBeTruthy();
  });

  it('should navigate back when cancel is clicked', () => {
    void component.onCancel();
    expect(router.navigate).toHaveBeenCalledWith(['/']);
  });

  it('should not submit if form is invalid', async () => {
    // Form is initially invalid
    void (await component.onSubmit());
    expect(projectService.createProject).not.toHaveBeenCalled();
  });

  it('should create project successfully', async () => {
    component.model.set({
      title: 'Test Project',
      slug: 'test-project',
      description: 'Test Description',
    });

    // Create a resolved promise for the API call
    projectService.createProject.mockResolvedValue(mockProject);

    await component.onSubmit();

    expect(snackBar.open).toHaveBeenCalledWith('Project created!', 'Close', {
      duration: 3000,
    });
    expect(router.navigate).toHaveBeenCalledWith([
      '/',
      'testuser',
      'test-project',
    ]);
  });

  it('should clear the form after a successful creation', async () => {
    component.model.set({
      title: 'Test Project',
      slug: 'test-project',
      description: 'Test Description',
    });
    projectService.createProject.mockResolvedValue(mockProject);

    await component.onSubmit();

    expect(component.model()).toEqual({
      title: '',
      slug: '',
      description: '',
    });
    expect(component.projectUrl()).toBe('');
  });

  it('should handle project creation failure', async () => {
    component.model.set({
      title: 'Test Project',
      slug: 'test-project',
      description: 'Test Description',
    });

    const error = new Error('API Error');
    projectService.createProject.mockRejectedValue(error);

    await component.onSubmit();

    expect(snackBar.open).toHaveBeenCalledWith(
      'Something went wrong. Please try again.',
      'Close',
      { duration: 3000 }
    );
    expect(component.isSaving()).toBeFalsy();
  });

  it('explains a sync-capacity refusal instead of a generic error', async () => {
    component.model.set({
      title: 'Test Project',
      slug: 'test-project',
      description: 'Test Description',
    });
    projectService.createProject.mockRejectedValue(
      new ProjectServiceError('QUOTA_EXCEEDED', 'full')
    );

    await component.onSubmit();

    const [message, , options] = snackBar.open.mock.calls[0] as [
      string,
      string,
      { duration: number },
    ];
    expect(message).toContain('sync capacity is full');
    expect(options.duration).toBe(8000);
    expect(storageUsage.load).toHaveBeenCalled();
  });

  describe('when the address belongs to another project', () => {
    const slugInput = () =>
      fixture.nativeElement.querySelector(
        '[data-testid="project-slug-input"]'
      ) as HTMLInputElement;
    const error = () =>
      fixture.nativeElement.querySelector(
        '[data-testid="project-slug-error"]'
      ) as HTMLElement | null;

    beforeEach(async () => {
      document.body.append(fixture.nativeElement as HTMLElement);
      component.nextStep();
      await fixture.whenStable();
      component.model.set({
        title: 'Test Project',
        slug: 'test-project',
        description: '',
      });
      projectService.createProject.mockRejectedValue(slugTakenError());
      await fixture.whenStable();

      await component.onSubmit();
      await fixture.whenStable();
    });

    it('says so at its field, and keeps what was typed', () => {
      expect(error()?.textContent).toContain('already uses this URL name');
      expect(document.activeElement).toBe(slugInput());
      expect(slugInput().value).toBe('test-project');
      expect(snackBar.open).not.toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalled();
      expect(component.isSaving()).toBe(false);
    });

    it('takes another address, and refuses the same one again', async () => {
      const type = async (slug: string) => {
        slugInput().value = slug;
        slugInput().dispatchEvent(new Event('input'));
        await fixture.whenStable();
      };

      await type('test-project-2');
      expect(error()).toBeNull();
      expect(component.projectForm().valid()).toBe(true);

      await type('test-project');
      expect(error()).not.toBeNull();
      expect(component.projectForm().valid()).toBe(false);
    });
  });

  it('should redirect to home if project response is incomplete', async () => {
    component.model.set({
      title: 'Test Project',
      slug: 'test-project',
      description: 'Test Description',
    });

    const incompleteProject = { id: '123' } as Project;
    projectService.createProject.mockResolvedValue(incompleteProject);

    await component.onSubmit();

    expect(router.navigate).toHaveBeenCalledWith(['/']);
  });
});

describe('template catalogue translations', () => {
  const catalog = homeEn.createProjectPage.catalog as {
    groups: Record<string, { name: string; description: string }>;
    templates: Record<string, { description: string }>;
  };

  it('translates every kind of project the app ships', () => {
    for (const group of templateIndex.groups) {
      expect(catalog.groups[group.id]?.name, group.id).toBeTruthy();
      expect(catalog.groups[group.id]?.description, group.id).toBeTruthy();
    }
  });

  it('translates every template the app ships', () => {
    for (const template of templateIndex.templates) {
      expect(
        catalog.templates[template.id]?.description,
        template.id
      ).toBeTruthy();
    }
  });
});

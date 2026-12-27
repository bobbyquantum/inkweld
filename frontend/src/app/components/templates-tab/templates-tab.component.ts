import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  InjectionToken,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { SettingsTabStatusComponent } from '@components/settings-tab-status/settings-tab-status.component';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { compareNames } from '@inkweld/project-library';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { type ElementTypeSchema, type TabSchema } from '@models/schema-types';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { RelationshipFieldService } from '@services/relationship/relationship-field.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { confirmLoss } from '@utils/confirm-loss';

/**
 * Injection token for reload delay after mutations.
 * In tests, this can be overridden to speed up tests.
 */
export const TEMPLATE_RELOAD_DELAY = new InjectionToken<number>(
  'TEMPLATE_RELOAD_DELAY',
  {
    providedIn: 'root',
    factory: () => 500, // Default 500ms in production
  }
);

interface TemplateSchema {
  /** Schema ID (nanoid) - used for all lookups */
  id: string;
  label: string;
  icon: string;
  description?: string;
  tabCount: number;
  fieldCount: number;
}

/**
 * Component for displaying all worldbuilding templates (schemas) in a project
 */
@Component({
  selector: 'app-templates-tab',
  templateUrl: './templates-tab.component.html',
  styleUrls: ['./templates-tab.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    TooltipAriaLabelDirective,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    MatTooltipModule,
    SettingsTabStatusComponent,
    TranslocoModule,
  ],
})
export class TemplatesTabComponent {
  protected readonly projectState = inject(ProjectStateService);
  private readonly worldbuildingService = inject(WorldbuildingService);
  private readonly relationshipFieldService = inject(RelationshipFieldService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly reloadDelay = inject(TEMPLATE_RELOAD_DELAY);

  readonly project = this.projectState.project;
  readonly templates = signal<TemplateSchema[]>([]);
  readonly isLoading = signal(false);
  readonly error = signal<string | null>(null);

  readonly hasTemplates = computed(() => this.templates().length > 0);

  readonly searchQuery = signal('');

  readonly filteredTemplates = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    const templates = this.templates();
    if (!query) return templates;
    return templates.filter(
      t =>
        t.label.toLowerCase().includes(query) ||
        t.description?.toLowerCase().includes(query)
    );
  });

  constructor() {
    // Load templates when project or schemas change
    // The schemas dependency is critical to handle the race condition where
    // the project signal is set before the sync provider has finished loading
    // schemas from IndexedDB/Yjs. Reading schemas() ensures the effect re-fires
    // once schemas actually arrive.
    effect(() => {
      const project = this.project();
      const _schemas = this.worldbuildingService.schemas();
      if (project) {
        this.loadTemplates();
      }
    });
  }

  /**
   * Load all templates from the project's schema library
   */
  loadTemplates(): void {
    const project = this.project();
    if (!project) {
      return;
    }

    this.isLoading.set(true);
    this.error.set(null);

    try {
      // Schemas are already synced via the sync provider - no delay needed
      const schemas = this.worldbuildingService.getAllSchemas();

      if (schemas.length === 0) {
        console.warn('[TemplatesTab] No schemas found in library');
        this.templates.set([]);
        return;
      }

      const templates: TemplateSchema[] = schemas.map(schema => ({
        id: schema.id,
        label: schema.name || schema.id,
        icon: schema.icon || 'article',
        description: schema.description,
        tabCount: schema.tabs?.length || 0,
        fieldCount: this.countFields(schema.tabs || []),
      }));

      // Sort by label
      templates.sort((a, b) => compareNames(a.label, b.label));

      this.templates.set(templates);
    } catch (err) {
      console.error('[TemplatesTab] Error loading templates:', err);
      this.error.set(this.transloco.translate('templates.tab.loadFailed'));
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Count total fields across all tabs in a schema
   */
  private countFields(tabs: TabSchema[]): number {
    return tabs.reduce((total, tab) => total + (tab.fields?.length || 0), 0);
  }

  /**
   * Refresh the templates list
   */
  refresh(): void {
    this.loadTemplates();
  }

  /**
   * Create a new template from scratch
   */
  createTemplate(): void {
    if (!this.projectState.canWrite()) return;
    const project = this.project();
    if (!project) {
      return;
    }

    const timestamp = Date.now();
    const newSchema: ElementTypeSchema = {
      id: `custom-${timestamp}`,
      name: this.transloco.translate('templates.tab.newTemplateName'),
      icon: 'article',
      description: '',
      version: 1,
      isNew: true,
      // Starts with no fields: every element already has a name and the
      // Identity panel's description, and a template field keyed `description`
      // would shadow that identity field for MCP writes.
      tabs: [
        {
          key: 'general',
          label: this.transloco.translate('templates.tab.generalTab'),
          fields: [],
        },
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.projectState.openSchemaEditor(newSchema);
  }

  /**
   * Clone a template (creates a custom copy)
   */
  async cloneTemplate(template: TemplateSchema): Promise<void> {
    if (!this.projectState.canWrite()) return;
    const project = this.project();
    if (!project) {
      return;
    }

    // Ask user for the new template name
    const newName = await this.dialogGateway.openRenameDialog({
      title: this.transloco.translate('templates.tab.cloneTitle'),
      currentName: `${template.label} ${this.transloco.translate('templates.tab.copySuffix')}`,
    });

    if (!newName) {
      return; // User cancelled
    }

    try {
      const cloned = this.worldbuildingService.cloneTemplate(
        template.id,
        newName,
        this.transloco.translate('templates.tab.cloneDescription', {
          name: template.label,
        })
      );

      // cloneTemplate regenerates every relationship field's backing-type id;
      // register those types right away so the clone is fully usable without
      // being opened in the editor first.
      for (const tab of cloned.tabs) {
        for (const field of tab.fields ?? []) {
          if (
            this.relationshipFieldService.isRelationshipField(field) &&
            field.relationshipTypeId
          ) {
            this.relationshipFieldService.ensureTypeForField(cloned.id, field);
          }
        }
      }

      this.snackBar.open(
        this.transloco.translate('templates.tab.created', { name: newName }),
        this.transloco.translate('snackbar.close'),
        { duration: 3000 }
      );

      // Wait for sync then reload
      await new Promise(resolve => setTimeout(resolve, this.reloadDelay));
      this.loadTemplates();
    } catch (err) {
      console.error('[TemplatesTab] Error cloning template:', err);
      this.snackBar.open(
        this.transloco.translate('templates.tab.cloneFailed'),
        this.transloco.translate('snackbar.close'),
        { duration: 5000 }
      );
    }
  }

  /** What else deleting a template touches, for the confirmation. */
  private deleteConsequences(schemaId: string, links: number): string[] {
    // Those in the Trash too: restored, they need the template as well
    const users = [
      ...this.projectState.elements(),
      ...this.projectState.trash().flatMap(entry => entry.elements),
    ].filter(element => element.schemaId === schemaId);
    const elements = new Set(users.map(element => element.id)).size;
    const details: string[] = [];
    if (elements > 0) {
      details.push(
        this.transloco.translate('templates.tab.deleteElements', {
          count: elements,
        })
      );
    }
    if (links > 0) {
      details.push(
        this.transloco.translate('templates.tab.deleteLinks', { count: links })
      );
    }
    return details;
  }

  /**
   * Delete a custom template
   */
  async deleteTemplate(template: TemplateSchema): Promise<void> {
    if (!this.projectState.canWrite()) return;
    const project = this.project();
    if (!project) {
      return;
    }

    const confirmed = await confirmLoss(
      () => this.relationshipFieldService.countLinksForSchema(template.id),
      links =>
        this.dialogGateway.openConfirmationDialog({
          title: this.transloco.translate('templates.tab.deleteTitle'),
          message: this.transloco.translate('templates.tab.deleteMessage', {
            name: template.label,
          }),
          details: this.deleteConsequences(template.id, links),
          confirmText: this.transloco.translate('delete'),
          cancelText: this.transloco.translate('cancel'),
        })
    );

    if (!confirmed) {
      return;
    }

    try {
      this.worldbuildingService.deleteTemplate(template.id);

      // Only after the template is really gone: removing the auto-managed
      // relationship types (and their links) before a failed deletion would
      // destroy relationship data while leaving the template in place.
      this.relationshipFieldService.removeTypesForSchema(template.id);

      // Close any open schema-editor tab for this template so autosave can't
      // recreate the deleted schema from the tab's cached copy.
      this.projectState.closeSchemaEditor(template.id);

      this.snackBar.open(
        this.transloco.translate('templates.tab.deleted', {
          name: template.label,
        }),
        this.transloco.translate('snackbar.close'),
        { duration: 3000 }
      );

      // Wait for sync then reload
      await new Promise(resolve => setTimeout(resolve, this.reloadDelay));
      this.loadTemplates();
    } catch (err) {
      console.error('[TemplatesTab] Error deleting template:', err);
      this.snackBar.open(
        this.transloco.translate('templates.tab.deleteFailed'),
        this.transloco.translate('snackbar.close'),
        { duration: 5000 }
      );
    }
  }

  /**
   * Edit a template
   */
  editTemplate(template: TemplateSchema): void {
    const project = this.project();
    if (!project) {
      return;
    }

    const fullSchema = this.worldbuildingService.getSchema(template.id);

    if (!fullSchema) {
      this.snackBar.open(
        this.transloco.translate('templates.tab.notFound'),
        this.transloco.translate('snackbar.close'),
        { duration: 3000 }
      );
      return;
    }

    this.projectState.openSchemaEditor(fullSchema);
  }
}

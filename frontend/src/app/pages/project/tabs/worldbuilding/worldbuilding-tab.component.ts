import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  type OnDestroy,
  type OnInit,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute } from '@angular/router';
import { DocumentBreadcrumbsComponent } from '@components/document-breadcrumbs/document-breadcrumbs.component';
import { TranslocoModule } from '@jsverse/transloco';
import { CloudSyncEngineService } from '@services/cloud-sync/cloud-sync-engine.service';
import { LoggerService } from '@services/core/logger.service';
import { SettingsService } from '@services/core/settings.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { PresenceService } from '@services/presence/presence.service';
import { DocumentSyncService } from '@services/sync/document-sync.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { type Subscription } from 'rxjs';

import { type Element, type ElementType } from '../../../../../api-client';
import { UnreadableNoticeComponent } from '../../../../components/unreadable-notice/unreadable-notice.component';
import { WorldbuildingEditorComponent } from '../../../../components/worldbuilding/worldbuilding-editor.component';
import { ProjectStateService } from '../../../../services/project/project-state.service';

@Component({
  selector: 'app-worldbuilding-tab',
  templateUrl: './worldbuilding-tab.component.html',
  styleUrls: ['./worldbuilding-tab.component.scss'],
  imports: [
    WorldbuildingEditorComponent,
    DocumentBreadcrumbsComponent,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    TranslocoModule,
    UnreadableNoticeComponent,
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [DocumentSyncService],
})
export class WorldbuildingTabComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly projectState = inject(ProjectStateService);
  private readonly logger = inject(LoggerService);
  private readonly settingsService = inject(SettingsService);
  private readonly presence = inject(PresenceService);
  protected readonly documentSync = inject(DocumentSyncService);
  private readonly worldbuilding = inject(WorldbuildingService);
  private readonly cloudSync = inject(CloudSyncEngineService);
  private paramSubscription: Subscription | null = null;

  protected elementId = signal<string>('');
  protected elementType = signal<ElementType | null>(null);
  protected username = signal<string | undefined>(undefined);
  protected slug = signal<string | undefined>(undefined);

  // Expose sync state signals for the template
  protected readonly documentUnavailable =
    this.documentSync.documentUnavailable;
  protected readonly syncing = this.documentSync.syncing;
  protected readonly syncError = this.documentSync.syncError;
  protected readonly isCloudMode = inject(StorageContextService).isCloudMode;

  /**
   * Whether it is known what the element holds. Until then no form is shown:
   * an empty one would pass for the element.
   */
  protected readonly isChecked = computed(
    () => this.documentSync.checkedFor() === this.elementId()
  );

  /** This browser can't read its copy. It opens by itself once it can. */
  protected readonly isUnreadable = computed(() => {
    const [username, slug] = [this.username(), this.slug()];
    if (!username || !slug) return false;
    return this.worldbuilding.isUnreadable(this.elementId(), username, slug);
  });

  /** Whether the breadcrumb bar is visible — mirrors DocumentBreadcrumbsComponent logic. */
  protected readonly breadcrumbVisible = computed(() => {
    const id = this.elementId();
    if (!id || !this.settingsService.showBreadcrumbs()) return false;
    // The breadcrumb always prepends a virtual project-name segment, so it
    // renders for any resolvable element, including top-level ones.
    return this.projectState.elements().some(e => e.id === id);
  });

  // Presence follows these instead of the element, which is replaced by every
  // change to the project: announcing the page again then would take the user
  // off the prose or canvas tab they have open.
  private readonly knownElementId = computed(
    () => this.findElement(this.elementId())?.id
  );
  private readonly elementSchemaId = computed(
    () => this.findElement(this.elementId())?.schemaId
  );

  constructor() {
    // Watch for elements loading and update element type when available
    effect(() => {
      const elements = this.projectState.elements();
      const currentId = this.elementId();

      if (currentId && elements.length > 0 && !this.elementType()) {
        const element = elements.find(el => el.id === currentId);
        if (element) {
          this.elementType.set(element.type);
          this.logger.debug(
            'WorldbuildingTab',
            `Element type loaded: ${element.type}`
          );
        }
      }
    });

    // Watch for project changes to get username and slug
    effect(() => {
      const project = this.projectState.project();
      if (project) {
        this.username.set(project.username);
        this.slug.set(project.slug);
      }
    });

    // Check document availability when the element or project changes and,
    // while it is unavailable, whenever its content may have arrived
    effect(() => {
      const currentId = this.elementId();
      const project = this.projectState.project();
      this.worldbuilding.contentArrivals();
      this.isUnreadable();
      this.cloudSync.lastSyncAt();
      if (!currentId || !project) return;
      untracked(() => {
        // A form that is open stays open
        if (this.isChecked() && !this.documentUnavailable()) return;
        void this.documentSync.checkAvailability(currentId, 'worldbuilding');
      });
    });

    effect(() => this.announcePresence());
  }

  /** Tell collaborators that the user is on this element. */
  protected announcePresence(): void {
    const elementId = this.knownElementId();
    const schemaId = this.elementSchemaId();
    this.presence.setActiveLocation({
      kind: 'worldbuilding',
      ...(schemaId && { schemaId }),
    });
    if (elementId) {
      this.presence.setSelection({
        kind: 'worldbuilding',
        ...(schemaId && { schemaId }),
        selectedElementId: elementId,
      });
    }
  }

  /**
   * The files in the cloud don't tell whether nobody has filled in an element
   * or another device has yet to upload it, so the writer decides.
   */
  protected async openEmptySheet(): Promise<void> {
    await this.worldbuilding.openAsEmpty(
      this.elementId(),
      this.username()!,
      this.slug()!
    );
  }

  protected async triggerSync(): Promise<void> {
    await this.documentSync.triggerSync(this.elementId(), 'worldbuilding');
  }

  ngOnInit(): void {
    this.paramSubscription = this.route.paramMap.subscribe(params => {
      const newElementId = params.get('tabId') || '';
      this.logger.debug(
        'WorldbuildingTab',
        `Element ID from route params: ${newElementId}`
      );

      this.elementId.set(newElementId);

      const element = this.findElement(newElementId);
      if (element) {
        this.elementType.set(element.type);
        this.logger.debug('WorldbuildingTab', `Element type: ${element.type}`);
      } else {
        console.warn(
          `[WorldbuildingTab] Element not found yet: ${newElementId}, waiting for elements to load...`
        );
        this.elementType.set(null);
      }
    });
  }

  ngOnDestroy(): void {
    if (this.paramSubscription) {
      this.paramSubscription.unsubscribe();
      this.paramSubscription = null;
    }
    this.presence.setActiveLocation(null);
    this.presence.setSelection(null);
  }

  private findElement(elementId: string): Element | null {
    const elements = this.projectState.elements();
    return elements.find(el => el.id === elementId) || null;
  }
}

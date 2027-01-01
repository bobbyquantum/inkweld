import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  linkedSignal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute } from '@angular/router';
import { DocumentBreadcrumbsComponent } from '@components/document-breadcrumbs/document-breadcrumbs.component';
import { DocumentElementEditorComponent } from '@components/document-element-editor/document-element-editor.component';
import {
  SCENE_STRIP_HEIGHT,
  SceneStripComponent,
} from '@components/scene-strip/scene-strip.component';
import { ElementType } from '@inkweld/index';
import { TranslocoModule } from '@jsverse/transloco';
import { isScene } from '@models/scene-metadata';
import { PopoutService } from '@services/core/popout.service';
import { SettingsService } from '@services/core/settings.service';
import { typeRouteForElement } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { DocumentSyncService } from '@services/sync/document-sync.service';

@Component({
  selector: 'app-document-tab',
  templateUrl: './document-tab.component.html',
  styleUrls: ['./document-tab.component.scss'],
  imports: [
    DocumentElementEditorComponent,
    DocumentBreadcrumbsComponent,
    SceneStripComponent,
    MatIconModule,
    MatButtonModule,
    MatProgressSpinnerModule,
    TranslocoModule,
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [DocumentSyncService],
})
export class DocumentTabComponent {
  protected readonly settingsService = inject(SettingsService);
  private readonly popout = inject(PopoutService);
  protected readonly projectState = inject(ProjectStateService);
  protected readonly documentSync = inject(DocumentSyncService);

  // Expose sync state signals for the template
  protected readonly documentUnavailable =
    this.documentSync.documentUnavailable;
  protected readonly syncing = this.documentSync.syncing;
  protected readonly syncError = this.documentSync.syncError;

  /** The element the address names (`/:username/:slug/document/:tabId`). */
  private readonly tabId =
    inject(ActivatedRoute).snapshot.paramMap.get('tabId') ?? '';

  /**
   * Bare element id of the document. Empty until the project has loaded, and
   * for an address that names no document. Once shown it stays: when the
   * document goes to the Trash a notice covers the page, and Undo leads back
   * to the same place in the text.
   */
  protected readonly bareElementId = linkedSignal<boolean, string>({
    source: () =>
      !this.projectState.isLoading() &&
      this.projectState
        .elements()
        .some(
          e => e.id === this.tabId && typeRouteForElement(e.type) === 'document'
        ),
    computation: (isThere, previous) =>
      isThere ? this.tabId : (previous?.value ?? ''),
  });

  /** The document's id as `username:slug:elementId`. */
  protected readonly fullDocumentId = computed(() => {
    const id = this.bareElementId();
    const project = this.projectState.project();
    return id && project?.username && project?.slug
      ? `${project.username}:${project.slug}:${id}`
      : '';
  });

  /**
   * Whether the breadcrumb bar is currently visible above the editor.
   * Mirrors the visibility logic in DocumentBreadcrumbsComponent so that
   * the editor's fixed height can be compensated accordingly.
   */
  protected readonly breadcrumbVisible = computed(() => {
    const elementId = this.bareElementId();
    if (!elementId || !this.settingsService.showBreadcrumbs()) return false;
    const elements = this.projectState.elements();
    // The breadcrumb always prepends a virtual project-name segment, so it
    // renders for every element that can be resolved — including top-level
    // documents. Checking parentId here would leave the editor 29px too tall
    // at the root and push the status bar off-screen.
    return elements.some(e => e.id === elementId);
  });

  /** Whether the document is a scene, and so shows the scene strip. */
  protected readonly sceneStripVisible = computed(() => {
    const elementId = this.bareElementId();
    if (!elementId) return false;
    const el = this.projectState.elements().find(e => e.id === elementId);
    return !!el && el.type === ElementType.Item && isScene(el.metadata);
  });

  /**
   * Total height (px) of the bars rendered above the editor, so the editor's
   * fixed height can be reduced to match. Breadcrumb is 29px; scene strip is
   * {@link SCENE_STRIP_HEIGHT}.
   */
  protected readonly headerOffset = computed(
    () =>
      (this.breadcrumbVisible() ? 29 : 0) +
      (this.sceneStripVisible() ? SCENE_STRIP_HEIGHT : 0)
  );

  constructor() {
    // Look whether the document is on this device once it is known
    effect(() => {
      void this.documentSync.checkAvailability(this.bareElementId());
    });
  }

  protected async triggerSync(): Promise<void> {
    await this.documentSync.triggerSync(this.bareElementId());
  }

  /**
   * Check if tabs are enabled in desktop mode
   */
  protected useTabsDesktop(): boolean {
    return this.settingsService.getSetting<boolean>('useTabsDesktop', true);
  }

  /**
   * Whether the editor should reserve room for the tab bar above it. A
   * popped-out window renders no tab bar, so reserving its 50px would leave
   * the editor short of the window and the status bar off-place.
   */
  protected tabsHidden(): boolean {
    return !this.useTabsDesktop() || this.popout.isPopout();
  }
}

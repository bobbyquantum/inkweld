import {
  type AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  EventEmitter,
  inject,
  Input,
  input,
  NgZone,
  type OnDestroy,
  Output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterModule } from '@angular/router';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { type Project } from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  type ProjectSyncStatus,
  SyncQueueService,
  SyncStage,
  type UnsyncedParts,
} from '@services/sync/sync-queue.service';

import { ProjectCoverComponent } from '../project-cover/project-cover.component';

/** Long-press threshold in milliseconds */
const LONG_PRESS_MS = 500;
/** Pointer move threshold in pixels before cancelling long-press */
const MOVE_THRESHOLD = 10;

@Component({
  selector: 'app-project-card',
  imports: [
    TooltipAriaLabelDirective,
    MatCardModule,
    MatButtonModule,
    MatIconModule,
    MatMenuModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    RouterModule,
    ProjectCoverComponent,
    TranslocoModule,
  ],
  templateUrl: './project-card.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './project-card.component.scss',
})
export class ProjectCardComponent implements AfterViewInit, OnDestroy {
  private readonly syncQueueService = inject(SyncQueueService);
  private readonly transloco = inject(TranslocoService);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly zone = inject(NgZone);

  @Input()
  public project!: Project;

  /**
   * The card's own element, so the grid can measure it and lift its cover
   * out — the same thing a click on the card does.
   */
  get hostElement(): HTMLElement {
    return this.el.nativeElement;
  }

  /** When true, shows a shared indicator badge on the card */
  @Input()
  public isShared = false;

  /** The owner's username for shared projects */
  @Input()
  public sharedByUsername?: string;

  /** Whether this project is activated on this device */
  @Input()
  public isActivated = true;

  /**
   * Whether activation means anything here. Only a server or cloud profile
   * keeps a copy the device can fall back on; in a browser-only profile the
   * device holds the only one, so there is nothing to activate or drop.
   */
  @Input()
  public activationRequired = false;

  /** Whether the user has pinned this project to the top of the grid */
  @Input()
  public isPinned = false;

  /** Emitted on long-press (~500ms hold) */
  @Output()
  public longPress = new EventEmitter<void>();

  /** Emitted when the user picks "Pin to top" / "Unpin" from the kebab menu */
  @Output()
  public pinToggled = new EventEmitter<void>();

  /** Emitted when the user picks "Download to this device" from the kebab menu */
  @Output()
  public activateRequested = new EventEmitter<void>();

  /** Emitted when the user picks "Deactivate on this device" from the kebab menu */
  @Output()
  public deactivateRequested = new EventEmitter<void>();

  /**
   * Emitted when the user picks "Delete project" from the kebab menu.
   * Only shown for owned (non-shared) projects.
   */
  @Output()
  public deleteRequested = new EventEmitter<void>();

  /** The project's id, for looking up its sync status */
  readonly projectId = input<string>();

  /**
   * Stop click propagation so the surrounding cover-item button doesn't
   * navigate when the kebab trigger or its menu items are interacted with.
   */
  onKebabClick(event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
  }

  /** Emit a request to pin or unpin this project. */
  requestTogglePin(): void {
    this.pinToggled.emit();
  }

  /** Emit a request to activate/download this project to the device. */
  requestActivate(): void {
    this.activateRequested.emit();
  }

  /** Emit a request to deactivate this project on the device. */
  requestDeactivate(): void {
    this.deactivateRequested.emit();
  }

  /** Emit a request to delete this project. */
  requestDelete(): void {
    this.deleteRequested.emit();
  }

  // Long-press tracking
  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private longPressFired = false;
  private startX = 0;
  private startY = 0;
  private activePointerId: number | null = null;

  // Bound handlers for cleanup
  private readonly boundPointerDown = this.onPointerDown.bind(this);
  private readonly boundPointerUp = this.onPointerUp.bind(this);
  private readonly boundPointerMove = this.onPointerMove.bind(this);
  private readonly boundPointerCancel = this.onPointerCancel.bind(this);
  private listenersAttached = false;

  /**
   * Attach long-press listeners. Called once the component initializes.
   * Runs outside Angular zone for performance.
   */
  ngAfterViewInit(): void {
    this.attachLongPressListeners();
  }

  private attachLongPressListeners(): void {
    if (this.listenersAttached) return;
    this.listenersAttached = true;
    const el = this.el.nativeElement;
    this.zone.runOutsideAngular(() => {
      el.addEventListener('pointerdown', this.boundPointerDown);
      el.addEventListener('pointerup', this.boundPointerUp);
      el.addEventListener('pointermove', this.boundPointerMove);
      el.addEventListener('pointercancel', this.boundPointerCancel);
    });
  }

  ngOnDestroy(): void {
    this.cancelLongPress();
    if (this.listenersAttached) {
      const el = this.el.nativeElement;
      el.removeEventListener('pointerdown', this.boundPointerDown);
      el.removeEventListener('pointerup', this.boundPointerUp);
      el.removeEventListener('pointermove', this.boundPointerMove);
      el.removeEventListener('pointercancel', this.boundPointerCancel);
    }
  }

  /** Whether the last interaction was a long-press (to suppress click) */
  wasLongPress(): boolean {
    return this.longPressFired;
  }

  private onPointerDown(event: PointerEvent): void {
    if (!event.isPrimary || event.button !== 0) return;
    this.activePointerId = event.pointerId;
    this.startX = event.clientX;
    this.startY = event.clientY;
    this.longPressFired = false;

    this.longPressTimer = setTimeout(() => {
      this.longPressFired = true;
      this.zone.run(() => this.longPress.emit());
    }, LONG_PRESS_MS);
  }

  private onPointerUp(event: PointerEvent): void {
    if (
      this.activePointerId !== null &&
      event.pointerId !== this.activePointerId
    )
      return;
    this.activePointerId = null;
    this.cancelLongPress();
  }

  private onPointerMove(event: PointerEvent): void {
    if (
      this.activePointerId !== null &&
      event.pointerId !== this.activePointerId
    )
      return;
    if (!this.longPressTimer) return;
    const dx = event.clientX - this.startX;
    const dy = event.clientY - this.startY;
    if (dx * dx + dy * dy > MOVE_THRESHOLD * MOVE_THRESHOLD) {
      this.cancelLongPress();
    }
  }

  private onPointerCancel(): void {
    this.activePointerId = null;
    this.cancelLongPress();
  }

  private cancelLongPress(): void {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  /** Current sync status for this project */
  readonly syncStatus = computed(() => {
    const id = this.projectId();
    return (id && this.syncQueueService.getProjectStatus(id)) || null;
  });

  /** Whether this project is currently syncing */
  readonly isSyncing = computed(() => {
    const status = this.syncStatus();
    if (!status) return false;
    return (
      status.stage !== SyncStage.Queued &&
      status.stage !== SyncStage.Completed &&
      status.stage !== SyncStage.Failed
    );
  });

  /** Whether this project is queued for sync */
  readonly isQueued = computed(() => {
    const status = this.syncStatus();
    return status?.stage === SyncStage.Queued;
  });

  /** Whether sync completed successfully */
  readonly isSynced = computed(() => {
    const status = this.syncStatus();
    return status?.stage === SyncStage.Completed;
  });

  /** Whether sync failed */
  readonly hasFailed = computed(() => {
    const status = this.syncStatus();
    return status?.stage === SyncStage.Failed;
  });

  /** User-friendly label for current sync stage */
  readonly syncStageLabel = computed(() => {
    const status = this.syncStatus();
    if (!status) return '';

    switch (status.stage) {
      case SyncStage.Queued:
        return this.transloco.translate('project.projectCard.sync.waiting');
      case SyncStage.Metadata:
        return this.transloco.translate('project.projectCard.sync.metadata');
      case SyncStage.Elements:
        return this.transloco.translate('project.projectCard.sync.structure');
      case SyncStage.Documents:
        return this.transloco.translate('project.projectCard.sync.documents');
      case SyncStage.Media:
        return this.transloco.translate('project.projectCard.sync.media');
      case SyncStage.Worldbuilding:
        return this.transloco.translate(
          'project.projectCard.sync.worldbuilding'
        );
      case SyncStage.Completed:
        return this.transloco.translate('project.projectCard.sync.synced');
      case SyncStage.Failed:
        return this.failureLabel(status);
      default:
        return '';
    }
  });

  private failureLabel({
    error,
    isCancelled,
    unsynced,
  }: ProjectSyncStatus): string {
    if (isCancelled) {
      return this.transloco.translate('project.projectCard.sync.cancelled');
    }
    // One line for each, see `.sync-label`
    if (unsynced) return this.unsyncedLabels(unsynced).join('\n');
    return error || this.transloco.translate('project.projectCard.sync.failed');
  }

  private unsyncedLabels({ documents, files }: UnsyncedParts): string[] {
    const labels: string[] = [];
    if (documents > 0) {
      labels.push(
        this.transloco.translate(
          documents === 1
            ? 'project.projectCard.sync.documentsMissingOne'
            : 'project.projectCard.sync.documentsMissing',
          { count: documents }
        )
      );
    }
    if (files === null) {
      labels.push(
        this.transloco.translate('project.projectCard.sync.filesUnknown')
      );
    } else if (files > 0) {
      labels.push(
        this.transloco.translate(
          files === 1
            ? 'project.projectCard.sync.filesMissingOne'
            : 'project.projectCard.sync.filesMissing',
          { count: files }
        )
      );
    }
    return labels;
  }
}

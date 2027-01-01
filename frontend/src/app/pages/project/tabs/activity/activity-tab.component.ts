import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ProjectStatsSummaryComponent } from '@components/project-stats-summary/project-stats-summary.component';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import type { Element } from '@inkweld/index';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import type {
  ActivityEventType,
  ProjectActivityEvent,
  ProjectActivityResponse,
} from '@models/activity-event';
import { LoggerService } from '@services/core/logger.service';
import { StorageContextService } from '@services/core/storage-context.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import {
  ActivityFeedService,
  type FeedPageOptions,
} from '@services/stats/activity-feed.service';
import {
  type ActivityDescriptionSegment,
  describeActivityEventSegments,
  elementIdOf,
} from '@utils/activity-event-describe';
import { formatRelativeDate } from '@utils/date-format';
import { firstValueFrom } from 'rxjs';

/**
 * Project-scoped activity feed tab.
 *
 * Shows the append-only audit log of meaningful actions in the current project
 * (document edits, snapshots, comments, publishes, collaborator changes).
 *
 * Online-only: relies on the `/api/v1/activity/projects/...` backend endpoint;
 * offline / unreachable backends surface an error state with retry.
 *
 * Pagination: cursor-based, with what the API says about where the next page
 * begins. Initial page size is 50; "Load more" appends the next page.
 */
@Component({
  selector: 'app-activity-tab',
  templateUrl: './activity-tab.component.html',
  styleUrls: ['./activity-tab.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    TooltipAriaLabelDirective,
    DatePipe,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    TranslocoModule,
    ProjectStatsSummaryComponent,
  ],
})
export class ActivityTabComponent {
  private readonly projectState = inject(ProjectStateService);
  private readonly activityFeed = inject(ActivityFeedService);
  private readonly storageContext = inject(StorageContextService);
  private readonly elementNavigation = inject(ElementNavigationService);
  private readonly logger = inject(LoggerService);
  private readonly transloco = inject(TranslocoService);

  /** Monotonically-increasing token; guards against stale async responses. */
  private requestToken = 0;

  /** Stats summary rendered above the feed; refreshed alongside it. */
  private readonly statsSummary = viewChild(ProjectStatsSummaryComponent);

  /** Loaded events, newest-first. */
  protected readonly events = signal<ProjectActivityEvent[]>([]);
  /** Initial-load spinner. */
  protected readonly loading = signal(false);
  /** Subsequent-page spinner. */
  protected readonly loadingMore = signal(false);
  /** Last error message, if any. */
  protected readonly error = signal<string | null>(null);
  /** Where the next page begins; null when there is none. */
  private readonly nextPage = signal<FeedPageOptions | null>(null);

  protected readonly hasMore = computed(() => this.nextPage() !== null);
  protected readonly isEmpty = computed(
    () => !this.loading() && this.events().length === 0 && !this.error()
  );

  private readonly elementsById = computed(
    () =>
      new Map(
        this.projectState.elements().map(element => [element.id, element])
      )
  );

  constructor() {
    // Load the feed for the active project, which can still be undefined when
    // the component first mounts (e.g. during route transitions). Only another
    // project or the right to see its feed loads it anew: the project itself
    // is replaced at every pin, new title or cover, and whoever reads further
    // down would be back at the top.
    effect(() => {
      this.projectState.projectKey();
      this.storageContext.isLocalMode();
      this.projectState.showActivity();
      untracked(() => void this.loadInitial());
    });
  }

  /** Refresh both the stats summary and the first page of the feed. */
  protected refresh(): void {
    void this.statsSummary()?.reload();
    void this.loadInitial();
  }

  protected async loadInitial(): Promise<void> {
    const token = ++this.requestToken;
    const project = this.projectState.project();
    if (!project?.username || !project.slug) return;
    // The feed lives on the server. The tab is hidden for Browser and Cloud
    // Sync profiles, and for a public link that doesn't share it, but a saved
    // tab or URL can still open it.
    if (this.storageContext.isLocalMode()) return;
    if (!this.projectState.showActivity()) return;

    this.loading.set(true);
    this.loadingMore.set(false);
    this.error.set(null);
    this.events.set([]);
    this.nextPage.set(null);

    try {
      const res = await firstValueFrom(
        this.activityFeed.getProjectActivity(project.username, project.slug, {
          limit: PAGE_SIZE,
        })
      );
      if (token !== this.requestToken) return; // stale response — discard
      this.events.set(res.events);
      this.nextPage.set(pageAfter(res));
    } catch (err) {
      if (token !== this.requestToken) return;
      this.logger.error('ActivityTab', 'Failed to load activity feed', err);
      this.error.set(
        this.transloco.translate('project.activity.loadFailedHint')
      );
    } finally {
      if (token === this.requestToken) this.loading.set(false);
    }
  }

  protected async loadMore(): Promise<void> {
    const token = this.requestToken;
    const page = this.nextPage();
    const project = this.projectState.project();
    if (!page || !project?.username || !project.slug) return;
    if (this.storageContext.isLocalMode()) return;

    this.loadingMore.set(true);
    try {
      const res = await firstValueFrom(
        this.activityFeed.getProjectActivity(
          project.username,
          project.slug,
          page
        )
      );
      // The list that this page goes on with was replaced by a newer one
      if (token !== this.requestToken) return;
      this.events.update(curr => [...curr, ...res.events]);
      this.nextPage.set(pageAfter(res));
    } catch (err) {
      this.logger.error('ActivityTab', 'Failed to load more activity', err);
    } finally {
      if (token === this.requestToken) this.loadingMore.set(false);
    }
  }

  protected formatTime(unixMs: number): string {
    return formatRelativeDate(unixMs, this.transloco.getActiveLang());
  }

  protected iconFor(type: ActivityEventType): string {
    return ACTIVITY_ICONS[type] ?? 'circle';
  }

  /**
   * Segment a single event's description. The `'entity'` segment becomes a
   * clickable element link; all other segments render as plain text.
   */
  protected describeSegments(
    event: ProjectActivityEvent
  ): ActivityDescriptionSegment[] {
    return describeActivityEventSegments(
      event,
      (k, p) => this.transloco.translate(k, p),
      this.elementFor(event)
    );
  }

  /**
   * Whether `event` references an element that can be navigated to from the
   * project tree (i.e. an element id that resolves to a live element). Only
   * these render as links; deleted elements stay plain text.
   */
  protected isElementLinked(event: ProjectActivityEvent): boolean {
    return this.elementFor(event) !== undefined;
  }

  /** Resolve the live element for `event`, if it still exists. */
  protected elementFor(event: ProjectActivityEvent): Element | undefined {
    const id = elementIdOf(event);
    return id === null ? undefined : this.elementsById().get(id);
  }

  /** Open the referenced element in a tab and navigate to it. */
  protected openElement(
    event: ProjectActivityEvent,
    eventClick: MouseEvent
  ): void {
    eventClick.preventDefault();
    eventClick.stopPropagation();
    const element = this.elementFor(event);
    if (element) this.elementNavigation.openElement(element);
  }

  /**
   * CSS modifier class used to style the element-ref chip, mirroring the
   * normal editor (e.g. `element-ref--folder`, `element-ref--worldbuilding`).
   */
  protected elementTypeClass(event: ProjectActivityEvent): string {
    const type = this.elementFor(event)?.type;
    if (!type) return 'item';
    return String(type).toLowerCase();
  }
}

/** How many events "Load more" and the first page bring. */
const PAGE_SIZE = 50;

/** The page that goes on where `res` ends; null when that was the last one. */
function pageAfter({
  nextBefore,
  nextBeforeId,
}: ProjectActivityResponse): FeedPageOptions | null {
  if (nextBefore === null) return null;
  return {
    limit: PAGE_SIZE,
    before: nextBefore,
    ...(nextBeforeId && { beforeId: nextBeforeId }),
  };
}

const ACTIVITY_ICONS: Record<ActivityEventType, string> = {
  document_edit: 'edit',
  snapshot_created: 'photo_camera',
  comment_thread_created: 'comment',
  comment_reply_added: 'reply',
  file_published: 'publish',
  collaborator_invited: 'person_add',
  collaborator_joined: 'how_to_reg',
  collaborator_role_changed: 'admin_panel_settings',
  collaborator_removed: 'person_remove',
  element_created: 'add_circle',
  element_renamed: 'drive_file_rename_outline',
  element_deleted: 'delete',
  elements_reorganized: 'low_priority',
  relationship_created: 'account_tree',
  relationship_deleted: 'link_off',
  element_tagged: 'label',
  worldbuilding_updated: 'public',
};

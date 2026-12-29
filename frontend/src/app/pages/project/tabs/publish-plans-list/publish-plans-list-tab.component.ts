import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  createDefaultPublishPlan,
  createNovelPublishPlan,
  defaultAuthorName,
  PublishFormat,
  type PublishPlan,
  uniquePlanName,
} from '@models/publish-plan';
import { type PublishedFile } from '@models/published-file';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { PublicProjectContextService } from '@services/core/public-project-context.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { PublishedFilesService } from '@services/publish/published-files.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { VisualNovelService } from '@services/visual-novel/visual-novel.service';
import { projectRouteCommands } from '@utils/tab-route';

import { FileSizePipe } from '../../../../pipes/file-size.pipe';

@Component({
  selector: 'app-publish-plans-list-tab',
  templateUrl: './publish-plans-list-tab.component.html',
  styleUrls: ['./publish-plans-list-tab.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    TooltipAriaLabelDirective,
    MatButtonModule,
    MatIconModule,
    MatMenuModule,
    MatTooltipModule,
    FileSizePipe,
    TranslocoModule,
  ],
})
export class PublishPlansListTabComponent {
  protected readonly projectState = inject(ProjectStateService);
  private readonly userService = inject(UnifiedUserService);
  private readonly router = inject(Router);
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly publishedFilesService = inject(PublishedFilesService);
  private readonly transloco = inject(TranslocoService);
  private readonly visualNovels = inject(VisualNovelService);

  /** All publish plans */
  protected plans = computed(() => this.projectState.publishPlans());

  /** Visual novels that no plan publishes yet, for those who can add one. */
  protected readonly novelsWithoutPlan = computed(() => {
    if (!this.projectState.canWrite()) return [];
    const planned = new Set(
      this.plans()
        .filter(({ format }) => format === PublishFormat.VISUAL_NOVEL)
        .map(plan => this.visualNovels.novelOfPlan(plan)?.element.id)
    );
    return this.visualNovels
      .novels()
      .map(({ element }) => element)
      .filter(({ id }) => !planned.has(id));
  });

  /** The project's published files, as last loaded */
  private readonly publishedFiles = signal<PublishedFile[]>([]);

  /** Published files grouped by plan ID, newest first */
  protected publishHistory = computed(() =>
    this.groupByPlan(this.publishedFiles(), this.plans())
  );

  /** Loading state for history */
  protected historyLoading = signal(false);

  /** Currently expanded plan ID for history */
  protected expandedPlanId = signal<string | null>(null);

  /** `username/slug` of the open project, once it has loaded */
  private readonly projectKey = computed(() => {
    const project = this.projectState.project();
    return project ? `${project.username}/${project.slug}` : null;
  });

  constructor() {
    // On a page reload the project arrives after this tab is created.
    effect(() => {
      const projectKey = this.projectKey();
      if (!projectKey) return;
      untracked(() => {
        this.loadPublishHistory(projectKey).catch(() => {});
      });
    });
  }

  private async loadPublishHistory(projectKey: string): Promise<void> {
    this.historyLoading.set(true);
    try {
      this.publishedFiles.set(
        await this.publishedFilesService.loadFiles(projectKey)
      );
    } finally {
      this.historyLoading.set(false);
    }
  }

  private groupByPlan(
    files: readonly PublishedFile[],
    plans: readonly PublishPlan[]
  ): Map<string, PublishedFile[]> {
    const grouped = new Map<string, PublishedFile[]>();
    // Older files predate planId; they fall back to matching by plan
    // name, but only when exactly one plan carries that name.
    const nameCounts = new Map<string, number>();
    for (const plan of plans) {
      nameCounts.set(plan.name, (nameCounts.get(plan.name) ?? 0) + 1);
    }
    const plansByName = new Map(
      plans.filter(p => nameCounts.get(p.name) === 1).map(p => [p.name, p.id])
    );
    for (const file of files) {
      const key =
        file.planId ||
        (file.planName && plansByName.get(file.planName)) ||
        file.planName ||
        'Unknown';
      const existing = grouped.get(key) ?? [];
      existing.push(file);
      grouped.set(key, existing);
    }
    // Sort each group by date descending
    for (const [key, group] of grouped) {
      const sorted = [...group].sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      grouped.set(key, sorted);
    }
    return grouped;
  }

  /** Make a plan for a book, or for the visual novel that is given. */
  createPublishPlan(novel?: { id: string; name: string }): void {
    if (!this.projectState.canWrite()) return;
    const project = this.projectState.project();
    if (!project) return;

    const author = defaultAuthorName(
      this.userService.currentUser(),
      project.username ?? 'Unknown Author'
    );
    const plan = novel
      ? createNovelPublishPlan(novel, author)
      : createDefaultPublishPlan(project.title ?? 'Untitled', author);
    plan.name = uniquePlanName(plan.name, this.projectState.publishPlans());
    this.projectState.createPublishPlan(plan);
    this.openPublishPlan(plan);
  }

  openPublishPlan(plan: PublishPlan): void {
    const project = this.projectState.project();
    if (!project) return;

    this.projectState.openPublishPlan(plan);
    this.router
      .navigate([
        ...projectRouteCommands(project, this.publicContext.active()),
        'publish-plan',
        plan.id,
      ])
      .catch(() => {});
  }

  async deletePublishPlan(event: Event, plan: PublishPlan): Promise<void> {
    event.stopPropagation();
    if (!this.projectState.canWrite()) return;

    const confirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.transloco.translate('publish.plansList.deleteDialogTitle'),
      message: this.transloco.translate(
        'publish.plansList.deleteDialogMessage',
        { name: plan.name }
      ),
      confirmText: this.transloco.translate('delete'),
      cancelText: this.transloco.translate('cancel'),
    });

    if (confirmed) {
      this.projectState.deletePublishPlan(plan.id);
      this.snackBar.open(
        this.transloco.translate('publish.plansList.deletedSnackbar', {
          name: plan.name,
        }),
        this.transloco.translate('close'),
        { duration: 3000 }
      );
    }
  }

  toggleHistory(planId: string): void {
    this.expandedPlanId.update(current => (current === planId ? null : planId));
  }

  getHistoryForPlan(planId: string): PublishedFile[] {
    return this.publishHistory().get(planId) ?? [];
  }

  /** Most recent published file for a plan, if any (history is date-desc). */
  lastPublished(planId: string): PublishedFile | null {
    return this.getHistoryForPlan(planId)[0] ?? null;
  }

  /** The visual novel that a plan publishes; null for a plan of a book. */
  protected novelName(plan: PublishPlan): string | null {
    if (plan.format !== PublishFormat.VISUAL_NOVEL) return null;
    return (
      this.visualNovels.novelOfPlan(plan)?.element.name ??
      this.transloco.translate('publish.plansList.noNovel')
    );
  }

  /** Material icon representing an output format */
  getFormatIcon(format: string): string {
    switch (format as PublishFormat) {
      case PublishFormat.EPUB:
        return 'book';
      case PublishFormat.PDF_SIMPLE:
        return 'picture_as_pdf';
      case PublishFormat.HTML:
        return 'code';
      case PublishFormat.HTML_SITE:
        return 'web';
      case PublishFormat.VISUAL_NOVEL:
        return 'theater_comedy';
      case PublishFormat.MARKDOWN:
        return 'description';
      default:
        return 'insert_drive_file';
    }
  }

  formatDate(dateString: string): string {
    return new Date(dateString).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  formatFormatName(format: string): string {
    const names: Record<string, string> = {
      [PublishFormat.EPUB]: 'EPUB',
      [PublishFormat.PDF_SIMPLE]: 'PDF',
      [PublishFormat.HTML]: 'HTML',
      [PublishFormat.HTML_SITE]: 'Website',
      [PublishFormat.VISUAL_NOVEL]: 'Visual novel',
      [PublishFormat.MARKDOWN]: 'Markdown',
    };
    return names[format] || format;
  }
}

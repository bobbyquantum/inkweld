import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  type OnDestroy,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute } from '@angular/router';
import { DocumentBreadcrumbsComponent } from '@components/document-breadcrumbs/document-breadcrumbs.component';
import { TabPresenceIndicatorComponent } from '@components/tab-presence-indicator/tab-presence-indicator.component';
import {
  coerceValue,
  type StoryIssue,
  toVariableName,
} from '@inkweld/visual-novel';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { LoggerService } from '@services/core/logger.service';
import { PresenceService } from '@services/presence/presence.service';
import {
  type ExportedNovel,
  NovelExportService,
} from '@services/visual-novel/novel-export.service';

import { NovelCastComponent } from './cast/novel-cast.component';
import { NovelLookComponent } from './look/novel-look.component';
import { NovelMapComponent } from './map/novel-map.component';
import {
  DESIGNER_VIEWS,
  type DesignerView,
  NovelDesignerStore,
} from './novel-designer.store';
import { NovelPlayComponent } from './play/novel-play.component';
import { NovelStateComponent } from './state/novel-state.component';

/** Where a visual novel is put together from its conversations. */
@Component({
  selector: 'app-visual-novel-tab',
  imports: [
    DocumentBreadcrumbsComponent,
    MatIconModule,
    NovelCastComponent,
    NovelLookComponent,
    NovelMapComponent,
    NovelPlayComponent,
    NovelStateComponent,
    TabPresenceIndicatorComponent,
    TranslocoModule,
  ],
  providers: [NovelDesignerStore],
  templateUrl: './visual-novel-tab.component.html',
  styleUrls: ['./novel-form.scss', './visual-novel-tab.component.scss'],
  host: { '(document:visibilitychange)': 'storeFocusedField()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VisualNovelTabComponent implements OnDestroy {
  protected readonly store = inject(NovelDesignerStore);
  private readonly exporter = inject(NovelExportService);
  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly presence = inject(PresenceService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);
  private readonly logger = inject(LoggerService);

  protected readonly views = DESIGNER_VIEWS;
  protected readonly showsIssues = signal(false);
  protected readonly exporting = signal(false);

  protected readonly presenceLocation = computed(() => {
    const elementId = this.store.elementId();
    return elementId ? { kind: 'visual-novel' as const, elementId } : null;
  });

  /** "3 chapters, 1,240 words, 6 endings" */
  protected readonly summary = computed(() => {
    const built = this.store.built();
    if (!built) return [];
    const words = built.graph.nodes.reduce((sum, n) => sum + n.words, 0);
    return [
      this.counted('chapter', built.story.chapters.length),
      this.counted('words', words),
      this.counted('ending', built.graph.endings.length),
    ].filter(Boolean);
  });

  protected readonly issues = computed(() => {
    const chapters = this.store.built()?.story.chapters ?? [];
    return this.store.issues().map(issue => ({
      ...issue,
      text: this.transloco.translate(`visualNovel.issues.${issue.code}`, {
        detail: issue.detail ?? '',
      }),
      // A chapter that is missing is not in the story; its name is the detail.
      chapter:
        chapters.find(({ id }) => id === issue.chapterId)?.title ??
        (issue.code === 'missingChapter' ? (issue.detail ?? '') : ''),
    }));
  });
  protected readonly hasErrors = computed(() =>
    this.store.issues().some(({ severity }) => severity === 'error')
  );

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed())
      .subscribe(params => this.store.elementId.set(params.get('tabId') ?? ''));
    effect(() => this.presence.setActiveLocation(this.presenceLocation()));
  }

  ngOnDestroy(): void {
    this.presence.setActiveLocation(null);
  }

  /**
   * Fields store what was typed when they lose the focus, which doesn't happen
   * when the page is closed, reloaded or put away by a phone.
   */
  protected storeFocusedField(): void {
    const field = document.activeElement;
    if (document.visibilityState !== 'hidden') return;
    if (field instanceof HTMLInputElement && this.host.contains(field)) {
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  /** Arrow keys move between the views, as in any row of tabs. */
  protected onTabKey(event: KeyboardEvent, view: DesignerView): void {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    const count = this.views.length;
    const next = this.views[(this.views.indexOf(view) + by + count) % count];
    this.store.view.set(next);
    document.getElementById(`novel-tab-${next}`)?.focus();
  }

  protected openIssue(issue: StoryIssue): void {
    if (issue.chapterId) {
      this.store.openPlace(issue.chapterId, issue.passageId);
    }
  }

  /**
   * Make a variable the story already uses. `wording` is its name, or a label
   * that the text has in braces.
   */
  protected define(wording: string): void {
    const name = toVariableName(wording);
    this.store.update(config => ({
      ...config,
      variables: [
        ...config.variables,
        {
          name,
          type: 'number',
          initial: coerceValue('', 'number'),
          label: name === wording ? '' : wording,
          shown: false,
          ask: false,
        },
      ],
    }));
    this.store.view.set('state');
  }

  protected async export(): Promise<void> {
    const novel = this.store.novel();
    if (!novel || this.exporting()) return;
    this.exporting.set(true);
    try {
      this.announce(await this.exporter.export(novel));
    } catch (error) {
      this.logger.error('VisualNovel', 'Export failed', error);
      this.say(this.exportText('failed'));
    } finally {
      this.exporting.set(false);
    }
  }

  private announce(exported: ExportedNovel): void {
    const { file, missingPictures, novel, warnings } = exported;
    const chapters = novel.issues
      .filter(({ code, detail }) => code === 'missingChapter' && detail)
      .map(({ detail }) => detail)
      .join(', ');
    const count = missingPictures.length;
    const flaws = [
      chapters ? this.exportText('withoutText', { chapters }) : '',
      count > 0 ? this.exportText('withoutPictures', { count }) : '',
      warnings.length > 0 ? this.exportText('offline') : '',
    ].filter(Boolean);
    const { name } = file;
    this.say(
      flaws.length > 0
        ? [this.exportText('doneBut', { name }), ...flaws].join(' ')
        : this.exportText('done', { name }),
      flaws.length > 0 ? 15000 : 7000
    );
  }

  private exportText(key: string, params?: Record<string, unknown>): string {
    return this.transloco.translate(`visualNovel.export.${key}`, params);
  }

  private say(text: string, duration = 7000): void {
    this.snackBar.open(text, undefined, { duration });
  }

  /** `key` names the singular; its plural is the key with an "s". */
  private counted(key: string, count: number): string {
    if (count === 0) return '';
    const plural = key.endsWith('s') ? key : `${key}s`;
    return this.transloco.translate(
      `visualNovel.summary.${count === 1 ? key : plural}`,
      {
        count: count.toLocaleString(this.transloco.getActiveLang()),
      }
    );
  }
}

import { DatePipe, NgClass } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import {
  MatPaginatorModule,
  type PageEvent,
} from '@angular/material/paginator';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  ImageViewerDialogComponent,
  type ImageViewerDialogData,
} from '@dialogs/image-viewer-dialog/image-viewer-dialog.component';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import {
  AdminImageAuditsService,
  type ImageAuditStats,
  type ImageGenerationAudit,
} from 'api-client';
import { firstValueFrom, Subject } from 'rxjs';
import { debounceTime, distinctUntilChanged } from 'rxjs/operators';

@Component({
  selector: 'app-admin-image-audits',
  imports: [
    TooltipAriaLabelDirective,
    DatePipe,
    NgClass,
    MatButtonModule,
    MatCardModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatPaginatorModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatSnackBarModule,
    MatTableModule,
    MatTooltipModule,
    TranslocoModule,
  ],
  templateUrl: './image-audits.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './image-audits.component.scss',
})
export class AdminImageAuditsComponent implements OnInit {
  private readonly auditService = inject(AdminImageAuditsService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  private readonly transloco = inject(TranslocoService);

  readonly isLoading = signal(false);
  readonly loadFailed = signal(false);
  readonly audits = signal<ImageGenerationAudit[]>([]);
  readonly stats = signal<ImageAuditStats | null>(null);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly limit = signal(25);

  // Filters
  readonly statusFilter = signal<'success' | 'moderated' | ''>('');
  readonly searchQuery = signal('');
  private readonly searchSubject = new Subject<string>();

  readonly displayedColumns = [
    'createdAt',
    'username',
    'profileName',
    'prompt',
    'creditCost',
    'status',
    'actions',
  ];

  private auditsRequest = 0;

  ngOnInit(): void {
    this.searchSubject
      .pipe(debounceTime(300), distinctUntilChanged())
      .subscribe(query => {
        this.searchQuery.set(query);
        this.page.set(1);
        void this.loadAudits();
      });

    void this.loadAudits();
    void this.loadStats();
  }

  async loadAudits(): Promise<void> {
    // The filters stay usable while loading: only the latest request counts
    const request = ++this.auditsRequest;
    this.isLoading.set(true);
    this.loadFailed.set(false);
    try {
      const result = await firstValueFrom(
        this.auditService.adminListImageAudits(
          undefined, // userId
          undefined, // profileId
          this.statusFilter() || undefined, // status
          undefined, // startDate
          undefined, // endDate
          this.searchQuery() || undefined, // search
          this.page(), // page
          this.limit() // limit
        )
      );
      if (request !== this.auditsRequest) return;
      this.audits.set(result.audits);
      this.total.set(result.total);
    } catch (err) {
      console.error('Failed to load audits:', err);
      if (request === this.auditsRequest) this.loadFailed.set(true);
    } finally {
      if (request === this.auditsRequest) this.isLoading.set(false);
    }
  }

  async loadStats(): Promise<void> {
    try {
      const stats = await firstValueFrom(
        this.auditService.adminGetImageAuditStats()
      );
      this.stats.set(stats);
    } catch (err) {
      console.error('Failed to load stats:', err);
    }
  }

  onSearchInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.searchSubject.next(value);
  }

  clearSearch(): void {
    this.searchSubject.next('');
  }

  onStatusFilterChange(status: '' | 'success' | 'moderated'): void {
    this.statusFilter.set(status);
    this.page.set(1);
    void this.loadAudits();
  }

  onPageChange(event: PageEvent): void {
    this.page.set(event.pageIndex + 1);
    this.limit.set(event.pageSize);
    void this.loadAudits();
  }

  truncatePrompt(prompt: string, maxLength = 80): string {
    if (prompt.length <= maxLength) return prompt;
    return prompt.substring(0, maxLength) + '...';
  }

  viewOutputImages(audit: ImageGenerationAudit): void {
    if (!audit.outputImageUrls || audit.outputImageUrls.length === 0) {
      this.snackBar.open(
        this.transloco.translate('admin.imageAudits.noOutputImages'),
        this.transloco.translate('dismiss'),
        { duration: 2000 }
      );
      return;
    }

    this.dialog.open<ImageViewerDialogComponent, ImageViewerDialogData>(
      ImageViewerDialogComponent,
      {
        data: {
          imageUrl: audit.outputImageUrls[0],
          fileName: `Generated Image - ${audit.profileName}`,
        },
        maxWidth: '90vw',
        maxHeight: '90vh',
      }
    );
  }

  refresh(): void {
    void this.loadAudits();
    void this.loadStats();
  }
}

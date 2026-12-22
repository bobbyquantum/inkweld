import { BreakpointObserver, Breakpoints } from '@angular/cdk/layout';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  type OnDestroy,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogClose,
  MatDialogContent,
  MatDialogRef,
  MatDialogTitle,
} from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoModule } from '@jsverse/transloco';
import { StorageContextService } from '@services/core/storage-context.service';
import { Subject, takeUntil } from 'rxjs';

import { AccountSettingsComponent } from './tabs/account-settings/account-settings.component';
import { AppearanceSettingsComponent } from './tabs/appearance-settings/appearance-settings.component';
import { AuthorizedAppsComponent } from './tabs/authorized-apps/authorized-apps.component';
import { GeneralSettingsComponent } from './tabs/general-settings/general-settings.component';
import { ProjectSettingsComponent } from './tabs/project-settings/project-settings.component';
import { ProjectTreeSettingsComponent } from './tabs/project-tree-settings/project-tree-settings.component';

const CATEGORIES = [
  'account',
  'general',
  'appearance',
  'authorized-apps',
  'project-tree',
  'project',
] as const;
export type SettingsCategory = (typeof CATEGORIES)[number];

export interface UserSettingsDialogData {
  /** Tab to open on; defaults to the account tab. */
  selectedCategory?: SettingsCategory;
}

@Component({
  selector: 'app-user-settings-dialog',
  imports: [
    MatDialogTitle,
    MatDialogContent,
    MatDialogClose,
    MatDividerModule,
    MatListModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    TranslocoModule,
    AccountSettingsComponent,
    GeneralSettingsComponent,
    AppearanceSettingsComponent,
    AuthorizedAppsComponent,
    ProjectTreeSettingsComponent,
    ProjectSettingsComponent,
  ],
  templateUrl: './user-settings-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './user-settings-dialog.component.scss',
})
export class UserSettingsDialogComponent implements OnInit, OnDestroy {
  private readonly breakpointObserver = inject(BreakpointObserver);
  protected readonly dialogRef = inject<
    MatDialogRef<UserSettingsDialogComponent>
  >(MatDialogRef, { optional: true });
  private readonly data = inject<UserSettingsDialogData | null>(
    MAT_DIALOG_DATA,
    { optional: true }
  );

  /**
   * Authorized apps are OAuth sessions on an Inkweld Server: Browser and
   * Cloud Sync profiles have none, and must not ask a server for them.
   */
  readonly isServerMode = inject(StorageContextService).isServerMode;

  selectedCategory: SettingsCategory = this.initialCategory();
  previousCategory: SettingsCategory = this.selectedCategory;
  // Signal required: BreakpointObserver does not notify the zoneless
  // scheduler (it wraps emissions in NgZone.run, a no-op in zoneless), so a
  // plain property would go stale when the viewport crosses a breakpoint
  // while the dialog is open.
  readonly isMobile = signal(false);
  private readonly destroyed = new Subject<void>();

  ngOnInit() {
    this.breakpointObserver
      .observe([Breakpoints.HandsetPortrait, Breakpoints.TabletPortrait])
      .pipe(takeUntil(this.destroyed))
      .subscribe(result => {
        this.isMobile.set(result.matches);
      });
  }

  ngOnDestroy() {
    this.destroyed.next();
    this.destroyed.complete();
  }

  private initialCategory(): SettingsCategory {
    const requested = this.data?.selectedCategory ?? 'account';
    if (requested === 'authorized-apps' && !this.isServerMode()) {
      return 'account';
    }
    return requested;
  }

  selectCategory(category: SettingsCategory) {
    this.previousCategory = this.selectedCategory;
    this.selectedCategory = category;
  }

  getEnterAnimationClass() {
    // The first panel appears with the dialog, so it does not slide in.
    if (this.selectedCategory === this.previousCategory) return 'no-slide';
    const currentIndex = CATEGORIES.indexOf(this.selectedCategory);
    const previousIndex = CATEGORIES.indexOf(this.previousCategory);
    return currentIndex > previousIndex
      ? 'slide-from-bottom'
      : 'slide-from-top';
  }

  getLeaveAnimationClass() {
    const currentIndex = CATEGORIES.indexOf(this.selectedCategory);
    const previousIndex = CATEGORIES.indexOf(this.previousCategory);
    return currentIndex > previousIndex ? 'slide-to-top' : 'slide-to-bottom';
  }
}

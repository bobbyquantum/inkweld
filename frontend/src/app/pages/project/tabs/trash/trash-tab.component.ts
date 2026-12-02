import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TooltipAriaLabelDirective } from '@directives/tooltip-aria-label.directive';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { type TrashEntry } from '@models/trash';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { ProjectStateService } from '@services/project/project-state.service';

import { TreeNodeIconComponent } from '../../../../components/project-tree/components/tree-node-icon/tree-node-icon.component';

/** How long the snackbars on this page stay up */
const SNACKBAR_DURATION_MS = 4000;

/**
 * The project Trash: what writers deleted from the tree, with Restore,
 * Delete permanently and Empty Trash. Moving to the Trash keeps everything
 * (documents, relationships, canvas links, pins); only deleting from here
 * cleans those up, so this is where the "cannot be undone" warning lives.
 */
@Component({
  selector: 'app-trash-tab',
  templateUrl: './trash-tab.component.html',
  styleUrls: ['./trash-tab.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    TooltipAriaLabelDirective,
    TranslocoModule,
    TreeNodeIconComponent,
  ],
})
export class TrashTabComponent {
  protected readonly projectState = inject(ProjectStateService);
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  protected readonly entries = this.projectState.trashEntries;

  private readonly liveIds = computed(
    () => new Set(this.projectState.elements().map(e => e.id))
  );

  /**
   * Number of elements inside a trashed subtree that are still in the Trash
   * (its root excluded). When an older build put the root back without some
   * of its contents, that is what is left to restore.
   */
  protected itemCount(entry: TrashEntry): number {
    const live = this.liveIds();
    const missing = entry.elements.filter(e => !live.has(e.id)).length;
    return live.has(entry.id) ? missing : missing - 1;
  }

  protected async restore(entry: TrashEntry): Promise<void> {
    if (!this.projectState.canWrite()) return;
    const outcome = await this.projectState.restoreFromTrash(entry.id);
    if (outcome.status === 'failed') {
      this.notify('project.trash.restoreFailed');
    } else if (outcome.status === 'restored') {
      this.notify(
        outcome.plan.movedToRoot
          ? 'project.trash.restoredToRoot'
          : 'project.trash.restored',
        { name: outcome.plan.root.name }
      );
    }
  }

  protected async deletePermanently(entry: TrashEntry): Promise<void> {
    if (!this.projectState.canWrite()) return;
    const name = entry.elements[0].name;
    const project = this.projectKey();
    const confirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.transloco.translate('project.trash.confirmDeleteTitle'),
      message: this.transloco.translate('project.trash.confirmDeleteMessage', {
        name,
      }),
      confirmText: this.transloco.translate('project.trash.deletePermanently'),
      cancelText: this.transloco.translate('cancel'),
    });
    if (!confirmed || !this.isStillProject(project)) return;
    if (await this.projectState.deleteFromTrash([entry.id])) {
      this.notify('project.trash.deleted', { name });
    } else {
      this.notify('project.trash.deleteFailed');
    }
  }

  protected async emptyTrash(): Promise<void> {
    if (!this.projectState.canWrite() || this.entries().length === 0) return;
    const project = this.projectKey();
    const confirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.transloco.translate('project.trash.confirmEmptyTitle'),
      message: this.transloco.translate('project.trash.confirmEmptyMessage'),
      confirmText: this.transloco.translate('project.trash.emptyTrash'),
      cancelText: this.transloco.translate('cancel'),
    });
    if (!confirmed || !this.isStillProject(project)) return;
    if (await this.projectState.emptyTrash()) {
      this.notify('project.trash.emptied');
    } else {
      this.notify('project.trash.deleteFailed');
    }
  }

  /** The project this page is showing, as `username/slug`. */
  private projectKey(): string | null {
    const project = this.projectState.project();
    return project ? `${project.username}/${project.slug}` : null;
  }

  /**
   * True when the project a confirmation was opened for is still the one
   * loaded: the dialog is async, and acting after a project switch would
   * delete from the other project's Trash.
   */
  private isStillProject(key: string | null): boolean {
    return key !== null && this.projectKey() === key;
  }

  private notify(key: string, params?: Record<string, string>): void {
    this.snackBar.open(
      this.transloco.translate(key, params),
      this.transloco.translate('close'),
      { duration: SNACKBAR_DURATION_MS }
    );
  }
}

import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslocoModule, TranslocoService } from '@jsverse/transloco';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { LoggerService } from '@services/core/logger.service';
import {
  type AsideCopy,
  ProjectCopiesService,
} from '@services/local/project-copies.service';
import { LeftCopiesService } from '@services/sync/left-copies.service';

/** What has to be typed before something that exists only here is deleted. */
const TYPED_ANSWER = 'DELETE';

/**
 * Home-screen cards for copies of projects that the server doesn't have any
 * more, and that may hold something that never got there. They can't be opened:
 * the writer makes a new project of a copy, or deletes it from this device.
 */
@Component({
  selector: 'app-left-copies',
  imports: [MatButtonModule, MatIconModule, TranslocoModule],
  templateUrl: './left-copies.component.html',
  styleUrl: '../moved-projects-banner/moved-projects-banner.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LeftCopiesComponent {
  private readonly dialogGateway = inject(DialogGatewayService);
  private readonly leftCopies = inject(LeftCopiesService);
  private readonly logger = inject(LoggerService);
  private readonly projectCopies = inject(ProjectCopiesService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  protected readonly copies = this.projectCopies.asideCopies;

  /** The key of the copy that a project is being made of. */
  protected readonly keeping = signal<string | null>(null);

  protected async keep(copy: AsideCopy): Promise<void> {
    if (this.keeping()) return;
    this.keeping.set(copy.projectKey);
    try {
      const { title } = await this.leftCopies.keep(copy);
      this.say('kept', title);
    } catch (error) {
      this.logger.error('LeftCopies', 'Could not make a project', error);
      this.say('keepFailed', copy.aside.title);
    } finally {
      this.keeping.set(null);
    }
  }

  protected async remove(copy: AsideCopy): Promise<void> {
    const { projectKey, aside } = copy;
    if (this.keeping() === projectKey) return;
    const isConfirmed = await this.dialogGateway.openConfirmationDialog({
      title: this.text('removeTitle'),
      message: this.text('removeMessage', aside.title),
      confirmText: this.transloco.translate('delete'),
      cancelText: this.transloco.translate('cancel'),
      requireConfirmationText: TYPED_ANSWER,
    });
    if (!isConfirmed || (await this.projectCopies.removeAside(copy))) return;
    this.say('removeRefused', aside.title);
  }

  private text(key: string, title?: string): string {
    return this.transloco.translate(`home.leftCopies.${key}`, { title });
  }

  private say(key: string, title: string): void {
    this.snackBar.open(
      this.text(key, title),
      this.transloco.translate('dismiss'),
      { duration: 6000 }
    );
  }
}

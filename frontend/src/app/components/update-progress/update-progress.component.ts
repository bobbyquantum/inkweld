import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoModule } from '@jsverse/transloco';
import { UpdateService } from '@services/core/update.service';

/**
 * A small card in the corner while a new version downloads. The update dialog
 * takes over once it is ready.
 */
@Component({
  selector: 'app-update-progress',
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    TranslocoModule,
  ],
  templateUrl: './update-progress.component.html',
  styleUrl: './update-progress.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UpdateProgressComponent {
  private readonly updateService = inject(UpdateService);

  /** The build whose card was closed; the next one shows again. */
  private readonly hiddenHash = signal<string | null>(null);

  protected readonly download = computed(() => {
    const download = this.updateService.download();
    return download?.hash === this.hiddenHash() ? null : download;
  });

  /**
   * Null shows a moving bar. So does 100: the files are here, but the worker
   * still has to check and store them.
   */
  protected readonly percent = computed(() => {
    const progress = this.download()?.progress ?? null;
    return progress === 100 ? null : progress;
  });

  protected hide(): void {
    this.hiddenHash.set(this.download()?.hash ?? null);
  }
}

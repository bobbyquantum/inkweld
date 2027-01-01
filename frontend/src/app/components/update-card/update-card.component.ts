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
 * A small card in the corner about a new version: first that it downloads,
 * then that it is ready. It never takes the focus, because people are writing
 * when it appears.
 */
@Component({
  selector: 'app-update-card',
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    TranslocoModule,
  ],
  templateUrl: './update-card.component.html',
  styleUrl: './update-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UpdateCardComponent {
  private readonly updateService = inject(UpdateService);

  /** The download that was hidden; the card comes back when it is ready. */
  private readonly hiddenDownload = signal<string | null>(null);

  protected readonly download = computed(() => {
    const download = this.updateService.download();
    return download?.hash === this.hiddenDownload() ? null : download;
  });

  /** A newer build that downloads takes the place of one that is ready. */
  protected readonly card = computed(
    () => this.download() ?? this.updateService.ready()
  );

  protected readonly titleKey = computed(() => {
    const state = this.download() ? 'downloading' : 'ready';
    return `app.updateCard.${state}${this.card()?.version ? 'Version' : ''}`;
  });

  /**
   * Null shows a moving bar. So does 100: the files are here, but the worker
   * still has to check and store them.
   */
  protected readonly percent = computed(() => {
    const progress = this.download()?.progress ?? null;
    return progress === 100 ? null : progress;
  });

  protected install(): void {
    this.updateService.showUpdate();
  }

  protected hide(): void {
    const download = this.download();
    if (download) {
      this.hiddenDownload.set(download.hash);
      return;
    }
    const ready = this.updateService.ready();
    if (ready) this.updateService.dismissUpdate(ready.hash);
  }
}

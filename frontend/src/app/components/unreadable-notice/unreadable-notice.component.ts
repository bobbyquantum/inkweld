import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoModule } from '@jsverse/transloco';
import { SetupService } from '@services/core/setup.service';

/**
 * Takes the place of something that this browser has stored and can't read,
 * so that nobody takes it for empty and writes it anew. Further buttons go
 * into its content.
 */
@Component({
  selector: 'app-unreadable-notice',
  imports: [MatButtonModule, MatIconModule, TranslocoModule],
  templateUrl: './unreadable-notice.component.html',
  styleUrl: './unreadable-notice.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UnreadableNoticeComponent {
  readonly what = input.required<'project' | 'document' | 'entry'>();

  protected readonly titleKey = computed(() => {
    switch (this.what()) {
      case 'project':
        return 'app.unreadable.projectTitle';
      case 'document':
        return 'app.unreadable.documentTitle';
      case 'entry':
        return 'app.unreadable.entryTitle';
    }
  });

  protected readonly hintKey =
    inject(SetupService).getMode() === 'server'
      ? 'app.unreadable.serverHint'
      : 'app.unreadable.hint';

  /**
   * Loads the page: in Safari, up to version 26.4, a page whose databases the
   * system has closed can't open them again.
   */
  protected tryAgain(): void {
    globalThis.location.reload();
  }
}

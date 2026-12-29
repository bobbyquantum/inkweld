import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoModule } from '@jsverse/transloco';

/**
 * Says that a list could not be loaded, or not all of it, so that nobody takes
 * what is missing for something that isn't there.
 */
@Component({
  selector: 'app-retry-notice',
  imports: [MatButtonModule, MatIconModule, TranslocoModule],
  templateUrl: './retry-notice.component.html',
  styleUrl: './retry-notice.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RetryNoticeComponent {
  readonly message = input.required<string>();
  readonly retry = output<void>();
}

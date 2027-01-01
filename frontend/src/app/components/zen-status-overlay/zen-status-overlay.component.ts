import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoModule } from '@jsverse/transloco';
import { DocumentSyncState } from '@models/document-sync-state';
import { SettingsService } from '@services/core/settings.service';

/**
 * Zen mode's status line: the document's word count, the words added since
 * zen mode was entered, the sync state, and switches for typewriter scrolling
 * and focus mode.
 *
 * It stays out of the way: typing fades it out, and moving the mouse, hovering
 * it, tapping the page or tabbing into it brings it back. Faded, it can still
 * be reached from the keyboard and is still read by screen readers.
 */
@Component({
  selector: 'app-zen-status-overlay',
  imports: [MatIconModule, MatTooltipModule, TranslocoModule],
  templateUrl: './zen-status-overlay.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './zen-status-overlay.component.scss',
  host: {
    'data-testid': 'zen-status-overlay',
    '[class.zen-status-overlay--faded]': 'faded()',
    '(document:keydown)': 'onKeydown($event)',
    '(document:mousemove)': 'onMouseMove($event)',
    '(document:click)': 'reveal()',
    '(focusin)': 'reveal()',
  },
})
export class ZenStatusOverlayComponent {
  private readonly settings = inject(SettingsService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** The document's word count. */
  readonly wordCount = input(0);
  /** Words added (or, when negative, removed) since zen mode was entered. */
  readonly sessionWords = input(0);
  readonly syncState = input<DocumentSyncState>(DocumentSyncState.Unavailable);
  /** Spoken and tooltip text for the sync state. */
  readonly syncLabel = input('');

  /** Faded out while the user types. */
  readonly faded = signal(false);

  readonly typewriter = this.settings.zenTypewriterScrolling;
  readonly focusMode = this.settings.zenFocusMode;

  readonly wordCountText = computed(() => this.wordCount().toLocaleString());

  /** "+12" / "−3" / "0", with the locale's digits. */
  readonly sessionWordsText = computed(() => {
    const words = this.sessionWords();
    const digits = Math.abs(words).toLocaleString();
    if (words > 0) return `+${digits}`;
    if (words < 0) return `\u2212${digits}`;
    return digits;
  });

  onKeydown(event: KeyboardEvent): void {
    // Keys pressed on the overlay's own buttons keep it in view.
    if (
      event.target instanceof Node &&
      this.host.nativeElement.contains(event.target)
    ) {
      return;
    }
    if (event.key === 'Tab' || event.key === 'Escape') return;
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
    this.faded.set(true);
  }

  onMouseMove(event: MouseEvent): void {
    // Browsers send motionless mousemoves when the page scrolls under a
    // resting pointer, which happens on every line typed in typewriter mode.
    if (event.movementX === 0 && event.movementY === 0) return;
    this.reveal();
  }

  reveal(): void {
    this.faded.set(false);
  }

  toggleTypewriter(): void {
    this.settings.setZenTypewriterScrolling(!this.typewriter());
  }

  toggleFocusMode(): void {
    this.settings.setZenFocusMode(!this.focusMode());
  }
}

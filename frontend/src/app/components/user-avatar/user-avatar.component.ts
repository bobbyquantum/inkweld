import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  untracked,
} from '@angular/core';
import { TranslocoModule } from '@jsverse/transloco';
import { ProfilePictureService } from '@services/user/profile-picture.service';
import { generateFracticonDataURL } from 'fracticons';

type AvatarSize = 'xsmall' | 'small' | 'medium' | 'large';

/** How many pixels wide the pattern is drawn. */
const PATTERN_WIDTH: Readonly<Record<AvatarSize, number>> = {
  xsmall: 64,
  small: 64,
  medium: 96,
  large: 256,
};

@Component({
  selector: 'app-user-avatar',
  imports: [TranslocoModule],
  templateUrl: './user-avatar.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./user-avatar.component.scss'],
})
export class UserAvatarComponent {
  private readonly pictures = inject(ProfilePictureService);

  readonly username = input.required<string>();
  readonly size = input<AvatarSize>('medium');
  /** False when they are known to have no picture: then nobody is asked. */
  readonly hasAvatar = input<boolean>();

  /** Where the picture's address is to be read, unless there can't be one */
  private readonly source = computed(() =>
    this.username() && this.hasAvatar() !== false
      ? this.pictures.addressOf(this.username())
      : null
  );
  /** The picture's address, undefined until it has been looked for */
  protected readonly picture = computed(() => {
    const source = this.source();
    return source ? source() : null;
  });
  /** Somebody without a picture gets a pattern of their own. */
  protected readonly pattern = computed(
    () =>
      this.username() &&
      generateFracticonDataURL(this.username(), {
        size: PATTERN_WIDTH[this.size()],
        circular: true,
      })
  );

  constructor() {
    effect(() => {
      if (this.source()) {
        untracked(() => void this.pictures.look(this.username()));
      }
    });
  }
}

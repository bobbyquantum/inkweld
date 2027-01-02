import { HttpErrorResponse } from '@angular/common/http';
import {
  inject,
  Injectable,
  type Signal,
  signal,
  type WritableSignal,
} from '@angular/core';
import { UsersService } from '@inkweld/index';
import { LoggerService } from '@services/core/logger.service';
import { PublicProjectContextService } from '@services/core/public-project-context.service';
import {
  isLocalOrCloudMode,
  StorageContextService,
} from '@services/core/storage-context.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { firstValueFrom } from 'rxjs';

import { UnifiedUserService } from './unified-user.service';
import { UserService } from './user.service';

/** How long an answer of the server counts before it is asked again. */
const ANSWER_COUNTS_MS = 5 * 60_000;

/** What is known of the picture that somebody has chosen for themselves. */
interface ProfilePicture {
  /** See {@link ProfilePictureService.addressOf} */
  readonly address: WritableSignal<string | null | undefined>;
  /** The file at that address */
  file: Blob | null;
  /** The look for it that is under way */
  look: Promise<void> | null;
  /** Until when the server's last answer counts */
  knownUntil: number;
  /** Goes up when it is changed here: what was asked before is out of date */
  changes: number;
}

/**
 * The pictures that people have chosen for themselves, one per person for all
 * the places that show them: the user menu, comments, who else is here, the
 * profile page.
 *
 * With a server every browser keeps a copy of those it has shown. The copy is
 * there at once, also without a connection; the server is asked as well, since
 * its owner can have changed or removed the picture on another device.
 */
@Injectable({ providedIn: 'root' })
export class ProfilePictureService {
  private readonly api = inject(UsersService);
  private readonly localStorage = inject(LocalStorageService);
  private readonly logger = inject(LoggerService);
  private readonly publicContext = inject(PublicProjectContextService);
  private readonly storageContext = inject(StorageContextService);
  private readonly users = inject(UnifiedUserService);
  private readonly userService = inject(UserService);

  /** By the profile, or the server of a public project, and the username */
  private readonly pictures = new Map<string, ProfilePicture>();

  /**
   * Where somebody's picture can be shown from: null when they have none,
   * undefined as long as nobody has found out. {@link look} finds out.
   */
  addressOf(username: string): Signal<string | null | undefined> {
    return this.pictureOf(username).address.asReadonly();
  }

  /** Look for somebody's picture, or whether it is still the same. */
  look(username: string): Promise<void> {
    const picture = this.pictureOf(username);
    picture.look ??= this.find(username, picture).finally(() => {
      picture.look = null;
    });
    return picture.look;
  }

  /**
   * Give the person who uses this profile another picture, or none. Rejects
   * when that isn't possible.
   */
  async change(file: File | null): Promise<void> {
    const username = this.users.currentUser()?.username;
    if (!username) throw new Error('No user logged in');

    const picture = this.pictureOf(username);
    if (isLocalOrCloudMode(this.users.getMode())) {
      await this.keep(username, file);
    } else {
      await firstValueFrom(
        file
          ? this.userService.uploadAvatar(file)
          : this.userService.deleteAvatar()
      );
      // From here on no earlier answer may be kept over this picture
      picture.changes++;
      await this.keepCopy(username, file);
    }
    picture.changes++;
    picture.knownUntil = Date.now() + ANSWER_COUNTS_MS;
    this.show(picture, file);
    await this.users.updateUser({ hasAvatar: file !== null });
  }

  private pictureOf(username: string): ProfilePicture {
    const key = this.publicContext.active()
      ? `${this.publicContext.serverUrl()} ${username}`
      : this.storageContext.prefixKey(username);
    let picture = this.pictures.get(key);
    if (!picture) {
      picture = {
        address: signal(undefined),
        file: null,
        look: null,
        knownUntil: 0,
        changes: 0,
      };
      this.pictures.set(key, picture);
    }
    return picture;
  }

  private async find(username: string, picture: ProfilePicture): Promise<void> {
    const { changes } = picture;
    // A visitor of a public project has nothing of it on their device
    if (!picture.file && !this.publicContext.active()) {
      const stored = await this.storedCopy(username);
      if (stored && picture.changes === changes) this.show(picture, stored);
    }
    const hasServer = !isLocalOrCloudMode(this.users.getMode());
    if (hasServer && Date.now() >= picture.knownUntil) {
      await this.ask(username, picture);
    }
    if (picture.address() === undefined) picture.address.set(null);
  }

  private async storedCopy(username: string): Promise<Blob | null> {
    try {
      return await this.localStorage.getUserAvatar(username);
    } catch (error) {
      this.logger.warn('ProfilePicture', 'Could not read a copy', error);
      return null;
    }
  }

  private async ask(username: string, picture: ProfilePicture): Promise<void> {
    const { changes } = picture;
    const answer = await this.answerAbout(username);
    if (answer === undefined) return;
    const isKnown = await isSame(picture.file, answer);
    // Nothing is awaited between this and showing it: it can change meanwhile
    const isOutdated =
      picture.changes !== changes || this.pictureOf(username) !== picture;
    if (isOutdated) return;

    picture.knownUntil = Date.now() + ANSWER_COUNTS_MS;
    if (isKnown) return;
    this.show(picture, answer);
    await this.keepCopy(username, answer);
  }

  /**
   * The picture that the server has, or null when it says that there is none.
   * Undefined when it gives no proper answer, which says nothing.
   */
  private async answerAbout(
    username: string
  ): Promise<Blob | null | undefined> {
    try {
      const file = await firstValueFrom(this.api.getUserAvatar(username));
      // The sign-in page of a network answers for every server
      const isPicture = file.size > 0 && file.type.startsWith('image/');
      return isPicture ? file : undefined;
    } catch (error) {
      return (await saysNone(error)) ? null : undefined;
    }
  }

  private show(picture: ProfilePicture, file: Blob | null): void {
    const earlier = picture.address();
    picture.file = file;
    picture.address.set(file && URL.createObjectURL(file));
    if (earlier) URL.revokeObjectURL(earlier);
  }

  private keep(username: string, file: Blob | null): Promise<void> {
    return file
      ? this.localStorage.saveUserAvatar(username, file)
      : this.localStorage.deleteUserAvatar(username);
  }

  /** The server has the picture, so one that can't be kept here is no failure. */
  private async keepCopy(username: string, file: Blob | null): Promise<void> {
    if (this.publicContext.active()) return;
    try {
      await this.keep(username, file);
    } catch (error) {
      this.logger.warn('ProfilePicture', 'Could not keep a copy', error);
    }
  }
}

async function isSame(a: Blob | null, b: Blob | null): Promise<boolean> {
  if (!a || !b) return a === b;
  if (a.size !== b.size) return false;
  const [these, those] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  const other = new Uint8Array(those);
  return new Uint8Array(these).every((byte, index) => byte === other[index]);
}

/**
 * Whether the server itself says that somebody has no picture: its errors are
 * JSON with an `error` text. A proxy answers 404 as well, with a page of its
 * own, while the server behind it is stopped.
 */
async function saysNone(error: unknown): Promise<boolean> {
  if (!(error instanceof HttpErrorResponse) || error.status !== 404) {
    return false;
  }
  try {
    // The request asks for a file, so the answer is one too
    const answer = JSON.parse(await (error.error as Blob).text()) as {
      error?: unknown;
    };
    return typeof answer.error === 'string';
  } catch {
    return false;
  }
}

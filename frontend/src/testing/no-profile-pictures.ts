import { signal } from '@angular/core';
import { type ProfilePictureService } from '@services/user/profile-picture.service';

/**
 * Stands in for the {@link ProfilePictureService} in specs that draw avatars
 * without being about them: nobody has chosen a picture.
 */
export class NoProfilePictures implements Pick<
  ProfilePictureService,
  'addressOf' | 'look'
> {
  addressOf(): ReturnType<ProfilePictureService['addressOf']> {
    return signal(null);
  }

  look(): Promise<void> {
    return Promise.resolve();
  }
}

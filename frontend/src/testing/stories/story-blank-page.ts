import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Where every link in a story leads. */
@Component({
  selector: 'app-story-blank-page',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StoryBlankPageComponent {}

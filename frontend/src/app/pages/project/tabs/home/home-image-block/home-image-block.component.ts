import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { type HomeImageBlock } from '@models/home-page';
import { MediaSyncService } from '@services/local/media-sync.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { AppearanceService } from '@services/worldbuilding/appearance.service';

/** A media library image on the project home page. */
@Component({
  selector: 'app-home-image-block',
  templateUrl: './home-image-block.component.html',
  styleUrl: './home-image-block.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeImageBlockComponent {
  private readonly projectState = inject(ProjectStateService);
  private readonly elementNavigation = inject(ElementNavigationService);
  private readonly appearance = inject(AppearanceService);
  private readonly mediaSync = inject(MediaSyncService);

  readonly block = input.required<HomeImageBlock>();

  protected readonly url = signal<string | null>(null);

  protected readonly target = computed(() => {
    const id = this.block().elementId;
    return id ? this.projectState.elements().find(e => e.id === id) : undefined;
  });

  private readonly reference = computed(() => this.block().image);

  constructor() {
    effect(onCleanup => {
      const reference = this.reference();
      const project = this.projectState.project();
      // A finished media sync may have brought the image to this device.
      this.mediaSync.mediaSyncVersion();
      // Only the project's own media: any other address would be loaded from
      // elsewhere by everyone who opens the page.
      if (!project || !reference?.startsWith('media://')) {
        this.url.set(null);
        return;
      }
      let current = true;
      onCleanup(() => (current = false));
      void this.appearance
        .resolveImageReference(reference, project.username, project.slug)
        .then(url => {
          if (current) this.url.set(url);
        });
    });
  }

  protected openTarget(): void {
    const target = this.target();
    if (target) this.elementNavigation.openElement(target);
  }
}

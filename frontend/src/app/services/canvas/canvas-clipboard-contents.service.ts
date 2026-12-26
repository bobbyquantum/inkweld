import { computed, inject, Injectable, signal } from '@angular/core';
import type { CanvasObject } from '@models/canvas.model';
import { StorageContextService } from '@services/core/storage-context.service';
import { ProjectStateService } from '@services/project/project-state.service';

/**
 * What was copied or cut last, for {@link CanvasClipboardService}.
 *
 * Root-provided rather than part of the canvas: opening another canvas throws
 * away the services of the one that is left, and a drawing that was cut there
 * is nowhere else by then. Only the project it comes from can paste it, since
 * pictures and links are ids of that project; it waits while another is open.
 */
@Injectable({ providedIn: 'root' })
export class CanvasClipboardContentsService {
  private readonly projectState = inject(ProjectStateService);
  private readonly storageContext = inject(StorageContextService);

  private readonly copied = signal<{
    objects: readonly CanvasObject[];
    project: string;
  } | null>(null);

  /** The open project. Another profile may have one of the same name. */
  private readonly project = computed(() =>
    this.storageContext.prefixKey(this.projectState.openProjectKey() ?? '')
  );

  /** The objects to paste in the open project, or null if there are none. */
  readonly objects = computed(() => {
    const copied = this.copied();
    return copied?.project === this.project() ? copied.objects : null;
  });

  set(objects: readonly CanvasObject[]): void {
    this.copied.set({ objects, project: this.project() });
  }
}

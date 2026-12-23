import { inject } from '@angular/core';
import { createNovelConfig, novelConfigMetadata } from '@inkweld/visual-novel';
import { NovelDesignerStore } from '../../app/pages/project/tabs/visual-novel/novel-designer.store';
import { ProjectStateService } from '@services/project/project-state.service';
import { applicationConfig } from '@storybook/angular-vite';

import { storyApp, type StoryAppOptions } from './story-app';

/** The visual novel of the `visual-novel-demo` project. */
export const DEMO_NOVEL = 'novel-unclaimed';

/** Takes everything out of the demo novel, as if it was just created. */
export function emptyDemoNovel(): void {
  inject(ProjectStateService).updateElementMetadata(
    DEMO_NOVEL,
    novelConfigMetadata(createNovelConfig())
  );
}

/** Opens the demo novel in its tab. */
export const novelTab = (options: StoryAppOptions = {}) =>
  storyApp({
    ...options,
    project: 'visual-novel-demo',
    route: { params: { tabId: DEMO_NOVEL } },
  });

/**
 * Opens the demo novel for one view of the designer. The tab provides the
 * store its views share, so without the tab it is provided here.
 */
export const novelView = (options: StoryAppOptions = {}) => [
  applicationConfig({ providers: [NovelDesignerStore] }),
  novelTab({
    ...options,
    setup: async () => {
      const store = inject(NovelDesignerStore);
      await options.setup?.();
      store.elementId.set(DEMO_NOVEL);
    },
  }),
];

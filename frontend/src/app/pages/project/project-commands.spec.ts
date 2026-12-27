import { type Element, ElementType } from '@inkweld/index';
import { type AppCommand } from '@services/core/command-registry.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildProjectCommands,
  type ProjectCommandHost,
} from './project-commands';

function element(overrides: Partial<Element> & { id: string }): Element {
  return {
    name: overrides.id,
    type: ElementType.Item,
    level: 0,
    parentId: null,
    expandable: false,
    order: 0,
    version: 1,
    metadata: {},
    ...overrides,
  };
}

describe('buildProjectCommands', () => {
  let host: { [K in keyof ProjectCommandHost]: ReturnType<typeof vi.fn> };
  let commands: Map<string, AppCommand>;
  const folder = element({
    id: 'folder',
    type: ElementType.Folder,
    expandable: true,
  });
  const doc = element({ id: 'doc', parentId: 'folder' });

  const visible = (id: string): boolean =>
    commands.get(id)!.visible?.() ?? true;
  const enabled = (id: string): boolean =>
    commands.get(id)!.enabled?.() ?? true;
  const run = (id: string): void => void commands.get(id)!.run();

  beforeEach(() => {
    host = {
      canWrite: vi.fn().mockReturnValue(true),
      isPublicView: vi.fn().mockReturnValue(false),
      isPopout: vi.fn().mockReturnValue(false),
      canShowActivity: vi.fn().mockReturnValue(true),
      currentElement: vi.fn().mockReturnValue(undefined),
      parentOf: vi.fn((e: Element) =>
        e.parentId === 'folder' ? folder : undefined
      ),
      currentDocumentId: vi.fn().mockReturnValue(null),
      isZenMode: vi.fn().mockReturnValue(false),
      canEnableZenMode: vi.fn().mockReturnValue(false),
      toggleZenMode: vi.fn(),
      toggleSidebar: vi.fn(),
      goHome: vi.fn(),
      customizeHome: vi.fn(),
      showMedia: vi.fn(),
      showPublishing: vi.fn(),
      showActivity: vi.fn(),
      showSettings: vi.fn(),
      showNewElementDialog: vi.fn(),
      showNewFolderDialog: vi.fn(),
      openSnapshots: vi.fn(),
      openFindInDocument: vi.fn(),
    };
    commands = new Map(
      buildProjectCommands(host as unknown as ProjectCommandHost).map(c => [
        c.id,
        c,
      ])
    );
  });

  it('has unique ids with labels and categories', () => {
    const list = buildProjectCommands(host as unknown as ProjectCommandHost);
    expect(new Set(list.map(c => c.id)).size).toBe(list.length);
    for (const command of list) {
      expect(command.labelKey).toMatch(/^app\.commands\./);
    }
  });

  describe('create commands', () => {
    it('create at the root when nothing is selected', () => {
      run('project.newElement');
      expect(host.showNewElementDialog).toHaveBeenCalledWith(
        undefined,
        undefined,
        undefined
      );
    });

    it('create inside the selected folder', () => {
      host.currentElement.mockReturnValue(folder);
      run('project.newFolder');
      expect(host.showNewFolderDialog).toHaveBeenCalledWith(folder);
    });

    it('create after the selected document, in its folder', () => {
      host.currentElement.mockReturnValue(doc);
      run('project.newScene');
      expect(host.showNewElementDialog).toHaveBeenCalledWith(folder, doc, {
        skipTypeSelection: true,
        preselectedType: ElementType.Item,
        preselectedPreset: 'scene',
      });
    });

    it('preselect notes and worldbuilding templates', () => {
      run('project.newNote');
      run('project.newWorldbuilding');
      expect(host.showNewElementDialog.mock.calls[0][2]).toMatchObject({
        preselectedPreset: 'note',
      });
      expect(host.showNewElementDialog.mock.calls[1][2]).toEqual({
        worldbuildingOnly: true,
      });
    });

    it('are greyed out without write access and hidden on public links', () => {
      host.canWrite.mockReturnValue(false);
      expect(enabled('project.newElement')).toBe(false);
      expect(enabled('project.newFolder')).toBe(false);
      host.isPublicView.mockReturnValue(true);
      expect(visible('project.newScene')).toBe(false);
    });
  });

  describe('document commands', () => {
    it('need a document tab', () => {
      expect(enabled('project.takeSnapshot')).toBe(false);
      expect(enabled('project.openSnapshots')).toBe(false);
      expect(enabled('project.findInDocument')).toBe(false);
      host.currentDocumentId.mockReturnValue('alice:novel:doc');
      expect(enabled('project.takeSnapshot')).toBe(true);
      expect(enabled('project.findInDocument')).toBe(true);
    });

    it('take a snapshot or show snapshots of the current document', () => {
      run('project.takeSnapshot');
      expect(host.openSnapshots).not.toHaveBeenCalled();
      host.currentDocumentId.mockReturnValue('alice:novel:doc');
      run('project.takeSnapshot');
      run('project.openSnapshots');
      expect(host.openSnapshots.mock.calls).toEqual([
        ['alice:novel:doc', true],
        ['alice:novel:doc', false],
      ]);
    });

    it('leave snapshots to people who can edit', () => {
      host.currentDocumentId.mockReturnValue('alice:novel:doc');
      expect(enabled('project.openSnapshots')).toBe(true);
      host.canWrite.mockReturnValue(false);
      expect(enabled('project.takeSnapshot')).toBe(false);
      expect(enabled('project.openSnapshots')).toBe(false);
    });

    it('show Mod-f for find, bound by the editor', () => {
      const find = commands.get('project.findInDocument')!;
      expect(find.shortcuts).toEqual(['Mod-f']);
      expect(find.shortcutBinding).toBe('display');
      run('project.findInDocument');
      expect(host.openFindInDocument).toHaveBeenCalled();
    });
  });

  describe('zen mode and sidebar', () => {
    it('toggle zen mode when the tab supports it or zen is on', () => {
      expect(enabled('project.toggleZenMode')).toBe(false);
      host.canEnableZenMode.mockReturnValue(true);
      expect(enabled('project.toggleZenMode')).toBe(true);
      host.canEnableZenMode.mockReturnValue(false);
      host.isZenMode.mockReturnValue(true);
      expect(enabled('project.toggleZenMode')).toBe(true);
      run('project.toggleZenMode');
      expect(host.toggleZenMode).toHaveBeenCalled();
    });

    it('toggle the sidebar except in a pop-out', () => {
      run('project.toggleSidebar');
      expect(host.toggleSidebar).toHaveBeenCalled();
      host.isPopout.mockReturnValue(true);
      expect(visible('project.toggleSidebar')).toBe(false);
    });
  });

  describe('navigation', () => {
    it('open the project tabs', () => {
      run('project.home');
      run('project.media');
      run('project.publishing');
      run('project.activity');
      run('project.settings');
      expect(host.goHome).toHaveBeenCalled();
      expect(host.showMedia).toHaveBeenCalled();
      expect(host.showPublishing).toHaveBeenCalled();
      expect(host.showActivity).toHaveBeenCalled();
      expect(host.showSettings).toHaveBeenCalled();
    });

    it('hide publishing, settings and snapshots on public links', () => {
      host.isPublicView.mockReturnValue(true);
      expect(visible('project.publishing')).toBe(false);
      expect(visible('project.settings')).toBe(false);
      expect(visible('project.openSnapshots')).toBe(false);
      expect(visible('project.media')).toBe(true);
      expect(visible('project.customizeHome')).toBe(false);
    });

    it('offer customizing the home page to people who can edit', () => {
      expect(visible('project.customizeHome')).toBe(true);
      run('project.customizeHome');
      expect(host.customizeHome).toHaveBeenCalled();

      host.canWrite.mockReturnValue(false);
      expect(enabled('project.customizeHome')).toBe(false);
    });

    it('hide activity when the project has none', () => {
      host.canShowActivity.mockReturnValue(false);
      expect(visible('project.activity')).toBe(false);
    });
  });
});

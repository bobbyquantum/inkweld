import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { ElementAppearance } from '@models/element-appearance';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { LocalStorageService } from '@services/local/local-storage.service';
import { WorldbuildingService } from '@services/worldbuilding/worldbuilding.service';
import { type MockedObject, vi } from 'vitest';

import { skipTimerWaits } from '../../../../testing/skip-timer-waits';
import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { AppearancePanelComponent } from './appearance-panel.component';

describe('AppearancePanelComponent', () => {
  let component: AppearancePanelComponent;
  let fixture: ComponentFixture<AppearancePanelComponent>;
  let worldbuildingService: MockedObject<WorldbuildingService>;
  let dialogGateway: MockedObject<DialogGatewayService>;
  let localStorageService: { saveMedia: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    worldbuildingService = {
      getIdentityData: vi.fn().mockResolvedValue({}),
      saveIdentityData: vi.fn().mockResolvedValue(undefined),
      observeIdentityChanges: vi.fn().mockResolvedValue(() => {}),
    } as unknown as MockedObject<WorldbuildingService>;

    dialogGateway = {
      openMediaSelectorDialog: vi.fn().mockResolvedValue(undefined),
    } as unknown as MockedObject<DialogGatewayService>;

    localStorageService = {
      saveMedia: vi.fn().mockResolvedValue(undefined),
    };

    await TestBed.configureTestingModule({
      imports: [translocoTestProvider(), AppearancePanelComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: WorldbuildingService, useValue: worldbuildingService },
        { provide: DialogGatewayService, useValue: dialogGateway },
        { provide: LocalStorageService, useValue: localStorageService },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AppearancePanelComponent);
    component = fixture.componentInstance;

    fixture.componentRef.setInput('elementId', 'el-1');
    fixture.componentRef.setInput('username', 'user');
    fixture.componentRef.setInput('slug', 'project');
    fixture.componentRef.setInput('canWrite', true);

    // Saves are debounced by 400 ms; don't wait for real.
    skipTimerWaits();
  });

  afterEach(() => {
    // Debounce tests toggle fake timers; always restore so a failure or
    // cross-file ordering never leaves fake timers active (isolate:false).
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('should load appearance from identity data', async () => {
    const appearance: ElementAppearance = {
      menu: { type: 'color', mode: 'auto', value: '#123456' },
    };
    worldbuildingService.getIdentityData.mockResolvedValue({
      appearance,
    });

    fixture.detectChanges();
    await fixture.whenStable();

    expect(component.appearance()).toEqual(appearance);
  });

  it('should apply an edit and persist it on debounced save', async () => {
    fixture.detectChanges();
    component['onAppearanceEdited']({
      menu: { type: 'color', mode: 'auto', value: '#abcdef' },
    });

    expect(component.appearance().menu?.value).toBe('#abcdef');
    await vi.waitFor(() => {
      expect(worldbuildingService.saveIdentityData).toHaveBeenCalledWith(
        'el-1',
        {
          appearance: {
            menu: { type: 'color', mode: 'auto', value: '#abcdef' },
          },
        },
        'user',
        'project'
      );
    });
  });

  it('should emit the appearance live for preview', () => {
    fixture.detectChanges();
    const emit = vi.fn();
    component.appearanceChange.subscribe(emit);
    component['onAppearanceEdited']({
      menu: { type: 'color', mode: 'auto', value: '#123456' },
    });
    fixture.detectChanges();
    expect(emit).toHaveBeenCalledWith({
      menu: { type: 'color', mode: 'auto', value: '#123456' },
    });
  });

  it('should open the media selector and set a picked background image', async () => {
    fixture.detectChanges();
    dialogGateway.openMediaSelectorDialog.mockResolvedValue({
      selected: {
        mediaId: 'bg',
        mimeType: 'image/png',
        size: 1024,
        createdAt: new Date().toISOString(),
        filename: 'bg.png',
      },
      blob: new Blob(),
    });
    const emit = vi.fn();
    component.appearanceChange.subscribe(emit);

    await component['onImagePicker']('menu', 'value');
    fixture.detectChanges();

    expect(dialogGateway.openMediaSelectorDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        username: 'user',
        slug: 'project',
        filterType: 'image',
      })
    );
    expect(component.appearance()).toEqual({
      menu: { type: 'image', mode: 'auto', value: 'media://bg.png' },
    });
    expect(emit).toHaveBeenCalledWith({
      menu: { type: 'image', mode: 'auto', value: 'media://bg.png' },
    });
  });

  it('leaves the background when the browser cannot store the image', async () => {
    fixture.detectChanges();
    dialogGateway.openMediaSelectorDialog.mockResolvedValue({
      selected: {
        mediaId: 'bg',
        mimeType: 'image/png',
        size: 1024,
        createdAt: new Date().toISOString(),
        filename: 'bg.png',
      },
      blob: new Blob(),
    });
    localStorageService.saveMedia.mockRejectedValue(
      new Error('The disk is full')
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await component['onImagePicker']('menu', 'value');
    expect(component.appearance()).toEqual({});
  });

  it('should not change appearance when the media picker is dismissed', async () => {
    fixture.detectChanges();
    dialogGateway.openMediaSelectorDialog.mockResolvedValue(undefined);
    await component['onImagePicker']('content', 'value');
    expect(component.appearance()).toEqual({});
  });

  it('should fold deletion markers into the persisted payload', async () => {
    fixture.detectChanges();
    component['onAppearanceEdited']({
      menu: { type: 'color', mode: 'auto', value: '#123456' },
    });
    // Disabling a region: the editor emits the appearance without the region,
    // then reports the region key as deleted.
    component['onAppearanceEdited']({});
    component['onDeletes']({ menu: true });

    await vi.waitFor(() => {
      const calls = worldbuildingService.saveIdentityData.mock.calls;
      const lastCall = calls[calls.length - 1];
      const payload = lastCall[1] as { appearance: Record<string, unknown> };
      expect(payload.appearance['menu']).toBe(
        '\u0000__appearance_delete__\u0000'
      );
    });
  });

  it('should drop a region deletion marker when the region is re-enabled before saving', async () => {
    fixture.detectChanges();
    component['onAppearanceEdited']({});
    component['onDeletes']({ menu: true });
    // Re-enable and configure the region inside the debounce window.
    component['onAppearanceEdited']({
      menu: { type: 'color', mode: 'auto', value: '#abcdef' },
    });

    await vi.waitFor(() => {
      const calls = worldbuildingService.saveIdentityData.mock.calls;
      const lastCall = calls[calls.length - 1];
      const payload = lastCall[1] as { appearance: Record<string, unknown> };
      expect(payload.appearance['menu']).toEqual({
        type: 'color',
        mode: 'auto',
        value: '#abcdef',
      });
    });
  });

  it('should drop a slot deletion marker only once the slot has a value again', async () => {
    fixture.detectChanges();
    component['onDeletes']({ 'menu.light': true });
    // Editing the region without refilling the slot keeps the slot delete.
    component['onAppearanceEdited']({
      menu: { type: 'color', mode: 'manual', dark: '#000000' },
    });
    // Refilling the slot supersedes it.
    component['onAppearanceEdited']({
      menu: {
        type: 'color',
        mode: 'manual',
        dark: '#000000',
        light: '#ffffff',
      },
    });

    await vi.waitFor(() => {
      const calls = worldbuildingService.saveIdentityData.mock.calls;
      const lastCall = calls[calls.length - 1];
      const payload = lastCall[1] as { appearance: Record<string, unknown> };
      expect(payload.appearance['menu']).toEqual({
        type: 'color',
        mode: 'manual',
        dark: '#000000',
        light: '#ffffff',
      });
    });
  });

  it('should write a queued save to the element it was created for', async () => {
    fixture.detectChanges();
    // Edit element 1, then switch to element 2 before the debounce fires.
    component['onAppearanceEdited']({
      content: { type: 'color', mode: 'auto', value: '#abcdef' },
    });
    fixture.componentRef.setInput('elementId', 'el-2');
    fixture.detectChanges();

    await vi.waitFor(() => {
      // The queued save must target el-1 (where the edit was made), not el-2.
      expect(worldbuildingService.saveIdentityData).toHaveBeenCalledWith(
        'el-1',
        expect.objectContaining({
          appearance: {
            content: { type: 'color', mode: 'auto', value: '#abcdef' },
          },
        }),
        'user',
        'project'
      );
    });
  });

  it('should retain deletion markers when persistence fails', async () => {
    worldbuildingService.saveIdentityData.mockRejectedValueOnce(
      new Error('boom')
    );
    fixture.detectChanges();

    component['onAppearanceEdited']({
      menu: { type: 'color', mode: 'auto', value: '#123456' },
    });
    component['onAppearanceEdited']({});
    component['onDeletes']({ menu: true });

    // First save failed; a subsequent save must still send APPEARANCE_DELETE.
    component['onAppearanceEdited']({
      content: { type: 'color', mode: 'auto', value: '#123456' },
    });

    await vi.waitFor(() => {
      const calls = worldbuildingService.saveIdentityData.mock.calls;
      const lastCall = calls[calls.length - 1];
      const payload = lastCall[1] as { appearance: Record<string, unknown> };
      expect(payload.appearance['menu']).toBe(
        '\u0000__appearance_delete__\u0000'
      );
    });
  });

  it('should not restore a deletion marker for a region re-enabled while a failing save was in flight', async () => {
    let rejectSave: (err: Error) => void = () => {};
    worldbuildingService.saveIdentityData.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          rejectSave = reject;
        })
    );
    fixture.detectChanges();

    // Disable the menu region; the debounced save folds APPEARANCE_DELETE.
    component['onAppearanceEdited']({});
    component['onDeletes']({ menu: true });
    await vi.waitFor(() => {
      expect(worldbuildingService.saveIdentityData).toHaveBeenCalledTimes(1);
    });

    // Re-enable and configure the region while that save is still pending,
    // then let the save fail.
    component['onAppearanceEdited']({
      menu: { type: 'color', mode: 'auto', value: '#abcdef' },
    });
    rejectSave(new Error('boom'));

    await vi.waitFor(
      () => {
        const calls = worldbuildingService.saveIdentityData.mock.calls;
        expect(calls.length).toBeGreaterThanOrEqual(2);
        const payload = calls[calls.length - 1][1] as {
          appearance: Record<string, unknown>;
        };
        expect(payload.appearance['menu']).toEqual({
          type: 'color',
          mode: 'auto',
          value: '#abcdef',
        });
      },
      // This is the one assertion in the file that waits out two debounce
      // windows (400ms each) rather than one, which leaves almost no headroom
      // under waitFor's 1s default and made the test flaky on CI.
      { timeout: 5000 }
    );
  });

  describe('observe', () => {
    it('should apply remote appearance when it arrives', async () => {
      const remoteAppearance: ElementAppearance = {
        content: { type: 'color', mode: 'auto', value: '#00ff00' },
      };
      let observer!: (data: { appearance?: ElementAppearance }) => void;
      worldbuildingService.observeIdentityChanges.mockImplementation(
        (_id, cb) => {
          observer = cb;
          return Promise.resolve(() => {});
        }
      );

      fixture.detectChanges();
      await fixture.whenStable();

      observer({ appearance: remoteAppearance });
      expect(component.appearance()).toEqual(remoteAppearance);
    });

    it('should ignore remote updates while the user has local edits', async () => {
      let observer!: (data: { appearance?: ElementAppearance }) => void;
      worldbuildingService.observeIdentityChanges.mockImplementation(
        (_id, cb) => {
          observer = cb;
          return Promise.resolve(() => {});
        }
      );

      fixture.detectChanges();
      await fixture.whenStable();

      component['onAppearanceEdited']({
        menu: { type: 'color', mode: 'auto', value: '#123456' },
      });
      observer({
        appearance: { menu: { type: 'image', mode: 'auto', value: 'x' } },
      });
      // Local edit is preserved.
      expect(component.appearance().menu?.type).toBe('color');
    });

    it('should re-allow remote updates after the debounced save persists', async () => {
      let observer!: (data: { appearance?: ElementAppearance }) => void;
      worldbuildingService.observeIdentityChanges.mockImplementation(
        (_id, cb) => {
          observer = cb;
          return Promise.resolve(() => {});
        }
      );

      fixture.detectChanges();
      await fixture.whenStable();

      component['onAppearanceEdited']({
        menu: { type: 'color', mode: 'auto', value: '#123456' },
      });
      // Poll the observable end state rather than waiting for the save call
      // and then draining the persist() microtask chain by hand. With
      // isolate:false and one CI worker, both the 400ms debounce and the
      // fixed number of awaited microtasks are timing-sensitive: the debounce
      // can outrun vi.waitFor's default budget, and a fixed drain can miss the
      // hasLocalEdit reset. Re-applying the remote update on each poll makes
      // the assertion pass as soon as realtime updates are accepted again.
      const remoteAppearance: ElementAppearance = {
        content: { type: 'color', mode: 'auto', value: '#00ff00' },
      };
      await vi.waitFor(
        () => {
          observer({ appearance: remoteAppearance });
          expect(component.appearance()).toEqual(remoteAppearance);
        },
        { timeout: 3000 }
      );
    });

    it('should scope local-edit state to the active element', async () => {
      let observer!: (data: { appearance?: ElementAppearance }) => void;
      worldbuildingService.observeIdentityChanges.mockImplementation(
        (_id, cb) => {
          observer = cb;
          return Promise.resolve(() => {});
        }
      );

      fixture.detectChanges();
      await fixture.whenStable();

      // Edit element 1.
      component['onAppearanceEdited']({
        menu: { type: 'color', mode: 'auto', value: '#123456' },
      });

      // Switch to a different element.
      fixture.componentRef.setInput('elementId', 'el-2');
      fixture.detectChanges();
      await fixture.whenStable();

      // Remote updates for the new element are no longer blocked.
      const remoteAppearance: ElementAppearance = {
        content: { type: 'color', mode: 'auto', value: '#00ff00' },
      };
      observer({ appearance: remoteAppearance });
      expect(component.appearance()).toEqual(remoteAppearance);
    });

    it('should unsubscribe the identity observer on destroy', async () => {
      const unsubscribe = vi.fn();
      worldbuildingService.observeIdentityChanges.mockResolvedValue(
        unsubscribe
      );

      fixture.detectChanges();
      await fixture.whenStable();

      fixture.destroy();

      expect(unsubscribe).toHaveBeenCalled();
    });

    it('should flush a pending edit before the panel is destroyed', async () => {
      fixture.detectChanges();

      component['onAppearanceEdited']({
        menu: { type: 'image', mode: 'auto', value: 'media://bg.png' },
      });

      // Tear down before the 400ms debounce would have fired.
      fixture.destroy();

      // The pending edit must be flushed synchronously on destroy.
      await vi.waitFor(() => {
        expect(worldbuildingService.saveIdentityData).toHaveBeenCalledWith(
          'el-1',
          expect.objectContaining({
            appearance: {
              menu: {
                type: 'image',
                mode: 'auto',
                value: 'media://bg.png',
              },
            },
          }),
          'user',
          'project'
        );
      });
    });
  });
});

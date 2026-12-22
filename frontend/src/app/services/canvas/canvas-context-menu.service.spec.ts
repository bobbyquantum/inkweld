import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { CanvasService } from './canvas.service';
import { CanvasClipboardService } from './canvas-clipboard.service';
import {
  CanvasContextMenuService,
  type ContextMenuCallbacks,
} from './canvas-context-menu.service';
import { CanvasSelectionService } from './canvas-selection.service';

describe('CanvasContextMenuService', () => {
  let service: CanvasContextMenuService;
  let clipboard: any;
  let selection: any;
  let canvasService: any;
  let cb: ContextMenuCallbacks;

  beforeEach(() => {
    clipboard = {
      clipboard: signal(null),
      copy: vi.fn(),
      cutObjects: vi.fn(() => true),
      paste: vi.fn(() => ['new-id']),
      duplicate: vi.fn(() => ['dup-1', 'dup-2']),
    };
    selection = { clearSelection: vi.fn() };
    canvasService = {
      activeConfig: vi.fn(() => ({
        objects: [
          { id: 'obj1', layerId: 'L1' },
          { id: 'obj2', layerId: 'L1' },
          { id: 'obj3', layerId: 'L2' },
        ],
      })),
      updateObjects: vi.fn(),
    };

    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [
        CanvasContextMenuService,
        { provide: CanvasClipboardService, useValue: clipboard },
        { provide: CanvasSelectionService, useValue: selection },
        { provide: CanvasService, useValue: canvasService },
      ],
    });
    service = TestBed.inject(CanvasContextMenuService);

    cb = {
      getSelectedIds: vi.fn(() => ['obj1', 'obj2']),
      setSelectedIds: vi.fn(),
      ensureActiveLayer: vi.fn(() => 'L1'),
      getViewportCenter: vi.fn(() => ({ x: 5, y: 5 })),
      getCanvasPointerPosition: vi.fn(() => ({ x: 1, y: 2 })),
      getElementId: vi.fn(() => 'el1'),
    };
  });

  it('records position and canvas pointer on openAt', () => {
    service.openAt(100, 200, { x: 9, y: 8 });
    expect(service.position()).toEqual({ x: 100, y: 200 });
  });

  it('copy delegates to clipboard.copy', () => {
    service.copy(cb);
    expect(clipboard.copy).toHaveBeenCalledWith(['obj1', 'obj2']);
  });

  it('cut clears selection on success', () => {
    service.cut(cb);
    expect(cb.setSelectedIds).toHaveBeenCalledWith([]);
    expect(selection.clearSelection).toHaveBeenCalled();
  });

  it('paste does nothing when clipboard empty', () => {
    service.paste(cb);
    expect(clipboard.paste).not.toHaveBeenCalled();
  });

  it('paste at viewport center when no canvas pos recorded', () => {
    clipboard.clipboard.set({ obj: 'x' });
    service.paste(cb);
    expect(clipboard.paste).toHaveBeenCalledWith('L1', { x: 5, y: 5 }, 'el1');
    expect(cb.setSelectedIds).toHaveBeenCalledWith(['new-id']);
  });

  it('duplicate selects the copies', () => {
    service.duplicate(cb);
    expect(cb.setSelectedIds).toHaveBeenCalledWith(['dup-1', 'dup-2']);
  });

  it('getSelectedObjectLayerId returns layer for selected', () => {
    expect(service.getSelectedObjectLayerId(cb)).toBe('L1');
  });

  it('getSelectedObjectLayerId is empty for objects on different layers', () => {
    cb.getSelectedIds = () => ['obj1', 'obj3'];
    expect(service.getSelectedObjectLayerId(cb)).toBe('');
  });

  it('does nothing without a selection', () => {
    cb.getSelectedIds = () => [];
    service.copy(cb);
    service.cut(cb);
    service.duplicate(cb);
    expect(clipboard.copy).not.toHaveBeenCalled();
    expect(clipboard.cutObjects).not.toHaveBeenCalled();
    expect(clipboard.duplicate).not.toHaveBeenCalled();
  });

  it('sendToLayer moves every selected object in one edit', () => {
    service.sendToLayer('L2', cb);
    expect(canvasService.updateObjects).toHaveBeenCalledWith([
      { id: 'obj1', updates: { layerId: 'L2' } },
      { id: 'obj2', updates: { layerId: 'L2' } },
    ]);
  });
});

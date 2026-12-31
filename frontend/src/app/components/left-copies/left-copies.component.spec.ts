import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { type Project } from '@inkweld/index';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { LoggerService } from '@services/core/logger.service';
import { type SetAside } from '@services/local/copy-plan';
import {
  type AsideCopy,
  ProjectCopiesService,
} from '@services/local/project-copies.service';
import { LeftCopiesService } from '@services/sync/left-copies.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { LeftCopiesComponent } from './left-copies.component';

function copyOf(title: string, reason: SetAside['reason']): AsideCopy {
  return {
    projectKey: `ada/~${title}`,
    activatedAt: '2026-10-01T00:00:00.000Z',
    aside: { projectKey: 'ada/road', title, reason },
  };
}

describe('LeftCopiesComponent', () => {
  const road = copyOf('The Road', 'deleted');
  const path = copyOf('The Path', 'replaced');
  const asideCopies = signal<AsideCopy[]>([]);
  const keep = vi.fn<LeftCopiesService['keep']>();
  const removeAside = vi.fn<ProjectCopiesService['removeAside']>();
  const openConfirmationDialog =
    vi.fn<DialogGatewayService['openConfirmationDialog']>();
  const say = vi.fn<(message: string) => void>();
  let fixture: ComponentFixture<LeftCopiesComponent>;

  const cards = () =>
    Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(
        '[data-testid="left-copy"]'
      )
    );
  const button = (index: number, name: 'keep' | 'remove') =>
    cards()[index].querySelector<HTMLButtonElement>(
      `[data-testid="left-copy-${name}"]`
    )!;
  const text = (element: HTMLElement) =>
    element.textContent.replaceAll(/\s+/g, ' ').trim();

  beforeEach(async () => {
    vi.resetAllMocks();
    asideCopies.set([road, path]);
    TestBed.configureTestingModule({
      imports: [LeftCopiesComponent, translocoTestProvider()],
      providers: [
        provideZonelessChangeDetection(),
        { provide: LeftCopiesService, useValue: { keep } },
        {
          provide: ProjectCopiesService,
          useValue: { asideCopies, removeAside },
        },
        { provide: DialogGatewayService, useValue: { openConfirmationDialog } },
        { provide: MatSnackBar, useValue: { open: say } },
        { provide: LoggerService, useValue: { error: vi.fn() } },
      ],
    });
    fixture = TestBed.createComponent(LeftCopiesComponent);
    await fixture.whenStable();
  });

  it('says of each copy what became of its project', async () => {
    asideCopies.set([road, path, copyOf('The Lane', 'missing')]);
    await fixture.whenStable();

    const names = cards().map(card => card.getAttribute('aria-label'));
    expect(names).toEqual([
      '"The Road" was deleted on another device',
      'This device has an older "The Path"',
      'The server no longer has "The Lane"',
    ]);
    expect(text(cards()[0])).toContain('writing that was never synced');
    expect(text(cards()[1])).toContain('Another project has its address');
  });

  it('makes a project of a copy, one at a time', async () => {
    let finish!: (project: Project) => void;
    keep.mockReturnValue(new Promise(resolve => (finish = resolve)));

    button(0, 'keep').click();
    await fixture.whenStable();

    expect(text(button(0, 'keep'))).toBe('Creating the project…');
    expect(text(button(1, 'keep'))).toBe('Keep as a new project');
    // They keep the focus, so they still get clicks
    button(1, 'keep').click();
    button(0, 'remove').click();
    expect(keep).toHaveBeenCalledExactlyOnceWith(road);
    expect(openConfirmationDialog).not.toHaveBeenCalled();

    finish({ title: 'The Road (older copy)' } as Project);
    await fixture.whenStable();

    expect(say.mock.calls[0][0]).toContain('"The Road (older copy)" is a');
    button(1, 'keep').click();
    expect(keep).toHaveBeenLastCalledWith(path);
  });

  it('says when that did not work, and lets it be tried again', async () => {
    keep.mockRejectedValue(new Error('offline'));

    button(0, 'keep').click();
    await fixture.whenStable();

    expect(say.mock.calls[0][0]).toContain('still on this device');
    expect(text(button(0, 'keep'))).toBe('Keep as a new project');
  });

  it('deletes a copy only after a typed answer', async () => {
    openConfirmationDialog.mockResolvedValueOnce(false);
    button(1, 'remove').click();
    await fixture.whenStable();

    const question = openConfirmationDialog.mock.calls[0][0];
    expect(question.message).toContain('the only copy of "The Path"');
    expect(question.requireConfirmationText).toBe('DELETE');
    expect(removeAside).not.toHaveBeenCalled();

    openConfirmationDialog.mockResolvedValueOnce(true);
    removeAside.mockResolvedValue(true);
    button(1, 'remove').click();
    await fixture.whenStable();

    expect(removeAside).toHaveBeenCalledExactlyOnceWith(path);
    expect(say).not.toHaveBeenCalled();
  });

  it('says so when another window is just keeping the copy', async () => {
    openConfirmationDialog.mockResolvedValue(true);
    removeAside.mockResolvedValue(false);

    button(0, 'remove').click();
    await fixture.whenStable();

    expect(say.mock.calls[0][0]).toContain('"The Road" wasn\'t deleted');
  });
});

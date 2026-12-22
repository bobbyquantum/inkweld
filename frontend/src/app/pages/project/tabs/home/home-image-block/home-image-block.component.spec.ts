import { provideZonelessChangeDetection, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type Element } from '@inkweld/index';
import { type HomeImageBlock } from '@models/home-page';
import { MediaSyncService } from '@services/local/media-sync.service';
import { ElementNavigationService } from '@services/project/element-navigation.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { AppearanceService } from '@services/worldbuilding/appearance.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HomeImageBlockComponent } from './home-image-block.component';

describe('HomeImageBlockComponent', () => {
  const map = { id: 'map', name: 'World map' } as Element;
  const mediaSyncVersion = signal(0);
  const resolveImageReference = vi.fn();
  const openElement = vi.fn();
  let fixture: ComponentFixture<HomeImageBlockComponent>;

  beforeEach(() => {
    resolveImageReference.mockReset().mockResolvedValue('blob:image');
    openElement.mockReset();
    TestBed.configureTestingModule({
      imports: [HomeImageBlockComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: ProjectStateService,
          useValue: {
            project: signal({ username: 'ann', slug: 'novel' }),
            elements: signal([map]),
          },
        },
        { provide: ElementNavigationService, useValue: { openElement } },
        { provide: AppearanceService, useValue: { resolveImageReference } },
        { provide: MediaSyncService, useValue: { mediaSyncVersion } },
      ],
    });
    fixture = TestBed.createComponent(HomeImageBlockComponent);
  });

  const render = async (block: Partial<HomeImageBlock>) => {
    fixture.componentRef.setInput('block', {
      id: 'i',
      type: 'image',
      width: 'full',
      ...block,
    });
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  };

  it('shows the image with its description and caption', async () => {
    const root = await render({
      image: 'media://map.png',
      alt: 'A coast',
      caption: 'The coast in spring',
    });
    expect(resolveImageReference).toHaveBeenCalledWith(
      'media://map.png',
      'ann',
      'novel'
    );
    expect(root.querySelector('img')?.getAttribute('src')).toBe('blob:image');
    expect(root.querySelector('img')?.alt).toBe('A coast');
    expect(root.querySelector('figcaption')?.textContent).toBe(
      'The coast in spring'
    );
    expect(root.querySelector('button')).toBeNull();
  });

  it('opens the element it is linked to', async () => {
    const root = await render({ image: 'media://map.png', elementId: 'map' });
    const button = root.querySelector('button');
    expect(button?.getAttribute('aria-label')).toBe('World map');
    button?.click();
    expect(openElement).toHaveBeenCalledWith(map);
  });

  it('never loads an address outside the media library', async () => {
    const root = await render({ image: 'https://tracker.example/p.png' });
    expect(resolveImageReference).not.toHaveBeenCalled();
    expect(root.querySelector('img')).toBeNull();
  });

  it('looks again once a media sync has finished', async () => {
    resolveImageReference.mockResolvedValue(null);
    const root = await render({ image: 'media://map.png' });
    expect(root.querySelector('img')).toBeNull();

    resolveImageReference.mockResolvedValue('blob:image');
    mediaSyncVersion.update(version => version + 1);
    await fixture.whenStable();
    expect(root.querySelector('img')).toBeTruthy();
  });
});

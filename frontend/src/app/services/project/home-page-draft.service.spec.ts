import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Project } from '@inkweld/index';
import { type HomePage } from '@models/home-page';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HomePageDraftService } from './home-page-draft.service';
import { ProjectStateService } from './project-state.service';

const page = (markdown: string): HomePage => ({
  blocks: [{ id: 'a', type: 'text', width: 'full', markdown }],
});

describe('HomePageDraftService', () => {
  const project = signal<Project | undefined>(undefined);
  const canWrite = signal(true);
  const homePage = signal<HomePage | undefined>(undefined);
  const setHomePage = vi.fn((next: HomePage | undefined) => homePage.set(next));
  let service: HomePageDraftService;

  beforeEach(() => {
    project.set({ username: 'ann', slug: 'novel' } as Project);
    canWrite.set(true);
    homePage.set(undefined);
    setHomePage.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: ProjectStateService,
          useValue: { project, canWrite, homePage, setHomePage },
        },
      ],
    });
    service = TestBed.inject(HomePageDraftService);
  });

  it('starts from the default page, or the stored one', () => {
    service.start();
    expect(service.blocks()?.map(b => b.type)).toEqual([
      'header',
      'pinned',
      'recent',
    ]);

    service.cancel();
    homePage.set(page('Hi'));
    service.start();
    expect(service.blocks()).toEqual(page('Hi').blocks);
  });

  it('carries on with a draft that was already started', () => {
    service.start();
    service.update(blocks => blocks.slice(0, 1));
    service.start();
    expect(service.blocks()).toHaveLength(1);
  });

  it('belongs to one project and needs write access', () => {
    service.start();
    project.set({ username: 'ann', slug: 'other' } as Project);
    expect(service.blocks()).toBeNull();
    service.start();
    service.update(() => []);

    project.set({ username: 'ann', slug: 'novel' } as Project);
    expect(service.blocks()).toHaveLength(3);
    canWrite.set(false);
    expect(service.blocks()).toBeNull();
    service.save();
    expect(setHomePage).not.toHaveBeenCalled();
  });

  it('saves without empty fields and stops editing', () => {
    service.start();
    service.update(() => [
      { id: 'a', type: 'text', width: 'full', title: '', markdown: 'Hi' },
    ]);
    service.save();
    expect(setHomePage).toHaveBeenCalledWith(page('Hi'));
    expect(service.blocks()).toBeNull();
  });

  it('stores nothing for the default page, so it follows later defaults', () => {
    homePage.set(page('Hi'));
    service.start();
    service.cancel();
    homePage.set(undefined);
    service.start();
    service.save();
    expect(setHomePage).toHaveBeenCalledWith(undefined);
  });

  it('does not save an empty page', () => {
    service.start();
    service.update(() => []);
    service.save();
    expect(setHomePage).not.toHaveBeenCalled();
    expect(service.blocks()).toEqual([]);
  });

  it('notices that someone else changed the page', () => {
    service.start();
    expect(service.isOutdated()).toBe(false);
    homePage.set(page('Theirs'));
    expect(service.isOutdated()).toBe(true);
  });
});

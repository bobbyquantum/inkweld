import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type Project } from '@inkweld/index';
import {
  defaultHomeBlocks,
  type HomeBlock,
  type HomePage,
} from '@models/home-page';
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

  describe('when someone else saves the page meanwhile', () => {
    const text = (id: string, markdown: string): HomeBlock => ({
      id,
      type: 'text',
      width: 'full',
      markdown,
    });
    const links = (...elementIds: string[]): HomeBlock => ({
      id: 'links',
      type: 'links',
      width: 'full',
      elementIds,
    });

    beforeEach(() => {
      homePage.set({
        blocks: [text('a', 'Hi'), links('one', 'two'), text('b', 'Bye')],
      });
      service.start();
    });

    it('saves what was changed here, and keeps what they changed', () => {
      service.update(([, , last]) => [text('a', 'Mine'), links('two'), last]);
      homePage.set({
        blocks: [
          text('new', 'Theirs'),
          text('a', 'Hi'),
          links('one', 'two', 'three'),
        ],
      });

      expect(service.replacesOthers()).toBe(false);
      service.save();

      expect(homePage()).toEqual({
        blocks: [
          text('new', 'Theirs'),
          text('a', 'Mine'),
          links('two', 'three'),
        ],
      });
    });

    it('does the same on the page that every project starts with', () => {
      service.cancel();
      homePage.set(undefined);
      service.start();
      service.update(blocks => [...blocks, text('a', 'Mine')]);
      homePage.set({ blocks: [...defaultHomeBlocks(), text('b', 'Theirs')] });

      expect(service.replacesOthers()).toBe(false);
      service.save();

      expect(
        homePage()
          ?.blocks.map(({ id }) => id)
          .sort()
      ).toEqual(['a', 'b', 'header', 'pinned', 'recent'].sort());
    });

    it.each<[string, HomeBlock[], boolean]>([
      ['the text that was changed here', [text('a', 'Theirs')], true],
      ['the same text in the same way', [text('a', 'Mine')], false],
      ['another text', [text('a', 'Hi'), text('b', 'Theirs')], false],
      ['the sequence', [text('b', 'Bye'), text('a', 'Hi')], false],
    ])('says whether they changed %s', (_, blocks, expected) => {
      service.update(([, ...others]) => [text('a', 'Mine'), ...others]);
      homePage.set({ blocks });

      expect(service.replacesOthers()).toBe(expected);
    });

    it('has nothing to say when both put the links in another order', () => {
      service.cancel();
      homePage.set({ blocks: [links('one', 'two', 'three')] });
      service.start();
      service.update(() => [links('two', 'one', 'three')]);
      homePage.set({ blocks: [links('one', 'three', 'two')] });

      expect(service.replacesOthers()).toBe(false);
    });

    it('counts a block that they removed and that was changed here', () => {
      service.update(([, ...others]) => [text('a', 'Mine'), ...others]);
      homePage.set({ blocks: [text('b', 'Bye')] });

      expect(service.replacesOthers()).toBe(true);
      service.save();
      expect(homePage()?.blocks).toEqual([text('a', 'Mine'), text('b', 'Bye')]);
    });

    it('has nothing to say when nothing is edited', () => {
      service.cancel();
      homePage.set(page('Theirs'));

      expect(service.replacesOthers()).toBe(false);
    });
  });
});

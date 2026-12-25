import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../../../../testing/transloco-test-provider';
import type { TimelineItemDetails } from '../item-card/timeline-item-card.component';
import { TimelineEventListComponent } from './timeline-event-list.component';

const items: TimelineItemDetails[] = [
  { kind: 'era', id: 'age', title: 'Silver age', date: '1', color: 'red' },
  {
    kind: 'event',
    id: 'war',
    title: 'The war',
    date: '20',
    color: 'red',
    trackName: 'Politics',
    linkedElementName: 'Cloudspire',
  },
];

function create(all: TimelineItemDetails[]) {
  TestBed.configureTestingModule({
    imports: [translocoTestProvider(), TimelineEventListComponent],
  });
  const fixture = TestBed.createComponent(TimelineEventListComponent);
  fixture.componentRef.setInput('items', all);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const find = (id: string) =>
    host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const search = (text: string) => {
    const input = find('timeline-list-search') as HTMLInputElement;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  return { fixture, find, search };
}

describe('TimelineEventListComponent', () => {
  it('finds items by any of their words', () => {
    const { find, search } = create(items);
    search('POLITICS cloud');
    expect(find('timeline-list-item-war')).toBeTruthy();
    expect(find('timeline-list-item-age')).toBeNull();
    search('nothing like it');
    expect(find('timeline-list-empty')?.textContent).toContain('matches');
    search('');
    expect(find('timeline-list-item-age')).toBeTruthy();
  });

  it('reports the picked item', () => {
    const { find, fixture } = create(items);
    const picked = vi.fn();
    fixture.componentInstance.picked.subscribe(picked);
    find('timeline-list-item-war')?.click();
    expect(picked).toHaveBeenCalledWith(items[1]);
  });

  it('says when the timeline is empty', () => {
    const { find } = create([]);
    expect(find('timeline-list-empty')?.textContent).toContain('Nothing');
  });
});

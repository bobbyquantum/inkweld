import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { InsertLinkService } from './insert-link.service';

describe('InsertLinkService', () => {
  let service: InsertLinkService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [translocoTestProvider()],
      providers: [provideZonelessChangeDetection(), InsertLinkService],
    });
    service = TestBed.inject(InsertLinkService);
  });

  it('should increment triggerCount on each call', () => {
    service.trigger();
    service.trigger();
    service.trigger();
    expect(service.triggerCount()).toBe(3);
  });
});

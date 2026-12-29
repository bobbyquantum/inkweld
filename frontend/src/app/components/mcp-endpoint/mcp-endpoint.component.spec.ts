import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { SetupService } from '@services/core/setup.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { translocoTestProvider } from '../../../testing/transloco-test-provider';
import { McpEndpointComponent } from './mcp-endpoint.component';

const URL = 'https://inkweld.test/api/v1/ai/mcp';

describe('McpEndpointComponent', () => {
  let fixture: ComponentFixture<McpEndpointComponent>;
  const open = vi.fn();
  const writeText = vi.fn();

  const find = (testId: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      `[data-testid="${testId}"]`
    );

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    TestBed.configureTestingModule({
      imports: [translocoTestProvider(), McpEndpointComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: MatSnackBar, useValue: { open } },
        {
          provide: SetupService,
          useValue: { getServerUrl: () => 'https://inkweld.test' },
        },
      ],
    });
    fixture = TestBed.createComponent(McpEndpointComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the address on the active server', () => {
    expect(find('mcp-url-display')?.textContent).toContain(URL);
  });

  it.each([
    ['says so once it is copied', true, 'MCP endpoint URL copied to clipboard'],
    ['says so when copying fails', false, 'Failed to copy to clipboard'],
  ])('%s', async (_name, works, message) => {
    if (works) writeText.mockResolvedValue(undefined);
    else writeText.mockRejectedValue(new Error('no clipboard'));

    find('copy-mcp-url-button')?.click();
    await fixture.whenStable();

    expect(writeText).toHaveBeenCalledWith(URL);
    expect(open).toHaveBeenCalledWith(message, 'Close', { duration: 2000 });
  });
});

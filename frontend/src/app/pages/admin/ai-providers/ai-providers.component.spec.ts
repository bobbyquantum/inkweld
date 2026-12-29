import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { provideRouter } from '@angular/router';
import { DialogGatewayService } from '@services/core/dialog-gateway.service';
import { SystemConfigService } from '@services/core/system-config.service';
import {
  AIProvidersService,
  type ProviderConnectionTest,
  ProviderConnectionTestProblem,
  ProviderSettingSource,
  type ProvidersStatusResponse,
  type ProviderStatus,
  ProviderStatusMissing,
  type ProviderSuccessResponse,
} from 'api-client';
import { of, Subject, throwError } from 'rxjs';
import { type MockedObject, vi } from 'vitest';

import { translocoTestProvider } from '../../../../testing/transloco-test-provider';
import { AdminAiProvidersComponent } from './ai-providers.component';

async function flushPromises(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe('AdminAiProvidersComponent', () => {
  let component: AdminAiProvidersComponent;
  let fixture: ComponentFixture<AdminAiProvidersComponent>;
  let mockProvidersService: MockedObject<AIProvidersService>;
  let refreshSystemFeatures: ReturnType<typeof vi.fn>;

  const createMockProviders = (): ProvidersStatusResponse => ({
    providers: [
      {
        id: 'openai',
        name: 'OpenAI',
        description: 'OpenAI GPT models',
        hasApiKey: true,
        supportsImages: true,
        supportsText: true,
        imageEnabled: true,
        textEnabled: true,
      },
      {
        id: 'openrouter',
        name: 'OpenRouter',
        description: 'Multiple AI providers via OpenRouter',
        hasApiKey: false,
        supportsImages: true,
        supportsText: true,
        imageEnabled: false,
        textEnabled: false,
      },
      {
        id: 'anthropic',
        name: 'Anthropic',
        description: 'Claude models',
        hasApiKey: false,
        supportsImages: false,
        supportsText: true,
        textEnabled: false,
      },
      {
        id: 'stable-diffusion',
        name: 'Stable Diffusion',
        description: 'Self-hosted Stable Diffusion',
        hasApiKey: false,
        supportsImages: true,
        supportsText: false,
        requiresEndpoint: true,
        hasEndpoint: false,
        imageEnabled: false,
      },
      {
        id: 'falai',
        name: 'Fal.ai',
        description: 'Fal.ai cloud inference',
        hasApiKey: false,
        supportsImages: true,
        supportsText: false,
        imageEnabled: false,
      },
    ] satisfies ProviderStatus[],
  });

  beforeEach(async () => {
    mockProvidersService = {
      getAiProvidersStatus: vi.fn().mockReturnValue(of(createMockProviders())),
      testAiProviderConnection: vi
        .fn()
        .mockReturnValue(of({ ok: true } satisfies ProviderConnectionTest)),
      setAiProviderKey: vi
        .fn()
        .mockReturnValue(
          of({ success: true } satisfies ProviderSuccessResponse)
        ),
      deleteAiProviderKey: vi
        .fn()
        .mockReturnValue(
          of({ success: true } satisfies ProviderSuccessResponse)
        ),
      setAiProviderEndpoint: vi
        .fn()
        .mockReturnValue(
          of({ success: true } satisfies ProviderSuccessResponse)
        ),
      setAiProviderAccountId: vi
        .fn()
        .mockReturnValue(
          of({ success: true } satisfies ProviderSuccessResponse)
        ),
      setAiProviderImageEnabled: vi
        .fn()
        .mockReturnValue(
          of({ success: true } satisfies ProviderSuccessResponse)
        ),
      setAiProviderTextEnabled: vi
        .fn()
        .mockReturnValue(
          of({ success: true } satisfies ProviderSuccessResponse)
        ),
    } as unknown as MockedObject<AIProvidersService>;

    refreshSystemFeatures = vi.fn();

    await TestBed.configureTestingModule({
      imports: [
        translocoTestProvider(),
        AdminAiProvidersComponent,
        MatButtonModule,
        MatCardModule,
        MatDividerModule,
        MatFormFieldModule,
        MatIconModule,
        MatIconTestingModule,
        MatInputModule,
        MatProgressSpinnerModule,
        MatSnackBarModule,
      ],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: AIProvidersService, useValue: mockProvidersService },
        {
          provide: SystemConfigService,
          useValue: { refreshSystemFeatures },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminAiProvidersComponent);
    component = fixture.componentInstance;
  });

  describe('initialization', () => {
    it('should load providers on init', async () => {
      component.ngOnInit();
      await flushPromises();

      expect(mockProvidersService.getAiProvidersStatus).toHaveBeenCalled();
      expect(component.providers()).toHaveLength(5);
      expect(component.isLoading()).toBe(false);
    });

    it('should set error when loading fails', async () => {
      const error = new Error('Failed to load');
      mockProvidersService.getAiProvidersStatus = vi.fn(() => {
        throw error;
      });

      component.ngOnInit();
      await flushPromises();

      expect(component.error()).toBeTruthy();
      expect(component.isLoading()).toBe(false);
    });
  });

  /** The page with the default answer, changed for one provider. */
  const show = async (id?: string, changes: Partial<ProviderStatus> = {}) => {
    const { providers } = createMockProviders();
    mockProvidersService.getAiProvidersStatus = vi.fn().mockReturnValue(
      of({
        providers: providers.map(p => (p.id === id ? { ...p, ...changes } : p)),
      })
    );
    fixture.detectChanges();
    await settle();
  };

  const settle = async () => {
    await flushPromises();
    fixture.detectChanges();
  };

  const card = (id: string) =>
    fixture.nativeElement.querySelector(
      `[data-testid="ai-provider-card-${id}"]`
    ) as HTMLElement;

  const find = <T extends HTMLElement>(id: string, testId: string) =>
    card(id).querySelector<T>(`[data-testid="ai-provider-${testId}"]`);

  const click = async (id: string, testId: string) => {
    find<HTMLButtonElement>(id, testId)!.click();
    await settle();
  };

  const typeInto = async (id: string, field: string, text: string) => {
    const input = find<HTMLInputElement>(id, `${field}-input`)!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await settle();
  };

  const typed = (id: string, field: string) =>
    find<HTMLInputElement>(id, `${field}-input`)?.value;

  describe('API key', () => {
    beforeEach(() => show());

    it('should open and close its field', async () => {
      await click('openai', 'update-key-openai');
      expect(typed('openai', 'key')).toBe('');
      expect(find('openai', 'update-key-openai')).toBeNull();

      await click('openai', 'key-cancel');
      expect(typed('openai', 'key')).toBeUndefined();
      expect(find('openai', 'update-key-openai')).not.toBeNull();
    });

    it('should save what was typed, without blanks around it', async () => {
      await click('openrouter', 'add-key-openrouter');
      await typeInto('openrouter', 'key', ' new-api-key ');
      await click('openrouter', 'key-save');

      expect(mockProvidersService.setAiProviderKey).toHaveBeenCalledWith(
        'openrouter',
        { apiKey: 'new-api-key' }
      );
      expect(typed('openrouter', 'key')).toBeUndefined();
      expect(refreshSystemFeatures).toHaveBeenCalled();
    });

    it('should say what to enter for a server of your own', async () => {
      await click('openai', 'update-key-openai');
      await click('openrouter', 'add-key-openrouter');
      await click('stable-diffusion', 'add-key-stable-diffusion');

      const fields = [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll(
          'mat-form-field'
        ),
      ].map(field => field.querySelector('mat-hint')?.textContent);
      expect(fields).toEqual([
        expect.stringContaining('such as Ollama, enter any text'),
        undefined,
        expect.stringContaining('--api-auth, enter user:password'),
      ]);
    });

    it('should not save an empty one', async () => {
      await click('openai', 'update-key-openai');
      await typeInto('openai', 'key', '   ');

      const save = find<HTMLButtonElement>('openai', 'key-save')!;
      expect(save.disabled).toBe(true);
      await component.saveSetting(
        component.providers()[0],
        component.providers()[0].settings[0]
      );
      expect(mockProvidersService.setAiProviderKey).not.toHaveBeenCalled();
    });

    it('should keep the field open when saving fails', async () => {
      vi.spyOn(console, 'error').mockReturnValue();
      const message = vi.spyOn(
        fixture.debugElement.injector.get(MatSnackBar),
        'open'
      );
      mockProvidersService.setAiProviderKey.mockReturnValue(
        throwError(() => new Error('refused'))
      );
      await click('openrouter', 'add-key-openrouter');
      await typeInto('openrouter', 'key', 'new-api-key');
      await click('openrouter', 'key-save');

      expect(message.mock.calls.map(([text]) => text)).toEqual([
        'Failed to save OpenRouter API key',
      ]);
      expect(typed('openrouter', 'key')).toBe('new-api-key');
      expect(find<HTMLButtonElement>('openrouter', 'key-save')!.disabled).toBe(
        false
      );
      expect(refreshSystemFeatures).not.toHaveBeenCalled();
    });

    it.each([true, false])(
      'should be deleted only once that is confirmed (%s)',
      async confirmed => {
        const confirmSpy = vi
          .spyOn(TestBed.inject(DialogGatewayService), 'openConfirmationDialog')
          .mockResolvedValue(confirmed);

        await click('openai', 'delete-key-openai');

        expect(confirmSpy).toHaveBeenCalled();
        const deletions = mockProvidersService.deleteAiProviderKey.mock.calls;
        expect(deletions).toEqual(confirmed ? [['openai']] : []);
        expect(refreshSystemFeatures).toHaveBeenCalledTimes(confirmed ? 1 : 0);
      }
    );
  });

  it("should not offer to delete a key of the server's environment", async () => {
    await show('openai', { apiKeySource: ProviderSettingSource.Environment });

    expect(find('openai', 'key-configured')!.textContent).toContain(
      "Configured (from the server's environment)"
    );
    expect(find('openai', 'delete-key-openai')).toBeNull();

    await click('openai', 'update-key-openai');
    expect(find('openai', 'key-edit')!.textContent).toContain(
      'What you save here is used instead'
    );
  });

  it('should say what a provider works without', async () => {
    await show('stable-diffusion', {
      missing: [ProviderStatusMissing.Endpoint],
    });

    expect(find('stable-diffusion', 'key-optional')).not.toBeNull();
    expect(find('stable-diffusion', 'key-not-configured')).toBeNull();
    expect(find('stable-diffusion', 'endpoint-not-configured')).not.toBeNull();
    // An older server doesn't say what its providers need
    expect(find('falai', 'key-optional')).toBeNull();
    expect(find('falai', 'key-not-configured')).not.toBeNull();
  });

  describe('address of an own server', () => {
    const OWN_SERVER = 'http://ai.home.arpa:11434/v1';
    const withAddress: Partial<ProviderStatus> = {
      requiresEndpoint: true,
      hasEndpoint: true,
      endpoint: OWN_SERVER,
      endpointSource: ProviderSettingSource.Database,
    };

    it.each([
      ['stable-diffusion', 'http://192.168.1.20:7860'],
      ['comfyui', 'http://192.168.1.20:8188'],
      ['openai', 'http://192.168.1.20:11434/v1'],
    ])('should have an example for %s', async (id, example) => {
      // ComfyUI takes the place of Fal.ai here
      const place = id === 'comfyui' ? 'falai' : id;
      await show(place, { id, requiresEndpoint: true });
      await click(id, `add-endpoint-${id}`);

      expect(find<HTMLInputElement>(id, 'endpoint-input')!.placeholder).toBe(
        example
      );
    });

    it('should be saved', async () => {
      await show();
      await click('stable-diffusion', 'add-endpoint-stable-diffusion');
      const save = find<HTMLButtonElement>(
        'stable-diffusion',
        'endpoint-save'
      )!;
      expect(save.disabled).toBe(true);

      await typeInto('stable-diffusion', 'endpoint', 'https://sd.example.com');
      await click('stable-diffusion', 'endpoint-save');

      expect(mockProvidersService.setAiProviderEndpoint).toHaveBeenCalledWith(
        'stable-diffusion',
        { endpoint: 'https://sd.example.com' }
      );
    });

    it('should be on the card, and in the field to change it', async () => {
      await show('openai', withAddress);

      expect(find('openai', 'endpoint-configured')!.textContent).toContain(
        OWN_SERVER
      );
      await click('openai', 'update-endpoint-openai');
      expect(typed('openai', 'endpoint')).toBe(OWN_SERVER);
    });

    it('should be removed by saving an empty field', async () => {
      await show('openai', withAddress);
      const message = vi.spyOn(
        fixture.debugElement.injector.get(MatSnackBar),
        'open'
      );
      await click('openai', 'update-endpoint-openai');
      await typeInto('openai', 'endpoint', '');
      await click('openai', 'endpoint-save');

      expect(mockProvidersService.setAiProviderEndpoint).toHaveBeenCalledWith(
        'openai',
        { endpoint: '' }
      );
      expect(message.mock.calls.map(([text]) => text)).toEqual([
        'OpenAI endpoint removed',
      ]);
    });

    it("should not be removable when it comes from the server's environment", async () => {
      await show('openai', {
        ...withAddress,
        endpointSource: ProviderSettingSource.Environment,
      });
      await click('openai', 'update-endpoint-openai');
      await typeInto('openai', 'endpoint', '');

      const save = find<HTMLButtonElement>('openai', 'endpoint-save')!;
      expect(save.disabled).toBe(true);
    });
  });

  it('should show, save and remove the account ID of Workers AI', async () => {
    const { providers } = createMockProviders();
    const workersai: ProviderStatus = {
      ...providers[4],
      id: 'workersai',
      requiresAccountId: true,
      hasAccountId: true,
      accountId: 'my-account',
      accountIdSource: ProviderSettingSource.Database,
    };
    mockProvidersService.getAiProvidersStatus = vi
      .fn()
      .mockReturnValue(of({ providers: [workersai] }));
    fixture.detectChanges();
    await settle();

    expect(find('workersai', 'account-id-configured')!.textContent).toContain(
      'my-account'
    );
    await click('workersai', 'update-account-id-workersai');
    await typeInto('workersai', 'account-id', 'other-account');
    await click('workersai', 'account-id-save');
    await click('workersai', 'update-account-id-workersai');
    await typeInto('workersai', 'account-id', '');
    await click('workersai', 'account-id-save');

    expect(mockProvidersService.setAiProviderAccountId.mock.calls).toEqual([
      ['workersai', { accountId: 'other-account' }],
      ['workersai', { accountId: '' }],
    ]);
  });

  describe('connection', () => {
    const ready: Partial<ProviderStatus> = {
      name: 'ComfyUI',
      id: 'comfyui',
      missing: [],
      requiresEndpoint: true,
      hasEndpoint: true,
      endpoint: 'http://192.168.1.20:8188',
    };
    const said = (id = 'comfyui') =>
      find(id, `connection-${id}`)!.textContent.replace(/\s+/g, ' ');
    const answer = (result: ProviderConnectionTest) =>
      mockProvidersService.testAiProviderConnection.mockReturnValue(
        of(result) as never
      );
    const saveEndpoint = async () => {
      await click('comfyui', 'update-endpoint-comfyui');
      await click('comfyui', 'endpoint-save');
    };

    it('should be tested once a setting is saved, and not before', async () => {
      await show('falai', ready);
      expect(said()).toBe('');
      expect(
        mockProvidersService.testAiProviderConnection
      ).not.toHaveBeenCalled();

      await saveEndpoint();

      expect(
        mockProvidersService.testAiProviderConnection
      ).toHaveBeenCalledExactlyOnceWith('comfyui');
      expect(said()).toContain('Works');
    });

    it('should keep what was saved and say what is wrong', async () => {
      await show('falai', ready);
      answer({
        ok: false,
        problem: ProviderConnectionTestProblem.IpFromCloudflare,
        status: 403,
      });
      await saveEndpoint();

      expect(typed('comfyui', 'endpoint')).toBeUndefined();
      expect(said()).toContain("runs on Cloudflare, which can't call an IP");

      answer({ ok: true });
      await click('comfyui', 'test-comfyui');
      expect(said()).toContain('Works');
    });

    it.each(Object.values(ProviderConnectionTestProblem))(
      'should have a sentence for %s',
      async problem => {
        await show('falai', ready);
        answer({ ok: false, problem, status: 418 });
        await click('comfyui', 'test-comfyui');

        expect(said()).not.toContain('admin.aiProviders');
        expect(said()).not.toContain('{{');
        expect(said()).toMatch(/\.\s*$/);
      }
    );

    it('should say what a wrong answer means for each provider', async () => {
      await show('openai', { missing: [] });
      answer({
        ok: false,
        problem: ProviderConnectionTestProblem.WrongService,
      });
      await click('openai', 'test-openai');
      expect(said('openai')).toContain('for Open WebUI with /api/v1');
    });

    it('should name both the token and the account of Workers AI', async () => {
      await show('falai', { ...ready, id: 'workersai' });
      answer({
        ok: false,
        problem: ProviderConnectionTestProblem.KeyRefused,
        status: 401,
      });
      await click('workersai', 'test-workersai');
      expect(said('workersai')).toContain('this token for this account');
    });

    it('should not speak of an address that nobody entered', async () => {
      await show('openai', { missing: [] });
      answer({ ok: false, problem: ProviderConnectionTestProblem.Unreachable });
      await click('openai', 'test-openai');
      expect(said('openai')).toContain("can't reach OpenAI");
    });

    it('should say when it could not be tested', async () => {
      vi.spyOn(console, 'error').mockReturnValue();
      await show('falai', ready);
      mockProvidersService.testAiProviderConnection.mockReturnValue(
        throwError(() => new Error('no connection'))
      );
      await click('comfyui', 'test-comfyui');
      expect(said()).toContain('could not be tested');
    });

    it('should wait until nothing is missing', async () => {
      await show('stable-diffusion', {
        missing: [ProviderStatusMissing.Endpoint],
      });
      expect(find('stable-diffusion', 'test-stable-diffusion')).toBeNull();

      await click('stable-diffusion', 'add-key-stable-diffusion');
      await typeInto('stable-diffusion', 'key', 'user:password');
      await click('stable-diffusion', 'key-save');
      expect(
        mockProvidersService.testAiProviderConnection
      ).not.toHaveBeenCalled();
    });

    it('should forget the answer for settings that have changed', async () => {
      await show('falai', ready);
      const slow = new Subject<ProviderConnectionTest>();
      mockProvidersService.testAiProviderConnection.mockReturnValue(
        slow as never
      );
      await click('comfyui', 'test-comfyui');
      expect(said()).toContain('Testing');

      answer({ ok: true });
      await saveEndpoint();
      slow.next({ ok: false, problem: ProviderConnectionTestProblem.Timeout });
      await settle();
      expect(said()).toContain('Works');
    });
  });

  describe('several open fields', () => {
    beforeEach(async () => {
      await show('openai', { requiresEndpoint: true, hasEndpoint: false });
      await click('openai', 'update-key-openai');
      await typeInto('openai', 'key', 'typed-key');
      await click('openai', 'add-endpoint-openai');
      await typeInto('openai', 'endpoint', 'http://ai.home.arpa/v1');
      await click('openrouter', 'add-key-openrouter');
      await typeInto('openrouter', 'key', 'other-key');
    });

    it('should keep what is typed in the others when one is saved', async () => {
      await click('openai', 'key-save');

      expect(typed('openai', 'key')).toBeUndefined();
      expect(typed('openai', 'endpoint')).toBe('http://ai.home.arpa/v1');
      expect(typed('openrouter', 'key')).toBe('other-key');
    });

    it('should keep the cards on the page while they are read again', async () => {
      const answer = new Subject<ProvidersStatusResponse>();
      mockProvidersService.getAiProvidersStatus = vi
        .fn()
        .mockReturnValue(answer);
      const before = card('openrouter');

      await click('openai', 'key-save');
      expect(card('openrouter')).toBe(before);

      answer.next(createMockProviders());
      answer.complete();
      await settle();
      expect(card('openrouter')).toBe(before);
    });

    it('should each belong to a label of their own', () => {
      const inputs = [...fixture.nativeElement.querySelectorAll('input')];
      expect(
        new Set(inputs.map((input: HTMLInputElement) => input.id)).size
      ).toBe(3);
    });
  });

  describe('switches', () => {
    const toggle = (id: string, name = 'toggle') =>
      find(id, `${name}-${id}`)?.querySelector<HTMLButtonElement>('button');

    const isOn = (id: string, name?: string) =>
      toggle(id, name)?.getAttribute('aria-checked');

    /** The server's next answer, once a switch has been used. */
    const nextAnswer = (id: string, changes: Partial<ProviderStatus>) => {
      const { providers } = createMockProviders();
      mockProvidersService.getAiProvidersStatus.mockReturnValue(
        of({
          providers: providers.map(p =>
            p.id === id ? { ...p, ...changes } : p
          ),
        }) as never
      );
    };

    it('should be there for what a provider can do', async () => {
      await show();

      const names = component
        .providers()
        .map(({ id }) => [
          id,
          ...['toggle', 'text-toggle'].filter(name => toggle(id, name)),
        ]);
      expect(names).toEqual([
        ['openai', 'toggle', 'text-toggle'],
        ['openrouter', 'toggle', 'text-toggle'],
        ['anthropic', 'text-toggle'],
        ['stable-diffusion', 'toggle'],
        ['falai', 'toggle'],
      ]);
      expect(card('openai').textContent).toContain('Use for images');
      expect(card('anthropic').textContent).toContain('Use for text');
    });

    it('should explain the switches on the card, not in tooltips over them', async () => {
      await show('openrouter', { missing: [ProviderStatusMissing.ApiKey] });

      expect(
        card('openai').querySelector('.mat-mdc-tooltip-trigger')
      ).toBeNull();
      const described = (id: string, testId = 'toggle') => {
        const ids = toggle(id, testId)!.getAttribute('aria-describedby');
        return ids && card(id).querySelector(`[id="${ids}"]`)?.textContent;
      };
      expect(described('openai')).toBeFalsy();
      expect(described('openai', 'text-toggle')).toContain('Auto-Review');
      expect(described('openrouter')).toBe('Configure API key first');
      expect(described('openrouter', 'text-toggle')).toBe(
        'Configure API key first'
      );
      expect(find('openai', 'missing-openai')).toBeNull();
    });

    it('should stop text without stopping images', async () => {
      await show();
      nextAnswer('openai', { textEnabled: false });

      toggle('openai', 'text-toggle')!.click();
      await settle();

      expect(
        mockProvidersService.setAiProviderTextEnabled
      ).toHaveBeenCalledExactlyOnceWith('openai', { enabled: false });
      expect(
        mockProvidersService.setAiProviderImageEnabled
      ).not.toHaveBeenCalled();
      expect(isOn('openai', 'text-toggle')).toBe('false');
      expect(isOn('openai')).toBe('true');
      expect(refreshSystemFeatures).toHaveBeenCalledOnce();
    });

    it('should allow text for a provider that makes no images', async () => {
      await show('anthropic', { hasApiKey: true, missing: [] });
      nextAnswer('anthropic', { hasApiKey: true, textEnabled: true });

      toggle('anthropic', 'text-toggle')!.click();
      await settle();

      expect(
        mockProvidersService.setAiProviderTextEnabled
      ).toHaveBeenCalledExactlyOnceWith('anthropic', { enabled: true });
      expect(isOn('anthropic', 'text-toggle')).toBe('true');
    });

    it('should go back when the change is not saved', async () => {
      const open = vi.spyOn(
        fixture.debugElement.injector.get(MatSnackBar),
        'open'
      );
      await show();
      mockProvidersService.setAiProviderTextEnabled.mockReturnValue(
        throwError(() => new Error('no connection'))
      );

      toggle('openai', 'text-toggle')!.click();
      await settle();

      expect(isOn('openai', 'text-toggle')).toBe('true');
      expect(open).toHaveBeenCalledExactlyOnceWith(
        'Failed to update OpenAI',
        expect.anything(),
        expect.anything()
      );
    });

    it('should wait for what the provider needs', async () => {
      await show('stable-diffusion', {
        missing: [ProviderStatusMissing.Endpoint],
      });

      expect(toggle('stable-diffusion')!.disabled).toBe(true);
      expect(component.providers()[3].missing).toEqual(['endpoint']);
    });

    it('should work for Stable Diffusion without a key', async () => {
      const ready = { hasApiKey: false, hasEndpoint: true, missing: [] };
      await show('stable-diffusion', { ...ready, imageEnabled: true });
      expect(toggle('stable-diffusion')!.disabled).toBe(false);
      nextAnswer('stable-diffusion', { ...ready, imageEnabled: false });

      toggle('stable-diffusion')!.click();
      await settle();

      expect(
        mockProvidersService.setAiProviderImageEnabled
      ).toHaveBeenCalledWith('stable-diffusion', { enabled: false });
      expect(isOn('stable-diffusion')).toBe('false');
    });

    it('should turn a provider off whose key is gone', async () => {
      await show('falai', {
        missing: [ProviderStatusMissing.ApiKey],
        imageEnabled: true,
      });

      expect(toggle('falai')!.disabled).toBe(false);
    });
  });

  describe('helper methods', () => {
    it('should return correct provider icons', () => {
      expect(component.getProviderIcon('openai')).toBe('auto_awesome');
      expect(component.getProviderIcon('openrouter')).toBe('openrouter'); // Custom SVG icon
      expect(component.getProviderIcon('anthropic')).toBe('psychology');
      expect(component.getProviderIcon('stable-diffusion')).toBe('brush');
      expect(component.getProviderIcon('falai')).toBe('falai'); // Custom SVG icon
      expect(component.getProviderIcon('unknown')).toBe('extension');
    });

    it('should identify SVG icons correctly', () => {
      expect(component.isSvgIcon('openrouter')).toBe(true);
      expect(component.isSvgIcon('falai')).toBe(true);
      expect(component.isSvgIcon('openai')).toBe(false);
      expect(component.isSvgIcon('anthropic')).toBe(false);
      expect(component.isSvgIcon('stable-diffusion')).toBe(false);
    });

    it('should return correct capability labels', () => {
      const imageAndText = {
        supportsImages: true,
        supportsText: true,
      } as ProviderStatus;
      expect(component.getCapabilityLabel(imageAndText)).toBe('Images, Text');

      const imageOnly = {
        supportsImages: true,
        supportsText: false,
      } as ProviderStatus;
      expect(component.getCapabilityLabel(imageOnly)).toBe('Images');

      const textOnly = {
        supportsImages: false,
        supportsText: true,
      } as ProviderStatus;
      expect(component.getCapabilityLabel(textOnly)).toBe('Text');
    });
  });
});

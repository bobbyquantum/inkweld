import {
  DestroyRef,
  type EnvironmentProviders,
  inject,
  Injector,
  provideAppInitializer,
  type Provider,
  runInInjectionContext,
  signal,
} from '@angular/core';
import {
  ActivatedRoute,
  convertToParamMap,
  type Data,
  type Params,
} from '@angular/router';
import {
  type SystemFeatures,
  SystemFeaturesAppMode,
  type User,
} from '@inkweld/index';
import { AI_PREFERENCE_KEY } from '@services/core/settings.service';
import {
  APP_CONFIG_STORAGE_KEY,
  type AppConfigV2,
  type ServerConfig,
  StorageContextService,
} from '@services/core/storage-context.service';
import { SystemConfigService } from '@services/core/system-config.service';
import { UnifiedProjectService } from '@services/local/unified-project.service';
import { ProjectStateService } from '@services/project/project-state.service';
import { UnifiedUserService } from '@services/user/unified-user.service';
import { UserService } from '@services/user/user.service';
import {
  applicationConfig,
  componentWrapperDecorator,
} from '@storybook/angular-vite';
import { of } from 'rxjs';

import { ThemeService } from '../../themes/theme.service';
import {
  apiError,
  mockApiFetch,
  STORY_ROUTES,
  STORY_SERVER_URL,
  type StoryRoutes,
} from './story-api';

/** Demo projects from `public/assets/project-templates` a story can open. */
export type StoryProject =
  | 'novel-demo'
  | 'novel-empty'
  | 'worldbuilding-demo'
  | 'worldbuilding-empty'
  | 'script-demo'
  | 'ttrpg-demo'
  | 'visual-novel-demo'
  | 'empty';

export interface StoryAppOptions {
  /**
   * The kind of profile the app runs in. `none` is a first visit, before
   * setup. Defaults to `local`, which needs no server.
   */
  mode?: 'local' | 'server' | 'cloud' | 'none';
  /** Fields of the signed-in user to change, or null when signed out. */
  user?: Partial<User> | null;
  /** Server features to change, for `server` mode. */
  features?: Partial<SystemFeatures>;
  /**
   * Whether the user chose to allow AI. AI features also need the server to
   * offer them, which {@link STORY_FEATURES} does. Defaults to false.
   */
  aiAllowed?: boolean;
  /** Answers of the mocked server, for `server` mode. */
  api?: StoryRoutes;
  /** Demo project to create and open before the story renders. */
  project?: StoryProject;
  /** Show the project as a member who can't edit it. */
  readOnly?: boolean;
  /** What the component reads from the router. */
  route?: { params?: Params; queryParams?: Params; data?: Data };
  /**
   * Runs last, in an injection context, before the story renders: `inject()`
   * services here to put them in the state the story shows.
   */
  setup?: () => void | Promise<void>;
}

/** The user every story is signed in as. */
export const STORY_USER: User = {
  id: 'user-ada',
  username: 'ada',
  name: 'Ada Quill',
  email: 'ada@inkweld.example',
  enabled: true,
  approved: true,
  isAdmin: false,
  hasAvatar: false,
};

/** Slug of the demo project a story opens. */
export const STORY_PROJECT_SLUG = 'story-project';

export const STORY_FEATURES: SystemFeatures = {
  aiKillSwitch: false,
  aiKillSwitchLockedByEnv: false,
  aiAutoReview: true,
  aiImagePrompt: true,
  aiImageGeneration: true,
  appMode: SystemFeaturesAppMode.Both,
  userApprovalRequired: false,
  emailEnabled: true,
  requireEmail: false,
  passwordPolicy: {
    minLength: 8,
    requireUppercase: true,
    requireLowercase: true,
    requireNumber: true,
    requireSymbol: true,
  },
  passkeysEnabled: true,
  passwordLoginEnabled: true,
  oidcOnly: false,
  emailRecoveryEnabled: true,
  mcpEnabled: true,
  hasPrivacyPolicy: false,
  hasTerms: false,
  requirePolicyAcceptance: false,
};

/** Marks a profile (and so its databases) as belonging to a story. */
const STORY_PROFILE = 'story-';

/** Leftover story data older than this is removed. */
const STALE_AFTER_MS = 60 * 60 * 1000;

let nextProfile = 0;
let sweptStaleData = false;

/** A profile no other story uses, so stories never see each other's data. */
function storyConfig(
  mode: 'local' | 'server' | 'cloud',
  user: User
): ServerConfig {
  const unique = `${STORY_PROFILE}${Date.now()}-${nextProfile++}`;
  const now = new Date().toISOString();
  const base = {
    userProfile: { name: user.name ?? user.username, username: user.username },
    addedAt: now,
    lastUsedAt: now,
  };
  switch (mode) {
    case 'local':
      return { ...base, id: `local-${unique}`, type: 'local' };
    case 'cloud':
      return {
        ...base,
        id: `cloud-${unique}`,
        type: 'cloud',
        cloudProvider: 'dropbox',
        cloudAccountId: 'story-account',
        cloudAccountLabel: 'ada@inkweld.example',
      };
    case 'server':
      return {
        ...base,
        id: unique,
        type: 'server',
        serverUrl: STORY_SERVER_URL,
      };
  }
}

/** Put `config` in place as the active profile before the app reads it. */
function createStorageContext(
  config: ServerConfig | null
): StorageContextService {
  // The service reads its configuration once, when it is created, so writing
  // it right before that is safe even with another story's page open.
  if (config) {
    const stored: AppConfigV2 = {
      version: 2,
      activeConfigId: config.id,
      configurations: [config],
    };
    localStorage.setItem(APP_CONFIG_STORAGE_KEY, JSON.stringify(stored));
  } else {
    localStorage.removeItem(APP_CONFIG_STORAGE_KEY);
  }
  return new StorageContextService();
}

/** Remove databases that stories closed with their tab left behind. */
async function sweepStaleData(): Promise<void> {
  if (sweptStaleData) return;
  sweptStaleData = true;
  const pattern = new RegExp(String.raw`${STORY_PROFILE}(\d+)-\d+:`);
  for (const { name } of await indexedDB.databases()) {
    const createdAt = Number(name?.match(pattern)?.[1] ?? Number.NaN);
    if (name && Date.now() - createdAt > STALE_AFTER_MS) {
      indexedDB.deleteDatabase(name);
    }
  }
}

/**
 * Preferences belong to the browser, not to the story's profile. Returns a
 * function that forgets the ones stored since, so the next story starts clean.
 */
function trackBrowserPreferences(): () => void {
  const before = new Set(Object.keys(localStorage));
  return () => {
    for (const key of Object.keys(localStorage)) {
      if (!before.has(key)) localStorage.removeItem(key);
    }
  };
}

/**
 * Start the theme as the app does, which also registers its logo icons, on
 * the theme picked in the Storybook toolbar.
 */
function startTheme(theme: ThemeService): void {
  const { classList } = document.body;
  localStorage.setItem(
    'user-theme',
    classList.contains('dark-theme') ? 'dark-theme' : 'light-theme'
  );
  theme.initTheme();
}

function activatedRoute(route: StoryAppOptions['route']): object {
  const params = route?.params ?? {};
  const queryParams = route?.queryParams ?? {};
  const data = route?.data ?? {};
  const snapshot = {
    params,
    queryParams,
    data,
    fragment: null,
    url: [],
    paramMap: convertToParamMap(params),
    queryParamMap: convertToParamMap(queryParams),
  };
  const stub = {
    snapshot,
    params: of(params),
    queryParams: of(queryParams),
    data: of(data),
    fragment: of(null),
    url: of([]),
    paramMap: of(snapshot.paramMap),
    queryParamMap: of(snapshot.queryParamMap),
  };
  return { ...stub, parent: stub, root: stub };
}

/** Create the demo project and open it, as the app does from its URL. */
async function openProject(
  template: StoryProject,
  username: string
): Promise<void> {
  const projects = inject(UnifiedProjectService);
  const state = inject(ProjectStateService);
  const { default: index } =
    await import('../../../public/assets/project-templates/index.json');
  const title = index.templates.find(t => t.id === template)?.name ?? template;
  await projects.createProject(
    { title, slug: STORY_PROJECT_SLUG, username },
    template
  );
  await state.loadProject(username, STORY_PROJECT_SLUG);
}

/**
 * Providers that run a story against the app's real services, on a profile
 * of its own: browser storage for projects, canned answers for the server.
 */
export function provideStoryApp(
  options: StoryAppOptions = {}
): (Provider | EnvironmentProviders)[] {
  const mode = options.mode ?? 'local';
  if (options.project && mode !== 'local' && mode !== 'cloud') {
    throw new Error('A story project needs a `local` or `cloud` profile');
  }
  const user = { ...STORY_USER, ...options.user };
  const signedIn = options.user !== null;

  const defaults: StoryRoutes = {
    'GET /api/v1/config/features': { ...STORY_FEATURES, ...options.features },
    'GET /api/v1/health': { status: 'ok' },
    'GET /api/v1/users/me': signedIn ? user : apiError(401),
  };

  return [
    {
      provide: StorageContextService,
      useFactory: () =>
        createStorageContext(mode === 'none' ? null : storyConfig(mode, user)),
    },
    { provide: STORY_ROUTES, useValue: [options.api ?? {}, defaults] },
    { provide: ActivatedRoute, useValue: activatedRoute(options.route) },
    provideAppInitializer(async () => {
      const injector = inject(Injector);
      const storage = inject(StorageContextService);
      const forgetPreferences = trackBrowserPreferences();
      if (options.aiAllowed) localStorage.setItem(AI_PREFERENCE_KEY, 'allow');
      else localStorage.removeItem(AI_PREFERENCE_KEY);
      startTheme(inject(ThemeService));
      const restoreFetch = mockApiFetch(inject(STORY_ROUTES));
      const prefix = storage.prefix();
      inject(DestroyRef).onDestroy(() => {
        restoreFetch();
        forgetPreferences();
        if (mode !== 'none') void storage.clearPrefixedData(prefix);
      });
      void sweepStaleData();

      const inContext = <T>(fn: () => T): T =>
        runInInjectionContext(injector, fn);
      if (mode === 'server') {
        inject(SystemConfigService);
        if (signedIn) await injector.get(UserService).setCurrentUser(user);
      } else if (mode !== 'none') {
        await injector.get(UnifiedUserService).initialize();
      }
      if (options.project) {
        const template = options.project;
        await inContext(() => openProject(template, user.username));
      }
      if (options.readOnly) {
        const state = injector.get(ProjectStateService);
        for (const permission of ['canWrite', 'isOwner', 'isAdmin'] as const) {
          Object.defineProperty(state, permission, { value: signal(false) });
        }
      }
      if (options.setup) await inContext(options.setup);
    }),
  ];
}

/** {@link provideStoryApp} as a story decorator. */
export const storyApp = (options: StoryAppOptions = {}) =>
  applicationConfig({ providers: provideStoryApp(options) });

/**
 * Gives a project tab the whole frame. Tabs size themselves to the window
 * less the project page's tab bar, which a story doesn't have.
 */
export const projectTab = () =>
  componentWrapperDecorator(
    story => `
      <div style="--app-height-offset-50: 100dvh; --app-height-offset-82: 100dvh;
                  height: 100dvh; overflow: hidden;">${story}</div>
    `
  );

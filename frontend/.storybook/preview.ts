import {
  HttpBackend,
  HttpXhrBackend,
  provideHttpClient,
  withXhr,
} from '@angular/common/http';
import { provideLocationMocks } from '@angular/common/testing';
import {
  importProvidersFrom,
  provideZonelessChangeDetection,
} from '@angular/core';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { provideRouter } from '@angular/router';
import { withThemeByClassName } from '@storybook/addon-themes';
import { applicationConfig, type Preview } from '@storybook/angular-vite';
import { configure } from 'storybook/test';

import { API_PROVIDERS } from '../src/app/config/api.config';
import { StoryHttpBackend } from '../src/testing/stories/story-api';
import { StoryBlankPageComponent } from '../src/testing/stories/story-blank-page';
import { translocoTestProvider } from '../src/testing/transloco-test-provider';

// The classes src/index.html puts on <body>.
document.body.classList.add('mat-typography', 'mat-app-background');

// `findBy…` and `waitFor` give up after a second by default, which a story that
// opens a project can take on a busy machine.
configure({ asyncUtilTimeout: 10_000 });

const THEMES = { light: 'light-theme', dark: 'dark-theme' };

const preview: Preview = {
  decorators: [
    // Mirrors the app's root providers (src/app/app.config.ts) so components
    // that inject HttpClient, Transloco or any `providedIn: 'root'` service
    // render the same way they do in the app. Translations come from the
    // statically bundled `en` catalogue rather than the HTTP loader, so
    // stories render text immediately and without a backend.
    applicationConfig({
      providers: [
        provideZonelessChangeDetection(),
        // API requests are answered by the story's mocked routes, never sent
        // (src/testing/stories/story-api.ts). Assets still load.
        provideHttpClient(withXhr()),
        HttpXhrBackend,
        { provide: HttpBackend, useClass: StoryHttpBackend },
        ...API_PROVIDERS,
        // Every link leads to a blank page, without touching the address of
        // the Storybook frame.
        provideRouter([{ path: '**', component: StoryBlankPageComponent }]),
        provideLocationMocks(),
        // A test that looks at a message still fading in finds it invisible.
        {
          provide: MATERIAL_ANIMATIONS,
          useValue: { animationsDisabled: !!import.meta.env['VITEST'] },
        },
        importProvidersFrom(translocoTestProvider()),
      ],
    }),
    // ThemeService swaps these classes on <body> at runtime; the toolbar
    // switcher does the same thing so stories can be checked in both themes.
    withThemeByClassName({
      themes: THEMES,
      defaultTheme: 'light',
      parentSelector: 'body',
    }),
    // The switcher sets the class only once a story has rendered, too late for
    // `storyApp`, which starts the app's ThemeService on the class it finds.
    (story, { globals }) => {
      const dark = globals['theme'] === 'dark';
      document.body.classList.toggle(THEMES.dark, dark);
      document.body.classList.toggle(THEMES.light, !dark);
      return story();
    },
  ],
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
  },
};

export default preview;

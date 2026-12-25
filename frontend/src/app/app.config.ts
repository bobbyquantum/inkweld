import { registerLocaleData } from '@angular/common';
import {
  HTTP_INTERCEPTORS,
  provideHttpClient,
  withInterceptorsFromDi,
  withNoXsrfProtection,
  withXhr,
} from '@angular/common/http';
import localeEn from '@angular/common/locales/en';
import {
  type ApplicationConfig,
  isDevMode,
  LOCALE_ID,
  provideZonelessChangeDetection,
  type Type,
} from '@angular/core';
import {
  provideRouter,
  RouteReuseStrategy,
  TitleStrategy,
} from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { provideTransloco, type TranslocoLoader } from '@jsverse/transloco';
import { isHomeAssistantIngress } from '@utils/app-base';
import { CustomRouteReuseStrategy } from '@utils/custom-route-reuse-strategy';

import { ThemeService } from '../themes/theme.service';
import { routes } from './app.routes';
import { API_PROVIDERS } from './config/api.config';
import { AuthInterceptor } from './interceptors/auth.interceptor';
import { InkweldTitleStrategy } from './services/core/title-strategy.service';
import { TranslocoHttpLoader } from './transloco-loader';

registerLocaleData(localeEn);

/** Translations, for the app and for the notice that can replace it. */
export function provideAppTransloco(
  loader: Type<TranslocoLoader> = TranslocoHttpLoader
) {
  return provideTransloco({
    config: {
      availableLangs: [{ id: 'en', label: 'English' }],
      defaultLang: 'en',
      fallbackLang: 'en',
      reRenderOnLangChange: true,
      prodMode: !isDevMode(),
      missingHandler: {
        logMissingKey: isDevMode(),
        useFallbackTranslation: true,
        allowEmpty: false,
      },
      scopes: {
        autoPrefixKeys: false,
      },
    },
    loader,
  });
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideRouter(routes),
    provideHttpClient(
      withXhr(),
      withNoXsrfProtection(),
      withInterceptorsFromDi()
    ),
    provideAppTransloco(),
    { provide: LOCALE_ID, useValue: 'en' },
    {
      provide: HTTP_INTERCEPTORS,
      useClass: AuthInterceptor,
      multi: true,
    },

    {
      provide: RouteReuseStrategy,
      useClass: CustomRouteReuseStrategy,
    },
    {
      provide: TitleStrategy,
      useClass: InkweldTitleStrategy,
    },
    ...API_PROVIDERS,
    ThemeService,
    provideServiceWorker('ngsw-worker.js', {
      // Home Assistant serves the app under /api/hassio_ingress/<token>/, and
      // the token is only known at request time. The worker manifest is built
      // for "/", so its prefetch of /index.html leaves the ingress prefix and
      // HA answers 404 (it only serves the app shell at "/" and panel paths).
      // The install then never completes, so the worker gains nothing here.
      enabled: !isDevMode() && !isHomeAssistantIngress(),
      registrationStrategy: 'registerImmediately',
    }),
  ],
};

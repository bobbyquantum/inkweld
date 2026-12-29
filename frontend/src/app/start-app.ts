import { provideHttpClient, withXhr } from '@angular/common/http';
import {
  type ApplicationRef,
  type ComponentRef,
  provideZonelessChangeDetection,
  type Type,
} from '@angular/core';
import {
  bootstrapApplication,
  createApplication,
} from '@angular/platform-browser';
import {
  type Translation,
  type TranslocoLoader,
  TranslocoService,
} from '@jsverse/transloco';
import { of } from 'rxjs';

import { AppComponent } from './app.component';
import { appConfig, provideAppTransloco } from './app.config';
import { OutdatedWindowComponent } from './components/outdated-window/outdated-window.component';
import { StorageBlockedComponent } from './components/storage-blocked/storage-blocked.component';
import {
  checkProtocolMarker,
  watchProtocolMarker,
} from './services/core/protocol-marker';
import { isStorageBlocked } from './utils/storage-access';

/** The two ways Angular starts, replaceable in tests. */
interface AngularStart {
  bootstrapApplication: typeof bootstrapApplication;
  createApplication: typeof createApplication;
}

const ANGULAR: AngularStart = { bootstrapApplication, createApplication };

/**
 * How long the app keeps running behind the notice, so that edits waiting out
 * a debounce (500 ms at most) are still stored.
 */
export const LAST_SAVES_MS = 1000;

/**
 * Start Inkweld, unless a build with a newer sync protocol has already run in
 * this browser: then only the notice that asks for a reload is shown, and no
 * service of the app starts. When a newer build starts later, in another
 * window, the running app is taken down and replaced by the same notice.
 *
 * A browser that lets the page store nothing gets a notice too: the first
 * service that reads a setting would throw, and the page would stay empty.
 */
export async function startApp(angular: AngularStart = ANGULAR): Promise<void> {
  if (isStorageBlocked()) {
    await showNotice(angular, StorageBlockedComponent, 'app-storage-blocked');
    return;
  }
  if (checkProtocolMarker()) {
    await showOutdatedWindow(angular, true);
    return;
  }
  const starting = angular.bootstrapApplication(AppComponent, appConfig);
  watchProtocolMarker(() => {
    void replaceApp(angular, starting).catch((error: unknown) => {
      console.error('[StartApp] Could not stop the outdated app', error);
    });
  });
  await starting;
}

async function replaceApp(
  angular: AngularStart,
  starting: Promise<ApplicationRef>
): Promise<void> {
  const app = await starting;
  try {
    // Forms that save when they lose focus. The notice then takes all input.
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const notice = await showOutdatedWindow(
      angular,
      false,
      app.injector.get(TranslocoService).getTranslation('en')
    );
    notice.setInput('saving', true);
    await new Promise(resolve => setTimeout(resolve, LAST_SAVES_MS));
    notice.setInput('saving', false);
  } finally {
    // Shortcuts, background jobs and AI agents' tools write too, not only the
    // open page, so the whole app goes.
    app.destroy();
  }
}

/**
 * @param reloaded - The page was loaded in this state, see the component.
 * @param translation - See `showNotice`.
 */
async function showOutdatedWindow(
  angular: AngularStart,
  reloaded: boolean,
  translation?: Translation
): Promise<ComponentRef<OutdatedWindowComponent>> {
  const notice = await showNotice(
    angular,
    OutdatedWindowComponent,
    'app-outdated-window',
    translation
  );
  notice.setInput('reloaded', reloaded);
  return notice;
}

/**
 * Show a component that stands alone, without any service of the app.
 *
 * @param translation - The running app's texts: the server may be gone or
 * already updated. Without them they are loaded as usual.
 */
async function showNotice<T>(
  angular: AngularStart,
  component: Type<T>,
  selector: string,
  translation?: Translation
): Promise<ComponentRef<T>> {
  const loader =
    translation && Object.keys(translation).length > 0
      ? loaderOf(translation)
      : undefined;
  const app = await angular.createApplication({
    providers: [
      provideZonelessChangeDetection(),
      provideHttpClient(withXhr()),
      provideAppTransloco(loader),
    ],
  });
  const host = document.createElement(selector);
  document.body.append(host);
  return app.bootstrap(component, host);
}

/** A loader that hands out texts already in memory. */
function loaderOf(translation: Translation): Type<TranslocoLoader> {
  return class {
    getTranslation = () => of(translation);
  };
}

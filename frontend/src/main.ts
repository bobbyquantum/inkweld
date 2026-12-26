import { relayGoogleAuthResponse } from './app/services/cloud-sync/google-drive/google-auth';
import { captureInstallPromptEarly } from './app/services/core/pwa-install.service';
import { startApp } from './app/start-app';
import { ensureRandomUuid } from './app/utils/web-crypto';

// A Google Drive token renewal lands in a hidden iframe or a popup. Hand the
// token to the Inkweld tab instead of starting a second copy of the app there.
if (!relayGoogleAuthResponse()) {
  // The browser's install offer can arrive before Angular has started.
  captureInstallPromptEarly();
  ensureRandomUuid();
  startApp().catch((err: unknown) => {
    console.error(err);
  });
}

import { isDevMode } from '@angular/core';
import { TranslocoTestingModule } from '@jsverse/transloco';

import aboutEn from '../../public/assets/i18n/en/about.json';
import adminEn from '../../public/assets/i18n/en/admin.json';
import appEn from '../../public/assets/i18n/en/app.json';
import authEn from '../../public/assets/i18n/en/auth.json';
import canvasEn from '../../public/assets/i18n/en/canvas.json';
import commonEn from '../../public/assets/i18n/en/common.json';
import datePickerEn from '../../public/assets/i18n/en/datePicker.json';
import dialogsEn from '../../public/assets/i18n/en/dialogs.json';
import editorEn from '../../public/assets/i18n/en/editor.json';
import homeEn from '../../public/assets/i18n/en/home.json';
import loginEn from '../../public/assets/i18n/en/login.json';
import mediaEn from '../../public/assets/i18n/en/media.json';
import messagesEn from '../../public/assets/i18n/en/messages.json';
import projectEn from '../../public/assets/i18n/en/project.json';
import publishEn from '../../public/assets/i18n/en/publish.json';
import relationshipsEn from '../../public/assets/i18n/en/relationships.json';
import settingsEn from '../../public/assets/i18n/en/settings.json';
import tagsEn from '../../public/assets/i18n/en/tags.json';
import templatesEn from '../../public/assets/i18n/en/templates.json';
import timelineEn from '../../public/assets/i18n/en/timeline.json';
import tutorialEn from '../../public/assets/i18n/en/tutorial.json';
import visualNovelEn from '../../public/assets/i18n/en/visualNovel.json';
import worldbuildingEn from '../../public/assets/i18n/en/worldbuilding.json';

const enTranslations = {
  ...commonEn,
  app: appEn,
  login: loginEn,
  home: homeEn,
  settings: settingsEn,
  editor: editorEn,
  project: projectEn,
  dialogs: dialogsEn,
  admin: adminEn,
  auth: authEn,
  canvas: canvasEn,
  timeline: timelineEn,
  datePicker: datePickerEn,
  media: mediaEn,
  worldbuilding: worldbuildingEn,
  publish: publishEn,
  about: aboutEn,
  relationships: relationshipsEn,
  tags: tagsEn,
  templates: templatesEn,
  messages: messagesEn,
  tutorial: tutorialEn,
  visualNovel: visualNovelEn,
};

/** `{ a: { b: 'x' } }` to `{ 'a.b': 'x' }`, the form Transloco stores. */
function flattenKeys(
  source: Record<string, unknown>,
  prefix = '',
  out: Record<string, string> = {}
): Record<string, string> {
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'object' && value !== null) {
      flattenKeys(value as Record<string, unknown>, `${prefix}${key}.`, out);
    } else {
      out[`${prefix}${key}`] = value as string;
    }
  }
  return out;
}

// Transloco would flatten the translations again for every TestBed that loads
// them. Flatten them once here and tell it so (`flatten.aot`): thousands of
// tests each build a TestBed.
const flatEnTranslations = flattenKeys(enTranslations);

export function translocoTestProvider() {
  return TranslocoTestingModule.forRoot({
    translocoConfig: {
      availableLangs: [{ id: 'en', label: 'English' }],
      defaultLang: 'en',
      fallbackLang: 'en',
      reRenderOnLangChange: true,
      prodMode: !isDevMode(),
      missingHandler: {
        logMissingKey: false,
        useFallbackTranslation: true,
        allowEmpty: false,
      },
      flatten: { aot: true },
      scopes: {
        autoPrefixKeys: false,
      },
    },
    preloadLangs: true,
    langs: { en: flatEnTranslations },
  });
}

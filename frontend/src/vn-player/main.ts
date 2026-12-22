/** Entry point of the player inside an exported page (see `page.ts`). */
import { type Story } from '@inkweld/visual-novel';

import { type PageSetup, SETUP_ELEMENT_ID, STORY_ELEMENT_ID } from './page';
import { mountPlayer } from './player';
import { type PlayerStorage } from './types';

function read<T>(id: string): T {
  return JSON.parse(document.getElementById(id)?.textContent ?? '') as T;
}

/** Storage can be switched off, and then even looking at it throws. */
function storage(): PlayerStorage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

const { lang, strings, images } = read<PageSetup>(SETUP_ELEMENT_ID);
mountPlayer(document.getElementById('novel')!, read<Story>(STORY_ELEMENT_ID), {
  lang,
  strings,
  image: reference =>
    Object.hasOwn(images, reference) ? images[reference] : reference,
  storage: storage(),
  keys: document,
});

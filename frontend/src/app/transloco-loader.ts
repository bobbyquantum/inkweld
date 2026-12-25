import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { type Translation, type TranslocoLoader } from '@jsverse/transloco';
import { versionedAsset } from '@utils/versioned-asset';
import { forkJoin, map, type Observable } from 'rxjs';

const SCOPES = [
  'app',
  'login',
  'home',
  'settings',
  'editor',
  'project',
  'dialogs',
  'admin',
  'auth',
  'canvas',
  'timeline',
  'datePicker',
  'media',
  'worldbuilding',
  'publish',
  'about',
  'relationships',
  'tags',
  'templates',
  'messages',
  'tutorial',
  'visualNovel',
] as const;

@Injectable({ providedIn: 'root' })
export class TranslocoHttpLoader implements TranslocoLoader {
  private readonly http = inject(HttpClient);

  getTranslation(lang: string): Observable<Translation> {
    const common$ = this.load(lang, 'common');
    const scopeRequests = SCOPES.map(scope =>
      this.load(lang, scope).pipe(map(t => [scope, t] as const))
    );

    return forkJoin([common$, ...scopeRequests]).pipe(
      map(([common, ...scopes]) => {
        const merged: Translation = { ...common };
        for (const [scope, translations] of scopes) {
          merged[scope] = translations;
        }
        return merged;
      })
    );
  }

  private load(lang: string, file: string): Observable<Translation> {
    return this.http.get<Translation>(
      versionedAsset(`assets/i18n/${lang}/${file}.json`)
    );
  }
}

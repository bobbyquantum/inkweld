import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  ProjectActivityResponse,
  UserActivityResponse,
} from '@models/activity-event';
import { SetupService } from '@services/core/setup.service';
import { encodePathSegment } from '@utils/url-path';
import type { Observable } from 'rxjs';

/** Which page of a feed to ask for; the first one without `before`. */
export interface FeedPageOptions {
  /** Page size (default 50, server-capped at 100). */
  limit?: number;
  /** The `nextBefore` of the page before (Unix milliseconds). */
  before?: number;
  /** The `nextBeforeId` of the page before. */
  beforeId?: string;
}

/**
 * Reads the append-only activity feed.
 *
 * Online-only — no offline cache. Every answer says with `nextBefore` and
 * `nextBeforeId` where the next page begins.
 *
 * Endpoints (see `backend/src/routes/activity.routes.ts`):
 * - `GET /api/v1/activity/projects/:username/:slug?limit=N&before=MS&beforeId=ID`
 * - `GET /api/v1/activity/me?limit=N&before=MS&beforeId=ID`
 */
@Injectable({
  providedIn: 'root',
})
export class ActivityFeedService {
  private readonly http = inject(HttpClient);
  private readonly setupService = inject(SetupService);

  private get basePath(): string {
    return this.setupService.getServerUrl() ?? '';
  }

  private get baseUrl(): string {
    return `${this.basePath}/api/v1/activity`;
  }

  /** Activity events for a single project, newest-first. */
  getProjectActivity(
    username: string,
    slug: string,
    options: FeedPageOptions = {}
  ): Observable<ProjectActivityResponse> {
    const url = `${this.baseUrl}/projects/${encodePathSegment(username)}/${encodePathSegment(slug)}`;
    return this.http.get<ProjectActivityResponse>(url, {
      params: paramsOf(options),
      withCredentials: true,
    });
  }

  /** Cross-project activity for the signed-in user (own + collaborated projects). */
  getMyActivity(
    options: FeedPageOptions = {}
  ): Observable<UserActivityResponse> {
    return this.http.get<UserActivityResponse>(`${this.baseUrl}/me`, {
      params: paramsOf(options),
      withCredentials: true,
    });
  }
}

function paramsOf(options: FeedPageOptions): Record<string, string> {
  const params: Record<string, string> = {};
  if (options.limit !== undefined) params['limit'] = String(options.limit);
  if (options.before !== undefined) params['before'] = String(options.before);
  if (options.beforeId !== undefined) params['beforeId'] = options.beforeId;
  return params;
}

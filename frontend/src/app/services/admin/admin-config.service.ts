import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { encodePathSegment } from '@utils/url-path';
import { firstValueFrom } from 'rxjs';

import { SetupService } from '../core/setup.service';

export interface ConfigValue {
  key: string;
  value: string;
  source: 'database' | 'environment' | 'default';
}

@Injectable({
  providedIn: 'root',
})
export class AdminConfigService {
  private readonly http = inject(HttpClient);
  private readonly setupService = inject(SetupService);

  private get basePath(): string {
    return this.setupService.getServerUrl() ?? '';
  }

  private get baseUrl(): string {
    return `${this.basePath}/api/v1/admin/config`;
  }

  private keyUrl(key: string): string {
    return `${this.baseUrl}/${encodePathSegment(key)}`;
  }

  /**
   * One setting, or null when the server doesn't know the key (an older
   * server). Every other failure rejects: reading it as "not set" would show
   * defaults as if they were saved, and the next save would store them.
   */
  async getConfig(key: string): Promise<ConfigValue | null> {
    try {
      return await firstValueFrom(
        this.http.get<ConfigValue>(this.keyUrl(key), {
          withCredentials: true,
        })
      );
    } catch (error) {
      if (
        error instanceof HttpErrorResponse &&
        (error.status === 400 || error.status === 404)
      ) {
        return null;
      }
      throw error;
    }
  }

  async setConfig(key: string, value: string): Promise<void> {
    await firstValueFrom(
      this.http.put(this.keyUrl(key), { value }, { withCredentials: true })
    );
  }

  async deleteConfig(key: string): Promise<void> {
    await firstValueFrom(
      this.http.delete(this.keyUrl(key), { withCredentials: true })
    );
  }

  async getAllConfig(): Promise<Record<string, ConfigValue>> {
    return await firstValueFrom(
      this.http.get<Record<string, ConfigValue>>(this.baseUrl, {
        withCredentials: true,
      })
    );
  }
}

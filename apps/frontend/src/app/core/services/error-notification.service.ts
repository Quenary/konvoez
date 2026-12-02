import { Injectable, inject } from '@angular/core';
import { isGenericApiErrorCode } from '@konvoez/shared';
import { TranslateService } from '@ngx-translate/core';
import { TuiNotificationService } from '@taiga-ui/core';
import { ApiErrorService, parseApiError } from './api-error.service';

const REQUEST_ERROR_KEY = 'GENERAL.REQ_ERR';

function resolveErrorMessageKey(
  fallbackKey: string,
  error?: unknown,
): { key: string; params?: Record<string, string | number> } {
  if (error !== undefined) {
    const apiError = parseApiError(error);
    if (apiError && !isGenericApiErrorCode(apiError.code)) {
      return { key: `ERRORS.${apiError.code}`, params: apiError.params };
    }
  }
  return { key: fallbackKey };
}

@Injectable({ providedIn: 'root' })
export class ErrorNotificationService {
  private readonly notifications = inject(TuiNotificationService);
  private readonly translateService = inject(TranslateService);
  private readonly apiErrorService = inject(ApiErrorService);

  /** Visible toasts, keyed by label and body, until each one closes. */
  private readonly openKeys = new Set<string>();

  public showRequestError(error: unknown): void {
    this.open(
      this.apiErrorService.translate(error, REQUEST_ERROR_KEY),
      this.translateService.instant(REQUEST_ERROR_KEY),
    );
  }

  public show(key: string, error?: unknown): void {
    const resolved = resolveErrorMessageKey(key, error);
    const message = resolved.params
      ? this.translateService.instant(resolved.key, resolved.params)
      : this.translateService.instant(resolved.key);
    if (error !== undefined) {
      console.error(message, error);
    }
    this.open(message);
  }

  private open(message: string, label?: string): void {
    const dedupeKey = `${label ?? ''}\0${message}`;
    if (this.openKeys.has(dedupeKey)) {
      return;
    }
    this.openKeys.add(dedupeKey);
    this.notifications
      .open(message, {
        appearance: 'negative',
        autoClose: 5000,
        closable: true,
        ...(label !== undefined ? { label } : {}),
      })
      .subscribe({
        complete: () => {
          this.openKeys.delete(dedupeKey);
        },
        error: () => {
          this.openKeys.delete(dedupeKey);
        },
      });
  }
}

/** @vitest-environment jsdom */
import { TestBed } from '@angular/core/testing';
import { ApiErrorCode } from '@konvoez/shared';
import { TranslateService } from '@ngx-translate/core';
import { TuiNotificationService } from '@taiga-ui/core';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiErrorService } from './api-error.service';
import { ErrorNotificationService } from './error-notification.service';

describe('ErrorNotificationService', () => {
  const streams: Subject<void>[] = [];
  const open = vi.fn(() => {
    const closed = new Subject<void>();
    streams.push(closed);
    return closed.asObservable();
  });
  const translate = {
    instant: vi.fn((key: string) => key),
  };
  const apiError = {
    translate: vi.fn((_error: unknown, fallback: string) => fallback),
  };

  let service: ErrorNotificationService;

  beforeEach(() => {
    streams.length = 0;
    open.mockClear();
    translate.instant.mockReset();
    translate.instant.mockImplementation((key: string) => key);
    apiError.translate.mockReset();
    apiError.translate.mockImplementation(
      (_error: unknown, fallback: string) => fallback,
    );
    TestBed.configureTestingModule({
      providers: [
        { provide: TuiNotificationService, useValue: { open } },
        { provide: TranslateService, useValue: translate },
        { provide: ApiErrorService, useValue: apiError },
      ],
    });
    service = TestBed.inject(ErrorNotificationService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('maps known server errors to translation keys', () => {
    service.show(
      'CALL.CAMERA_FAILED',
      new Error(ApiErrorCode.VOICE_VIDEO_LIMIT_REACHED),
    );

    expect(translate.instant).toHaveBeenCalledWith(
      'ERRORS.VOICE_VIDEO_LIMIT_REACHED',
    );
    expect(open).toHaveBeenCalledWith(
      'ERRORS.VOICE_VIDEO_LIMIT_REACHED',
      expect.objectContaining({ appearance: 'negative' }),
    );
  });

  it('uses the fallback key when the error is unknown', () => {
    service.show('CALL.CAMERA_FAILED', new Error('other'));

    expect(translate.instant).toHaveBeenCalledWith('CALL.CAMERA_FAILED');
  });

  it('uses the fallback key when the error code is generic', () => {
    service.show('ROOMS.LOAD_FAILED', new Error(ApiErrorCode.INTERNAL));

    expect(translate.instant).toHaveBeenCalledWith('ROOMS.LOAD_FAILED');
  });

  it('logs to console.error when error is provided', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      /* noop */
    });
    const err = new Error('boom');

    service.show('CALL.CAMERA_FAILED', err);

    expect(consoleSpy).toHaveBeenCalledTimes(1);
    expect(consoleSpy).toHaveBeenCalledWith('CALL.CAMERA_FAILED', err);
    consoleSpy.mockRestore();
  });

  it('does not log to console.error when error is omitted', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {
      /* noop */
    });

    service.show('VOICE.ROOM_CLOSED');

    expect(consoleSpy).not.toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it('shows a request error with the translated body and a request-error label', () => {
    const error = new Error('offline');
    apiError.translate.mockReturnValue('Network error');
    translate.instant.mockReturnValue('Request error');

    service.showRequestError(error);

    expect(apiError.translate).toHaveBeenCalledWith(error, 'GENERAL.REQ_ERR');
    expect(open).toHaveBeenCalledWith('Network error', {
      appearance: 'negative',
      autoClose: 5000,
      closable: true,
      label: 'Request error',
    });
  });

  it('skips an identical toast while the first one is still open', () => {
    service.show('VOICE.ROOM_CLOSED');
    service.show('VOICE.ROOM_CLOSED');

    expect(open).toHaveBeenCalledTimes(1);
  });

  it('shows the same toast again after the first one closes', () => {
    service.show('VOICE.ROOM_CLOSED');
    streams[0]?.complete();
    service.show('VOICE.ROOM_CLOSED');

    expect(open).toHaveBeenCalledTimes(2);
  });

  it('shows a different message while another toast is open', () => {
    service.show('VOICE.ROOM_CLOSED');
    service.show('CALL.CAMERA_FAILED');

    expect(open).toHaveBeenCalledTimes(2);
  });

  it('allows the same request error again after the toast errors out', () => {
    service.showRequestError(new Error('offline'));
    streams[0]?.error(new Error('dismissed'));
    service.showRequestError(new Error('offline'));

    expect(open).toHaveBeenCalledTimes(2);
  });
});

import { EventEmitter } from 'events';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ApiErrorCode, ETextRoomEvent } from '@konvoez/shared';
import { AppResumeService } from '@core/services/app-resume.service';
import { ErrorNotificationService } from '@core/services/error-notification.service';
import { TextRoomSocketToken } from '@core/tokens/text-room-socket.token';
import { firstValueFrom, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DraftConflictError, MessageDraftsStore } from './message-drafts.store';

describe('MessageDraftsStore', () => {
  let http: HttpTestingController;
  let store: InstanceType<typeof MessageDraftsStore>;
  let socket: EventEmitter & { connected: boolean };
  const resume$ = new Subject<{ sleptMs: number }>();
  const showRequestError = vi.fn();

  beforeEach(() => {
    showRequestError.mockClear();
    socket = Object.assign(new EventEmitter(), { connected: false });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        MessageDraftsStore,
        { provide: AppResumeService, useValue: { resume$ } },
        {
          provide: ErrorNotificationService,
          useValue: { showRequestError },
        },
        { provide: TextRoomSocketToken, useValue: socket },
      ],
    });
    store = TestBed.inject(MessageDraftsStore);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    TestBed.resetTestingModule();
  });

  it('loads drafts when the text socket connects', () => {
    socket.emit('connect');
    const request = http.expectOne('/api/v1/text-rooms/drafts');
    request.flush([
      {
        roomId: 3,
        recipientId: null,
        content: '<p>one</p>',
        updatedAt: '2026-12-10T00:00:00.000Z',
      },
    ]);
    expect(store.draft('room:3')?.content).toBe('<p>one</p>');
  });

  it('keeps a newer draft when an older socket event arrives', () => {
    socket.emit(ETextRoomEvent.DRAFT_UPDATED, {
      roomId: 3,
      recipientId: null,
      content: '<p>new</p>',
      updatedAt: '2026-12-10T03:00:00.000Z',
    });
    socket.emit(ETextRoomEvent.DRAFT_UPDATED, {
      roomId: 3,
      recipientId: null,
      content: '<p>old</p>',
      updatedAt: '2026-12-10T02:00:00.000Z',
    });
    expect(store.draft('room:3')?.content).toBe('<p>new</p>');
  });

  it('drops a draft when another device clears it', () => {
    socket.emit(ETextRoomEvent.DRAFT_UPDATED, {
      roomId: 3,
      recipientId: null,
      content: '<p>one</p>',
      updatedAt: '2026-12-10T00:00:00.000Z',
    });
    expect(store.draft('room:3')?.content).toBe('<p>one</p>');
    socket.emit(ETextRoomEvent.DRAFT_UPDATED, {
      roomId: 3,
      recipientId: null,
      content: null,
      updatedAt: null,
    });
    expect(store.draft('room:3')).toBeNull();
  });

  it('keeps the server draft when a save loses the race', async () => {
    const updatedAt = new Date('2026-12-10T01:00:00.000Z');
    const result = firstValueFrom(store.save('dm:8', '<p>old</p>', null));
    const request = http.expectOne('/api/v1/text-rooms/drafts');
    request.flush(
      {
        code: ApiErrorCode.DRAFT_CONFLICT,
        message: 'Draft was updated on another device',
        draft: {
          roomId: null,
          recipientId: 8,
          content: '<p>other</p>',
          updatedAt: updatedAt.toISOString(),
        },
      },
      { status: 409, statusText: 'Conflict' },
    );
    await expect(result).rejects.toBeInstanceOf(DraftConflictError);
    expect(store.draft('dm:8')?.content).toBe('<p>other</p>');
  });

  it('does not treat an unreadable conflict as a cleared draft', async () => {
    socket.emit(ETextRoomEvent.DRAFT_UPDATED, {
      roomId: 3,
      recipientId: null,
      content: '<p>mine</p>',
      updatedAt: '2026-12-10T00:00:00.000Z',
    });
    const result = firstValueFrom(store.save('room:3', '<p>next</p>', null));
    const request = http.expectOne('/api/v1/text-rooms/drafts');
    request.flush(
      {
        code: ApiErrorCode.DRAFT_CONFLICT,
        message: 'conflict',
        draft: { nope: true },
      },
      { status: 409, statusText: 'Conflict' },
    );
    await expect(result).rejects.toMatchObject({ status: 409 });
    expect(store.draft('room:3')?.content).toBe('<p>mine</p>');
    expect(showRequestError).toHaveBeenCalled();
  });

  it('keeps a save that started before the list reload', async () => {
    const saved = firstValueFrom(store.save('room:3', '<p>new</p>', null));
    store.reload();
    const put = http.expectOne(
      (request) =>
        request.url === '/api/v1/text-rooms/drafts' && request.method === 'PUT',
    );
    const list = http.expectOne(
      (request) =>
        request.url === '/api/v1/text-rooms/drafts' && request.method === 'GET',
    );
    put.flush({
      roomId: 3,
      recipientId: null,
      content: '<p>new</p>',
      updatedAt: '2026-12-10T02:00:00.000Z',
    });
    await saved;
    list.flush([
      {
        roomId: 3,
        recipientId: null,
        content: '<p>old</p>',
        updatedAt: '2026-12-10T01:00:00.000Z',
      },
    ]);
    expect(store.draft('room:3')?.content).toBe('<p>new</p>');
  });

  it('keeps a draft written after a list request started', async () => {
    socket.emit('connect');
    const list = http.expectOne('/api/v1/text-rooms/drafts');
    const saved = firstValueFrom(store.save('room:3', '<p>new</p>', null));
    const put = http.expectOne(
      (request) =>
        request.url === '/api/v1/text-rooms/drafts' && request.method === 'PUT',
    );
    put.flush({
      roomId: 3,
      recipientId: null,
      content: '<p>new</p>',
      updatedAt: '2026-12-10T02:00:00.000Z',
    });
    await saved;
    list.flush([
      {
        roomId: 3,
        recipientId: null,
        content: '<p>old</p>',
        updatedAt: '2026-12-10T01:00:00.000Z',
      },
    ]);
    expect(store.draft('room:3')?.content).toBe('<p>new</p>');
  });

  it('keeps the listed draft when an in-flight save fails', async () => {
    const saved = firstValueFrom(store.save('room:3', '<p>new</p>', null));
    store.reload();
    const put = http.expectOne(
      (request) =>
        request.url === '/api/v1/text-rooms/drafts' && request.method === 'PUT',
    );
    const list = http.expectOne(
      (request) =>
        request.url === '/api/v1/text-rooms/drafts' && request.method === 'GET',
    );
    list.flush([
      {
        roomId: 3,
        recipientId: null,
        content: '<p>kept</p>',
        updatedAt: '2026-12-10T03:00:00.000Z',
      },
    ]);
    put.flush({ message: 'nope' }, { status: 500, statusText: 'Server Error' });
    await expect(saved).rejects.toMatchObject({ status: 500 });
    expect(store.draft('room:3')?.content).toBe('<p>kept</p>');
  });

  it('does not restore a draft cleared while the list is open', async () => {
    socket.emit(ETextRoomEvent.DRAFT_UPDATED, {
      roomId: 3,
      recipientId: null,
      content: '<p>old</p>',
      updatedAt: '2026-12-10T01:00:00.000Z',
    });
    store.reload();
    const list = http.expectOne(
      (request) =>
        request.url === '/api/v1/text-rooms/drafts' && request.method === 'GET',
    );
    const cleared = firstValueFrom(
      store.save('room:3', '', new Date('2026-12-10T01:00:00.000Z')),
    );
    const put = http.expectOne(
      (request) =>
        request.url === '/api/v1/text-rooms/drafts' && request.method === 'PUT',
    );
    put.flush({
      roomId: 3,
      recipientId: null,
      content: null,
      updatedAt: null,
    });
    await cleared;
    list.flush([
      {
        roomId: 3,
        recipientId: null,
        content: '<p>old</p>',
        updatedAt: '2026-12-10T01:00:00.000Z',
      },
    ]);
    expect(store.draft('room:3')).toBeNull();
  });
});

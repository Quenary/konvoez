import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ChatApiService } from './chat-api.service';

describe('ChatApiService', () => {
  it('parses message dates when listing messages', async () => {
    const post = vi.fn().mockReturnValue(
      of({
        items: [
          {
            id: 'm1',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-02T00:00:00.000Z',
          },
        ],
        total: 1,
      }),
    );

    TestBed.configureTestingModule({
      providers: [ChatApiService, { provide: HttpClient, useValue: { post } }],
    });

    const res = await firstValueFrom(
      TestBed.inject(ChatApiService).list({
        roomId: 1,
        limit: 10,
        beforeId: null,
        afterId: null,
        recipientId: null,
      }),
    );

    expect(res.items[0].createdAt).toBeInstanceOf(Date);
    expect(res.items[0].updatedAt).toBeInstanceOf(Date);
  });

  it('calls readAll endpoint with credentials', async () => {
    const post = vi.fn().mockReturnValue(
      of({
        rooms: {},
        roomMentions: {},
        direct: {},
        directTotal: 0,
      }),
    );

    TestBed.configureTestingModule({
      providers: [ChatApiService, { provide: HttpClient, useValue: { post } }],
    });

    const body = { roomId: 10, recipientId: null };
    await firstValueFrom(TestBed.inject(ChatApiService).readAll(body));

    expect(post).toHaveBeenCalledWith(
      expect.stringContaining('/chat/read-all'),
      body,
      { withCredentials: true },
    );
  });

  it('lists pinned messages and parses dates', async () => {
    const post = vi.fn().mockReturnValue(
      of({
        items: [
          {
            id: 'm1',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: null,
            pinnedAt: '2026-01-03T00:00:00.000Z',
            pinnedById: 2,
          },
        ],
        total: 1,
        firstUnreadMessageId: null,
        hasMoreBefore: false,
        hasMoreAfter: false,
      }),
    );

    TestBed.configureTestingModule({
      providers: [ChatApiService, { provide: HttpClient, useValue: { post } }],
    });

    const body = {
      roomId: 10,
      recipientId: null,
      beforeId: null,
      afterId: null,
      limit: 1,
      latest: true,
    };
    const res = await firstValueFrom(
      TestBed.inject(ChatApiService).listPinned(body),
    );

    expect(post).toHaveBeenCalledWith(
      expect.stringContaining('/chat/list-pinned'),
      body,
    );
    expect(res.total).toBe(1);
    expect(res.items[0].createdAt).toBeInstanceOf(Date);
    expect(res.items[0].pinnedAt).toBeInstanceOf(Date);
    expect(res.items[0].pinnedById).toBe(2);
  });

  it('calls pin, unpin, and unpinAll endpoints', async () => {
    const put = vi.fn().mockReturnValue(
      of({
        message: {
          id: 'm1',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: null,
          pinnedAt: '2026-01-03T00:00:00.000Z',
          pinnedById: 1,
        },
        serviceMessage: {
          id: 'm2',
          createdAt: '2026-01-03T00:00:00.000Z',
          updatedAt: null,
          pinnedAt: null,
          pinnedById: null,
        },
      }),
    );
    const del = vi.fn().mockReturnValue(of(undefined));
    const post = vi.fn().mockReturnValue(of(undefined));

    TestBed.configureTestingModule({
      providers: [
        ChatApiService,
        { provide: HttpClient, useValue: { put, delete: del, post } },
      ],
    });

    const api = TestBed.inject(ChatApiService);
    const pinRes = await firstValueFrom(api.pin('m1'));
    expect(pinRes.message.pinnedAt).toBeInstanceOf(Date);
    expect(pinRes.serviceMessage?.createdAt).toBeInstanceOf(Date);
    expect(put).toHaveBeenCalledWith(
      expect.stringContaining('/chat/m1/pin'),
      {},
      { withCredentials: true },
    );

    await firstValueFrom(api.unpin('m1'));
    expect(del).toHaveBeenCalledWith(expect.stringContaining('/chat/m1/pin'), {
      withCredentials: true,
    });

    await firstValueFrom(api.unpinAll({ roomId: 10, recipientId: null }));
    expect(post).toHaveBeenCalledWith(
      expect.stringContaining('/chat/unpin-all'),
      { roomId: 10, recipientId: null },
      { withCredentials: true },
    );
  });

  it('calls pinned chat endpoints with credentials', async () => {
    const get = vi.fn().mockReturnValue(of([]));
    const post = vi.fn().mockReturnValue(of([]));
    const put = vi.fn().mockReturnValue(of([]));
    const del = vi.fn().mockReturnValue(of([]));

    TestBed.configureTestingModule({
      providers: [
        ChatApiService,
        {
          provide: HttpClient,
          useValue: { get, post, put, delete: del },
        },
      ],
    });

    const api = TestBed.inject(ChatApiService);
    await firstValueFrom(api.pinnedChats());
    await firstValueFrom(api.pinChat(4));
    await firstValueFrom(api.unpinChat(4));
    await firstValueFrom(api.reorderPinnedChats([4, 5]));

    expect(get).toHaveBeenCalledWith(
      expect.stringContaining('/chat/pinned-chats'),
      { withCredentials: true },
    );
    expect(post).toHaveBeenCalledWith(
      expect.stringContaining('/chat/pinned-chats'),
      { chatUserId: 4 },
      { withCredentials: true },
    );
    expect(del).toHaveBeenCalledWith(
      expect.stringContaining('/chat/pinned-chats/4'),
      { withCredentials: true },
    );
    expect(put).toHaveBeenCalledWith(
      expect.stringContaining('/chat/pinned-chats/reorder'),
      { chatUserIds: [4, 5] },
      { withCredentials: true },
    );
  });

  it('calls unread mark endpoints with credentials', async () => {
    const get = vi.fn().mockReturnValue(of([]));
    const post = vi.fn().mockReturnValue(of([{ recipientId: 4 }]));
    const del = vi.fn().mockReturnValue(of([]));

    TestBed.configureTestingModule({
      providers: [
        ChatApiService,
        {
          provide: HttpClient,
          useValue: { get, post, delete: del },
        },
      ],
    });

    const api = TestBed.inject(ChatApiService);
    await firstValueFrom(api.getUnreadMarks());
    await firstValueFrom(api.markUnread({ recipientId: 4 }));
    await firstValueFrom(api.unmarkUnread({ recipientId: 4 }));

    expect(get).toHaveBeenCalledWith(
      expect.stringContaining('/chat/unread-marks'),
      { withCredentials: true },
    );
    expect(post).toHaveBeenCalledWith(
      expect.stringContaining('/chat/unread-marks'),
      { recipientId: 4 },
      { withCredentials: true },
    );
    expect(del).toHaveBeenCalledWith(
      expect.stringContaining('/chat/unread-marks'),
      { body: { recipientId: 4 }, withCredentials: true },
    );
  });
});

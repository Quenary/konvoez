import { TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { provideStore, Store } from '@ngrx/store';
import { ChatSocketToken } from '@core/tokens/chat-socket.token';
import { authReducer } from '@core/auth/auth.reducer';
import { AuthActions } from '@core/auth/auth.actions';
import {
  EChatEvent,
  EMessageKind,
  IChatMessage,
  IUserFull,
} from '@konvoez/shared';
import { ChatApiService } from '@core/api/chat-api.service';
import { UnreadCountsStore } from '@core/chat/unread-counts.store';
import { UnreadMarksStore } from './unread-marks.store';

class MockSocket {
  private readonly listeners = new Map<
    string,
    Set<(...args: unknown[]) => void>
  >();

  on(event: string, handler: (...args: unknown[]) => void): this {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)?.add(handler);
    return this;
  }

  off(event: string, handler: (...args: unknown[]) => void): this {
    this.listeners.get(event)?.delete(handler);
    return this;
  }

  emit = vi.fn((event: string, ...args: unknown[]) => {
    this.listeners.get(event)?.forEach((handler) => handler(...args));
    return true;
  });
}

describe('UnreadMarksStore', () => {
  let store: InstanceType<typeof UnreadMarksStore>;
  let ngrxStore: Store;
  let apiService: {
    getUnreadMarks: ReturnType<typeof vi.fn>;
    markUnread: ReturnType<typeof vi.fn>;
    unmarkUnread: ReturnType<typeof vi.fn>;
  };
  let unreadCountsStore: {
    load: ReturnType<typeof vi.fn>;
  };
  let mockSocket: MockSocket;

  const currentUser: IUserFull = {
    id: 1,
    username: 'alice',
    email: 'test@example.com',
    fullname: 'Alice',
    isOwner: false,
    roles: [],
    permissions: [],
    avatar: null,
    avatarUrl: null,
    createdAt: new Date('2026-01-01'),
    updatedAt: null,
    twoFactorEnabled: false,
    emailVerified: true,
    pendingEmail: null,
  };

  const incomingRoomMessage = (
    overrides: Partial<IChatMessage> = {},
  ): IChatMessage => ({
    id: '00000000-0000-7000-8000-000000000001',
    senderId: 2,
    senderUsername: 'bob',
    roomId: 10,
    recipientId: null,
    content: 'hello',
    createdAt: new Date('2026-09-15T00:00:00.000Z'),
    updatedAt: null,
    isRead: false,
    attachments: [],
    clientId: null,
    replyTo: null,
    reactions: [],
    mentions: { userIds: [], roleIds: [], everyone: false },
    kind: EMessageKind.DEFAULT,
    pinnedAt: null,
    pinnedById: null,
    ...overrides,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockSocket = new MockSocket();
    apiService = {
      getUnreadMarks: vi.fn(() => of([{ roomId: 10, recipientId: null }])),
      markUnread: vi.fn(() => of([{ recipientId: 5, roomId: null }])),
      unmarkUnread: vi.fn(() => of([])),
    };
    unreadCountsStore = {
      load: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        provideStore({ auth: authReducer }),
        { provide: ChatApiService, useValue: apiService },
        { provide: ChatSocketToken, useValue: mockSocket },
        { provide: UnreadCountsStore, useValue: unreadCountsStore },
        UnreadMarksStore,
      ],
    });

    ngrxStore = TestBed.inject(Store);
    store = TestBed.inject(UnreadMarksStore);
  });

  afterEach(() => {
    ngrxStore.dispatch(AuthActions.requestLogoutSuccess());
    TestBed.resetTestingModule();
  });

  it('loads marks after login and applies a socket snapshot without refetching', () => {
    ngrxStore.dispatch(AuthActions.requestLoginSuccess({ user: currentUser }));

    expect(apiService.getUnreadMarks).toHaveBeenCalled();
    expect(store.isRoomMarked(10)).toBe(true);

    mockSocket.emit(EChatEvent.UNREAD_MARKS_CHANGED, [
      { recipientId: 5, roomId: null },
    ]);

    expect(store.isRoomMarked(10)).toBe(false);
    expect(store.isDirectMarked(5)).toBe(true);
    expect(apiService.getUnreadMarks).toHaveBeenCalledTimes(1);
    expect(unreadCountsStore.load).toHaveBeenCalled();
  });

  it('clears a mark locally when a default message arrives', () => {
    ngrxStore.dispatch(AuthActions.requestLoginSuccess({ user: currentUser }));
    mockSocket.emit(EChatEvent.MESSAGE_CREATED, incomingRoomMessage());

    expect(store.isRoomMarked(10)).toBe(false);
    expect(apiService.unmarkUnread).not.toHaveBeenCalled();
  });

  it('keeps a mark when a service message arrives', () => {
    ngrxStore.dispatch(AuthActions.requestLoginSuccess({ user: currentUser }));
    mockSocket.emit(
      EChatEvent.MESSAGE_CREATED,
      incomingRoomMessage({ kind: EMessageKind.MESSAGE_PINNED }),
    );

    expect(store.isRoomMarked(10)).toBe(true);
  });

  it('unmarks a chat even before marks have loaded', () => {
    const pendingLoad = new Subject<
      Array<{ roomId: number | null; recipientId: number | null }>
    >();
    apiService.getUnreadMarks.mockReturnValue(pendingLoad);

    ngrxStore.dispatch(AuthActions.requestLoginSuccess({ user: currentUser }));
    store.unmark({ roomId: 10, recipientId: null });

    expect(apiService.unmarkUnread).not.toHaveBeenCalled();

    pendingLoad.next([{ roomId: 10, recipientId: null }]);
    pendingLoad.complete();

    expect(apiService.unmarkUnread).toHaveBeenCalledWith({
      roomId: 10,
      recipientId: null,
    });
    expect(store.isRoomMarked(10)).toBe(false);
  });

  it('sends unmark when the chat is not in local state', () => {
    store.unmark({ recipientId: 5, roomId: null });

    expect(apiService.unmarkUnread).toHaveBeenCalledWith({
      recipientId: 5,
      roomId: null,
    });
  });

  it('does not cancel an in-flight unmark when another chat is unmarked', () => {
    const firstUnmark = new Subject<
      Array<{ roomId: number | null; recipientId: number | null }>
    >();
    const secondUnmark = new Subject<
      Array<{ roomId: number | null; recipientId: number | null }>
    >();
    apiService.unmarkUnread
      .mockReturnValueOnce(firstUnmark)
      .mockReturnValueOnce(secondUnmark);

    store.unmark({ roomId: 10, recipientId: null });
    store.unmark({ recipientId: 5, roomId: null });

    expect(apiService.unmarkUnread).toHaveBeenCalledTimes(1);
    expect(apiService.unmarkUnread).toHaveBeenCalledWith({
      roomId: 10,
      recipientId: null,
    });

    firstUnmark.next([]);
    firstUnmark.complete();

    expect(apiService.unmarkUnread).toHaveBeenCalledTimes(2);
    expect(apiService.unmarkUnread).toHaveBeenLastCalledWith({
      recipientId: 5,
      roomId: null,
    });
  });

  it('does not start unmark until an in-flight mark finishes', () => {
    const pendingMark = new Subject<
      Array<{ roomId: number | null; recipientId: number | null }>
    >();
    apiService.markUnread.mockReturnValue(pendingMark);

    store.mark({ recipientId: 5, roomId: null });
    store.unmark({ recipientId: 5, roomId: null });

    expect(apiService.markUnread).toHaveBeenCalledTimes(1);
    expect(apiService.unmarkUnread).not.toHaveBeenCalled();

    pendingMark.next([{ recipientId: 5, roomId: null }]);
    pendingMark.complete();

    expect(apiService.unmarkUnread).toHaveBeenCalledWith({
      recipientId: 5,
      roomId: null,
    });
    expect(store.isDirectMarked(5)).toBe(false);
  });
});

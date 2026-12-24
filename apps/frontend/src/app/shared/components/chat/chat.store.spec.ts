import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { provideStore, Store } from '@ngrx/store';
import { provideTranslateService } from '@ngx-translate/core';
import { TuiNotificationService } from '@taiga-ui/core';
import { ChatSocketToken } from '@core/tokens/chat-socket.token';
import { ChatApiService } from '@core/api/chat-api.service';
import { AttachmentsApiService } from '@core/chat/outgoing/attachments-api.service';
import { MessageReadQueueService } from '@core/chat/message-read-queue.service';
import { UnreadCountsStore } from '@core/chat/unread-counts.store';
import { UnreadMarksStore } from '@core/chat/unread-marks.store';
import { ChatStore, EDGE_PAGE_RETRY_MS, EMessageStatus } from './chat.store';
import { PinnedChatStore } from './pinned-chat.store';
import { OutgoingMessagesStore } from '@core/chat/outgoing/outgoing-messages.store';
import {
  EMessageKind,
  EChatEvent,
  IPinnedMessageListResponse,
  IChatListResponse,
  IChatMessage,
  IChatReactionGroup,
  MESSAGE_PAGE_SIZE,
  IUserFull,
} from '@konvoez/shared';
import { authReducer } from '@core/auth/auth.reducer';
import { AuthActions } from '@core/auth/auth.actions';

class MockSocket {
  private readonly listeners = new Map<
    string,
    Set<(...args: unknown[]) => void>
  >();

  connect = vi.fn();
  disconnect = vi.fn();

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
    const handlers = this.listeners.get(event);
    if (handlers) {
      handlers.forEach((h) => h(...args));
    }
    return true;
  });
}

describe('ChatStore', () => {
  let store: InstanceType<typeof ChatStore>;
  let pinnedStore: InstanceType<typeof PinnedChatStore>;
  let ngrxStore: Store;
  let apiService: {
    list: ReturnType<typeof vi.fn>;
    listPinned: ReturnType<typeof vi.fn>;
    pin: ReturnType<typeof vi.fn>;
    unpin: ReturnType<typeof vi.fn>;
    unpinAll: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
    toggleReaction: ReturnType<typeof vi.fn>;
    readAll: ReturnType<typeof vi.fn>;
  };
  let mockSocket: MockSocket;
  let mockNotifications: { open: ReturnType<typeof vi.fn> };
  let unreadCountsStore: {
    setActiveChat: ReturnType<typeof vi.fn>;
    clearActiveChat: ReturnType<typeof vi.fn>;
    load: ReturnType<typeof vi.fn>;
    applyCounts: ReturnType<typeof vi.fn>;
  };
  let unreadMarksStore: {
    unmark: ReturnType<typeof vi.fn>;
  };
  let messageReadQueueService: {
    reset: ReturnType<typeof vi.fn>;
    enqueue: ReturnType<typeof vi.fn>;
  };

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

  const message1: IChatMessage = {
    id: 'msg-1',
    senderId: 1,
    senderUsername: 'alice',
    roomId: 10,
    recipientId: null,
    content: 'First message',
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
  };

  const message2WithReply: IChatMessage = {
    id: 'msg-2',
    senderId: 2,
    senderUsername: 'bob',
    roomId: 10,
    recipientId: null,
    content: 'Second replying message',
    createdAt: new Date('2026-09-15T00:01:00.000Z'),
    updatedAt: null,
    isRead: false,
    attachments: [],
    clientId: null,
    reactions: [],
    mentions: { userIds: [], roleIds: [], everyone: false },
    kind: EMessageKind.DEFAULT,
    pinnedAt: null,
    pinnedById: null,
    replyTo: {
      id: 'msg-1',
      senderId: 1,
      senderUsername: 'alice',
      content: 'First message',
      isDeleted: false,
    },
  };

  function mockListResponse(
    items: IChatMessage[],
    overrides: Partial<IPinnedMessageListResponse> = {},
  ): IPinnedMessageListResponse {
    return {
      items,
      firstUnreadMessageId: null,
      hasMoreBefore: false,
      hasMoreAfter: false,
      total: 0,
      ...overrides,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockSocket = new MockSocket();
    mockNotifications = {
      open: vi.fn(() => of(undefined)),
    };

    const list = vi.fn((body: { pinned?: boolean }) =>
      body.pinned
        ? of(mockListResponse([], { total: 0 }))
        : of(mockListResponse([message1, message2WithReply])),
    );
    apiService = {
      list,
      listPinned: vi.fn((body: object) => list({ ...body, pinned: true })),
      pin: vi.fn(),
      unpin: vi.fn(() => of(undefined)),
      unpinAll: vi.fn(() => of(undefined)),
      create: vi.fn(() => of(message1)),
      update: vi.fn(),
      delete: vi.fn(() => of(null)),
      toggleReaction: vi.fn(() => of([])),
      readAll: vi.fn(() => of({ total: 0, byRoom: {}, bySender: {} })),
    };
    unreadCountsStore = {
      setActiveChat: vi.fn(),
      clearActiveChat: vi.fn(),
      load: vi.fn(),
      applyCounts: vi.fn(),
    };
    unreadMarksStore = {
      unmark: vi.fn(),
    };
    messageReadQueueService = {
      reset: vi.fn(),
      enqueue: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        ChatStore,
        PinnedChatStore,
        provideStore({ auth: authReducer }),
        provideTranslateService(),
        { provide: ChatApiService, useValue: apiService },
        {
          provide: AttachmentsApiService,
          useValue: { upload: vi.fn(), delete: vi.fn(() => of(undefined)) },
        },
        { provide: ChatSocketToken, useValue: mockSocket },
        { provide: TuiNotificationService, useValue: mockNotifications },
        { provide: UnreadCountsStore, useValue: unreadCountsStore },
        { provide: UnreadMarksStore, useValue: unreadMarksStore },
        { provide: MessageReadQueueService, useValue: messageReadQueueService },
      ],
    });

    ngrxStore = TestBed.inject(Store);
    ngrxStore.dispatch(AuthActions.requestLoginSuccess({ user: currentUser }));
    store = TestBed.inject(ChatStore);
    pinnedStore = TestBed.inject(PinnedChatStore);
    const join = store.join.bind(store);
    store.join = (target, initialMessageId) => {
      join(target, initialMessageId);
      TestBed.flushEffects();
    };
    const leave = store.leave.bind(store);
    store.leave = () => {
      leave();
      TestBed.flushEffects();
    };
  });

  afterEach(() => {
    ngrxStore.dispatch(AuthActions.requestLogoutSuccess());
    TestBed.resetTestingModule();
  });

  it('should initialize with default state', () => {
    expect(store.target()).toBeNull();
    expect(store.editableMessageId()).toBeNull();
    expect(store.replyToMessageId()).toBeNull();
    expect(store.targetScrollMessageId()).toBeNull();
    expect(store.messages()).toEqual([]);
  });

  it('should handle join and populate messages from api', () => {
    store.join({ kind: 'room', id: 10 });

    expect(store.target()).toEqual({ kind: 'room', id: 10 });
    expect(mockSocket.emit).toHaveBeenCalledWith(EChatEvent.JOIN, {
      roomId: 10,
      recipientId: null,
    });
    expect(apiService.list).toHaveBeenCalledWith(
      expect.objectContaining({
        roomId: 10,
        recipientId: null,
        limit: MESSAGE_PAGE_SIZE,
      }),
    );
    expect(store.messages().length).toBe(2);
    expect(store.newestId()).toBe('msg-2');
    expect(store.oldestId()).toBe('msg-1');
    expect(unreadCountsStore.setActiveChat).toHaveBeenCalledWith({
      roomId: 10,
      recipientId: null,
    });
    expect(unreadMarksStore.unmark).toHaveBeenCalledWith({
      roomId: 10,
      recipientId: null,
    });
    expect(messageReadQueueService.reset).toHaveBeenCalled();
  });

  it('should handle leave and clear entities and state', () => {
    store.join({ kind: 'room', id: 10 });
    expect(store.messages().length).toBe(2);

    store.leave();

    expect(mockSocket.emit).toHaveBeenCalledWith(EChatEvent.LEAVE, {});
    expect(store.target()).toBeNull();
    expect(store.messages()).toEqual([]);
    expect(unreadCountsStore.clearActiveChat).toHaveBeenCalled();
    expect(unreadCountsStore.load).toHaveBeenCalled();
    expect(messageReadQueueService.reset).toHaveBeenCalled();
  });

  it('should manage replyToMessageId and replyToMessage computed', () => {
    store.join({ kind: 'room', id: 10 });

    store.setReplyToMessageId('msg-1');
    expect(store.replyToMessageId()).toBe('msg-1');
    expect(store.replyToMessage()?.id).toBe('msg-1');

    // Setting editableMessageId should clear replyToMessageId
    store.setEditableMessageId('msg-2');
    expect(store.editableMessageId()).toBe('msg-2');
    expect(store.replyToMessageId()).toBeNull();
    expect(store.editableMessage()?.id).toBe('msg-2');

    // Setting replyToMessageId should clear editableMessageId
    store.setReplyToMessageId('msg-1');
    expect(store.editableMessageId()).toBeNull();
    expect(store.replyToMessageId()).toBe('msg-1');
  });

  it('should jumpToMessage directly if message is already loaded', () => {
    store.join({ kind: 'room', id: 10 });
    apiService.list.mockClear();

    store.jumpToMessage('msg-1');

    expect(store.targetScrollMessageId()).toBe('msg-1');
    expect(apiService.list).not.toHaveBeenCalled();
  });

  it('should fetch aroundId directly when join is called with initialMessageId', () => {
    const remoteMessage: IChatMessage = {
      id: 'msg-remote-initial',
      senderId: 3,
      senderUsername: 'charlie',
      roomId: 10,
      recipientId: null,
      content: 'Remote message',
      createdAt: new Date('2026-09-14T10:00:00.000Z'),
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
    };

    apiService.list.mockReturnValue(of(mockListResponse([remoteMessage])));

    store.join({ kind: 'room', id: 10 }, 'msg-remote-initial');

    expect(apiService.list).toHaveBeenCalledWith({
      roomId: 10,
      recipientId: null,
      aroundId: 'msg-remote-initial',
      beforeId: null,
      afterId: null,
      limit: MESSAGE_PAGE_SIZE,
    });
    expect(store.targetScrollMessageId()).toBe('msg-remote-initial');
  });

  it('should fetch aroundId and scroll if jumpToMessage targets unloaded message', () => {
    store.join({ kind: 'room', id: 10 });

    const remoteMessage: IChatMessage = {
      id: 'msg-remote-99',
      senderId: 3,
      senderUsername: 'charlie',
      roomId: 10,
      recipientId: null,
      content: 'Old remote message',
      createdAt: new Date('2026-09-14T10:00:00.000Z'),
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
    };

    apiService.list.mockReturnValue(of(mockListResponse([remoteMessage])));

    store.jumpToMessage('msg-remote-99');

    expect(apiService.list).toHaveBeenCalledWith(
      expect.objectContaining({
        roomId: 10,
        aroundId: 'msg-remote-99',
      }),
    );
    expect(store.targetScrollMessageId()).toBe('msg-remote-99');
    expect(store.entityMap()['msg-remote-99']).toBeTruthy();
  });

  it('holds prefetch while a jump reloads the window and bumps its version', () => {
    store.join({ kind: 'room', id: 10 });
    const version = store.windowVersion();
    const response$ = new Subject<IChatListResponse>();
    apiService.list.mockReturnValue(response$);

    store.jumpToMessage('msg-remote-50');

    expect(store.reloadingWindow()).toBe(true);
    expect(store.windowVersion()).toBe(version);

    response$.next(
      mockListResponse([
        {
          id: 'msg-remote-50',
          senderId: 3,
          senderUsername: 'charlie',
          roomId: 10,
          recipientId: null,
          content: 'Old remote message',
          createdAt: new Date('2026-09-14T10:00:00.000Z'),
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
        },
      ]),
    );
    response$.complete();

    expect(store.reloadingWindow()).toBe(false);
    expect(store.windowVersion()).toBe(version + 1);
    expect(store.initialPosition()).toBe('message');
    expect(store.ids()).toEqual(['msg-remote-50']);
  });

  it('keeps the window version for a jump to a loaded message', () => {
    store.join({ kind: 'room', id: 10 });
    const version = store.windowVersion();

    store.jumpToMessage('msg-1');

    expect(store.windowVersion()).toBe(version);
    expect(store.reloadingWindow()).toBe(false);
  });

  describe('response after a chat switch', () => {
    const stale: IChatMessage = {
      ...message1,
      id: 'msg-stale',
      content: 'From the previous chat',
    };
    const fresh: IChatMessage = {
      ...message1,
      id: 'msg-fresh',
      roomId: 20,
    };

    it.each([
      ['a jump to an unloaded message', () => store.jumpToMessage('msg-far')],
      ['an older page', () => store.loadOlder()],
      ['a newer page', () => store.loadNewer()],
      ['the latest page', () => store.loadLatest()],
      ['read all and jump to latest', () => store.readAllAndJumpToLatest()],
    ])('is dropped for %s', (_name, request) => {
      apiService.list.mockReturnValue(
        of(
          mockListResponse([message1, message2WithReply], {
            hasMoreBefore: true,
            hasMoreAfter: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      const delayed$ = new Subject<IChatListResponse>();
      apiService.list.mockReturnValueOnce(delayed$);
      request();

      apiService.list.mockReturnValue(of(mockListResponse([fresh])));
      store.join({ kind: 'room', id: 20 });
      delayed$.next(
        mockListResponse([stale], { hasMoreBefore: true, hasMoreAfter: true }),
      );

      expect(delayed$.observed).toBe(false);
      expect(store.ids()).toEqual(['msg-fresh']);
      expect(store.hasMoreBefore()).toBe(false);
      expect(store.hasMoreAfter()).toBe(false);
      expect(store.targetScrollMessageId()).toBeNull();
      expect(store.reloadingWindow()).toBe(false);
      expect(store.loadingOlder()).toBe(false);
      expect(store.loadingNewer()).toBe(false);
    });

    it('is dropped after leaving the chat', () => {
      store.join({ kind: 'room', id: 10 });
      const delayed$ = new Subject<IChatListResponse>();
      apiService.list.mockReturnValueOnce(delayed$);
      store.jumpToMessage('msg-far');
      expect(store.reloadingWindow()).toBe(true);

      store.leave();
      delayed$.next(mockListResponse([stale]));

      expect(store.ids()).toEqual([]);
      expect(store.reloadingWindow()).toBe(false);
    });

    it('lets the new chat load older pages while the old request hangs', () => {
      apiService.list.mockReturnValue(
        of(mockListResponse([message1], { hasMoreBefore: true })),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockReturnValueOnce(new Subject<IChatListResponse>());
      store.loadOlder();

      store.join({ kind: 'room', id: 20 });
      apiService.list.mockClear();
      store.loadOlder();

      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({ roomId: 20, beforeId: 'msg-1' }),
      );
    });
  });

  it('should fall back to latest messages when join is called with missing initialMessageId', () => {
    const latestMessage: IChatMessage = {
      id: 'msg-latest-1',
      senderId: 3,
      senderUsername: 'charlie',
      roomId: 10,
      recipientId: null,
      content: 'Latest message',
      createdAt: new Date('2026-09-14T10:00:00.000Z'),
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
    };

    apiService.list
      .mockReturnValueOnce(of(mockListResponse([])))
      .mockReturnValueOnce(of(mockListResponse([latestMessage])));

    store.join({ kind: 'room', id: 10 }, 'missing-id');

    expect(mockNotifications.open).toHaveBeenCalled();
    expect(apiService.list).toHaveBeenCalledTimes(3);
    expect(apiService.list).toHaveBeenNthCalledWith(1, {
      roomId: 10,
      recipientId: null,
      aroundId: 'missing-id',
      beforeId: null,
      afterId: null,
      limit: MESSAGE_PAGE_SIZE,
    });
    expect(apiService.list).toHaveBeenNthCalledWith(2, {
      roomId: 10,
      recipientId: null,
      beforeId: null,
      afterId: null,
      limit: MESSAGE_PAGE_SIZE,
    });
    expect(store.entities()).toHaveLength(1);
    expect(store.entities()[0].id).toBe('msg-latest-1');
    expect(store.targetScrollMessageId()).toBeNull();
  });

  it('should show notification if jumpToMessage target was deleted on server and not fetch extra list when already loaded', () => {
    store.join({ kind: 'room', id: 10 });
    expect(store.ids().length).toBeGreaterThan(0);
    apiService.list.mockClear();

    apiService.list.mockReturnValue(of(mockListResponse([])));

    store.jumpToMessage('deleted-target-id');

    expect(mockNotifications.open).toHaveBeenCalled();
    expect(apiService.list).toHaveBeenCalledTimes(1);
  });

  it('should create message optimistically with replyTo attachment and update on success', () => {
    store.join({ kind: 'room', id: 10 });
    store.setReplyToMessageId('msg-1');

    const createdServerMessage: IChatMessage = {
      id: 'msg-created-real',
      senderId: 1,
      senderUsername: 'alice',
      roomId: 10,
      recipientId: null,
      content: 'New message replying to 1',
      createdAt: new Date('2026-09-15T00:05:00.000Z'),
      updatedAt: null,
      isRead: false,
      attachments: [],
      clientId: 'temp-123',
      reactions: [],
      mentions: { userIds: [], roleIds: [], everyone: false },
      kind: EMessageKind.DEFAULT,
      pinnedAt: null,
      pinnedById: null,
      replyTo: {
        id: 'msg-1',
        senderId: 1,
        senderUsername: 'alice',
        content: 'First message',
        isDeleted: false,
      },
    };
    const create$ = new Subject<IChatMessage>();
    apiService.create.mockReturnValue(create$.asObservable());

    store.createMessage({
      tempId: 'temp-123',
      data: {
        content: 'New message replying to 1',
        roomId: 10,
        recipientId: null,
        replyToId: 'msg-1',
        attachmentIds: [],
      },
    });

    expect(store.replyToMessageId()).toBeNull();
    expect(apiService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'New message replying to 1',
        replyToId: 'msg-1',
        clientId: 'temp-123',
      }),
    );
    const pending = store.messages().find((item) => item.id === 'temp-123');
    expect(pending?.status).toBe(EMessageStatus.LOADING);
    expect(pending?.isPendingCreate).toBe(true);
    expect(pending?.senderId).toBe(currentUser.id);
    expect(pending?.senderUsername).toBe(currentUser.username);
    expect(pending?.replyTo?.id).toBe('msg-1');
    expect(store.entityMap()['temp-123']).toBeUndefined();
    expect(store.newestId()).toBe('msg-2');

    create$.next(createdServerMessage);
    create$.complete();

    expect(store.entityMap()['temp-123']).toBeUndefined();
    expect(store.entityMap()['msg-created-real']).toBeTruthy();
    expect(store.entityMap()['msg-created-real'].status).toBe(
      EMessageStatus.SUCCESS,
    );
    expect(store.entityMap()['msg-created-real'].isPendingCreate).toBeFalsy();
    expect(store.entityMap()['msg-created-real'].replyTo?.id).toBe('msg-1');
  });

  it('should retry failed pending create message', () => {
    store.join({ kind: 'room', id: 10 });

    const create$ = new Subject<IChatMessage>();
    apiService.create.mockReturnValue(create$.asObservable());

    store.createMessage({
      tempId: 'temp-retry',
      data: {
        content: 'Retry me',
        roomId: 10,
        recipientId: null,
        replyToId: null,
        attachmentIds: [],
      },
    });

    create$.error(new Error('network'));
    expect(
      store.messages().find((item) => item.id === 'temp-retry')?.status,
    ).toBe(EMessageStatus.ERROR);
    expect(
      store.messages().find((item) => item.id === 'temp-retry')
        ?.isPendingCreate,
    ).toBe(true);

    const retry$ = new Subject<IChatMessage>();
    apiService.create.mockReturnValue(retry$.asObservable());
    apiService.create.mockClear();

    store.retryMessage('temp-retry');

    expect(
      store.messages().find((item) => item.id === 'temp-retry')?.status,
    ).toBe(EMessageStatus.LOADING);
    expect(apiService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'Retry me',
        roomId: 10,
        recipientId: null,
        replyToId: null,
        clientId: 'temp-retry',
      }),
    );

    retry$.next({
      id: 'msg-retried',
      senderId: 1,
      senderUsername: 'alice',
      roomId: 10,
      recipientId: null,
      content: 'Retry me',
      createdAt: new Date('2026-09-15T00:06:00.000Z'),
      updatedAt: null,
      isRead: false,
      attachments: [],
      clientId: 'temp-retry',
      replyTo: null,
      reactions: [],
      mentions: { userIds: [], roleIds: [], everyone: false },
      kind: EMessageKind.DEFAULT,
      pinnedAt: null,
      pinnedById: null,
    });
    retry$.complete();

    expect(store.entityMap()['temp-retry']).toBeUndefined();
    expect(store.entityMap()['msg-retried']).toBeTruthy();
  });

  it('should update replies to isDeleted: true when original message is deleted via socket', () => {
    store.join({ kind: 'room', id: 10 });
    expect(store.entityMap()['msg-1']).toBeTruthy();
    expect(store.entityMap()['msg-2']?.replyTo?.isDeleted).toBe(false);

    // Socket broadcasts MESSAGE_DELETED for msg-1
    mockSocket.emit(EChatEvent.MESSAGE_DELETED, { id: 'msg-1' });

    // msg-1 is removed
    expect(store.entityMap()['msg-1']).toBeUndefined();
    // msg-2 still exists, but its reply is marked as isDeleted: true
    const msg2 = store.entityMap()['msg-2'];
    expect(msg2).toBeTruthy();
    expect(msg2.replyTo?.isDeleted).toBe(true);
    expect(msg2.replyTo?.content).toBeNull();
  });

  it('should handle updateMessage and deleteMessage', () => {
    store.join({ kind: 'room', id: 10 });
    store.setEditableMessageId('msg-1');

    const updatedMessage: IChatMessage = {
      ...message1,
      content: 'Updated content',
      updatedAt: new Date('2026-09-15T00:10:00.000Z'),
      isRead: false,
      attachments: [],
      clientId: null,
    };
    apiService.update.mockReturnValue(of(updatedMessage));

    store.updateMessage({
      messageId: 'msg-1',
      data: { content: 'Updated content' },
    });

    expect(apiService.update).toHaveBeenCalledWith('msg-1', {
      content: 'Updated content',
    });
    expect(store.editableMessageId()).toBeNull();
    expect(store.entityMap()['msg-1'].content).toBe('Updated content');

    store.deleteMessage('msg-1');
    expect(apiService.delete).toHaveBeenCalledWith('msg-1');
    expect(store.entityMap()['msg-1']).toBeUndefined();
  });

  describe('Search features', () => {
    it('should set search query, clear entities and reload list with search param', () => {
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      store.setSearchQuery('hello');

      expect(store.searchQuery()).toBe('hello');
      expect(store.isSearchActive()).toBe(true);
      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          roomId: 10,
          search: 'hello',
          afterId: null,
          beforeId: null,
        }),
      );
    });

    it('should ignore setSearchQuery if query has not changed', () => {
      store.join({ kind: 'room', id: 10 });
      store.setSearchQuery('test');
      apiService.list.mockClear();

      store.setSearchQuery('test');
      expect(apiService.list).not.toHaveBeenCalled();
    });

    it('should handle setSearchOpen and reload when closed with active query', () => {
      store.join({ kind: 'room', id: 10 });
      store.setSearchOpen(true);
      expect(store.isSearchOpen()).toBe(true);

      store.setSearchQuery('active query');
      apiService.list.mockClear();

      // Close search dialog
      store.setSearchOpen(false);
      expect(store.isSearchOpen()).toBe(false);
      expect(store.searchQuery()).toBeNull();
      expect(store.isSearchActive()).toBe(false);
      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          roomId: 10,
        }),
      );
      expect(apiService.list.mock.calls[0][0].search).toBeUndefined();
    });

    it('should clear search and reload regular list', () => {
      store.join({ kind: 'room', id: 10 });
      store.setSearchQuery('findme');
      apiService.list.mockClear();

      store.clearSearch();
      expect(store.searchQuery()).toBeNull();
      expect(store.isSearchActive()).toBe(false);
      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          roomId: 10,
        }),
      );
      expect(apiService.list.mock.calls[0][0].search).toBeUndefined();
    });

    it('should keep the existing unread divider when clearing search', () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1, message2WithReply], {
            firstUnreadMessageId: 'msg-1',
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      expect(store.unreadDividerMessageId()).toBe('msg-1');

      store.setSearchQuery('hello');
      apiService.list.mockReturnValue(
        of(
          mockListResponse([message1, message2WithReply], {
            firstUnreadMessageId: 'msg-2',
          }),
        ),
      );

      store.clearSearch();

      expect(store.unreadDividerMessageId()).toBe('msg-1');
    });
  });

  describe('Socket message creation & search isolation', () => {
    it('should append new message from socket when search is inactive', () => {
      store.join({ kind: 'room', id: 10 });

      const newSocketMessage: IChatMessage = {
        id: 'msg-socket-new',
        senderId: 4,
        senderUsername: 'david',
        roomId: 10,
        recipientId: null,
        content: 'Brand new chat message',
        createdAt: new Date('2026-09-15T00:15:00.000Z'),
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
      };

      mockSocket.emit(EChatEvent.MESSAGE_CREATED, newSocketMessage);
      expect(store.entityMap()['msg-socket-new']).toBeTruthy();
    });

    it('should ignore new message from socket when search is active', () => {
      store.join({ kind: 'room', id: 10 });
      store.setSearchQuery('specific search');

      const incomingIrrelevantMessage: IChatMessage = {
        id: 'msg-socket-irrelevant',
        senderId: 4,
        senderUsername: 'david',
        roomId: 10,
        recipientId: null,
        content: 'Unrelated message arriving right now',
        createdAt: new Date('2026-09-15T00:16:00.000Z'),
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
      };

      mockSocket.emit(EChatEvent.MESSAGE_CREATED, incomingIrrelevantMessage);
      expect(store.entityMap()['msg-socket-irrelevant']).toBeUndefined();
    });

    it('should update message content without changing read state on MESSAGE_EDITED', () => {
      store.join({ kind: 'room', id: 10 });

      const editedMessage: IChatMessage = {
        ...message1,
        content: 'Edited via socket event',
        updatedAt: new Date('2026-09-15T00:20:00.000Z'),
        isRead: true,
        attachments: [],
        clientId: null,
      };

      mockSocket.emit(EChatEvent.MESSAGE_EDITED, editedMessage);
      expect(store.entityMap()['msg-1'].content).toBe(
        'Edited via socket event',
      );
      expect(store.entityMap()['msg-1'].isRead).toBe(false);
    });

    it('should ignore MESSAGE_EDITED for messages outside the loaded window', () => {
      store.join({ kind: 'room', id: 10 });
      const initialEntities = store.entities();

      mockSocket.emit(EChatEvent.MESSAGE_EDITED, {
        ...message1,
        id: 'unloaded-message',
        content: 'Edited outside the loaded window',
      });

      expect(store.entities()).toEqual(initialEntities);
    });

    it('should ignore socket messages that do not belong to the active chat', () => {
      store.join({ kind: 'room', id: 10 });
      const initialMessageCount = store.messages().length;

      const directMessage: IChatMessage = {
        id: 'msg-direct-incoming',
        senderId: 99,
        senderUsername: 'eve',
        roomId: null,
        recipientId: 1,
        content: 'Private message',
        createdAt: new Date('2026-09-15T00:17:00.000Z'),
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
      };

      mockSocket.emit(EChatEvent.MESSAGE_CREATED, directMessage);
      expect(store.messages().length).toBe(initialMessageCount);
      expect(store.entityMap()['msg-direct-incoming']).toBeUndefined();

      const otherRoomMessage: IChatMessage = {
        id: 'msg-other-room',
        senderId: 2,
        senderUsername: 'bob',
        roomId: 11,
        recipientId: null,
        content: 'Message from another room',
        createdAt: new Date('2026-09-15T00:18:00.000Z'),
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
      };

      mockSocket.emit(EChatEvent.MESSAGE_CREATED, otherRoomMessage);
      expect(store.messages().length).toBe(initialMessageCount);
      expect(store.entityMap()['msg-other-room']).toBeUndefined();
    });

    it('should append direct message from socket when direct chat is active', () => {
      store.join({ kind: 'direct', id: 99 });

      const directMessage: IChatMessage = {
        id: 'msg-direct-active',
        senderId: 99,
        senderUsername: 'eve',
        roomId: null,
        recipientId: 1,
        content: 'Private message in active chat',
        createdAt: new Date('2026-09-15T00:19:00.000Z'),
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
      };

      mockSocket.emit(EChatEvent.MESSAGE_CREATED, directMessage);
      expect(store.entityMap()['msg-direct-active']).toBeTruthy();
    });
  });

  describe('catch-up after reconnect', () => {
    const reconnect = (): void => {
      mockSocket.emit('disconnect');
      mockSocket.emit('connect');
    };

    it('rejoins the room and loads messages newer than the last known one', () => {
      apiService.list.mockReturnValueOnce(
        of(mockListResponse([message1, message2WithReply])),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();
      mockSocket.emit.mockClear();
      unreadMarksStore.unmark.mockClear();
      const missed = {
        ...message1,
        id: 'msg-3',
        content: 'Missed',
        createdAt: new Date('2026-09-15T00:02:00.000Z'),
      };
      apiService.list.mockReturnValueOnce(of(mockListResponse([missed])));

      reconnect();

      expect(mockSocket.emit).toHaveBeenCalledWith(EChatEvent.JOIN, {
        roomId: 10,
        recipientId: null,
      });
      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({ roomId: 10, afterId: 'msg-2' }),
      );
      expect(store.hasMoreAfter()).toBe(false);
      expect(store.newestId()).toBe('msg-3');
      expect(unreadMarksStore.unmark).not.toHaveBeenCalled();
    });

    it('only rejoins when the view is scrolled into history', () => {
      apiService.list.mockReturnValueOnce(
        of(mockListResponse([message1], { hasMoreAfter: true })),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      reconnect();

      expect(apiService.list).toHaveBeenCalledTimes(1);
      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          pinned: true,
          latest: true,
          limit: 1,
          roomId: 10,
        }),
      );
    });

    it('does nothing without an open chat', () => {
      mockSocket.emit.mockClear();

      reconnect();

      expect(apiService.list).not.toHaveBeenCalled();
      expect(mockSocket.emit).not.toHaveBeenCalledWith(
        EChatEvent.JOIN,
        expect.anything(),
      );
    });
  });

  describe('Pagination', () => {
    it('should request next page using newestId', () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1, message2WithReply], {
            hasMoreAfter: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      store.requestNextPage();
      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          roomId: 10,
          afterId: 'msg-2',
        }),
      );
    });

    it('should not request next page if store is empty', () => {
      apiService.list.mockClear();
      store.requestNextPage();
      expect(apiService.list).not.toHaveBeenCalled();
    });

    it('should request prev page using oldestId', () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1, message2WithReply], {
            hasMoreBefore: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      store.requestPrevPage();
      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          roomId: 10,
          beforeId: 'msg-1',
        }),
      );
    });

    it('should not request prev page if store is empty', () => {
      apiService.list.mockClear();
      store.requestPrevPage();
      expect(apiService.list).not.toHaveBeenCalled();
    });

    it('should not request another page when the server reports no more messages', () => {
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      store.requestPrevPage();
      store.requestNextPage();

      expect(apiService.list).not.toHaveBeenCalled();
    });

    it('should ignore a second older-page request while the first is in flight', () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1, message2WithReply], {
            hasMoreBefore: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      const response$ = new Subject<IChatListResponse>();
      apiService.list.mockReturnValue(response$.asObservable());

      store.requestPrevPage();
      store.requestPrevPage();

      expect(apiService.list).toHaveBeenCalledTimes(1);
      response$.next(mockListResponse([]));
      response$.complete();
    });
  });

  describe('Error handling', () => {
    it('should mark optimistic message with ERROR status and show notification on create failure', () => {
      store.join({ kind: 'room', id: 10 });
      apiService.create.mockReturnValue(
        throwError(() => new Error('Server create error')),
      );

      store.createMessage({
        tempId: 'temp-err',
        data: {
          content: 'Failing message',
          roomId: 10,
          recipientId: null,
          replyToId: null,
          attachmentIds: [],
        },
      });

      expect(
        store.messages().find((item) => item.id === 'temp-err')?.status,
      ).toBe(EMessageStatus.ERROR);
      expect(
        store.messages().find((item) => item.id === 'temp-err')?.senderId,
      ).toBe(currentUser.id);
      expect(store.entityMap()['temp-err']).toBeUndefined();
      expect(mockNotifications.open).toHaveBeenCalled();
    });

    it('should mark message with ERROR status and show notification on update failure', () => {
      store.join({ kind: 'room', id: 10 });
      apiService.update.mockReturnValue(
        throwError(() => new Error('Server update error')),
      );

      store.updateMessage({
        messageId: 'msg-1',
        data: { content: 'Failing update' },
      });

      expect(store.entityMap()['msg-1'].status).toBe(EMessageStatus.ERROR);
      expect(mockNotifications.open).toHaveBeenCalled();
    });

    it('should mark message with ERROR status and show notification on delete failure', () => {
      store.join({ kind: 'room', id: 10 });
      apiService.delete.mockReturnValue(
        throwError(() => new Error('Server delete error')),
      );

      store.deleteMessage('msg-1');

      expect(store.entityMap()['msg-1'].status).toBe(EMessageStatus.ERROR);
      expect(mockNotifications.open).toHaveBeenCalled();
    });

    it('should show notification on list load failure', () => {
      apiService.list.mockReturnValue(
        throwError(() => new Error('List failed')),
      );

      store.join({ kind: 'room', id: 10 });
      expect(mockNotifications.open).toHaveBeenCalled();
    });
  });

  describe('Scroll and direct chat', () => {
    it('should set target scroll message id', () => {
      store.setTargetScrollMessageId('msg-test-scroll');
      expect(store.targetScrollMessageId()).toBe('msg-test-scroll');
    });

    it('should join direct message chat with recipientId', () => {
      store.join({ kind: 'direct', id: 99 });
      expect(store.target()).toEqual({ kind: 'direct', id: 99 });
      expect(mockSocket.emit).toHaveBeenCalledWith(EChatEvent.JOIN, {
        roomId: null,
        recipientId: 99,
      });
      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          recipientId: 99,
          roomId: null,
        }),
      );
    });
  });

  describe('outgoing messages', () => {
    function sendOutgoing(tempId: string, roomId: number | null): void {
      apiService.create.mockReturnValue(new Subject());
      TestBed.inject(OutgoingMessagesStore).send({
        tempId,
        data: {
          content: 'draft',
          roomId,
          recipientId: null,
          replyToId: null,
          attachmentIds: [],
        },
        replyTo: null,
        files: [],
      });
    }

    it('shows an outgoing message only in its own chat and hides it during search', () => {
      store.join({ kind: 'room', id: 10 });
      sendOutgoing('other-room', 11);
      expect(
        store.messages().some((message) => message.id === 'other-room'),
      ).toBe(false);
      sendOutgoing('this-room', 10);
      expect(
        store.messages().some((message) => message.id === 'this-room'),
      ).toBe(true);
      expect(store.newestId()).toBe('msg-2');
      expect(store.oldestId()).toBe('msg-1');

      store.setSearchQuery('First');
      expect(store.messages().some((message) => message.outgoing)).toBe(false);
    });

    it('hides an outgoing row once the server message with the same clientId arrives', () => {
      store.join({ kind: 'room', id: 10 });
      sendOutgoing('temp-dup', 10);
      mockSocket.emit(EChatEvent.MESSAGE_CREATED, {
        ...message1,
        id: 'msg-server',
        clientId: 'temp-dup',
        content: 'draft',
      });
      expect(
        store.messages().some((message) => message.id === 'temp-dup'),
      ).toBe(false);
      expect(
        store.messages().some((message) => message.id === 'msg-server'),
      ).toBe(true);
    });

    it('resolves an outgoing message from a socket echo outside the open chat and during search', () => {
      const outgoing = TestBed.inject(OutgoingMessagesStore);
      const resolve = vi.spyOn(outgoing, 'resolve');
      store.join({ kind: 'room', id: 10 });
      store.setSearchQuery('First');
      mockSocket.emit(EChatEvent.MESSAGE_CREATED, {
        ...message1,
        id: 'msg-elsewhere',
        roomId: 99,
        clientId: 'temp-elsewhere',
      });
      expect(resolve).toHaveBeenCalledWith(
        expect.objectContaining({ clientId: 'temp-elsewhere' }),
      );
    });
  });

  describe('Reactions', () => {
    it('should optimistically update reactions and call apiService.toggleReaction', () => {
      store.join({ kind: 'room', id: 10 });
      apiService.toggleReaction.mockReturnValue(
        of([{ emoji: '👍', count: 1, userIds: [1] }]),
      );

      store.toggleReaction({ messageId: 'msg-1', emoji: '👍' });

      expect(apiService.toggleReaction).toHaveBeenCalledWith('msg-1', '👍');
      expect(store.entityMap()['msg-1'].reactions).toEqual([
        { emoji: '👍', count: 1, userIds: [1] },
      ]);
    });

    it('should roll back reactions when apiService.toggleReaction fails', () => {
      store.join({ kind: 'room', id: 10 });
      apiService.toggleReaction.mockReturnValue(
        throwError(() => new Error('Server error')),
      );

      store.toggleReaction({ messageId: 'msg-1', emoji: '👍' });

      expect(apiService.toggleReaction).toHaveBeenCalledWith('msg-1', '👍');
      expect(store.entityMap()['msg-1'].reactions).toEqual([]);
    });

    it('should queue rapid successive clicks sequentially with concatMap', () => {
      store.join({ kind: 'room', id: 10 });
      const calls: string[] = [];
      const first$ = new Subject<IChatReactionGroup[]>();
      const second$ = new Subject<IChatReactionGroup[]>();

      apiService.toggleReaction.mockImplementation(
        (_msgId: string, emoji: string) => {
          calls.push(emoji);
          return emoji === '👍' ? first$ : second$;
        },
      );

      store.toggleReaction({ messageId: 'msg-1', emoji: '👍' });
      store.toggleReaction({ messageId: 'msg-1', emoji: '❤️' });

      expect(calls).toEqual(['👍']);

      first$.next([{ emoji: '👍', count: 1, userIds: [1] }]);
      first$.complete();

      expect(calls).toEqual(['👍', '❤️']);

      second$.next([{ emoji: '❤️', count: 1, userIds: [1] }]);
      second$.complete();

      expect(store.entityMap()['msg-1'].reactions).toEqual([
        { emoji: '❤️', count: 1, userIds: [1] },
      ]);
    });

    it('should update reactions when MESSAGE_REACTION_UPDATED event is received', () => {
      store.join({ kind: 'room', id: 10 });

      mockSocket.emit(EChatEvent.MESSAGE_REACTION_UPDATED, {
        messageId: 'msg-1',
        roomId: 10,
        recipientId: null,
        reactions: [{ emoji: '🔥', count: 2, userIds: [1, 2] }],
      });

      expect(store.entityMap()['msg-1'].reactions).toEqual([
        { emoji: '🔥', count: 2, userIds: [1, 2] },
      ]);
    });
  });

  describe('MESSAGES_READ socket event', () => {
    it('should mark own messages as isRead when another user reads them', () => {
      store.join({ kind: 'room', id: 10 });
      expect(store.entityMap()['msg-1'].isRead).toBe(false);
      expect(store.entityMap()['msg-2'].isRead).toBe(false);

      mockSocket.emit(EChatEvent.MESSAGES_READ, {
        readerId: 2,
        roomId: 10,
        recipientId: null,
        messageIds: ['msg-1'],
        maxMessageId: null,
      });

      expect(store.entityMap()['msg-1'].isRead).toBe(true);
      expect(store.entityMap()['msg-2'].isRead).toBe(false);
    });

    it('should mark others messages as isRead when current user reads them', () => {
      store.join({ kind: 'room', id: 10 });
      expect(store.entityMap()['msg-1'].isRead).toBe(false);
      expect(store.entityMap()['msg-2'].isRead).toBe(false);

      mockSocket.emit(EChatEvent.MESSAGES_READ, {
        readerId: currentUser.id,
        roomId: 10,
        recipientId: null,
        messageIds: ['msg-2'],
        maxMessageId: null,
      });

      expect(store.entityMap()['msg-1'].isRead).toBe(false);
      expect(store.entityMap()['msg-2'].isRead).toBe(true);
    });

    it('should mark messages as isRead up to maxMessageId', () => {
      store.join({ kind: 'room', id: 10 });

      mockSocket.emit(EChatEvent.MESSAGES_READ, {
        readerId: currentUser.id,
        roomId: 10,
        recipientId: null,
        messageIds: [],
        maxMessageId: 'msg-999',
      });

      expect(store.entityMap()['msg-2'].isRead).toBe(true);
    });

    it('should ignore MESSAGES_READ event for a different room', () => {
      store.join({ kind: 'room', id: 10 });

      mockSocket.emit(EChatEvent.MESSAGES_READ, {
        readerId: currentUser.id,
        roomId: 999,
        recipientId: null,
        messageIds: ['msg-2'],
        maxMessageId: null,
      });

      expect(store.entityMap()['msg-2'].isRead).toBe(false);
    });
  });

  describe('Bidirectional paging and unread anchor', () => {
    it('should anchor around first unread message when returned by server in loadInitial', () => {
      apiService.list.mockReturnValue(
        of(
          mockListResponse([message1, message2WithReply], {
            firstUnreadMessageId: 'msg-1',
            hasMoreBefore: true,
            hasMoreAfter: true,
          }),
        ),
      );

      store.join({ kind: 'room', id: 10 });

      expect(store.unreadDividerMessageId()).toBe('msg-1');
      expect(store.initialPosition()).toBe('unread');
      expect(store.targetScrollMessageId()).toBeNull();
      expect(store.hasMoreBefore()).toBe(true);
      expect(store.hasMoreAfter()).toBe(true);
      expect(store.missedLiveWhileBehind()).toBe(false);
    });

    it('should set initialPosition to bottom and unreadDividerMessageId to null when no unread messages', () => {
      apiService.list.mockReturnValue(
        of(
          mockListResponse([message1, message2WithReply], {
            firstUnreadMessageId: null,
            hasMoreBefore: true,
            hasMoreAfter: false,
          }),
        ),
      );

      store.join({ kind: 'room', id: 10 });

      expect(store.unreadDividerMessageId()).toBeNull();
      expect(store.initialPosition()).toBe('bottom');
      expect(store.targetScrollMessageId()).toBeNull();
      expect(store.hasMoreBefore()).toBe(true);
      expect(store.hasMoreAfter()).toBe(false);
    });

    it('should load older messages and prepend entities via loadOlder', () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1, message2WithReply], {
            hasMoreBefore: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      const olderMessage: IChatMessage = {
        ...message1,
        id: 'msg-older-0',
        createdAt: new Date('2026-09-14T00:00:00.000Z'),
      };
      apiService.list.mockReturnValue(
        of(
          mockListResponse([olderMessage], {
            hasMoreBefore: false,
            hasMoreAfter: true,
          }),
        ),
      );

      store.loadOlder();

      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          roomId: 10,
          beforeId: 'msg-1',
        }),
      );
      expect(store.ids()).toContain('msg-older-0');
      expect(store.oldestId()).toBe('msg-older-0');
      expect(store.hasMoreBefore()).toBe(false);
    });

    it('should load newer messages and append entities via loadNewer', () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1, message2WithReply], {
            hasMoreAfter: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      const newerMessage: IChatMessage = {
        ...message2WithReply,
        id: 'msg-newer-3',
        createdAt: new Date('2026-09-17T00:00:00.000Z'),
      };
      apiService.list.mockReturnValue(
        of(
          mockListResponse([newerMessage], {
            hasMoreBefore: true,
            hasMoreAfter: false,
          }),
        ),
      );

      store.loadNewer();

      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          roomId: 10,
          afterId: 'msg-2',
        }),
      );
      expect(store.ids()).toContain('msg-newer-3');
      expect(store.newestId()).toBe('msg-newer-3');
      expect(store.hasMoreAfter()).toBe(false);
      expect(store.missedLiveWhileBehind()).toBe(false);
    });

    it('should request latest messages and reset state via loadLatest', () => {
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      const latestMessage: IChatMessage = {
        ...message2WithReply,
        id: 'msg-latest-99',
        createdAt: new Date('2026-09-20T00:00:00.000Z'),
      };
      apiService.list.mockReturnValue(
        of(
          mockListResponse([latestMessage], {
            hasMoreBefore: true,
            hasMoreAfter: false,
          }),
        ),
      );

      store.loadLatest();

      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          roomId: 10,
          latest: true,
        }),
      );
      expect(store.ids()).toEqual(['msg-latest-99']);
      expect(store.initialPosition()).toBe('bottom');
      expect(store.hasMoreAfter()).toBe(false);
      expect(store.missedLiveWhileBehind()).toBe(false);
      expect(store.scrollToLatestToken()).toBe(1);
    });

    it('should call readAll and jump to latest on readAllAndJumpToLatest', () => {
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      const counts = { total: 0, byRoom: {}, bySender: {} };
      apiService.readAll.mockReturnValue(of(counts));

      const latestMessage: IChatMessage = {
        ...message2WithReply,
        id: 'msg-latest-99',
        createdAt: new Date('2026-09-20T00:00:00.000Z'),
      };
      apiService.list.mockReturnValue(
        of(
          mockListResponse([latestMessage], {
            hasMoreBefore: true,
            hasMoreAfter: false,
          }),
        ),
      );

      store.readAllAndJumpToLatest();

      expect(apiService.readAll).toHaveBeenCalledWith({
        roomId: 10,
        recipientId: null,
      });
      expect(unreadCountsStore.applyCounts).toHaveBeenCalledWith(counts);
      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          roomId: 10,
          latest: true,
        }),
      );
      expect(store.unreadDividerMessageId()).toBeNull();
      expect(store.initialPosition()).toBe('bottom');
      expect(store.hasMoreAfter()).toBe(false);
      expect(store.missedLiveWhileBehind()).toBe(false);
      expect(store.scrollToLatestToken()).toBe(1);
    });

    it('should set loadingOlder while an older page request is pending', () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1, message2WithReply], {
            hasMoreBefore: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      const response$ = new Subject<IChatListResponse>();
      apiService.list.mockReturnValue(response$.asObservable());

      expect(store.loadingOlder()).toBe(false);
      store.requestPrevPage();
      expect(store.loadingOlder()).toBe(true);

      response$.next(mockListResponse([]));
      response$.complete();
      expect(store.loadingOlder()).toBe(false);
    });

    it('should clear loadingOlder after an older page request fails', () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1, message2WithReply], {
            hasMoreBefore: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();
      apiService.list.mockReturnValue(
        throwError(() => new Error('list failed')),
      );

      store.requestPrevPage();
      expect(store.loadingOlder()).toBe(false);
    });

    it('should set loadingNewer while a newer page request is pending', () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1], {
            hasMoreBefore: false,
            hasMoreAfter: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      const response$ = new Subject<IChatListResponse>();
      apiService.list.mockReturnValue(response$.asObservable());

      expect(store.loadingNewer()).toBe(false);
      store.requestNextPage();
      expect(store.loadingNewer()).toBe(true);

      response$.next(mockListResponse([]));
      response$.complete();
      expect(store.loadingNewer()).toBe(false);
    });

    it('should clear loadingNewer after a newer page request fails', () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1], {
            hasMoreBefore: false,
            hasMoreAfter: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();
      apiService.list.mockReturnValue(
        throwError(() => new Error('list failed')),
      );

      store.requestNextPage();
      expect(store.loadingNewer()).toBe(false);
    });

    it.each([
      {
        edge: 'older',
        request: () => store.requestPrevPage(),
        loading: () => store.loadingOlder(),
      },
      {
        edge: 'newer',
        request: () => store.requestNextPage(),
        loading: () => store.loadingNewer(),
      },
    ])(
      'waits out the cooldown before another $edge page',
      ({ request, loading }) => {
        apiService.list.mockReturnValueOnce(
          of(
            mockListResponse([message1, message2WithReply], {
              hasMoreBefore: true,
              hasMoreAfter: true,
            }),
          ),
        );
        store.join({ kind: 'room', id: 10 });
        apiService.list.mockClear();
        apiService.list.mockReturnValue(
          throwError(() => new Error('list failed')),
        );

        vi.useFakeTimers();
        try {
          request();
          expect(apiService.list).toHaveBeenCalledTimes(1);
          expect(loading()).toBe(false);
          expect(store.edgeRetryToken()).toBe(0);

          request();
          expect(apiService.list).toHaveBeenCalledTimes(1);

          vi.advanceTimersByTime(EDGE_PAGE_RETRY_MS - 1);
          request();
          expect(apiService.list).toHaveBeenCalledTimes(1);
          expect(store.edgeRetryToken()).toBe(0);

          vi.advanceTimersByTime(1);
          expect(store.edgeRetryToken()).toBe(1);
          request();
          expect(apiService.list).toHaveBeenCalledTimes(2);
        } finally {
          vi.useRealTimers();
        }
      },
    );

    it('requests the next older page immediately after a successful one', () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1, message2WithReply], {
            hasMoreBefore: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();
      apiService.list.mockReturnValue(
        of(
          mockListResponse([{ ...message1, id: 'msg-0' }], {
            hasMoreBefore: true,
          }),
        ),
      );

      store.requestPrevPage();
      expect(apiService.list).toHaveBeenCalledTimes(1);
      store.requestPrevPage();
      expect(apiService.list).toHaveBeenCalledTimes(2);
      expect(store.edgeRetryToken()).toBe(0);
    });

    it('drops a failed-page cooldown when the chat changes', () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1, message2WithReply], {
            hasMoreBefore: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();
      apiService.list.mockReturnValue(
        throwError(() => new Error('list failed')),
      );

      vi.useFakeTimers();
      try {
        store.requestPrevPage();
        expect(store.edgeRetryToken()).toBe(0);

        apiService.list.mockReturnValue(of(mockListResponse([message1])));
        store.join({ kind: 'room', id: 11 });
        apiService.list.mockClear();

        vi.advanceTimersByTime(EDGE_PAGE_RETRY_MS);
        expect(store.edgeRetryToken()).toBe(0);
        expect(apiService.list).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('should reset loading flags on join', () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1, message2WithReply], {
            hasMoreBefore: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      const response$ = new Subject<IChatListResponse>();
      apiService.list.mockReturnValue(response$.asObservable());
      store.requestPrevPage();
      expect(store.loadingOlder()).toBe(true);

      store.join({ kind: 'room', id: 11 });
      expect(store.loadingOlder()).toBe(false);
      expect(store.loadingNewer()).toBe(false);

      response$.next(mockListResponse([]));
      response$.complete();
    });

    it('should bump scrollToLatestToken only after the list response in readAllAndJumpToLatest', () => {
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();
      const tokenBefore = store.scrollToLatestToken();

      const counts = { total: 0, byRoom: {}, bySender: {} };
      const readAll$ = new Subject<typeof counts>();
      apiService.readAll.mockReturnValue(readAll$.asObservable());

      const list$ = new Subject<IChatListResponse>();
      apiService.list.mockReturnValue(list$.asObservable());

      store.readAllAndJumpToLatest();
      expect(store.scrollToLatestToken()).toBe(tokenBefore);

      readAll$.next(counts);
      readAll$.complete();
      expect(store.scrollToLatestToken()).toBe(tokenBefore);

      list$.next(
        mockListResponse([message2WithReply], {
          hasMoreBefore: false,
          hasMoreAfter: false,
        }),
      );
      list$.complete();
      expect(store.scrollToLatestToken()).toBe(tokenBefore + 1);
    });

    it('should not append live message from socket when hasMoreAfter is true and set missedLiveWhileBehind', () => {
      apiService.list.mockReturnValue(
        of(
          mockListResponse([message1], {
            hasMoreBefore: false,
            hasMoreAfter: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      expect(store.hasMoreAfter()).toBe(true);

      const liveMessage: IChatMessage = {
        id: 'msg-live-100',
        content: '<p>Live message</p>',
        senderId: 99,
        senderUsername: 'bob',
        roomId: 10,
        recipientId: null,
        createdAt: new Date('2026-09-21T00:00:00.000Z'),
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
      };

      mockSocket.emit(EChatEvent.MESSAGE_CREATED, liveMessage);

      expect(store.entityMap()['msg-live-100']).toBeUndefined();
      expect(store.missedLiveWhileBehind()).toBe(true);
    });

    it('should fetch a missed live message after the final newer page completes', async () => {
      apiService.list.mockReturnValueOnce(
        of(
          mockListResponse([message1, message2WithReply], {
            hasMoreAfter: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      const firstPage$ = new Subject<IChatListResponse>();
      const missedMessage: IChatMessage = {
        ...message2WithReply,
        id: 'msg-missed-live',
        createdAt: new Date('2026-09-21T00:00:00.000Z'),
      };
      apiService.list
        .mockReturnValueOnce(firstPage$.asObservable())
        .mockReturnValueOnce(
          of(mockListResponse([missedMessage], { hasMoreAfter: false })),
        );

      store.loadNewer();
      mockSocket.emit(EChatEvent.MESSAGE_CREATED, missedMessage);
      expect(store.missedLiveWhileBehind()).toBe(true);
      expect(store.entityMap()['msg-missed-live']).toBeUndefined();

      firstPage$.next(mockListResponse([], { hasMoreAfter: false }));
      firstPage$.complete();
      await Promise.resolve();

      expect(apiService.list).toHaveBeenCalledTimes(2);
      expect(apiService.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ afterId: 'msg-2' }),
      );
      expect(store.entityMap()['msg-missed-live']).toBeTruthy();
      expect(store.missedLiveWhileBehind()).toBe(false);
    });

    it('should trigger loadLatest when sending outgoing message while hasMoreAfter is true', () => {
      apiService.list.mockReturnValue(
        of(
          mockListResponse([message1], {
            hasMoreBefore: false,
            hasMoreAfter: true,
          }),
        ),
      );
      store.join({ kind: 'room', id: 10 });
      expect(store.hasMoreAfter()).toBe(true);
      apiService.list.mockClear();

      apiService.list.mockReturnValue(
        of(
          mockListResponse([message1, message2WithReply], {
            hasMoreBefore: true,
            hasMoreAfter: false,
          }),
        ),
      );

      store.createMessage({
        tempId: 'temp-out-1',
        data: {
          content: 'My message',
          roomId: 10,
          recipientId: null,
          replyToId: null,
          attachmentIds: [],
        },
      });

      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          roomId: 10,
          latest: true,
        }),
      );
    });
  });

  describe('pinned messages', () => {
    const pinned1: IChatMessage = {
      ...message1,
      id: 'pin-1',
      createdAt: new Date('2026-09-15T00:00:00.000Z'),
      pinnedAt: new Date('2026-09-16T00:00:00.000Z'),
      pinnedById: 1,
    };
    const pinned2: IChatMessage = {
      ...message2WithReply,
      id: 'pin-2',
      createdAt: new Date('2026-09-15T00:02:00.000Z'),
      pinnedAt: new Date('2026-09-16T00:01:00.000Z'),
      pinnedById: 2,
    };
    const pinned3: IChatMessage = {
      ...message1,
      id: 'pin-3',
      content: 'Third pin',
      createdAt: new Date('2026-09-15T00:05:00.000Z'),
      pinnedAt: new Date('2026-09-16T00:02:00.000Z'),
      pinnedById: 1,
    };

    it('loads the newest pin on join and selects it as the banner', () => {
      apiService.list.mockImplementation((body: { pinned?: boolean }) => {
        if (body.pinned) {
          return of(
            mockListResponse([pinned2], { total: 2, hasMoreBefore: true }),
          );
        }
        return of(mockListResponse([message1, message2WithReply]));
      });
      store.join({ kind: 'room', id: 10 });

      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          roomId: 10,
          pinned: true,
          latest: true,
          limit: 1,
        }),
      );
      expect(pinnedStore.messages()).toEqual([]);
      expect(pinnedStore.count()).toBe(2);
      expect(pinnedStore.activeMessage()?.id).toBe('pin-2');
      expect(pinnedStore.activeIndex()).toBe(1);
    });

    it('cycles backwards and opens the oldest pin while it is still above the viewport', () => {
      apiService.list.mockImplementation(
        (body: { pinned?: boolean; beforeId?: string | null }) => {
          if (!body.pinned) {
            return of(mockListResponse([pinned1, pinned2, pinned3]));
          }
          if (body.beforeId === 'pin-3') {
            return of(mockListResponse([pinned2], { total: 3 }));
          }
          if (body.beforeId === 'pin-2') {
            return of(mockListResponse([pinned1], { total: 3 }));
          }
          if (body.beforeId === 'pin-1') {
            return of(mockListResponse([], { total: 3 }));
          }
          return of(mockListResponse([pinned3], { total: 3 }));
        },
      );
      store.join({ kind: 'room', id: 10 });

      expect(pinnedStore.activeMessage()?.id).toBe('pin-3');
      expect(pinnedStore.activeIndex()).toBe(2);

      pinnedStore.cycleAndJumpToActivePin();
      expect(store.targetScrollMessageId()).toBe('pin-3');
      expect(pinnedStore.activeMessage()?.id).toBe('pin-2');

      pinnedStore.cycleAndJumpToActivePin();
      expect(store.targetScrollMessageId()).toBe('pin-2');
      expect(pinnedStore.activeMessage()?.id).toBe('pin-1');

      apiService.list.mockClear();
      pinnedStore.setViewportEdges('pin-3', 'pin-3');
      pinnedStore.cycleAndJumpToActivePin();
      expect(store.targetScrollMessageId()).toBe('pin-1');
      expect(pinnedStore.activeMessage()?.id).toBe('pin-1');
      expect(pinnedStore.activeIndex()).toBe(0);
      expect(apiService.list).not.toHaveBeenCalled();
    });

    it('opens the newest pin once the oldest pin is below the viewport', () => {
      const older = {
        ...message1,
        id: 'older',
        createdAt: new Date('2026-09-14T00:00:00.000Z'),
        pinnedAt: null,
        pinnedById: null,
      };
      apiService.list.mockImplementation(
        (body: { pinned?: boolean; beforeId?: string | null }) => {
          if (!body.pinned) {
            return of(mockListResponse([older, pinned1, pinned2, pinned3]));
          }
          if (body.beforeId === 'pin-3') {
            return of(mockListResponse([pinned2], { total: 3 }));
          }
          if (body.beforeId === 'pin-2') {
            return of(mockListResponse([pinned1], { total: 3 }));
          }
          if (body.beforeId === 'pin-1') {
            return of(mockListResponse([], { total: 3 }));
          }
          return of(mockListResponse([pinned3], { total: 3 }));
        },
      );
      store.join({ kind: 'room', id: 10 });
      pinnedStore.cycleAndJumpToActivePin();
      pinnedStore.cycleAndJumpToActivePin();
      expect(pinnedStore.activeMessage()?.id).toBe('pin-1');

      pinnedStore.setViewportEdges('older', 'older');
      pinnedStore.cycleAndJumpToActivePin();
      expect(store.targetScrollMessageId()).toBe('pin-3');
      expect(pinnedStore.activeMessage()?.id).toBe('pin-2');
      expect(pinnedStore.activeIndex()).toBe(1);
    });

    it('follows the pin older than the viewport and stays on the oldest', () => {
      const older = { ...pinned1, id: 'old-pin' };
      const newer = { ...pinned3, id: 'new-pin' };
      const tail: IChatMessage = {
        ...message1,
        id: 'tail',
        createdAt: new Date('2026-09-15T00:10:00.000Z'),
        pinnedAt: null,
        pinnedById: null,
      };
      apiService.list.mockImplementation((body: { pinned?: boolean }) =>
        body.pinned
          ? of(mockListResponse([newer], { total: 2, index: 1 }))
          : of(mockListResponse([older, newer, tail])),
      );
      store.join({ kind: 'room', id: 10 });
      expect(pinnedStore.activeMessage()?.id).toBe('new-pin');

      vi.useFakeTimers();
      try {
        apiService.list.mockClear();
        pinnedStore.syncPinnedBanner('tail');
        vi.advanceTimersByTime(100);
        expect(apiService.list).not.toHaveBeenCalled();
        expect(pinnedStore.activeMessage()?.id).toBe('new-pin');
        expect(pinnedStore.activeIndex()).toBe(1);

        pinnedStore.syncPinnedBanner('new-pin');
        vi.advanceTimersByTime(100);
        expect(pinnedStore.activeMessage()?.id).toBe('old-pin');
        expect(pinnedStore.activeIndex()).toBe(0);

        pinnedStore.syncPinnedBanner('old-pin');
        vi.advanceTimersByTime(100);
        expect(pinnedStore.activeMessage()?.id).toBe('old-pin');
        expect(pinnedStore.activeIndex()).toBe(0);
        expect(apiService.list).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('loads the pin above a partial window and uses its index', () => {
      apiService.list.mockImplementation(
        (body: {
          pinned?: boolean;
          beforeId?: string | null;
          latest?: boolean;
        }) => {
          if (body.pinned && body.beforeId === 'msg-1') {
            return of(mockListResponse([pinned1], { total: 4, index: 0 }));
          }
          if (body.pinned) {
            return of(mockListResponse([pinned3], { total: 4, index: 3 }));
          }
          return of(
            mockListResponse([message1, message2WithReply], {
              hasMoreBefore: true,
            }),
          );
        },
      );
      store.join({ kind: 'room', id: 10 });

      vi.useFakeTimers();
      try {
        apiService.list.mockClear();
        pinnedStore.syncPinnedBanner('msg-1');
        vi.advanceTimersByTime(100);
        expect(apiService.list).toHaveBeenCalledWith(
          expect.objectContaining({
            pinned: true,
            beforeId: 'msg-1',
            limit: 1,
          }),
        );
        expect(pinnedStore.activeMessage()?.id).toBe('pin-1');
        expect(pinnedStore.activeIndex()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps the oldest pin when the viewport is above every pin', () => {
      apiService.list.mockImplementation(
        (body: {
          pinned?: boolean;
          beforeId?: string | null;
          oldest?: boolean;
        }) => {
          if (body.pinned && body.beforeId === 'msg-1') {
            return of(mockListResponse([], { total: 2 }));
          }
          if (body.pinned && body.oldest) {
            return of(mockListResponse([pinned1], { total: 2, index: 0 }));
          }
          if (body.pinned) {
            return of(mockListResponse([pinned3], { total: 2, index: 1 }));
          }
          return of(
            mockListResponse([message1, message2WithReply], {
              hasMoreBefore: true,
            }),
          );
        },
      );
      store.join({ kind: 'room', id: 10 });

      vi.useFakeTimers();
      try {
        pinnedStore.syncPinnedBanner('msg-1');
        vi.advanceTimersByTime(100);
        expect(apiService.list).toHaveBeenCalledWith(
          expect.objectContaining({ pinned: true, oldest: true, limit: 1 }),
        );
        expect(pinnedStore.activeMessage()?.id).toBe('pin-1');
        expect(pinnedStore.activeIndex()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('clears active search before jumping to a pinned message', () => {
      apiService.list.mockImplementation((body: { pinned?: boolean }) =>
        body.pinned
          ? of(mockListResponse([pinned1], { total: 1 }))
          : of(mockListResponse([message1, message2WithReply])),
      );
      store.join({ kind: 'room', id: 10 });
      store.setSearchOpen(true);
      store.setSearchQuery('foo');
      apiService.list.mockClear();

      apiService.list.mockReturnValueOnce(of(mockListResponse([pinned1])));
      pinnedStore.jumpToPinnedMessage('pin-1');

      expect(store.isSearchOpen()).toBe(false);
      expect(store.searchQuery()).toBeNull();
      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({ aroundId: 'pin-1' }),
      );
    });

    it('reloads only the pinned window when its search changes', () => {
      apiService.list.mockImplementation(
        (body: { pinned?: boolean; limit?: number; search?: string }) => {
          if (body.pinned && body.search === 'hello') {
            return of(mockListResponse([pinned1], { total: 1 }));
          }
          if (body.pinned && body.limit === MESSAGE_PAGE_SIZE) {
            return of(
              mockListResponse([pinned1, pinned2], {
                total: 2,
                hasMoreBefore: false,
                hasMoreAfter: false,
              }),
            );
          }
          if (body.pinned) {
            return of(mockListResponse([pinned2], { total: 2 }));
          }
          return of(mockListResponse([message1, message2WithReply]));
        },
      );
      store.join({ kind: 'room', id: 10 });
      pinnedStore.openPinnedView();
      apiService.list.mockClear();

      pinnedStore.setPinnedSearchQuery('hello');

      expect(apiService.list).toHaveBeenCalledWith(
        expect.objectContaining({
          pinned: true,
          search: 'hello',
          latest: true,
        }),
      );
      expect(pinnedStore.messages().map((item) => item.id)).toEqual(['pin-1']);
      expect(store.searchQuery()).toBeNull();
    });

    it('waits out the cooldown before another older pinned page', () => {
      apiService.list.mockImplementation(
        (body: { pinned?: boolean; beforeId?: string | null }) => {
          if (!body.pinned) {
            return of(mockListResponse([message1, message2WithReply]));
          }
          if (body.beforeId) {
            return throwError(() => new Error('pinned list failed'));
          }
          return of(
            mockListResponse([pinned1, pinned2], {
              total: 3,
              hasMoreBefore: true,
            }),
          );
        },
      );
      store.join({ kind: 'room', id: 10 });
      pinnedStore.openPinnedView();
      expect(pinnedStore.hasMoreBefore()).toBe(true);
      apiService.list.mockClear();

      vi.useFakeTimers();
      try {
        pinnedStore.requestPinnedPrevPage();
        expect(apiService.list).toHaveBeenCalledTimes(1);
        expect(pinnedStore.loadingOlder()).toBe(false);
        expect(pinnedStore.edgeRetryToken()).toBe(0);

        pinnedStore.requestPinnedPrevPage();
        expect(apiService.list).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(EDGE_PAGE_RETRY_MS);
        expect(pinnedStore.edgeRetryToken()).toBe(1);

        pinnedStore.requestPinnedPrevPage();
        expect(apiService.list).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('applies a pinned search that starts while a page is still loading', () => {
      const firstPage = new Subject<IPinnedMessageListResponse>();
      const searchPage = new Subject<IPinnedMessageListResponse>();
      apiService.list.mockImplementation(
        (body: { pinned?: boolean; limit?: number; search?: string }) => {
          if (!body.pinned) {
            return of(mockListResponse([message1, message2WithReply]));
          }
          if (body.search === 'hello') {
            return searchPage.asObservable();
          }
          if (body.limit === MESSAGE_PAGE_SIZE) {
            return firstPage.asObservable();
          }
          return of(mockListResponse([pinned2], { total: 2 }));
        },
      );
      store.join({ kind: 'room', id: 10 });
      pinnedStore.openPinnedView();
      expect(pinnedStore.loading()).toBe(true);

      pinnedStore.setPinnedSearchQuery('hello');
      firstPage.next(
        mockListResponse([pinned1, pinned2], {
          total: 2,
          hasMoreBefore: true,
        }),
      );
      firstPage.complete();
      expect(pinnedStore.messages()).toEqual([]);

      searchPage.next(mockListResponse([pinned1], { total: 1 }));
      searchPage.complete();
      expect(pinnedStore.messages().map((item) => item.id)).toEqual(['pin-1']);
      expect(pinnedStore.searchQuery()).toBe('hello');
      expect(pinnedStore.loading()).toBe(false);
    });

    it('pins, unpins, and unpins all via API and updates entities and the banner', () => {
      store.join({ kind: 'room', id: 10 });
      const serviceMsg: IChatMessage = {
        ...message1,
        id: 'svc-1',
        kind: 'MESSAGE_PINNED' as never,
        content: '',
        createdAt: new Date('2026-09-16T00:00:00.000Z'),
        replyTo: {
          id: message1.id,
          senderId: message1.senderId,
          senderUsername: message1.senderUsername,
          content: message1.content,
          isDeleted: false,
        },
      };
      const pinnedCopy: IChatMessage = {
        ...message1,
        pinnedAt: new Date('2026-09-16T00:00:00.000Z'),
        pinnedById: 1,
      };
      apiService.pin.mockReturnValueOnce(
        of({ message: pinnedCopy, serviceMessage: serviceMsg }),
      );

      pinnedStore.pinMessage(message1.id);
      expect(pinnedStore.count()).toBe(1);
      expect(store.entityMap()[message1.id].pinnedAt).toEqual(
        pinnedCopy.pinnedAt,
      );
      expect(store.entityMap()['svc-1']).toBeTruthy();

      apiService.list.mockImplementation((body: { pinned?: boolean }) =>
        body.pinned
          ? of(mockListResponse([pinnedCopy], { total: 1 }))
          : of(mockListResponse([message1, message2WithReply])),
      );
      pinnedStore.openPinnedView();
      expect(pinnedStore.isViewOpen()).toBe(true);

      pinnedStore.unpinMessage(message1.id);
      expect(pinnedStore.count()).toBe(0);
      expect(pinnedStore.isViewOpen()).toBe(false);
      expect(store.entityMap()[message1.id].pinnedAt).toBeNull();

      apiService.pin.mockReturnValueOnce(
        of({ message: pinnedCopy, serviceMessage: null }),
      );
      pinnedStore.pinMessage(message1.id);
      expect(pinnedStore.count()).toBe(1);

      pinnedStore.unpinAllMessages();
      expect(pinnedStore.count()).toBe(0);
      expect(store.entityMap()[message1.id].pinnedAt).toBeNull();
    });

    it('syncs messages on socket MESSAGE_PINNED, MESSAGE_UNPINNED, MESSAGES_UNPINNED_ALL, MESSAGE_EDITED, and MESSAGE_DELETED', () => {
      store.join({ kind: 'room', id: 10 });

      mockSocket.emit(EChatEvent.MESSAGE_PINNED, {
        message: pinned1,
        serviceMessage: null,
      });
      expect(pinnedStore.count()).toBe(1);

      mockSocket.emit(EChatEvent.MESSAGE_EDITED, {
        ...pinned1,
        content: 'Updated pin text',
      });
      expect(pinnedStore.activeMessage()?.content).toBe('Updated pin text');

      mockSocket.emit(EChatEvent.MESSAGE_UNPINNED, {
        messageId: 'pin-1',
        roomId: 10,
        recipientId: null,
        senderId: 1,
      });
      expect(pinnedStore.count()).toBe(0);

      mockSocket.emit(EChatEvent.MESSAGE_PINNED, {
        message: pinned1,
        serviceMessage: null,
      });
      mockSocket.emit(EChatEvent.MESSAGES_UNPINNED_ALL, {
        roomId: 10,
        recipientId: null,
        actorId: 1,
      });
      expect(pinnedStore.count()).toBe(0);

      mockSocket.emit(EChatEvent.MESSAGE_PINNED, {
        message: { ...message1, pinnedAt: new Date(), pinnedById: 1 },
        serviceMessage: null,
      });
      expect(pinnedStore.count()).toBe(1);
      mockSocket.emit(EChatEvent.MESSAGE_DELETED, { id: message1.id });
      expect(pinnedStore.count()).toBe(0);
    });

    it('does not insert a socket pin that falls outside the loaded window', () => {
      apiService.list.mockImplementation(
        (body: { pinned?: boolean; limit?: number }) => {
          if (body.pinned && body.limit === MESSAGE_PAGE_SIZE) {
            return of(
              mockListResponse([pinned2], {
                total: 5,
                hasMoreBefore: true,
                hasMoreAfter: false,
              }),
            );
          }
          if (body.pinned) {
            return of(mockListResponse([pinned2], { total: 5 }));
          }
          return of(mockListResponse([message1, message2WithReply]));
        },
      );
      store.join({ kind: 'room', id: 10 });
      pinnedStore.openPinnedView();
      expect(pinnedStore.messages().map((item) => item.id)).toEqual(['pin-2']);

      mockSocket.emit(EChatEvent.MESSAGE_PINNED, {
        message: pinned1,
        serviceMessage: null,
      });
      expect(pinnedStore.messages().map((item) => item.id)).toEqual(['pin-2']);
      expect(pinnedStore.count()).toBe(6);

      const newer = {
        ...pinned3,
        createdAt: new Date('2026-09-15T00:10:00.000Z'),
      };
      mockSocket.emit(EChatEvent.MESSAGE_PINNED, {
        message: newer,
        serviceMessage: null,
      });
      expect(pinnedStore.messages().map((item) => item.id)).toEqual([
        'pin-2',
        'pin-3',
      ]);
      expect(pinnedStore.count()).toBe(7);
    });

    it('counts an actor pin once when the socket echoes it', () => {
      store.join({ kind: 'room', id: 10 });
      const pinnedCopy: IChatMessage = {
        ...message1,
        pinnedAt: new Date('2026-09-16T00:00:00.000Z'),
        pinnedById: 1,
      };
      apiService.pin.mockReturnValueOnce(
        of({ message: pinnedCopy, serviceMessage: null }),
      );

      pinnedStore.pinMessage(message1.id);
      mockSocket.emit(EChatEvent.MESSAGE_PINNED, {
        message: pinnedCopy,
        serviceMessage: null,
      });

      expect(pinnedStore.count()).toBe(1);
    });

    it('decrements once when a pin outside the loaded window is removed', () => {
      apiService.list.mockImplementation((body: { pinned?: boolean }) =>
        body.pinned
          ? of(mockListResponse([pinned2], { total: 2 }))
          : of(mockListResponse([message1, message2WithReply])),
      );
      store.join({ kind: 'room', id: 10 });
      expect(pinnedStore.count()).toBe(2);

      const payload = {
        messageId: 'pin-1',
        roomId: 10,
        recipientId: null,
        senderId: 2,
      };
      mockSocket.emit(EChatEvent.MESSAGE_UNPINNED, payload);
      mockSocket.emit(EChatEvent.MESSAGE_UNPINNED, payload);

      expect(pinnedStore.count()).toBe(1);
      expect(pinnedStore.activeMessage()?.id).toBe('pin-2');
    });

    it('loads the previous banner pin once when the actor unpins it', () => {
      apiService.list.mockImplementation(
        (body: { pinned?: boolean; beforeId?: string | null }) => {
          if (body.pinned && body.beforeId === 'pin-2') {
            return of(mockListResponse([pinned1], { total: 1 }));
          }
          if (body.pinned) {
            return of(mockListResponse([pinned2], { total: 2 }));
          }
          return of(mockListResponse([message1, message2WithReply]));
        },
      );
      store.join({ kind: 'room', id: 10 });
      apiService.list.mockClear();

      pinnedStore.unpinMessage('pin-2');
      mockSocket.emit(EChatEvent.MESSAGE_UNPINNED, {
        messageId: 'pin-2',
        roomId: 10,
        recipientId: null,
        senderId: 1,
      });

      expect(pinnedStore.count()).toBe(1);
      expect(pinnedStore.activeMessage()?.id).toBe('pin-1');
      expect(apiService.list).toHaveBeenCalledTimes(1);
    });

    it('replaces a banner pin that disappeared while the socket was down', () => {
      let joined = true;
      apiService.list.mockImplementation(
        (body: { pinned?: boolean; aroundId?: string | null }) => {
          if (body.pinned && body.aroundId === 'pin-1') {
            return of(mockListResponse([], { total: 1 }));
          }
          if (body.pinned) {
            return of(
              mockListResponse([joined ? pinned1 : pinned2], { total: 1 }),
            );
          }
          return of(mockListResponse([message1], { hasMoreAfter: true }));
        },
      );
      store.join({ kind: 'room', id: 10 });
      expect(pinnedStore.activeMessage()?.id).toBe('pin-1');
      joined = false;

      mockSocket.emit('disconnect');
      mockSocket.emit('connect');

      expect(pinnedStore.count()).toBe(1);
      expect(pinnedStore.activeMessage()?.id).toBe('pin-2');
    });

    it('clears the banner when reconnect reports no pins', () => {
      let joined = true;
      apiService.list.mockImplementation((body: { pinned?: boolean }) => {
        if (body.pinned) {
          return of(
            joined
              ? mockListResponse([pinned1], { total: 1 })
              : mockListResponse([], { total: 0 }),
          );
        }
        return of(mockListResponse([message1], { hasMoreAfter: true }));
      });
      store.join({ kind: 'room', id: 10 });
      joined = false;

      mockSocket.emit('disconnect');
      mockSocket.emit('connect');

      expect(pinnedStore.count()).toBe(0);
      expect(pinnedStore.activeMessage()).toBeNull();
    });
  });
});

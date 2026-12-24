import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { provideStore } from '@ngrx/store';
import { provideTranslateService } from '@ngx-translate/core';
import { TuiNotificationService } from '@taiga-ui/core';
import { ChatApiService } from '@core/api/chat-api.service';
import { DirectChatsStore } from './direct-chats.store';
import { ChatSocketToken } from '@core/tokens/chat-socket.token';
import { EChatEvent, IUserSafe } from '@konvoez/shared';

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

  emit(event: string, ...args: unknown[]): boolean {
    this.listeners.get(event)?.forEach((handler) => handler(...args));
    return true;
  }
}

describe('DirectChatsStore', () => {
  let store: InstanceType<typeof DirectChatsStore>;
  let apiService: {
    direct: ReturnType<typeof vi.fn>;
    pinnedChats: ReturnType<typeof vi.fn>;
    pinChat: ReturnType<typeof vi.fn>;
    unpinChat: ReturnType<typeof vi.fn>;
    reorderPinnedChats: ReturnType<typeof vi.fn>;
  };
  let mockSocket: MockSocket;
  let mockNotifications: { open: ReturnType<typeof vi.fn> };

  const mockUsers: IUserSafe[] = [
    {
      id: 2,
      username: 'alice',
      fullname: 'Alice Smith',
      isOwner: false,
      roles: [],
      permissions: [],
      avatar: null,
      avatarUrl: null,
      createdAt: new Date(),
      updatedAt: null,
    },
    {
      id: 3,
      username: 'bob',
      fullname: 'Bob Jones',
      isOwner: false,
      roles: [],
      permissions: [],
      avatar: null,
      avatarUrl: null,
      createdAt: new Date(),
      updatedAt: null,
    },
  ];

  beforeEach(() => {
    apiService = {
      direct: vi.fn().mockReturnValue(of(mockUsers)),
      pinnedChats: vi.fn().mockReturnValue(of([mockUsers[1]])),
      pinChat: vi.fn().mockReturnValue(of([mockUsers[0]])),
      unpinChat: vi.fn().mockReturnValue(of([])),
      reorderPinnedChats: vi
        .fn()
        .mockReturnValue(of([mockUsers[1], mockUsers[0]])),
    };

    mockSocket = new MockSocket();

    mockNotifications = {
      open: vi.fn().mockReturnValue(of(null)),
    };

    TestBed.configureTestingModule({
      providers: [
        provideStore({
          auth: () => ({ user: { id: 1, username: 'me' } }),
        }),
        provideTranslateService(),
        { provide: ChatApiService, useValue: apiService },
        { provide: ChatSocketToken, useValue: mockSocket },
        { provide: TuiNotificationService, useValue: mockNotifications },
        DirectChatsStore,
      ],
    });

    store = TestBed.inject(DirectChatsStore);
  });

  it('should initialize with empty state', () => {
    expect(store.entities()).toEqual([]);
    expect(store.loading()).toBe(false);
    expect(store.loaded()).toBe(false);
    expect(store.pinnedLoaded()).toBe(false);
  });

  it('should load direct chats from api', () => {
    store.loadDirectChats();

    expect(apiService.direct).toHaveBeenCalled();
    expect(store.entities()).toHaveLength(2);
    expect(store.loaded()).toBe(true);
    expect(store.loading()).toBe(false);
  });

  it('should handle error on loadDirectChats', () => {
    apiService.direct.mockReturnValue(
      throwError(() => new Error('Server error')),
    );

    store.loadDirectChats();

    expect(store.loading()).toBe(false);
    expect(mockNotifications.open).toHaveBeenCalled();
  });

  it('should add or update a chat', () => {
    const newUser: IUserSafe = {
      id: 99,
      username: 'charlie',
      fullname: 'Charlie Brown',
      isOwner: false,
      roles: [],
      permissions: [],
      avatar: null,
      avatarUrl: null,
      createdAt: new Date(),
      updatedAt: null,
    };

    store.addOrUpdateChat(newUser);

    expect(store.entityMap()[99]).toEqual(newUser);
  });

  it('should clear store on clear()', () => {
    store.loadDirectChats();
    expect(store.entities()).toHaveLength(2);

    store.clear();

    expect(store.entities()).toEqual([]);
    expect(store.loaded()).toBe(false);
    expect(store.loading()).toBe(false);
    expect(store.pinnedUserIds()).toEqual([]);
    expect(store.persistedChatIds()).toEqual([]);
    expect(store.pinnedLoaded()).toBe(false);
  });

  it('loads pinned chats from api', () => {
    store.loadPinnedChats();

    expect(apiService.pinnedChats).toHaveBeenCalled();
    expect(store.pinnedUserIds()).toEqual([3]);
    expect(store.pinnedLoaded()).toBe(true);
  });

  it('marks pins loaded when the pin list request fails', () => {
    apiService.pinnedChats.mockReturnValue(
      throwError(() => new Error('Server error')),
    );

    store.loadPinnedChats();

    expect(store.pinnedLoaded()).toBe(true);
    expect(store.pinnedUserIds()).toEqual([]);
    expect(mockNotifications.open).toHaveBeenCalled();
  });

  it('pins a chat and keeps the server order', () => {
    store.loadDirectChats();
    store.pinChat(mockUsers[0]);

    expect(store.pinnedUserIds()).toEqual([2]);
    expect(apiService.pinChat).toHaveBeenCalledWith(2);
  });

  it('does not pin a chat that exists only on this device', () => {
    store.addOrUpdateChat(mockUsers[0]);
    store.pinChat(mockUsers[0]);

    expect(apiService.pinChat).not.toHaveBeenCalled();
    expect(store.pinnedUserIds()).toEqual([]);
  });

  it('keeps both pins when the first request resolves last', () => {
    const firstPin = new Subject<IUserSafe[]>();
    apiService.pinChat
      .mockReturnValueOnce(firstPin)
      .mockReturnValueOnce(of([mockUsers[0], mockUsers[1]]));
    store.loadDirectChats();

    store.pinChat(mockUsers[0]);
    store.pinChat(mockUsers[1]);
    firstPin.next([mockUsers[0]]);
    firstPin.complete();

    expect(store.pinnedUserIds()).toEqual([2, 3]);
  });

  it('resyncs pinned chats when a request fails', () => {
    apiService.pinChat.mockReturnValue(
      throwError(() => new Error('Server error')),
    );
    apiService.pinnedChats.mockReturnValue(of([]));
    store.loadDirectChats();

    store.pinChat(mockUsers[0]);

    expect(store.pinnedUserIds()).toEqual([]);
    expect(mockNotifications.open).toHaveBeenCalled();
    expect(apiService.pinnedChats).toHaveBeenCalled();
  });

  it('unpins a chat', () => {
    store.loadPinnedChats();
    store.unpinChat(mockUsers[1]);

    expect(apiService.unpinChat).toHaveBeenCalledWith(3);
    expect(store.pinnedUserIds()).toEqual([]);
  });

  it('reorders pinned chats', () => {
    store.reorderPinnedChats([3, 2]);

    expect(apiService.reorderPinnedChats).toHaveBeenCalledWith([3, 2]);
    expect(store.pinnedUserIds()).toEqual([3, 2]);
  });

  it('applies pinned chats from another session without a refetch', () => {
    mockSocket.emit(EChatEvent.PINNED_CHATS_CHANGED, [2, 3]);

    expect(apiService.pinnedChats).not.toHaveBeenCalled();
    expect(store.pinnedUserIds()).toEqual([2, 3]);
    expect(store.pinnedLoaded()).toBe(true);
  });

  it('ignores an invalid pinned chats change payload', () => {
    mockSocket.emit(EChatEvent.PINNED_CHATS_CHANGED, { userIds: [2] });

    expect(apiService.pinnedChats).not.toHaveBeenCalled();
    expect(store.pinnedUserIds()).toEqual([]);
    expect(store.pinnedLoaded()).toBe(false);
  });

  it('reloads chats and pins after reconnect', () => {
    mockSocket.emit('disconnect');
    mockSocket.emit('connect');

    expect(apiService.direct).toHaveBeenCalled();
    expect(apiService.pinnedChats).toHaveBeenCalled();
  });

  it('reloads chats after a message is deleted', () => {
    mockSocket.emit(EChatEvent.MESSAGE_DELETED, { id: 'm1' });

    expect(apiService.direct).toHaveBeenCalled();
    expect(apiService.pinnedChats).not.toHaveBeenCalled();
  });

  it('marks a device-only chat persisted after the first message', () => {
    const localOnly: IUserSafe = {
      id: 99,
      username: 'charlie',
      fullname: 'Charlie Brown',
      isOwner: false,
      roles: [],
      permissions: [],
      avatar: null,
      avatarUrl: null,
      createdAt: new Date(),
      updatedAt: null,
    };

    store.addOrUpdateChat(localOnly);
    mockSocket.emit(EChatEvent.MESSAGE_CREATED, {
      senderId: 1,
      recipientId: 99,
    });

    expect(store.persistedChatIds()).toContain(99);

    store.pinChat(localOnly);

    expect(apiService.pinChat).toHaveBeenCalledWith(99);
  });

  it('keeps a device-only chat after a message is deleted', () => {
    const localOnly: IUserSafe = {
      id: 99,
      username: 'charlie',
      fullname: 'Charlie Brown',
      isOwner: false,
      roles: [],
      permissions: [],
      avatar: null,
      avatarUrl: null,
      createdAt: new Date(),
      updatedAt: null,
    };

    store.loadDirectChats();
    store.addOrUpdateChat(localOnly);
    mockSocket.emit(EChatEvent.MESSAGE_DELETED, { id: 'm1' });

    expect(store.entityMap()[99]).toEqual(localOnly);
    expect(store.entities()).toHaveLength(3);
  });

  it('ignores an in-flight pin after clear', () => {
    const pinRequest = new Subject<IUserSafe[]>();
    apiService.pinChat.mockReturnValue(pinRequest);
    store.loadDirectChats();
    store.pinChat(mockUsers[0]);

    store.clear();
    pinRequest.next([mockUsers[0]]);
    pinRequest.complete();

    expect(store.pinnedUserIds()).toEqual([]);
  });

  it('does not run a queued pin after clear', () => {
    const firstPin = new Subject<IUserSafe[]>();
    apiService.pinChat
      .mockReturnValueOnce(firstPin)
      .mockReturnValueOnce(of([mockUsers[0], mockUsers[1]]));
    store.loadDirectChats();
    store.pinChat(mockUsers[0]);
    store.pinChat(mockUsers[1]);

    store.clear();
    firstPin.next([mockUsers[0]]);
    firstPin.complete();

    expect(apiService.pinChat).toHaveBeenCalledTimes(1);
    expect(store.pinnedUserIds()).toEqual([]);
  });
});

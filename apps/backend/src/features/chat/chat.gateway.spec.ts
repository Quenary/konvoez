jest.mock('@mikro-orm/nestjs', () => ({
  InjectRepository: () => () => undefined,
}));
jest.mock('../auth/auth.service', () => ({
  AuthService: class {},
}));
jest.mock('../rooms/rooms.facade', () => ({
  RoomsFacade: class {},
}));

import { ChatGateway } from './chat.gateway';
import { ChatLegacyGateway } from './chat-legacy.gateway';
import { ChatRealtimeService } from './chat-realtime.service';
import { ChatController } from './chat.controller';
import { PATH_METADATA } from '@nestjs/common/constants';
import { GATEWAY_OPTIONS } from '@nestjs/websockets/constants';
import { AuthService } from '../auth/auth.service';
import { RoomsFacade } from '../rooms/rooms.facade';
import {
  ApiErrorCode,
  EChatEvent,
  type IChatMessage,
  type TChatMessagesRead,
} from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { v7 } from 'uuid';
import { Server, Socket } from 'socket.io';
import { EVENT_LISTENER_METADATA } from '@nestjs/event-emitter/dist/constants';
import { ChatDomainEvents } from './chat.events';

describe('ChatGateway', () => {
  let gateway: ChatGateway;
  let serverMock: {
    to: jest.Mock;
    except: jest.Mock;
    emit: jest.Mock;
    fetchSockets: jest.Mock;
  };
  let roomsFacadeMock: {
    assertCanAccessRoom: jest.Mock;
  };
  let authServiceMock: {
    getActiveUserById: jest.Mock;
    getUserFromRawCookies: jest.Mock;
  };

  beforeEach(() => {
    serverMock = {
      to: jest.fn().mockReturnThis(),
      except: jest.fn().mockReturnThis(),
      emit: jest.fn(),
      fetchSockets: jest.fn().mockResolvedValue([]),
    };

    roomsFacadeMock = {
      assertCanAccessRoom: jest.fn().mockResolvedValue(undefined),
    };

    authServiceMock = {
      getActiveUserById: jest.fn().mockImplementation((id: number) =>
        Promise.resolve({
          id,
          username: `user_${id}`,
          isOwner: false,
          permissions: [],
          roles: [],
        }),
      ),
      getUserFromRawCookies: jest.fn(),
    };

    const realtime = new ChatRealtimeService(
      authServiceMock as unknown as AuthService,
      roomsFacadeMock as unknown as RoomsFacade,
    );
    realtime.register(serverMock as unknown as Server);
    gateway = new ChatGateway(realtime);
  });

  it('should join room and peer rooms in handleJoin', async () => {
    const clientMock = {
      data: { peer: { id: 100 } },
      join: jest.fn(),
      leave: jest.fn(),
      handshake: { headers: {} },
    } as unknown as Socket;

    await gateway.handleJoin({ roomId: 42, recipientId: null }, clientMock);

    expect(clientMock.join).toHaveBeenCalledWith('42');
    expect(clientMock.join).toHaveBeenCalledWith('user:100');
  });

  it('should deny handleJoin without peer and emit UNAUTHORIZED', async () => {
    const emitMock = jest.fn();
    const joinMock = jest.fn();
    const clientMock = {
      data: {},
      join: joinMock,
      leave: jest.fn(),
      emit: emitMock,
      handshake: { headers: {} },
    } as unknown as Socket;

    await gateway.handleJoin({ roomId: 42, recipientId: null }, clientMock);

    expect(joinMock).not.toHaveBeenCalled();
    expect(emitMock).toHaveBeenCalledWith(
      EChatEvent.ERROR,
      expect.objectContaining({
        code: ApiErrorCode.UNAUTHORIZED,
      }),
    );
  });

  it('should emit ROOM_ACCESS_DENIED when user cannot access private room', async () => {
    const emitMock = jest.fn();
    const joinMock = jest.fn();
    const clientMock = {
      data: { peer: { id: 100 } },
      join: joinMock,
      leave: jest.fn(),
      emit: emitMock,
      handshake: { headers: {} },
    } as unknown as Socket;

    roomsFacadeMock.assertCanAccessRoom.mockRejectedValueOnce(
      AppException.forbidden(
        ApiErrorCode.ROOM_ACCESS_DENIED,
        'Access to room is denied',
      ),
    );

    await gateway.handleJoin({ roomId: 42, recipientId: null }, clientMock);

    expect(joinMock).not.toHaveBeenCalled();
    expect(emitMock).toHaveBeenCalledWith(
      EChatEvent.ERROR,
      expect.objectContaining({
        code: ApiErrorCode.ROOM_ACCESS_DENIED,
      }),
    );
  });

  it('should emit ROOM_NOT_FOUND when room does not exist', async () => {
    const emitMock = jest.fn();
    const joinMock = jest.fn();
    const clientMock = {
      data: { peer: { id: 100 } },
      join: joinMock,
      leave: jest.fn(),
      emit: emitMock,
      handshake: { headers: {} },
    } as unknown as Socket;

    roomsFacadeMock.assertCanAccessRoom.mockRejectedValueOnce(
      AppException.notFound(ApiErrorCode.ROOM_NOT_FOUND, 'Room not found'),
    );

    await gateway.handleJoin({ roomId: 999, recipientId: null }, clientMock);

    expect(joinMock).not.toHaveBeenCalled();
    expect(emitMock).toHaveBeenCalledWith(
      EChatEvent.ERROR,
      expect.objectContaining({
        code: ApiErrorCode.ROOM_NOT_FOUND,
      }),
    );
  });

  it('should emit error and not join when getActiveUserById fails', async () => {
    const emitMock = jest.fn();
    const joinMock = jest.fn();
    const clientMock = {
      data: { peer: { id: 100 } },
      join: joinMock,
      leave: jest.fn(),
      emit: emitMock,
      handshake: { headers: {} },
    } as unknown as Socket;

    authServiceMock.getActiveUserById.mockRejectedValueOnce(
      AppException.unauthorized(ApiErrorCode.UNAUTHORIZED, 'User inactive'),
    );

    await gateway.handleJoin({ roomId: 42, recipientId: null }, clientMock);

    expect(joinMock).not.toHaveBeenCalled();
    expect(emitMock).toHaveBeenCalledWith(
      EChatEvent.ERROR,
      expect.objectContaining({
        code: ApiErrorCode.UNAUTHORIZED,
      }),
    );
  });

  it('should reload fresh peer by id and never call getUserFromRawCookies on join', async () => {
    const clientMock = {
      data: { peer: { id: 100, username: 'old_snapshot' } },
      join: jest.fn(),
      leave: jest.fn(),
      handshake: { headers: { cookie: 'stale=cookie' } },
    } as unknown as Socket;

    authServiceMock.getActiveUserById.mockResolvedValueOnce({
      id: 100,
      username: 'fresh_from_db',
      roles: [],
      permissions: [],
      isOwner: false,
    });

    await gateway.handleJoin({ roomId: 42, recipientId: null }, clientMock);

    expect(authServiceMock.getActiveUserById).toHaveBeenCalledWith(100);
    expect(authServiceMock.getUserFromRawCookies).not.toHaveBeenCalled();
    expect(roomsFacadeMock.assertCanAccessRoom).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 100,
        username: 'fresh_from_db',
      }),
      42,
    );
  });

  it('should leave room in handleLeave', () => {
    const clientMock = {
      data: { roomId: 42, recipientId: 2, peer: { id: 100 } },
      join: jest.fn(),
      leave: jest.fn(),
    } as unknown as Socket;

    gateway.handleLeave(clientMock);

    expect(clientMock.leave).toHaveBeenCalledWith('42');
  });

  it('should emit MESSAGE_CREATED to room in onMessageCreated', () => {
    const body: IChatMessage = {
      id: v7(),
      senderId: 1,
      senderUsername: 'alice',
      roomId: 42,
      recipientId: null,
      content: 'hello',
      createdAt: new Date(),
      updatedAt: null,
      isRead: false,
      attachments: [],
      clientId: null,
      replyTo: null,
      reactions: [],
      mentions: { userIds: [], roleIds: [], everyone: false },
    };

    gateway.onMessageCreated(body);

    expect(serverMock.to).toHaveBeenCalledWith('42');
    expect(serverMock.emit).toHaveBeenCalledWith(
      EChatEvent.MESSAGE_CREATED,
      body,
    );
  });

  it('should emit MESSAGE_CREATED to recipient and sender in onMessageCreated for direct message', () => {
    const body: IChatMessage = {
      id: v7(),
      senderId: 1,
      senderUsername: 'alice',
      roomId: null,
      recipientId: 2,
      content: 'direct hello',
      createdAt: new Date(),
      updatedAt: null,
      isRead: false,
      attachments: [],
      clientId: null,
      replyTo: null,
      reactions: [],
      mentions: { userIds: [], roleIds: [], everyone: false },
    };

    gateway.onMessageCreated(body);

    expect(serverMock.to).toHaveBeenCalledWith('user:2');
    expect(serverMock.to).toHaveBeenCalledWith('user:1');
    expect(serverMock.emit).toHaveBeenCalledWith(
      EChatEvent.MESSAGE_CREATED,
      body,
    );
  });

  it('should emit MESSAGE_EDITED in onMessageUpdated', () => {
    const body: IChatMessage = {
      id: v7(),
      senderId: 1,
      senderUsername: 'alice',
      roomId: 42,
      recipientId: null,
      content: 'hello edited',
      createdAt: new Date(),
      updatedAt: new Date(),
      isRead: false,
      attachments: [],
      clientId: null,
      replyTo: null,
      reactions: [],
      mentions: { userIds: [], roleIds: [], everyone: false },
    };

    gateway.onMessageUpdated(body);

    expect(serverMock.to).toHaveBeenCalledWith('42');
    expect(serverMock.emit).toHaveBeenCalledWith(
      EChatEvent.MESSAGE_EDITED,
      body,
    );
  });

  it('should emit MESSAGE_EDITED to recipient and sender for direct message', () => {
    const body: IChatMessage = {
      id: v7(),
      senderId: 1,
      senderUsername: 'alice',
      roomId: null,
      recipientId: 2,
      content: 'direct edited',
      createdAt: new Date(),
      updatedAt: new Date(),
      isRead: false,
      attachments: [],
      clientId: null,
      replyTo: null,
      reactions: [],
      mentions: { userIds: [], roleIds: [], everyone: false },
    };

    gateway.onMessageUpdated(body);

    expect(serverMock.to).toHaveBeenCalledWith('user:2');
    expect(serverMock.to).toHaveBeenCalledWith('user:1');
    expect(serverMock.emit).toHaveBeenCalledWith(
      EChatEvent.MESSAGE_EDITED,
      body,
    );
  });

  it('should emit MESSAGE_DELETED in onMessageDeleted stripping internal fields', () => {
    const id = v7();

    gateway.onMessageDeleted({
      id,
      recipientUserIds: [2, 3],
      senderId: 1,
    });

    expect(serverMock.emit).toHaveBeenCalledWith(EChatEvent.MESSAGE_DELETED, {
      id,
    });
  });

  it('should emit MESSAGE_REACTION_UPDATED to room in onMessageReactionUpdated', () => {
    const payload = {
      messageId: v7(),
      roomId: 42,
      recipientId: null,
      senderId: 1,
      reactions: [{ emoji: '👍', count: 1, userIds: [1] }],
    };

    gateway.onMessageReactionUpdated(payload);

    expect(serverMock.to).toHaveBeenCalledWith('42');
    expect(serverMock.emit).toHaveBeenCalledWith(
      EChatEvent.MESSAGE_REACTION_UPDATED,
      payload,
    );
  });

  it('should emit MESSAGE_REACTION_UPDATED to recipient and sender in onMessageReactionUpdated', () => {
    const payload = {
      messageId: v7(),
      roomId: null,
      recipientId: 2,
      senderId: 1,
      reactions: [{ emoji: '❤️', count: 1, userIds: [2] }],
    };

    gateway.onMessageReactionUpdated(payload);

    expect(serverMock.to).toHaveBeenCalledWith('user:2');
    expect(serverMock.to).toHaveBeenCalledWith('user:1');
    expect(serverMock.emit).toHaveBeenCalledWith(
      EChatEvent.MESSAGE_REACTION_UPDATED,
      payload,
    );
  });

  it('should emit MESSAGES_READ to room and reader in onMessagesRead', () => {
    const payload: TChatMessagesRead = {
      readerId: 1,
      roomId: 42,
      recipientId: null,
      messageIds: [],
      maxMessageId: v7(),
    };

    gateway.onMessagesRead(payload);

    expect(serverMock.to).toHaveBeenCalledWith('42');
    expect(serverMock.to).toHaveBeenCalledWith('user:1');
    expect(serverMock.emit).toHaveBeenCalledWith(
      EChatEvent.MESSAGES_READ,
      payload,
    );
  });

  it('should emit MESSAGES_READ to recipient and reader for direct message in onMessagesRead', () => {
    const payload: TChatMessagesRead = {
      readerId: 1,
      roomId: null,
      recipientId: 2,
      messageIds: [v7()],
      maxMessageId: null,
    };

    gateway.onMessagesRead(payload);

    expect(serverMock.to).toHaveBeenCalledWith('user:2');
    expect(serverMock.to).toHaveBeenCalledWith('user:1');
    expect(serverMock.emit).toHaveBeenCalledWith(
      EChatEvent.MESSAGES_READ,
      payload,
    );
  });

  it('should have OnEvent metadata for MESSAGES_READ on onMessagesRead', () => {
    const metadata = Reflect.getMetadata(
      EVENT_LISTENER_METADATA,
      gateway.onMessagesRead,
    );
    const events = metadata.map((m: { event: string }) => m.event);
    expect(events).toContain(ChatDomainEvents.MESSAGES_READ);
  });

  it('should emit UNREAD_COUNTS_CHANGED to user room in onUnreadCountsChanged', () => {
    const payload = {
      userId: 42,
      counts: {
        rooms: { '10': 3 },
        roomMentions: {},
        direct: {},
        directTotal: 0,
      },
    };

    gateway.onUnreadCountsChanged(payload);

    expect(serverMock.to).toHaveBeenCalledWith('user:42');
    expect(serverMock.emit).toHaveBeenCalledWith(
      EChatEvent.UNREAD_COUNTS_CHANGED,
      payload.counts,
    );
  });

  it('should have OnEvent metadata for UNREAD_COUNTS_CHANGED on onUnreadCountsChanged', () => {
    const metadata = Reflect.getMetadata(
      EVENT_LISTENER_METADATA,
      gateway.onUnreadCountsChanged,
    );
    const events = metadata.map((m: { event: string }) => m.event);
    expect(events).toContain(ChatDomainEvents.UNREAD_COUNTS_CHANGED);
  });

  it('acknowledges the liveness ping', () => {
    expect(gateway.handlePing()).toEqual({});
  });

  describe('onUserSessionsRevoked', () => {
    it('should disconnect matching user sockets and keep other sockets connected', async () => {
      const targetSocket = {
        data: { peer: { id: 42 } },
        disconnect: jest.fn(),
      };
      const otherSocket = {
        data: { peer: { id: 99 } },
        disconnect: jest.fn(),
      };
      serverMock.fetchSockets.mockResolvedValueOnce([
        targetSocket,
        otherSocket,
      ]);

      await gateway.onUserSessionsRevoked({ id: 42 });

      expect(targetSocket.disconnect).toHaveBeenCalledWith(true);
      expect(otherSocket.disconnect).not.toHaveBeenCalled();
    });
  });

  describe('pinning events fan-out', () => {
    it('should emit MESSAGE_PINNED to room and direct participants', () => {
      const roomPayload = {
        message: {
          id: v7(),
          roomId: 42,
          recipientId: null,
          senderId: 1,
        },
        serviceMessage: null,
      } as never;

      gateway.onMessagePinned(roomPayload);
      expect(serverMock.to).toHaveBeenCalledWith('42');
      expect(serverMock.emit).toHaveBeenCalledWith(
        EChatEvent.MESSAGE_PINNED,
        roomPayload,
      );

      jest.clearAllMocks();
      const directPayload = {
        message: {
          id: v7(),
          roomId: null,
          recipientId: 2,
          senderId: 1,
        },
        serviceMessage: null,
      } as never;

      gateway.onMessagePinned(directPayload);
      expect(serverMock.to).toHaveBeenCalledWith('user:2');
      expect(serverMock.to).toHaveBeenCalledWith('user:1');
      expect(serverMock.emit).toHaveBeenCalledWith(
        EChatEvent.MESSAGE_PINNED,
        directPayload,
      );
    });

    it('should emit MESSAGE_UNPINNED to room and direct participants', () => {
      const roomPayload = {
        messageId: v7(),
        roomId: 42,
        recipientId: null,
        senderId: 1,
      };
      gateway.onMessageUnpinned(roomPayload);
      expect(serverMock.to).toHaveBeenCalledWith('42');
      expect(serverMock.emit).toHaveBeenCalledWith(
        EChatEvent.MESSAGE_UNPINNED,
        roomPayload,
      );

      jest.clearAllMocks();
      const directPayload = {
        messageId: v7(),
        roomId: null,
        recipientId: 2,
        senderId: 1,
      };
      gateway.onMessageUnpinned(directPayload);
      expect(serverMock.to).toHaveBeenCalledWith('user:2');
      expect(serverMock.to).toHaveBeenCalledWith('user:1');
      expect(serverMock.emit).toHaveBeenCalledWith(
        EChatEvent.MESSAGE_UNPINNED,
        directPayload,
      );
    });

    it('should emit MESSAGES_UNPINNED_ALL to room and direct participants', () => {
      const roomPayload = {
        roomId: 42,
        recipientId: null,
        actorId: 1,
      };
      gateway.onMessagesUnpinnedAll(roomPayload);
      expect(serverMock.to).toHaveBeenCalledWith('42');
      expect(serverMock.emit).toHaveBeenCalledWith(
        EChatEvent.MESSAGES_UNPINNED_ALL,
        roomPayload,
      );

      jest.clearAllMocks();
      const directPayload = {
        roomId: null,
        recipientId: 2,
        actorId: 1,
      };
      gateway.onMessagesUnpinnedAll(directPayload);
      expect(serverMock.to).toHaveBeenCalledWith('user:2');
      expect(serverMock.to).toHaveBeenCalledWith('user:1');
      expect(serverMock.emit).toHaveBeenCalledWith(
        EChatEvent.MESSAGES_UNPINNED_ALL,
        directPayload,
      );
    });

    it('emits unread-marks-changed only to the owner sockets', () => {
      const payload = {
        userId: 7,
        marks: [{ roomId: 10, recipientId: null }],
      };
      gateway.onUnreadMarksChanged(payload);
      expect(serverMock.to).toHaveBeenCalledWith('user:7');
      expect(serverMock.emit).toHaveBeenCalledWith(
        EChatEvent.UNREAD_MARKS_CHANGED,
        payload.marks,
      );
    });

    it('emits pinned-chats-changed only to the owner sockets', () => {
      const payload = { userId: 7, chatUserIds: [2, 3] };
      gateway.onPinnedChatsChanged(payload);
      expect(serverMock.to).toHaveBeenCalledWith('user:7');
      expect(serverMock.emit).toHaveBeenCalledWith(
        EChatEvent.PINNED_CHATS_CHANGED,
        payload.chatUserIds,
      );
    });

    it('emits draft-updated only to the author sockets', () => {
      const draft = {
        roomId: 10,
        recipientId: null,
        content: '<p>hi</p>',
        updatedAt: new Date('2026-12-10T00:00:00.000Z'),
      };
      gateway.onDraftUpdated({ userId: 7, draft });
      expect(serverMock.to).toHaveBeenCalledWith('user:7');
      expect(serverMock.to).not.toHaveBeenCalledWith('10');
      expect(serverMock.emit).toHaveBeenCalledWith(
        EChatEvent.DRAFT_UPDATED,
        draft,
      );
    });
  });
});

describe('chat path aliases', () => {
  it('serves /api/v1/chat and the legacy text-rooms path', () => {
    expect(Reflect.getMetadata(PATH_METADATA, ChatController)).toEqual([
      'chat',
      'text-rooms',
    ]);
  });

  it('serves /ws/v1/chat and the legacy /ws/v1/text path', () => {
    expect(Reflect.getMetadata(GATEWAY_OPTIONS, ChatGateway)).toEqual(
      expect.objectContaining({ path: '/ws/v1/chat' }),
    );
    expect(Reflect.getMetadata(GATEWAY_OPTIONS, ChatLegacyGateway)).toEqual(
      expect.objectContaining({ path: '/ws/v1/text' }),
    );
  });
});

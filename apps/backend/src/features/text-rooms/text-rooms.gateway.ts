import { Inject, Logger, UseFilters, UsePipes } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { DefaultEventsMap, Server, Socket } from 'socket.io';
import { ZodValidationPipe } from 'nestjs-zod';
import { WsAckExceptionFilter } from '@shared/filters/ws-ack-exception.filter';
import { AuthService } from '../auth/auth.service';
import {
  ApiErrorCode,
  ESocketEvent,
  ETextRoomEvent,
  type TTextRoomPeer,
  type TTextRoomEventMap,
} from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { toApiErrorResponse } from '@shared/errors/to-api-error';
import { TextRoomJoinDto } from './text-rooms.dto';
import type { GetUserSafeDto } from '../users/users.dto';
import {
  TextRoomsDomainEvents,
  type TTextRoomsDomainPayloadMap,
} from './text-rooms.events';
import {
  UsersDomainEvents,
  type TUsersDomainPayloadMap,
} from '../users/users.events';

import { RoomsFacade } from '../rooms/rooms.facade';

type TSocket = Socket<
  TTextRoomEventMap,
  TTextRoomEventMap,
  DefaultEventsMap,
  {
    roomId?: number;
    recipientId?: number;
    peer?: TTextRoomPeer;
  }
>;

@UseFilters(WsAckExceptionFilter)
@UsePipes(ZodValidationPipe)
@WebSocketGateway({
  path: '/ws/v1/text',
  cors: { origin: '*' },
})
export class TextRoomsGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  private readonly server!: Server<TTextRoomEventMap>;
  @Inject(AuthService)
  private readonly authService!: AuthService;
  @Inject(RoomsFacade)
  private readonly roomsFacade!: RoomsFacade;
  private readonly logger = new Logger(TextRoomsGateway.name);

  private readonly userIdToSocketId: Map<number, string> = new Map();

  @SubscribeMessage(ESocketEvent.PING)
  handlePing(): object {
    return {};
  }

  async handleConnection(client: TSocket) {
    try {
      const user = await this.authService.getUserFromRawCookies(
        client.handshake.headers.cookie,
      );

      if (!user) {
        this.logger.warn(
          `Unauthorized socket connection attempt: socketId=${client.id}`,
        );
        this.emitError(
          client,
          AppException.unauthorized(ApiErrorCode.UNAUTHORIZED, 'Unauthorized'),
        );
        client.disconnect(true);
        return;
      }

      client.data.peer = {
        ...user,
        clientId: client.id,
      } as TTextRoomPeer;

      this.userIdToSocketId.set(user.id, client.id);
      client.join(this.userRoom(user.id));
      this.logger.debug(
        `Socket connected: socketId=${client.id}, userId=${user.id}`,
      );
    } catch (error) {
      this.logger.warn(
        `Socket auth failed: socketId=${client.id}, message=${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      this.emitError(client, error);
      client.disconnect(true);
    }
  }

  async handleDisconnect(client: TSocket) {
    const peer = client.data.peer;
    if (peer) {
      this.userIdToSocketId.delete(peer.id);
    }
    this.logger.debug(
      `Socket disconnected: socketId=${client.id}, userId=${peer?.id}`,
    );
  }

  @SubscribeMessage(ETextRoomEvent.JOIN)
  async handleJoin(
    @MessageBody() body: TextRoomJoinDto,
    @ConnectedSocket() client: TSocket,
  ) {
    this.handleLeave(client);

    const { roomId, recipientId } = body;
    const current = client.data.peer;
    if (!current) {
      this.logger.warn(`Socket join without peer: socketId=${client.id}`);
      this.emitError(
        client,
        AppException.unauthorized(ApiErrorCode.UNAUTHORIZED, 'Unauthorized'),
      );
      return;
    }

    let fresh: GetUserSafeDto;
    try {
      fresh = await this.authService.getActiveUserById(current.id);
    } catch (error) {
      this.emitError(client, error);
      return;
    }

    const peer = { ...current, ...fresh, clientId: client.id } as TTextRoomPeer;
    client.data.peer = peer;

    if (roomId) {
      try {
        await this.roomsFacade.assertCanAccessRoom(peer, roomId);
      } catch (error) {
        this.emitError(client, error);
        return;
      }
      client.data.roomId = roomId;
      client.join(roomId.toString());
    }
    if (recipientId) {
      client.data.recipientId = recipientId;
    }
    client.join(this.userRoom(peer.id));
    this.logger.debug(
      `handleJoin: socketId=${client.id}, userId=${peer.id}, roomId=${roomId}, recipientId=${recipientId}`,
    );
  }

  @SubscribeMessage(ETextRoomEvent.LEAVE)
  handleLeave(@ConnectedSocket() client: TSocket) {
    const roomId = client.data.roomId;
    const recipientId = client.data.recipientId;
    delete client.data.roomId;
    delete client.data.recipientId;
    if (roomId) {
      client.leave(roomId.toString());
    }
    if (roomId || recipientId) {
      this.logger.debug(
        `handleLeave: socketId=${client.id}, userId=${client.data.peer?.id}, roomId=${roomId}, recipientId=${recipientId}`,
      );
    }
  }

  @OnEvent(TextRoomsDomainEvents.MESSAGE_CREATED)
  onMessageCreated(
    body: TTextRoomsDomainPayloadMap[typeof TextRoomsDomainEvents.MESSAGE_CREATED],
  ) {
    if (body.roomId) {
      this.logger.debug(
        `Fan-out message created: messageId=${body.id}, roomId=${body.roomId}, senderId=${body.senderId}`,
      );
      let res = this.server.to(body.roomId.toString());
      const senderClientId = this.userIdToSocketId.get(body.senderId);
      if (senderClientId) {
        res = res.except(senderClientId);
      }
      return res.emit(ETextRoomEvent.MESSAGE_CREATED, body);
    }
    if (body.recipientId) {
      this.logger.debug(
        `Fan-out message created: messageId=${body.id}, recipientId=${body.recipientId}, senderId=${body.senderId}`,
      );
      let res = this.server
        .to(this.userRoom(body.recipientId))
        .to(this.userRoom(body.senderId));
      const senderClientId = this.userIdToSocketId.get(body.senderId);
      if (senderClientId) {
        res = res.except(senderClientId);
      }
      return res.emit(ETextRoomEvent.MESSAGE_CREATED, body);
    }
    this.logger.warn(
      `Dropped message created without target: messageId=${body.id}, senderId=${body.senderId}`,
    );
  }

  @OnEvent(TextRoomsDomainEvents.MESSAGE_UPDATED)
  onMessageUpdated(
    body: TTextRoomsDomainPayloadMap[typeof TextRoomsDomainEvents.MESSAGE_UPDATED],
  ) {
    if (body.roomId) {
      this.logger.debug(
        `Fan-out message edited: messageId=${body.id}, roomId=${body.roomId}, senderId=${body.senderId}`,
      );
      return this.server
        .to(body.roomId.toString())
        .emit(ETextRoomEvent.MESSAGE_EDITED, body);
    }
    if (body.recipientId) {
      this.logger.debug(
        `Fan-out message edited: messageId=${body.id}, recipientId=${body.recipientId}, senderId=${body.senderId}`,
      );
      return this.server
        .to(this.userRoom(body.recipientId))
        .to(this.userRoom(body.senderId))
        .emit(ETextRoomEvent.MESSAGE_EDITED, body);
    }
    this.logger.warn(
      `Dropped message edited without target: messageId=${body.id}, senderId=${body.senderId}`,
    );
  }

  @OnEvent(TextRoomsDomainEvents.MESSAGE_DELETED)
  onMessageDeleted(
    payload: TTextRoomsDomainPayloadMap[typeof TextRoomsDomainEvents.MESSAGE_DELETED],
  ) {
    this.logger.debug(`Fan-out message deleted: messageId=${payload.id}`);
    return this.server.emit(ETextRoomEvent.MESSAGE_DELETED, { id: payload.id });
  }

  @OnEvent(TextRoomsDomainEvents.MESSAGE_REACTION_UPDATED)
  onMessageReactionUpdated(
    body: TTextRoomsDomainPayloadMap[typeof TextRoomsDomainEvents.MESSAGE_REACTION_UPDATED],
  ) {
    if (body.roomId) {
      this.logger.debug(
        `Fan-out message reaction updated: messageId=${body.messageId}, roomId=${body.roomId}`,
      );
      return this.server
        .to(body.roomId.toString())
        .emit(ETextRoomEvent.MESSAGE_REACTION_UPDATED, body);
    }
    if (body.recipientId && body.senderId) {
      this.logger.debug(
        `Fan-out message reaction updated: messageId=${body.messageId}, recipientId=${body.recipientId}, senderId=${body.senderId}`,
      );
      return this.server
        .to(this.userRoom(body.recipientId))
        .to(this.userRoom(body.senderId))
        .emit(ETextRoomEvent.MESSAGE_REACTION_UPDATED, body);
    }
    this.logger.warn(
      `Dropped message reaction updated without target: messageId=${body.messageId}`,
    );
  }

  @OnEvent(TextRoomsDomainEvents.MESSAGE_PINNED)
  onMessagePinned(
    body: TTextRoomsDomainPayloadMap[typeof TextRoomsDomainEvents.MESSAGE_PINNED],
  ) {
    const { message } = body;
    if (message.roomId) {
      this.logger.debug(
        `Fan-out message pinned: messageId=${message.id}, roomId=${message.roomId}`,
      );
      return this.server
        .to(message.roomId.toString())
        .emit(ETextRoomEvent.MESSAGE_PINNED, body);
    }
    if (message.recipientId) {
      this.logger.debug(
        `Fan-out message pinned: messageId=${message.id}, recipientId=${message.recipientId}, senderId=${message.senderId}`,
      );
      return this.server
        .to(this.userRoom(message.recipientId))
        .to(this.userRoom(message.senderId))
        .emit(ETextRoomEvent.MESSAGE_PINNED, body);
    }
    this.logger.warn(
      `Dropped message pinned without target: messageId=${message.id}`,
    );
  }

  @OnEvent(TextRoomsDomainEvents.MESSAGE_UNPINNED)
  onMessageUnpinned(
    body: TTextRoomsDomainPayloadMap[typeof TextRoomsDomainEvents.MESSAGE_UNPINNED],
  ) {
    if (body.roomId) {
      this.logger.debug(
        `Fan-out message unpinned: messageId=${body.messageId}, roomId=${body.roomId}`,
      );
      return this.server
        .to(body.roomId.toString())
        .emit(ETextRoomEvent.MESSAGE_UNPINNED, body);
    }
    if (body.recipientId && body.senderId) {
      this.logger.debug(
        `Fan-out message unpinned: messageId=${body.messageId}, recipientId=${body.recipientId}, senderId=${body.senderId}`,
      );
      return this.server
        .to(this.userRoom(body.recipientId))
        .to(this.userRoom(body.senderId))
        .emit(ETextRoomEvent.MESSAGE_UNPINNED, body);
    }
    this.logger.warn(
      `Dropped message unpinned without target: messageId=${body.messageId}`,
    );
  }

  @OnEvent(TextRoomsDomainEvents.MESSAGES_UNPINNED_ALL)
  onMessagesUnpinnedAll(
    body: TTextRoomsDomainPayloadMap[typeof TextRoomsDomainEvents.MESSAGES_UNPINNED_ALL],
  ) {
    if (body.roomId) {
      this.logger.debug(
        `Fan-out messages unpinned all: roomId=${body.roomId}, actorId=${body.actorId}`,
      );
      return this.server
        .to(body.roomId.toString())
        .emit(ETextRoomEvent.MESSAGES_UNPINNED_ALL, body);
    }
    if (body.recipientId) {
      this.logger.debug(
        `Fan-out messages unpinned all: recipientId=${body.recipientId}, actorId=${body.actorId}`,
      );
      return this.server
        .to(this.userRoom(body.recipientId))
        .to(this.userRoom(body.actorId))
        .emit(ETextRoomEvent.MESSAGES_UNPINNED_ALL, body);
    }
    this.logger.warn(
      `Dropped messages unpinned all without target: actorId=${body.actorId}`,
    );
  }

  @OnEvent(TextRoomsDomainEvents.MESSAGES_READ)
  onMessagesRead(
    body: TTextRoomsDomainPayloadMap[typeof TextRoomsDomainEvents.MESSAGES_READ],
  ) {
    if (body.roomId) {
      this.logger.debug(
        `Fan-out messages read: readerId=${body.readerId}, roomId=${body.roomId}`,
      );
      return this.server
        .to(String(body.roomId))
        .to(this.userRoom(body.readerId))
        .emit(ETextRoomEvent.MESSAGES_READ, body);
    }
    if (body.recipientId) {
      this.logger.debug(
        `Fan-out messages read: readerId=${body.readerId}, recipientId=${body.recipientId}`,
      );
      return this.server
        .to(this.userRoom(body.recipientId))
        .to(this.userRoom(body.readerId))
        .emit(ETextRoomEvent.MESSAGES_READ, body);
    }
    this.logger.warn(
      `Dropped messages read without target: readerId=${body.readerId}`,
    );
  }

  @OnEvent(TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED)
  onUnreadCountsChanged(
    payload: TTextRoomsDomainPayloadMap[typeof TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED],
  ) {
    this.logger.debug(
      `Fan-out unread counts changed: userId=${payload.userId}`,
    );
    return this.server
      .to(this.userRoom(payload.userId))
      .emit(ETextRoomEvent.UNREAD_COUNTS_CHANGED, payload.counts);
  }

  @OnEvent(TextRoomsDomainEvents.DRAFT_UPDATED)
  onDraftUpdated(
    payload: TTextRoomsDomainPayloadMap[typeof TextRoomsDomainEvents.DRAFT_UPDATED],
  ) {
    this.logger.debug(
      `Fan-out draft updated: userId=${payload.userId}, roomId=${payload.draft.roomId}, recipientId=${payload.draft.recipientId}`,
    );
    return this.server
      .to(this.userRoom(payload.userId))
      .emit(ETextRoomEvent.DRAFT_UPDATED, payload.draft);
  }

  @OnEvent(UsersDomainEvents.USER_SESSIONS_REVOKED)
  async onUserSessionsRevoked(
    payload: TUsersDomainPayloadMap[typeof UsersDomainEvents.USER_SESSIONS_REVOKED],
  ): Promise<void> {
    const sockets = await this.server.fetchSockets();
    for (const socket of sockets) {
      if (socket.data.peer?.id === payload.id) {
        socket.disconnect(true);
      }
    }
  }

  private userRoom(userId: number): string {
    return `user:${userId}`;
  }

  private emitError(client: TSocket, exception: unknown): void {
    const { body } = toApiErrorResponse(exception);
    client.emit(ETextRoomEvent.ERROR, body);
  }
}

import { Logger, UseFilters, UsePipes } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server } from 'socket.io';
import { ZodValidationPipe } from 'nestjs-zod';
import { WsAckExceptionFilter } from '@shared/filters/ws-ack-exception.filter';
import { ESocketEvent, EChatEvent, type TChatEventMap } from '@konvoez/shared';
import { ChatJoinDto } from './chat.dto';
import { ChatDomainEvents, type TChatDomainPayloadMap } from './chat.events';
import {
  UsersDomainEvents,
  type TUsersDomainPayloadMap,
} from '../users/users.events';
import { ChatRealtimeService, type TChatSocket } from './chat-realtime.service';

@UseFilters(WsAckExceptionFilter)
@UsePipes(ZodValidationPipe)
@WebSocketGateway({
  path: '/ws/v1/chat',
  cors: { origin: '*' },
})
export class ChatGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  private readonly server!: Server<TChatEventMap>;
  private readonly logger = new Logger(ChatGateway.name);

  constructor(private readonly chatRealtimeService: ChatRealtimeService) {}

  afterInit(): void {
    this.chatRealtimeService.register(this.server);
  }

  @SubscribeMessage(ESocketEvent.PING)
  handlePing(): object {
    return this.chatRealtimeService.handlePing();
  }

  handleConnection(client: TChatSocket): Promise<void> {
    return this.chatRealtimeService.handleConnection(client);
  }

  handleDisconnect(client: TChatSocket): void {
    this.chatRealtimeService.handleDisconnect(client);
  }

  @SubscribeMessage(EChatEvent.JOIN)
  handleJoin(
    @MessageBody() body: ChatJoinDto,
    @ConnectedSocket() client: TChatSocket,
  ): Promise<void> {
    return this.chatRealtimeService.handleJoin(body, client);
  }

  @SubscribeMessage(EChatEvent.LEAVE)
  handleLeave(@ConnectedSocket() client: TChatSocket): void {
    this.chatRealtimeService.handleLeave(client);
  }

  @OnEvent(ChatDomainEvents.MESSAGE_CREATED)
  onMessageCreated(
    body: TChatDomainPayloadMap[typeof ChatDomainEvents.MESSAGE_CREATED],
  ) {
    if (body.roomId) {
      this.logger.debug(
        `Fan-out message created: messageId=${body.id}, roomId=${body.roomId}, senderId=${body.senderId}`,
      );
      let res = this.chatRealtimeService.to(body.roomId.toString());
      const senderClientId = this.chatRealtimeService.socketId(body.senderId);
      if (senderClientId) {
        res = res.except(senderClientId);
      }
      return res.emit(EChatEvent.MESSAGE_CREATED, body);
    }
    if (body.recipientId) {
      this.logger.debug(
        `Fan-out message created: messageId=${body.id}, recipientId=${body.recipientId}, senderId=${body.senderId}`,
      );
      let res = this.chatRealtimeService
        .to(this.chatRealtimeService.userRoom(body.recipientId))
        .to(this.chatRealtimeService.userRoom(body.senderId));
      const senderClientId = this.chatRealtimeService.socketId(body.senderId);
      if (senderClientId) {
        res = res.except(senderClientId);
      }
      return res.emit(EChatEvent.MESSAGE_CREATED, body);
    }
    this.logger.warn(
      `Dropped message created without target: messageId=${body.id}, senderId=${body.senderId}`,
    );
  }

  @OnEvent(ChatDomainEvents.MESSAGE_UPDATED)
  onMessageUpdated(
    body: TChatDomainPayloadMap[typeof ChatDomainEvents.MESSAGE_UPDATED],
  ) {
    if (body.roomId) {
      this.logger.debug(
        `Fan-out message edited: messageId=${body.id}, roomId=${body.roomId}, senderId=${body.senderId}`,
      );
      return this.chatRealtimeService
        .to(body.roomId.toString())
        .emit(EChatEvent.MESSAGE_EDITED, body);
    }
    if (body.recipientId) {
      this.logger.debug(
        `Fan-out message edited: messageId=${body.id}, recipientId=${body.recipientId}, senderId=${body.senderId}`,
      );
      return this.chatRealtimeService
        .to(this.chatRealtimeService.userRoom(body.recipientId))
        .to(this.chatRealtimeService.userRoom(body.senderId))
        .emit(EChatEvent.MESSAGE_EDITED, body);
    }
    this.logger.warn(
      `Dropped message edited without target: messageId=${body.id}, senderId=${body.senderId}`,
    );
  }

  @OnEvent(ChatDomainEvents.MESSAGE_DELETED)
  onMessageDeleted(
    payload: TChatDomainPayloadMap[typeof ChatDomainEvents.MESSAGE_DELETED],
  ) {
    this.logger.debug(`Fan-out message deleted: messageId=${payload.id}`);
    return this.chatRealtimeService.emit(EChatEvent.MESSAGE_DELETED, {
      id: payload.id,
    });
  }

  @OnEvent(ChatDomainEvents.MESSAGE_REACTION_UPDATED)
  onMessageReactionUpdated(
    body: TChatDomainPayloadMap[typeof ChatDomainEvents.MESSAGE_REACTION_UPDATED],
  ) {
    if (body.roomId) {
      this.logger.debug(
        `Fan-out message reaction updated: messageId=${body.messageId}, roomId=${body.roomId}`,
      );
      return this.chatRealtimeService
        .to(body.roomId.toString())
        .emit(EChatEvent.MESSAGE_REACTION_UPDATED, body);
    }
    if (body.recipientId && body.senderId) {
      this.logger.debug(
        `Fan-out message reaction updated: messageId=${body.messageId}, recipientId=${body.recipientId}, senderId=${body.senderId}`,
      );
      return this.chatRealtimeService
        .to(this.chatRealtimeService.userRoom(body.recipientId))
        .to(this.chatRealtimeService.userRoom(body.senderId))
        .emit(EChatEvent.MESSAGE_REACTION_UPDATED, body);
    }
    this.logger.warn(
      `Dropped message reaction updated without target: messageId=${body.messageId}`,
    );
  }

  @OnEvent(ChatDomainEvents.MESSAGE_PINNED)
  onMessagePinned(
    body: TChatDomainPayloadMap[typeof ChatDomainEvents.MESSAGE_PINNED],
  ) {
    const { message } = body;
    if (message.roomId) {
      this.logger.debug(
        `Fan-out message pinned: messageId=${message.id}, roomId=${message.roomId}`,
      );
      return this.chatRealtimeService
        .to(message.roomId.toString())
        .emit(EChatEvent.MESSAGE_PINNED, body);
    }
    if (message.recipientId) {
      this.logger.debug(
        `Fan-out message pinned: messageId=${message.id}, recipientId=${message.recipientId}, senderId=${message.senderId}`,
      );
      return this.chatRealtimeService
        .to(this.chatRealtimeService.userRoom(message.recipientId))
        .to(this.chatRealtimeService.userRoom(message.senderId))
        .emit(EChatEvent.MESSAGE_PINNED, body);
    }
    this.logger.warn(
      `Dropped message pinned without target: messageId=${message.id}`,
    );
  }

  @OnEvent(ChatDomainEvents.MESSAGE_UNPINNED)
  onMessageUnpinned(
    body: TChatDomainPayloadMap[typeof ChatDomainEvents.MESSAGE_UNPINNED],
  ) {
    if (body.roomId) {
      this.logger.debug(
        `Fan-out message unpinned: messageId=${body.messageId}, roomId=${body.roomId}`,
      );
      return this.chatRealtimeService
        .to(body.roomId.toString())
        .emit(EChatEvent.MESSAGE_UNPINNED, body);
    }
    if (body.recipientId && body.senderId) {
      this.logger.debug(
        `Fan-out message unpinned: messageId=${body.messageId}, recipientId=${body.recipientId}, senderId=${body.senderId}`,
      );
      return this.chatRealtimeService
        .to(this.chatRealtimeService.userRoom(body.recipientId))
        .to(this.chatRealtimeService.userRoom(body.senderId))
        .emit(EChatEvent.MESSAGE_UNPINNED, body);
    }
    this.logger.warn(
      `Dropped message unpinned without target: messageId=${body.messageId}`,
    );
  }

  @OnEvent(ChatDomainEvents.MESSAGES_UNPINNED_ALL)
  onMessagesUnpinnedAll(
    body: TChatDomainPayloadMap[typeof ChatDomainEvents.MESSAGES_UNPINNED_ALL],
  ) {
    if (body.roomId) {
      this.logger.debug(
        `Fan-out messages unpinned all: roomId=${body.roomId}, actorId=${body.actorId}`,
      );
      return this.chatRealtimeService
        .to(body.roomId.toString())
        .emit(EChatEvent.MESSAGES_UNPINNED_ALL, body);
    }
    if (body.recipientId) {
      this.logger.debug(
        `Fan-out messages unpinned all: recipientId=${body.recipientId}, actorId=${body.actorId}`,
      );
      return this.chatRealtimeService
        .to(this.chatRealtimeService.userRoom(body.recipientId))
        .to(this.chatRealtimeService.userRoom(body.actorId))
        .emit(EChatEvent.MESSAGES_UNPINNED_ALL, body);
    }
    this.logger.warn(
      `Dropped messages unpinned all without target: actorId=${body.actorId}`,
    );
  }

  @OnEvent(ChatDomainEvents.MESSAGES_READ)
  onMessagesRead(
    body: TChatDomainPayloadMap[typeof ChatDomainEvents.MESSAGES_READ],
  ) {
    if (body.roomId) {
      this.logger.debug(
        `Fan-out messages read: readerId=${body.readerId}, roomId=${body.roomId}`,
      );
      return this.chatRealtimeService
        .to(String(body.roomId))
        .to(this.chatRealtimeService.userRoom(body.readerId))
        .emit(EChatEvent.MESSAGES_READ, body);
    }
    if (body.recipientId) {
      this.logger.debug(
        `Fan-out messages read: readerId=${body.readerId}, recipientId=${body.recipientId}`,
      );
      return this.chatRealtimeService
        .to(this.chatRealtimeService.userRoom(body.recipientId))
        .to(this.chatRealtimeService.userRoom(body.readerId))
        .emit(EChatEvent.MESSAGES_READ, body);
    }
    this.logger.warn(
      `Dropped messages read without target: readerId=${body.readerId}`,
    );
  }

  @OnEvent(ChatDomainEvents.UNREAD_COUNTS_CHANGED)
  onUnreadCountsChanged(
    payload: TChatDomainPayloadMap[typeof ChatDomainEvents.UNREAD_COUNTS_CHANGED],
  ) {
    this.logger.debug(
      `Fan-out unread counts changed: userId=${payload.userId}`,
    );
    return this.chatRealtimeService
      .to(this.chatRealtimeService.userRoom(payload.userId))
      .emit(EChatEvent.UNREAD_COUNTS_CHANGED, payload.counts);
  }

  @OnEvent(ChatDomainEvents.DRAFT_UPDATED)
  onDraftUpdated(
    payload: TChatDomainPayloadMap[typeof ChatDomainEvents.DRAFT_UPDATED],
  ) {
    this.logger.debug(
      `Fan-out draft updated: userId=${payload.userId}, roomId=${payload.draft.roomId}, recipientId=${payload.draft.recipientId}`,
    );
    return this.chatRealtimeService
      .to(this.chatRealtimeService.userRoom(payload.userId))
      .emit(EChatEvent.DRAFT_UPDATED, payload.draft);
  }

  @OnEvent(ChatDomainEvents.PINNED_CHATS_CHANGED)
  onPinnedChatsChanged(
    payload: TChatDomainPayloadMap[typeof ChatDomainEvents.PINNED_CHATS_CHANGED],
  ) {
    this.logger.debug(`Fan-out pinned chats changed: userId=${payload.userId}`);
    return this.chatRealtimeService
      .to(this.chatRealtimeService.userRoom(payload.userId))
      .emit(EChatEvent.PINNED_CHATS_CHANGED, payload.chatUserIds);
  }

  @OnEvent(ChatDomainEvents.UNREAD_MARKS_CHANGED)
  onUnreadMarksChanged(
    payload: TChatDomainPayloadMap[typeof ChatDomainEvents.UNREAD_MARKS_CHANGED],
  ) {
    this.logger.debug(`Fan-out unread marks changed: userId=${payload.userId}`);
    return this.chatRealtimeService
      .to(this.chatRealtimeService.userRoom(payload.userId))
      .emit(EChatEvent.UNREAD_MARKS_CHANGED, payload.marks);
  }

  @OnEvent(UsersDomainEvents.USER_SESSIONS_REVOKED)
  async onUserSessionsRevoked(
    payload: TUsersDomainPayloadMap[typeof UsersDomainEvents.USER_SESSIONS_REVOKED],
  ): Promise<void> {
    const sockets = await this.chatRealtimeService.fetchSockets();
    for (const socket of sockets) {
      if (socket.data.peer?.id === payload.id) {
        socket.disconnect(true);
      }
    }
  }
}

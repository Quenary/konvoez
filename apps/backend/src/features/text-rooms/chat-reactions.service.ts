import { Injectable } from '@nestjs/common';
import { EntityManager, EntityRepository } from '@mikro-orm/core';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { parse, stringify as uuidStringify } from 'uuid';
import { ApiErrorCode, ITextRoomReactionGroup } from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { GetUserSafeDto } from '../users/users.dto';
import { RoomsFacade } from '../rooms/rooms.facade';
import { UsersService } from '../users/users.service';
import { UserEntity } from '../users/users.entity';
import { ChatMessageProjectionService } from './chat-message-projection.service';
import { ChatScopeService } from './chat-scope.service';
import { MessageEntity, MessageReactionEntity } from './text-rooms.entity';
import {
  TextRoomsDomainEvents,
  emitTextRoomsDomainEvent,
} from './text-rooms.events';

@Injectable()
export class ChatReactionsService {
  constructor(
    @InjectRepository(MessageEntity)
    private readonly messageRepository: EntityRepository<MessageEntity>,
    @InjectRepository(MessageReactionEntity)
    private readonly messageReactionRepository: EntityRepository<MessageReactionEntity>,
    private readonly usersService: UsersService,
    private readonly roomsFacade: RoomsFacade,
    private readonly eventEmitter: EventEmitter2,
    private readonly chatScopeService: ChatScopeService,
    private readonly chatMessageProjectionService: ChatMessageProjectionService,
  ) {}

  async toggleReaction(
    user: GetUserSafeDto,
    messageId: string,
    emoji: string,
  ): Promise<ITextRoomReactionGroup[]> {
    const message = await this.messageRepository.findOne(
      { id: parse(messageId) },
      {
        populate: [
          'sender',
          'recipient',
          'room',
          'room.allowedRoles',
          'room.allowedUsers',
        ],
      },
    );

    if (!message) {
      throw AppException.notFound(
        ApiErrorCode.MESSAGE_NOT_FOUND,
        'Message not found',
      );
    }

    this.chatScopeService.assertDefaultMessageKind(message);
    this.chatScopeService.assertMessageParticipant(user, message);

    const existingReaction = await this.messageReactionRepository.findOne({
      message: message.id,
      user: user.id,
    });

    let isAdded = false;
    let isRemoved = false;
    if (existingReaction) {
      if (existingReaction.emoji === emoji) {
        this.em.remove(existingReaction);
        isRemoved = true;
      } else {
        existingReaction.emoji = emoji;
        isAdded = true;
      }
    } else {
      const newReaction = this.messageReactionRepository.create({
        message,
        user: this.em.getReference(UserEntity, user.id),
        emoji,
      });
      this.em.persist(newReaction);
      isAdded = true;
    }

    await this.em.flush();

    const normalizedMessageId = uuidStringify(message.id);
    const reactionsMap = await this.chatMessageProjectionService.loadReactions([
      message,
    ]);
    const updatedReactions = reactionsMap.get(normalizedMessageId) ?? [];

    emitTextRoomsDomainEvent(
      this.eventEmitter,
      TextRoomsDomainEvents.MESSAGE_REACTION_UPDATED,
      {
        messageId: normalizedMessageId,
        roomId: message.room?.id ?? null,
        recipientId: message.recipient?.id ?? null,
        senderId: message.sender.id,
        reactions: updatedReactions,
      },
    );

    if (isAdded && message.sender.id !== user.id && !message.sender.deletedAt) {
      let canNotify = false;
      if (message.room) {
        const recipientDto = await this.usersService.toSafeDtoWithPermissions(
          message.sender,
        );
        canNotify = this.roomsFacade.canAccessRoom(recipientDto, message.room);
      } else if (message.recipient) {
        canNotify = true;
      }

      if (canNotify) {
        const content = message.content
          ? this.chatMessageProjectionService.decryptContent(message.content)
          : '';
        const attachments =
          await this.chatMessageProjectionService.loadAttachments([message]);
        const messagePreview = this.chatMessageProjectionService.messagePreview(
          content,
          attachments.get(normalizedMessageId) ?? [],
        );

        emitTextRoomsDomainEvent(
          this.eventEmitter,
          TextRoomsDomainEvents.REACTION_ADDED,
          {
            recipientId: message.sender.id,
            senderId: user.id,
            senderUsername: user.username,
            emoji,
            roomId: message.room?.id ?? null,
            roomName: message.room?.name ?? null,
            messageId: normalizedMessageId,
            messagePreview,
          },
        );
      }
    }

    if (
      isRemoved &&
      message.sender.id !== user.id &&
      !message.sender.deletedAt
    ) {
      emitTextRoomsDomainEvent(
        this.eventEmitter,
        TextRoomsDomainEvents.REACTION_REMOVED,
        {
          recipientId: message.sender.id,
          senderId: user.id,
          messageId: normalizedMessageId,
          roomId: message.room?.id ?? null,
        },
      );
    }

    return updatedReactions;
  }

  private get em(): EntityManager {
    return this.messageRepository.getEntityManager();
  }
}

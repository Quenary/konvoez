import { Injectable } from '@nestjs/common';
import {
  EntityManager,
  EntityRepository,
  FilterQuery,
  UniqueConstraintViolationException,
} from '@mikro-orm/core';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { parse, stringify as uuidStringify } from 'uuid';
import {
  ApiErrorCode,
  EMessageKind,
  EPermission,
  ESettingKey,
  IMentionSet,
  IChatMessage,
  canDeleteChatMessage,
} from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { extractTrigrams } from '@shared/utils/trigrams.util';
import { SearchTokenService } from '@shared/services/search-token.service';
import { AttachmentsService } from '../attachments/attachments.service';
import { SettingsService } from '../settings/settings.service';
import { GetUserSafeDto } from '../users/users.dto';
import { UserEntity } from '../users/users.entity';
import { UsersService } from '../users/users.service';
import { RoomEntity } from '../rooms/rooms.entity';
import { RoomsFacade } from '../rooms/rooms.facade';
import { ChatDraftsService } from './chat-drafts.service';
import { ChatMessageProjectionService } from './chat-message-projection.service';
import { ChatPinnedChatsService } from './chat-pinned-chats.service';
import { ChatUnreadMarksService } from './chat-unread-marks.service';
import { ChatReadsService } from './chat-reads.service';
import { ChatScopeService } from './chat-scope.service';
import { MentionsService } from './mentions.service';
import { messagesMatchingEveryToken } from './message-search';
import {
  CreateMessageDto,
  EditMessageDto,
  MessageListRequestDto,
  MessageListResponseDto,
} from './chat.dto';
import {
  MessageEntity,
  MessageMentionEntity,
  MessageReactionEntity,
  MessageSearchTokenEntity,
  PinnedMessageEntity,
} from './chat.entity';
import { ChatDomainEvents, emitChatDomainEvent } from './chat.events';

@Injectable()
export class ChatMessagesService {
  constructor(
    @InjectRepository(MessageEntity)
    private readonly messageRepository: EntityRepository<MessageEntity>,
    @InjectRepository(MessageReactionEntity)
    private readonly messageReactionRepository: EntityRepository<MessageReactionEntity>,
    @InjectRepository(MessageMentionEntity)
    private readonly messageMentionRepository: EntityRepository<MessageMentionEntity>,
    @InjectRepository(PinnedMessageEntity)
    private readonly pinnedMessageRepository: EntityRepository<PinnedMessageEntity>,
    private readonly usersService: UsersService,
    private readonly roomsFacade: RoomsFacade,
    private readonly searchTokenService: SearchTokenService,
    private readonly eventEmitter: EventEmitter2,
    private readonly attachmentsService: AttachmentsService,
    private readonly settingsService: SettingsService,
    private readonly mentionsService: MentionsService,
    private readonly chatScopeService: ChatScopeService,
    private readonly chatMessageProjectionService: ChatMessageProjectionService,
    private readonly chatDraftsService: ChatDraftsService,
    private readonly chatReadsService: ChatReadsService,
    private readonly chatPinnedChatsService: ChatPinnedChatsService,
    private readonly chatUnreadMarksService: ChatUnreadMarksService,
  ) {}

  async getDirectChats(user: GetUserSafeDto): Promise<GetUserSafeDto[]> {
    const messages = await this.messageRepository.find(
      {
        room: null,
        $or: [
          { sender: user.id, recipient: { $ne: null } },
          { recipient: user.id },
        ],
      },
      {
        fields: ['sender', 'recipient', 'createdAt'],
        orderBy: { createdAt: 'DESC' },
        populate: ['sender', 'recipient'],
      },
    );

    const seenUserIds = new Set<number>();
    const users: UserEntity[] = [];

    for (const message of messages) {
      const interlocutor =
        message.sender.id === user.id ? message.recipient : message.sender;
      if (interlocutor && !seenUserIds.has(interlocutor.id)) {
        seenUserIds.add(interlocutor.id);
        users.push(interlocutor);
      }
    }

    return users.map((u) => this.usersService.toSafeDto(u));
  }

  async list(
    user: GetUserSafeDto,
    dto: MessageListRequestDto,
  ): Promise<MessageListResponseDto> {
    const {
      beforeId,
      afterId,
      aroundId,
      limit,
      recipientId,
      roomId,
      search,
      latest,
    } = dto;

    const baseWhere = await this.chatScopeService.buildChatWhere(user, {
      roomId,
      recipientId,
    });

    if (search) {
      const hashes = [
        ...new Set(
          extractTrigrams(search).map((trigram) =>
            this.searchTokenService.hash(trigram),
          ),
        ),
      ];
      if (hashes.length > 0) {
        baseWhere.$and = [
          ...(baseWhere.$and ?? []),
          { id: { $in: messagesMatchingEveryToken(this.em, hashes) } },
        ];
      }
    }

    const populate = [
      'sender',
      'recipient',
      'room',
      'replyTo',
      'replyTo.sender',
    ] as const;

    if (aroundId) {
      const target = await this.messageRepository.findOne(
        { ...baseWhere, id: parse(aroundId) },
        { populate },
      );

      if (!target) {
        return {
          items: [],
          firstUnreadMessageId: null,
          hasMoreBefore: false,
          hasMoreAfter: false,
        };
      }

      const beforeLimit = Math.floor((limit - 1) / 2);
      const afterLimit = limit - 1 - beforeLimit;

      const [beforeItems, afterItems, firstUnreadId] = await Promise.all([
        beforeLimit > 0
          ? this.messageRepository.find(
              {
                ...baseWhere,
                id: { $lt: parse(aroundId) },
              } as FilterQuery<MessageEntity>,
              {
                limit: beforeLimit + 1,
                orderBy: { createdAt: 'DESC' },
                populate,
              },
            )
          : Promise.resolve([]),
        afterLimit > 0
          ? this.messageRepository.find(
              {
                ...baseWhere,
                id: { $gt: parse(aroundId) },
              } as FilterQuery<MessageEntity>,
              {
                limit: afterLimit + 1,
                orderBy: { createdAt: 'ASC' },
                populate,
              },
            )
          : Promise.resolve([]),
        this.chatReadsService.findFirstUnreadId(user, baseWhere),
      ]);

      const hasMoreBefore = beforeItems.length > beforeLimit;
      const hasMoreAfter = afterItems.length > afterLimit;
      const trimmedBefore = beforeItems.slice(0, beforeLimit);
      const trimmedAfter = afterItems.slice(0, afterLimit);

      const combined = [...trimmedBefore.reverse(), target, ...trimmedAfter];
      const items = await this.chatMessageProjectionService.toListItems(
        combined,
        user.id,
      );

      return {
        items,
        firstUnreadMessageId: firstUnreadId
          ? uuidStringify(firstUnreadId)
          : null,
        hasMoreBefore,
        hasMoreAfter,
      };
    }

    if (beforeId) {
      const where = {
        ...baseWhere,
        id: { $lt: parse(beforeId) },
      } as FilterQuery<MessageEntity>;
      const rows = await this.messageRepository.find(where, {
        limit: limit + 1,
        orderBy: { createdAt: 'DESC' },
        populate,
      });
      const hasMoreBefore = rows.length > limit;
      const trimmed = rows.slice(0, limit);
      const items = await this.chatMessageProjectionService.toListItems(
        trimmed,
        user.id,
      );

      return {
        items,
        firstUnreadMessageId: null,
        hasMoreBefore,
        hasMoreAfter: true,
      };
    }

    if (afterId) {
      const where = {
        ...baseWhere,
        id: { $gt: parse(afterId) },
      } as FilterQuery<MessageEntity>;
      const rows = await this.messageRepository.find(where, {
        limit: limit + 1,
        orderBy: { createdAt: 'ASC' },
        populate,
      });
      const hasMoreAfter = rows.length > limit;
      const trimmed = rows.slice(0, limit);
      const items = await this.chatMessageProjectionService.toListItems(
        trimmed,
        user.id,
      );

      return {
        items,
        firstUnreadMessageId: null,
        hasMoreBefore: true,
        hasMoreAfter,
      };
    }

    // Anchor mode (no cursors, no search, !dto.latest).
    if (!search && !latest) {
      const anchor = await this.chatReadsService.findFirstUnreadId(
        user,
        baseWhere,
      );
      if (anchor) {
        const [beforeRows, afterRows] = await Promise.all([
          this.messageRepository.find(
            {
              ...baseWhere,
              id: { $lt: anchor },
            } as FilterQuery<MessageEntity>,
            {
              limit: limit + 1,
              orderBy: { createdAt: 'DESC' },
              populate,
            },
          ),
          this.messageRepository.find(
            {
              ...baseWhere,
              id: { $gte: anchor },
            } as FilterQuery<MessageEntity>,
            {
              limit: limit + 1,
              orderBy: { createdAt: 'ASC' },
              populate,
            },
          ),
        ]);

        const beforeTake = Math.min(
          beforeRows.length,
          Math.max(Math.floor(limit / 2), limit - afterRows.length),
        );
        const afterTake = Math.min(afterRows.length, limit - beforeTake);
        const combined = [
          ...beforeRows.slice(0, beforeTake).reverse(),
          ...afterRows.slice(0, afterTake),
        ];
        const items = await this.chatMessageProjectionService.toListItems(
          combined,
          user.id,
        );

        return {
          items,
          firstUnreadMessageId: uuidStringify(anchor),
          hasMoreBefore: beforeRows.length > beforeTake,
          hasMoreAfter: afterRows.length > afterTake,
        };
      }
    }

    // Latest mode (no anchor found, or latest, or search without cursors)
    const rows = await this.messageRepository.find(baseWhere, {
      limit: limit + 1,
      orderBy: { createdAt: 'DESC' },
      populate,
    });
    const hasMoreBefore = rows.length > limit;
    const trimmed = rows.slice(0, limit);
    const items = await this.chatMessageProjectionService.toListItems(
      trimmed,
      user.id,
    );

    return {
      items,
      firstUnreadMessageId: null,
      hasMoreBefore,
      hasMoreAfter: false,
    };
  }

  async create(
    user: GetUserSafeDto,
    dto: CreateMessageDto,
  ): Promise<IChatMessage> {
    if (dto.clientId) {
      const existing = await this.messageRepository.findOne(
        { sender: user.id, clientId: parse(dto.clientId) },
        {
          populate: [
            'sender',
            'recipient',
            'room',
            'replyTo',
            'replyTo.sender',
          ],
        },
      );
      if (existing) {
        if (!this.chatScopeService.sameMessageTarget(existing, dto)) {
          throw AppException.conflict(
            ApiErrorCode.MESSAGE_CLIENT_ID_CONFLICT,
            'Client id conflict',
          );
        }
        await this.chatDraftsService.deleteAuthorDraft(user.id, dto);
        return this.chatMessageProjectionService.existingMessageDto(
          user,
          existing,
        );
      }
    }

    const requestedIds = dto.attachmentIds ?? [];
    if (
      this.chatMessageProjectionService.isEmptyContent(dto.content) &&
      requestedIds.length === 0
    ) {
      throw AppException.badRequest(
        ApiErrorCode.MESSAGE_EMPTY,
        'Message cannot be empty',
      );
    }
    if (requestedIds.length > 0) {
      const enabled = await this.settingsService.getValue(
        ESettingKey.ATTACHMENTS_ENABLED,
      );
      if (!enabled) {
        throw AppException.forbidden(
          ApiErrorCode.ATTACHMENTS_DISABLED,
          'Attachments are disabled',
        );
      }
      const maxFiles = await this.settingsService.getValue(
        ESettingKey.ATTACHMENTS_MAX_FILES_PER_MESSAGE,
      );
      if (requestedIds.length > maxFiles) {
        throw AppException.badRequest(
          ApiErrorCode.ATTACHMENTS_TOO_MANY,
          'Too many attachments',
        );
      }
    }
    if (
      !user.isOwner &&
      !user.permissions?.includes(EPermission.SEND_MESSAGES)
    ) {
      throw AppException.forbidden(
        ApiErrorCode.FORBIDDEN,
        'Permission denied to send messages',
      );
    }

    const attachmentIds = [...new Set(requestedIds)];

    if (
      attachmentIds.length > 0 &&
      !user.isOwner &&
      !user.permissions?.includes(EPermission.USE_ATTACHMENTS)
    ) {
      throw AppException.forbidden(
        ApiErrorCode.FORBIDDEN,
        'Permission denied to use attachments',
      );
    }

    let recipient: UserEntity | null = null;
    let room: RoomEntity | null = null;

    if (dto.recipientId) {
      recipient = await this.usersService.findOne(dto.recipientId);
    }

    if (dto.roomId) {
      room = await this.roomsFacade.assertCanAccessRoom(user, dto.roomId);
    }

    const resolvedMentions = room
      ? await this.mentionsService.resolve(user, room, dto.content)
      : null;

    let replyToId: Uint8Array | null = null;
    let replyTarget: MessageEntity | null = null;
    if (dto.replyToId) {
      replyToId = parse(dto.replyToId);
      replyTarget = await this.messageRepository.findOne(
        { id: replyToId },
        { populate: ['sender', 'recipient', 'room'] },
      );
      if (!replyTarget) {
        throw AppException.notFound(
          ApiErrorCode.REPLY_TARGET_NOT_FOUND,
          'Reply target message not found',
        );
      }
      if ((replyTarget.kind ?? EMessageKind.DEFAULT) !== EMessageKind.DEFAULT) {
        throw AppException.badRequest(
          ApiErrorCode.MESSAGE_SERVICE_ACTION_FORBIDDEN,
          'Cannot reply to a service message',
        );
      }
      if (dto.roomId && replyTarget.room?.id !== dto.roomId) {
        throw AppException.forbidden(
          ApiErrorCode.REPLY_TARGET_FOREIGN,
          'Cannot reply to a message from another room',
        );
      }
      if (dto.recipientId) {
        const isDirectPair =
          (replyTarget.sender.id === user.id &&
            replyTarget.recipient?.id === dto.recipientId) ||
          (replyTarget.sender.id === dto.recipientId &&
            replyTarget.recipient?.id === user.id);
        if (!isDirectPair) {
          throw AppException.forbidden(
            ApiErrorCode.REPLY_TARGET_FOREIGN,
            'Cannot reply to a message from another chat',
          );
        }
      }
    }

    const content = this.chatMessageProjectionService.encryptContent(
      dto.content,
    );

    let addedRecipientIds: number[] = [];
    let message: MessageEntity;
    try {
      message = await this.em.transactional(async (tx) => {
        const created = tx.getRepository(MessageEntity).create(
          {
            kind: EMessageKind.DEFAULT,
            sender: tx.getReference(UserEntity, user.id),
            recipient,
            room: room ? tx.getReference(RoomEntity, room.id) : null,
            replyToId,
            clientId: dto.clientId ? parse(dto.clientId) : null,
            content,
            mentions: resolvedMentions?.effective ?? {
              userIds: [],
              roleIds: [],
              everyone: false,
            },
          },
          { persist: true },
        );
        if (replyTarget) {
          created.replyTo = replyTarget;
        }
        this.indexSearchTokens(tx, created, dto.content);
        await tx.flush();
        if (resolvedMentions) {
          addedRecipientIds = await this.mentionsService.replace(
            tx,
            created.id,
            resolvedMentions.recipientIds,
          );
        }
        if (attachmentIds.length > 0) {
          await this.attachmentsService.claimForMessage(
            tx,
            user.id,
            created.id,
            attachmentIds,
          );
        }
        await tx.populate(created, ['sender', 'replyTo', 'replyTo.sender']);
        return created;
      });
    } catch (error) {
      if (error instanceof UniqueConstraintViolationException && dto.clientId) {
        this.em.clear();
        const winner = await this.messageRepository.findOne(
          { sender: user.id, clientId: parse(dto.clientId) },
          {
            populate: [
              'sender',
              'recipient',
              'room',
              'replyTo',
              'replyTo.sender',
            ],
          },
        );
        if (winner) {
          if (!this.chatScopeService.sameMessageTarget(winner, dto)) {
            throw AppException.conflict(
              ApiErrorCode.MESSAGE_CLIENT_ID_CONFLICT,
              'Client id conflict',
            );
          }
          await this.chatDraftsService.deleteAuthorDraft(user.id, dto);
          return this.chatMessageProjectionService.existingMessageDto(
            user,
            winner,
          );
        }
      }
      throw error;
    }
    if (replyTarget) {
      message.replyTo = replyTarget;
    }
    const attachments = await this.chatMessageProjectionService.loadAttachments(
      [message],
    );
    const isSelfMessage = message.recipient?.id === message.sender.id;
    const messageDto = this.chatMessageProjectionService.entityToDto(
      message,
      isSelfMessage,
      attachments.get(uuidStringify(message.id)) ?? [],
    );
    emitChatDomainEvent(
      this.eventEmitter,
      ChatDomainEvents.MESSAGE_CREATED,
      messageDto,
    );

    if (
      messageDto.recipientId &&
      messageDto.senderId !== messageDto.recipientId
    ) {
      emitChatDomainEvent(
        this.eventEmitter,
        ChatDomainEvents.DIRECT_MESSAGE_CREATED,
        {
          recipientId: messageDto.recipientId,
          senderId: messageDto.senderId,
          senderUsername: messageDto.senderUsername,
          messagePreview: this.chatMessageProjectionService.messagePreview(
            messageDto.content,
            messageDto.attachments,
          ),
          messageId: messageDto.id,
        },
      );
    }

    if (room && addedRecipientIds.length > 0 && resolvedMentions) {
      const addedIds = new Set(addedRecipientIds);
      const recipients = resolvedMentions.recipients.filter((r) =>
        addedIds.has(r.userId),
      );

      emitChatDomainEvent(this.eventEmitter, ChatDomainEvents.MENTION_CREATED, {
        recipients,
        senderId: messageDto.senderId,
        senderUsername: messageDto.senderUsername,
        roomId: room.id,
        roomName: room.name,
        messageId: messageDto.id,
        messagePreview: this.chatMessageProjectionService.mentionMessagePreview(
          dto.content,
          messageDto.attachments,
          resolvedMentions.usersById,
          resolvedMentions.rolesById,
        ),
      });
    }

    if (room && replyTarget && replyTarget.sender.id !== messageDto.senderId) {
      const replyRecipient = replyTarget.sender;
      if (!replyRecipient.deletedAt) {
        const replyRecipientDto =
          await this.usersService.toSafeDtoWithPermissions(replyRecipient);
        if (this.roomsFacade.canAccessRoom(replyRecipientDto, room)) {
          emitChatDomainEvent(
            this.eventEmitter,
            ChatDomainEvents.REPLY_CREATED,
            {
              recipientId: replyRecipient.id,
              senderId: messageDto.senderId,
              senderUsername: messageDto.senderUsername,
              roomId: room.id,
              roomName: room.name,
              messageId: messageDto.id,
              messagePreview: this.chatMessageProjectionService.messagePreview(
                messageDto.content,
                messageDto.attachments,
              ),
            },
          );
        }
      }
    }

    await this.chatDraftsService.deleteAuthorDraft(user.id, dto);
    await this.chatUnreadMarksService.clearMarksForNewMessage({
      roomId: messageDto.roomId ?? null,
      senderId: messageDto.senderId,
      recipientId: messageDto.recipientId ?? null,
    });
    return messageDto;
  }

  async updateMessage(
    user: GetUserSafeDto,
    messageId: string,
    dto: EditMessageDto,
  ): Promise<IChatMessage> {
    let message = await this.messageRepository.findOne(
      { id: parse(messageId) },
      {
        populate: [
          'sender',
          'recipient',
          'room',
          'room.allowedRoles',
          'room.allowedUsers',
          'replyTo',
          'replyTo.sender',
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

    if (message.sender.id !== user.id) {
      throw AppException.forbidden(
        ApiErrorCode.MESSAGE_NOT_OWNER,
        'You can only edit your own messages',
      );
    }

    const existingAttachments =
      await this.chatMessageProjectionService.loadAttachments([message]);
    const currentAttachments =
      existingAttachments.get(uuidStringify(message.id)) ?? [];
    if (
      this.chatMessageProjectionService.isEmptyContent(dto.content) &&
      currentAttachments.length === 0
    ) {
      throw AppException.badRequest(
        ApiErrorCode.MESSAGE_EMPTY,
        'Message cannot be empty',
      );
    }

    const content = this.chatMessageProjectionService.encryptContent(
      dto.content,
    );

    let resolved:
      Awaited<ReturnType<typeof this.mentionsService.resolve>> | undefined;
    let effectiveMentions: IMentionSet | undefined;
    let recipientIds: number[] | undefined;
    let existingMentionUsers: UserEntity[] = [];

    if (message.room) {
      const existingMentions = await this.messageMentionRepository.find(
        { message: message.id },
        { populate: ['user'] },
      );
      existingMentionUsers = existingMentions
        .map((mention) => mention.user)
        .filter((mentionUser): mentionUser is UserEntity =>
          Boolean(mentionUser?.id),
        );

      resolved = await this.mentionsService.resolve(
        user,
        message.room,
        dto.content,
      );
      effectiveMentions = resolved.effective;
      recipientIds = resolved.recipientIds;
    }

    message = this.messageRepository.assign(message, {
      content,
      ...(effectiveMentions ? { mentions: effectiveMentions } : {}),
    });

    await this.em.nativeDelete(MessageSearchTokenEntity, {
      message: message.id,
    });
    this.indexSearchTokens(this.em, message, dto.content);

    this.em.persist(message);
    await this.em.flush();

    let addedRecipientIds: number[] = [];
    if (message.room && recipientIds) {
      addedRecipientIds = await this.mentionsService.replace(
        this.em,
        message.id,
        recipientIds,
      );
    }

    const [isReadMap, updatedAttachments, reactions, pins] = await Promise.all([
      this.chatMessageProjectionService.buildIsReadMap([message], user.id),
      this.chatMessageProjectionService.loadAttachments([message]),
      this.chatMessageProjectionService.loadReactions([message]),
      this.chatMessageProjectionService.loadPins([message]),
    ]);
    const id = uuidStringify(message.id);
    const messageDto = this.chatMessageProjectionService.entityToDto(
      message,
      isReadMap.get(id) ?? false,
      updatedAttachments.get(id) ?? currentAttachments,
      reactions.get(id) ?? [],
      pins.get(id) ?? null,
    );
    emitChatDomainEvent(
      this.eventEmitter,
      ChatDomainEvents.MESSAGE_UPDATED,
      messageDto,
    );

    const notificationRecipientIds = new Set<number>();
    if (message.room) {
      for (const mentionUser of existingMentionUsers) {
        if (mentionUser.id !== messageDto.senderId && !mentionUser.deletedAt) {
          notificationRecipientIds.add(mentionUser.id);
        }
      }
      const replyRecipient = message.replyTo?.sender;
      if (
        replyRecipient?.id &&
        replyRecipient.id !== messageDto.senderId &&
        !replyRecipient.deletedAt
      ) {
        notificationRecipientIds.add(replyRecipient.id);
      }
    } else if (
      message.recipient?.id &&
      message.recipient.id !== messageDto.senderId &&
      !message.recipient.deletedAt
    ) {
      notificationRecipientIds.add(message.recipient.id);
    }

    if (notificationRecipientIds.size > 0) {
      const messagePreview =
        message.room && resolved
          ? this.chatMessageProjectionService.mentionMessagePreview(
              dto.content,
              messageDto.attachments,
              resolved.usersById,
              resolved.rolesById,
            )
          : this.chatMessageProjectionService.messagePreview(
              dto.content,
              messageDto.attachments,
            );
      emitChatDomainEvent(
        this.eventEmitter,
        ChatDomainEvents.MESSAGE_NOTIFICATION_UPDATED,
        {
          recipientIds: [...notificationRecipientIds],
          senderId: messageDto.senderId,
          senderUsername: messageDto.senderUsername,
          roomId: message.room?.id ?? null,
          roomName: message.room?.name ?? null,
          messageId: messageDto.id,
          messagePreview,
        },
      );
    }

    if (message.room && addedRecipientIds.length > 0 && resolved) {
      const addedIds = new Set(addedRecipientIds);
      const recipients = resolved.recipients.filter(
        (recipient) =>
          addedIds.has(recipient.userId) &&
          !notificationRecipientIds.has(recipient.userId),
      );

      if (recipients.length > 0) {
        emitChatDomainEvent(
          this.eventEmitter,
          ChatDomainEvents.MENTION_CREATED,
          {
            recipients,
            senderId: messageDto.senderId,
            senderUsername: messageDto.senderUsername,
            roomId: message.room.id,
            roomName: message.room.name,
            messageId: messageDto.id,
            messagePreview:
              this.chatMessageProjectionService.mentionMessagePreview(
                dto.content,
                messageDto.attachments,
                resolved.usersById,
                resolved.rolesById,
              ),
          },
        );
      }
    }

    return messageDto;
  }

  async delete(user: GetUserSafeDto, messageId: string): Promise<void> {
    const rawId = parse(messageId);
    const message = await this.messageRepository.findOne(
      { id: rawId },
      { populate: ['sender', 'recipient', 'replyTo.sender'] },
    );

    if (!message) {
      throw AppException.notFound(
        ApiErrorCode.MESSAGE_NOT_FOUND,
        'Message not found',
      );
    }

    const allowed = canDeleteChatMessage(
      {
        senderId: message.sender.id,
        recipientId: message.recipient?.id ?? null,
        roomId: message.room?.id ?? null,
      },
      user,
    );
    if (!allowed) {
      throw AppException.forbidden(
        ApiErrorCode.MESSAGE_NOT_OWNER,
        'You can only delete your own messages',
      );
    }

    const recipientUserIds = new Set<number>();
    if (message.recipient?.id) {
      recipientUserIds.add(message.recipient.id);
    }
    if (
      message.replyTo?.sender?.id &&
      message.replyTo.sender.id !== message.sender.id
    ) {
      recipientUserIds.add(message.replyTo.sender.id);
    }

    const mentions = await this.messageMentionRepository.find(
      { message: message.id },
      { populate: ['user'] },
    );
    for (const mention of mentions) {
      if (mention.user?.id && mention.user.id !== message.sender.id) {
        recipientUserIds.add(mention.user.id);
      }
    }

    const senderId = message.sender.id;

    const reactions = await this.messageReactionRepository.find(
      { message: message.id },
      { populate: ['user'] },
    );
    const reactionSenderIds = Array.from(
      new Set(
        reactions
          .map((r) => r.user?.id)
          .filter(
            (id): id is number => typeof id === 'number' && id !== senderId,
          ),
      ),
    );

    const removedPin = await this.pinnedMessageRepository.findOne({
      message: message.id,
    });
    if (removedPin) {
      await this.em.nativeDelete(PinnedMessageEntity, {
        message: message.id,
      });
    }
    this.em.remove(message);
    await this.em.flush();

    if (!message.room && message.recipient) {
      await this.chatPinnedChatsService.dropPinsForEmptyDirectChat(
        senderId,
        message.recipient.id,
      );
      await this.chatUnreadMarksService.dropMarksForEmptyDirectChat(
        senderId,
        message.recipient.id,
      );
    }

    if (removedPin) {
      emitChatDomainEvent(
        this.eventEmitter,
        ChatDomainEvents.MESSAGE_UNPINNED,
        {
          messageId,
          roomId: message.room?.id ?? null,
          recipientId: message.recipient?.id ?? null,
          senderId,
        },
      );
    }

    emitChatDomainEvent(this.eventEmitter, ChatDomainEvents.MESSAGE_DELETED, {
      id: messageId,
      recipientUserIds: Array.from(recipientUserIds),
      senderId,
      reactionSenderIds,
    });
  }

  private get em(): EntityManager {
    return this.messageRepository.getEntityManager();
  }

  private indexSearchTokens(
    em: EntityManager,
    message: MessageEntity,
    content: string,
  ): void {
    const trigrams = extractTrigrams(content);
    trigrams.forEach((t) => {
      const tokenHash = this.searchTokenService.hash(t);
      const tokenEntity = em.create(MessageSearchTokenEntity, {
        tokenHash,
        message,
      });
      message.searchTokens.add(tokenEntity);
    });
  }
}

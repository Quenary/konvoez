import { Injectable } from '@nestjs/common';
import { AppException } from '@shared/errors/app.exception';
import {
  EntityManager,
  EntityRepository,
  FilterQuery,
  raw,
  UniqueConstraintViolationException,
} from '@mikro-orm/core';
import type { SqlEntityManager, SqlEntityRepository } from '@mikro-orm/sql';
import { InjectRepository } from '@mikro-orm/nestjs';
import {
  MessageEntity,
  MessageMentionEntity,
  MessageReadEntity,
  MessageDraftEntity,
  MessageReactionEntity,
  MessageSearchTokenEntity,
  PinnedMessageEntity,
} from './text-rooms.entity';
import {
  EditMessageDto,
  MarkReadDto,
  MessageDto,
  MessageListRequestDto,
  MessageListResponseDto,
  PinMessageResponseDto,
  PinnedMessageListRequestDto,
  PinnedMessageListResponseDto,
  ReadAllDto,
  CreateMessageDto,
  UnpinAllDto,
  UpsertMessageDraftDto,
} from './text-rooms.dto';
import { extractTrigrams } from '@shared/utils/trigrams.util';
import { UsersService } from '../users/users.service';
import { RoomsFacade } from '../rooms/rooms.facade';
import { parse } from 'uuid';
import * as z from 'zod';
import { SecretBoxService } from '@shared/services/secret-box.service';
import { SearchTokenService } from '@shared/services/search-token.service';
import {
  CHAT_DRAFT_PURPOSE,
  CHAT_MESSAGE_PURPOSE,
} from '@shared/master-key/master-key.registry';
import { stringify as uuidStringify } from 'uuid';
import { UserEntity } from '../users/users.entity';
import { GetUserSafeDto } from '../users/users.dto';
import { RoomEntity } from '../rooms/rooms.entity';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  TextRoomsDomainEvents,
  emitTextRoomsDomainEvent,
} from './text-rooms.events';

import {
  ApiErrorCode,
  IMessageDraft,
  isEmptyMessageHtml,
  isExactlyOneChatTarget,
  canDeleteTextRoomMessage,
  canPinTextRoomMessage,
  EMessageKind,
  EPermission,
  ESettingKey,
  IAttachment,
  IMentionSet,
  ITextRoomMessage,
  ITextRoomMessageReply,
  ITextRoomReactionGroup,
  ITextRoomUnreadCounts,
} from '@konvoez/shared';
import {
  htmlToMentionText,
  htmlToPlainText,
} from '@shared/utils/html-text.util';
import { AttachmentsService } from '../attachments/attachments.service';
import { SettingsService } from '../settings/settings.service';
import { MentionsService } from './mentions.service';

type PinChatFilter =
  | { readonly userLow: number; readonly userHigh: number }
  | { readonly room: number };

@Injectable()
export class TextRoomsService {
  constructor(
    @InjectRepository(MessageEntity)
    private readonly messageRepository: EntityRepository<MessageEntity>,
    @InjectRepository(MessageReadEntity)
    private readonly messageReadRepository: EntityRepository<MessageReadEntity>,
    @InjectRepository(MessageReactionEntity)
    private readonly messageReactionRepository: EntityRepository<MessageReactionEntity>,
    @InjectRepository(MessageMentionEntity)
    private readonly messageMentionRepository: EntityRepository<MessageMentionEntity>,
    @InjectRepository(PinnedMessageEntity)
    private readonly pinnedMessageRepository: EntityRepository<PinnedMessageEntity>,
    @InjectRepository(MessageDraftEntity)
    private readonly draftRepository: EntityRepository<MessageDraftEntity>,
    private readonly usersService: UsersService,
    private readonly roomsFacade: RoomsFacade,
    private readonly secretBoxService: SecretBoxService,
    private readonly searchTokenService: SearchTokenService,
    private readonly eventEmitter: EventEmitter2,
    private readonly attachmentsService: AttachmentsService,
    private readonly settingsService: SettingsService,
    private readonly mentionsService: MentionsService,
  ) {}

  async getUnreadCounts(user: GetUserSafeDto): Promise<ITextRoomUnreadCounts> {
    const userId = user.id;

    const [roomRows, directRows, mentionRows] = await Promise.all([
      this.messageQueryBuilder
        .createQueryBuilder('m')
        .select(['m.room as roomId', raw('count(*) as count')])
        .where({
          id: { $nin: this.createUnreadMessageIdsSubquery(userId) },
          sender: { $ne: userId },
          room: { $ne: null },
          kind: EMessageKind.DEFAULT,
        })
        .groupBy('m.room')
        .execute<Array<{ roomId: number; count: number }>>('all'),
      this.messageQueryBuilder
        .createQueryBuilder('m')
        .select(['m.sender as senderId', raw('count(*) as count')])
        .where({
          id: { $nin: this.createUnreadMessageIdsSubquery(userId) },
          recipient: userId,
          sender: { $ne: userId },
          room: null,
          kind: EMessageKind.DEFAULT,
        })
        .groupBy('m.sender')
        .execute<Array<{ senderId: number; count: number }>>('all'),
      (
        this
          .messageMentionRepository as unknown as SqlEntityRepository<MessageMentionEntity>
      )
        .createQueryBuilder('mm')
        .join('mm.message', 'm')
        .select(['m.room as roomId', raw('count(*) as count')])
        .where({
          user: userId,
          'm.sender': { $ne: userId },
          'm.room': { $ne: null },
          'm.id': { $nin: this.createUnreadMessageIdsSubquery(userId) },
        })
        .groupBy('m.room')
        .execute<Array<{ roomId: number; count: number }>>('all'),
    ]);

    const accessibleRoomIds = await this.roomsFacade.getAccessibleRoomIds(user);
    const accessibleRoomRows = roomRows.filter((row) =>
      accessibleRoomIds.has(Number(row.roomId)),
    );
    const accessibleMentionRows = mentionRows.filter((row) =>
      accessibleRoomIds.has(Number(row.roomId)),
    );

    const rooms = Object.fromEntries(
      accessibleRoomRows.map((row) => [String(row.roomId), Number(row.count)]),
    );
    const roomMentions = Object.fromEntries(
      accessibleMentionRows.map((row) => [
        String(row.roomId),
        Number(row.count),
      ]),
    );
    const direct = Object.fromEntries(
      directRows.map((row) => [String(row.senderId), Number(row.count)]),
    );
    const directTotal = directRows.reduce(
      (sum, row) => sum + Number(row.count),
      0,
    );

    return { rooms, roomMentions, direct, directTotal };
  }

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

    const baseWhere = await this.buildChatWhere(user, {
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
          { id: { $in: this.messagesMatchingEveryToken(hashes) } },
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
        this.findFirstUnreadId(user, baseWhere),
      ]);

      const hasMoreBefore = beforeItems.length > beforeLimit;
      const hasMoreAfter = afterItems.length > afterLimit;
      const trimmedBefore = beforeItems.slice(0, beforeLimit);
      const trimmedAfter = afterItems.slice(0, afterLimit);

      const combined = [...trimmedBefore.reverse(), target, ...trimmedAfter];
      const items = await this.toListItems(combined, user.id);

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
      const items = await this.toListItems(trimmed, user.id);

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
      const items = await this.toListItems(trimmed, user.id);

      return {
        items,
        firstUnreadMessageId: null,
        hasMoreBefore: true,
        hasMoreAfter,
      };
    }

    // Anchor mode (no cursors, no search, !dto.latest).
    if (!search && !latest) {
      const anchor = await this.findFirstUnreadId(user, baseWhere);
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
        const items = await this.toListItems(combined, user.id);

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
    const items = await this.toListItems(trimmed, user.id);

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
  ): Promise<ITextRoomMessage> {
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
        if (!this.sameMessageTarget(existing, dto)) {
          throw AppException.conflict(
            ApiErrorCode.MESSAGE_CLIENT_ID_CONFLICT,
            'Client id conflict',
          );
        }
        await this.deleteAuthorDraft(user.id, dto);
        return this.existingMessageDto(user, existing);
      }
    }

    const requestedIds = dto.attachmentIds ?? [];
    if (this.isEmptyContent(dto.content) && requestedIds.length === 0) {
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

    const content = this.encryptContent(dto.content);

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
          if (!this.sameMessageTarget(winner, dto)) {
            throw AppException.conflict(
              ApiErrorCode.MESSAGE_CLIENT_ID_CONFLICT,
              'Client id conflict',
            );
          }
          await this.deleteAuthorDraft(user.id, dto);
          return this.existingMessageDto(user, winner);
        }
      }
      throw error;
    }
    if (replyTarget) {
      message.replyTo = replyTarget;
    }
    const attachments = await this.loadAttachments([message]);
    const isSelfMessage = message.recipient?.id === message.sender.id;
    const messageDto = this.entityToDto(
      message,
      isSelfMessage,
      attachments.get(uuidStringify(message.id)) ?? [],
    );
    emitTextRoomsDomainEvent(
      this.eventEmitter,
      TextRoomsDomainEvents.MESSAGE_CREATED,
      messageDto,
    );

    if (
      messageDto.recipientId &&
      messageDto.senderId !== messageDto.recipientId
    ) {
      emitTextRoomsDomainEvent(
        this.eventEmitter,
        TextRoomsDomainEvents.DIRECT_MESSAGE_CREATED,
        {
          recipientId: messageDto.recipientId,
          senderId: messageDto.senderId,
          senderUsername: messageDto.senderUsername,
          messagePreview: this.messagePreview(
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

      emitTextRoomsDomainEvent(
        this.eventEmitter,
        TextRoomsDomainEvents.MENTION_CREATED,
        {
          recipients,
          senderId: messageDto.senderId,
          senderUsername: messageDto.senderUsername,
          roomId: room.id,
          roomName: room.name,
          messageId: messageDto.id,
          messagePreview: this.mentionMessagePreview(
            dto.content,
            messageDto.attachments,
            resolvedMentions.usersById,
            resolvedMentions.rolesById,
          ),
        },
      );
    }

    if (room && replyTarget && replyTarget.sender.id !== messageDto.senderId) {
      const replyRecipient = replyTarget.sender;
      if (!replyRecipient.deletedAt) {
        const replyRecipientDto =
          await this.usersService.toSafeDtoWithPermissions(replyRecipient);
        if (this.roomsFacade.canAccessRoom(replyRecipientDto, room)) {
          emitTextRoomsDomainEvent(
            this.eventEmitter,
            TextRoomsDomainEvents.REPLY_CREATED,
            {
              recipientId: replyRecipient.id,
              senderId: messageDto.senderId,
              senderUsername: messageDto.senderUsername,
              roomId: room.id,
              roomName: room.name,
              messageId: messageDto.id,
              messagePreview: this.messagePreview(
                messageDto.content,
                messageDto.attachments,
              ),
            },
          );
        }
      }
    }

    await this.deleteAuthorDraft(user.id, dto);
    return messageDto;
  }

  async updateMessage(
    user: GetUserSafeDto,
    messageId: string,
    dto: EditMessageDto,
  ): Promise<ITextRoomMessage> {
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

    this.assertDefaultMessageKind(message);

    if (message.sender.id !== user.id) {
      throw AppException.forbidden(
        ApiErrorCode.MESSAGE_NOT_OWNER,
        'You can only edit your own messages',
      );
    }

    const existingAttachments = await this.loadAttachments([message]);
    const currentAttachments =
      existingAttachments.get(uuidStringify(message.id)) ?? [];
    if (this.isEmptyContent(dto.content) && currentAttachments.length === 0) {
      throw AppException.badRequest(
        ApiErrorCode.MESSAGE_EMPTY,
        'Message cannot be empty',
      );
    }

    const content = this.encryptContent(dto.content);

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
      this.buildIsReadMap([message], user.id),
      this.loadAttachments([message]),
      this.loadReactions([message]),
      this.loadPins([message]),
    ]);
    const id = uuidStringify(message.id);
    const messageDto = this.entityToDto(
      message,
      isReadMap.get(id) ?? false,
      updatedAttachments.get(id) ?? currentAttachments,
      reactions.get(id) ?? [],
      pins.get(id) ?? null,
    );
    emitTextRoomsDomainEvent(
      this.eventEmitter,
      TextRoomsDomainEvents.MESSAGE_UPDATED,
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
          ? this.mentionMessagePreview(
              dto.content,
              messageDto.attachments,
              resolved.usersById,
              resolved.rolesById,
            )
          : this.messagePreview(dto.content, messageDto.attachments);
      emitTextRoomsDomainEvent(
        this.eventEmitter,
        TextRoomsDomainEvents.MESSAGE_NOTIFICATION_UPDATED,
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
        emitTextRoomsDomainEvent(
          this.eventEmitter,
          TextRoomsDomainEvents.MENTION_CREATED,
          {
            recipients,
            senderId: messageDto.senderId,
            senderUsername: messageDto.senderUsername,
            roomId: message.room.id,
            roomName: message.room.name,
            messageId: messageDto.id,
            messagePreview: this.mentionMessagePreview(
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

    const allowed = canDeleteTextRoomMessage(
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

    if (removedPin) {
      emitTextRoomsDomainEvent(
        this.eventEmitter,
        TextRoomsDomainEvents.MESSAGE_UNPINNED,
        {
          messageId,
          roomId: message.room?.id ?? null,
          recipientId: message.recipient?.id ?? null,
          senderId,
        },
      );
    }

    emitTextRoomsDomainEvent(
      this.eventEmitter,
      TextRoomsDomainEvents.MESSAGE_DELETED,
      {
        id: messageId,
        recipientUserIds: Array.from(recipientUserIds),
        senderId,
        reactionSenderIds,
      },
    );
  }

  async markRead(user: GetUserSafeDto, dto: MarkReadDto): Promise<void> {
    const rawIds = dto.messageIds.map((id) => parse(id));

    const messages = await this.messageRepository.find(
      { id: { $in: rawIds } },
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

    const othersMessages = messages.filter(
      (msg) =>
        (msg.kind ?? EMessageKind.DEFAULT) === EMessageKind.DEFAULT &&
        msg.sender.id !== user.id &&
        (msg.room
          ? this.roomsFacade.canAccessRoom(user, msg.room)
          : msg.recipient?.id === user.id),
    );
    if (othersMessages.length === 0) return;

    const existingReads = await this.messageReadRepository.find({
      message: { $in: othersMessages.map((msg) => msg.id) },
      reader: user.id,
    });
    const alreadyRead = new Set(
      existingReads.map((read) => uuidStringify(read.message.id)),
    );

    const newMessages = othersMessages.filter(
      (msg) => !alreadyRead.has(uuidStringify(msg.id)),
    );
    if (newMessages.length === 0) return;

    for (const msg of newMessages) {
      this.em.persist(
        this.messageReadRepository.create({
          message: msg,
          reader: this.em.getReference(UserEntity, user.id),
        }),
      );
    }

    let insertedMessages = newMessages;
    try {
      await this.em.flush();
    } catch (error) {
      if (error instanceof UniqueConstraintViolationException) {
        this.em.clear();
        const postReads = await this.messageReadRepository.find({
          message: { $in: newMessages.map((msg) => msg.id) },
          reader: user.id,
        });
        const postReadSet = new Set(
          postReads.map((r) => uuidStringify(r.message.id)),
        );
        const stillUnread = newMessages.filter(
          (m) => !postReadSet.has(uuidStringify(m.id)),
        );
        if (stillUnread.length > 0) {
          for (const msg of stillUnread) {
            this.em.persist(
              this.messageReadRepository.create({
                message: msg,
                reader: this.em.getReference(UserEntity, user.id),
              }),
            );
          }
          await this.em.flush();
          insertedMessages = stillUnread;
        } else {
          insertedMessages = [];
        }
      } else {
        throw error;
      }
    }

    if (insertedMessages.length === 0) return;

    const byChat = new Map<
      string,
      {
        roomId: number | null;
        recipientId: number | null;
        messageIds: string[];
      }
    >();

    for (const msg of insertedMessages) {
      const msgUuid = uuidStringify(msg.id);
      if (msg.room) {
        const key = `room:${msg.room.id}`;
        let group = byChat.get(key);
        if (!group) {
          group = { roomId: msg.room.id, recipientId: null, messageIds: [] };
          byChat.set(key, group);
        }
        group.messageIds.push(msgUuid);
      } else {
        const peerId =
          msg.sender.id === user.id
            ? (msg.recipient?.id ?? null)
            : msg.sender.id;
        if (peerId) {
          const key = `direct:${peerId}`;
          let group = byChat.get(key);
          if (!group) {
            group = { roomId: null, recipientId: peerId, messageIds: [] };
            byChat.set(key, group);
          }
          group.messageIds.push(msgUuid);
        }
      }
    }

    for (const group of byChat.values()) {
      emitTextRoomsDomainEvent(
        this.eventEmitter,
        TextRoomsDomainEvents.MESSAGES_READ,
        {
          readerId: user.id,
          roomId: group.roomId,
          recipientId: group.recipientId,
          messageIds: group.messageIds,
          maxMessageId: null,
        },
      );
    }

    const counts = await this.getUnreadCounts(user);
    emitTextRoomsDomainEvent(
      this.eventEmitter,
      TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED,
      {
        userId: user.id,
        counts,
      },
    );
  }

  async readAll(
    user: GetUserSafeDto,
    dto: ReadAllDto,
  ): Promise<ITextRoomUnreadCounts> {
    if (dto.roomId) {
      await this.roomsFacade.assertCanAccessRoom(user, dto.roomId);
    } else if (dto.recipientId === user.id) {
      return await this.getUnreadCounts(user);
    }

    const baseWhere = await this.buildChatWhere(user, dto);
    const newestMsg = await this.messageRepository.findOne(
      {
        ...baseWhere,
        kind: EMessageKind.DEFAULT,
      } as FilterQuery<MessageEntity>,
      {
        orderBy: { createdAt: 'DESC' },
        fields: ['id'],
      },
    );

    const maxId = newestMsg?.id;
    if (!maxId) {
      return await this.getUnreadCounts(user);
    }

    let affectedRows = 0;
    if (dto.roomId) {
      const result = await this.em.getConnection().execute<{
        affectedRows?: number;
      }>(this.messageReadsInsertSql('m.room_id = ? and m.sender_id != ? and m.kind = ? and m.id <= ?'), [user.id, dto.roomId, user.id, EMessageKind.DEFAULT, Buffer.from(maxId)], 'run');
      affectedRows = result.affectedRows ?? 0;
    } else if (dto.recipientId) {
      const result = await this.em.getConnection().execute<{
        affectedRows?: number;
      }>(this.messageReadsInsertSql('m.sender_id = ? and m.recipient_id = ? and m.kind = ? and m.id <= ?'), [user.id, dto.recipientId, user.id, EMessageKind.DEFAULT, Buffer.from(maxId)], 'run');
      affectedRows = result.affectedRows ?? 0;
    }

    if (affectedRows > 0) {
      emitTextRoomsDomainEvent(
        this.eventEmitter,
        TextRoomsDomainEvents.MESSAGES_READ,
        {
          readerId: user.id,
          roomId: dto.roomId ?? null,
          recipientId: dto.recipientId ?? null,
          messageIds: [],
          maxMessageId: uuidStringify(maxId),
        },
      );
    }

    const counts = await this.getUnreadCounts(user);
    emitTextRoomsDomainEvent(
      this.eventEmitter,
      TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED,
      {
        userId: user.id,
        counts,
      },
    );
    return counts;
  }

  async getReaders(
    user: GetUserSafeDto,
    messageId: string,
  ): Promise<GetUserSafeDto[]> {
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

    this.assertDefaultMessageKind(message);

    // Access check: user must be sender, recipient, or have access to the room
    const isParticipant = message.room
      ? this.roomsFacade.canAccessRoom(user, message.room)
      : message.sender.id === user.id || message.recipient?.id === user.id;

    if (!isParticipant) {
      throw AppException.forbidden(
        ApiErrorCode.MESSAGE_ACCESS_DENIED,
        'Access denied',
      );
    }

    const reads = await this.messageReadRepository.find(
      { message: parse(messageId) },
      { populate: ['reader'] },
    );

    return reads.map((r) => this.usersService.toSafeDto(r.reader));
  }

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

    this.assertDefaultMessageKind(message);

    const isParticipant = message.room
      ? this.roomsFacade.canAccessRoom(user, message.room)
      : message.sender.id === user.id || message.recipient?.id === user.id;

    if (!isParticipant) {
      throw AppException.forbidden(
        ApiErrorCode.MESSAGE_ACCESS_DENIED,
        'Access denied',
      );
    }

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
    const reactionsMap = await this.loadReactions([message]);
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
          ? this.decryptContent(message.content)
          : '';
        const attachments = await this.loadAttachments([message]);
        const messagePreview = this.messagePreview(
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

  async pinMessage(
    user: GetUserSafeDto,
    messageId: string,
  ): Promise<PinMessageResponseDto> {
    const populate = [
      'sender',
      'recipient',
      'room',
      'room.allowedRoles',
      'room.allowedUsers',
      'replyTo',
      'replyTo.sender',
    ] as const;
    const rawId = parse(messageId);
    const message = await this.messageRepository.findOne(
      { id: rawId },
      { populate },
    );

    if (!message) {
      throw AppException.notFound(
        ApiErrorCode.MESSAGE_NOT_FOUND,
        'Message not found',
      );
    }

    this.assertMessageParticipant(user, message);
    this.assertDefaultMessageKind(message);

    const target = {
      roomId: message.room?.id ?? null,
      recipientId: message.recipient?.id ?? null,
    };
    if (!canPinTextRoomMessage(target, user)) {
      throw AppException.forbidden(
        ApiErrorCode.FORBIDDEN,
        'Permission denied to pin messages',
      );
    }

    const existingPin = await this.pinnedMessageRepository.findOne({
      message: message.id,
    });
    if (existingPin) {
      return {
        message: await this.existingMessageDto(user, message),
        serviceMessage: null,
      };
    }

    const participants = this.pinParticipantIds(message);
    const pinLimit = await this.settingsService.getValue(
      ESettingKey.MAX_PINNED_MESSAGES,
    );

    const serviceRecipient = message.room
      ? null
      : message.sender.id === user.id
        ? message.recipient
        : message.sender;

    let createdPin: PinnedMessageEntity;
    let serviceMessage: MessageEntity;
    try {
      const result = await this.em.transactional(async (tx) => {
        if (pinLimit > 0) {
          await this.lockPinChat(tx, participants);
          const chatFilter =
            participants.roomId != null
              ? { room: participants.roomId }
              : {
                  userLow: participants.userLowId,
                  userHigh: participants.userHighId,
                };
          const pinnedCount = await tx
            .getRepository(PinnedMessageEntity)
            .count(chatFilter);
          if (pinnedCount >= pinLimit) {
            throw AppException.badRequest(
              ApiErrorCode.PINNED_MESSAGES_LIMIT_REACHED,
              'Pinned messages limit reached',
            );
          }
        }
        const pin = tx.getRepository(PinnedMessageEntity).create(
          {
            message: tx.getReference(MessageEntity, message.id),
            pinnedBy: tx.getReference(UserEntity, user.id),
            pinnedAt: new Date(),
            room:
              participants.roomId != null
                ? tx.getReference(RoomEntity, participants.roomId)
                : null,
            userLow:
              participants.userLowId != null
                ? tx.getReference(UserEntity, participants.userLowId)
                : null,
            userHigh:
              participants.userHighId != null
                ? tx.getReference(UserEntity, participants.userHighId)
                : null,
          },
          { persist: true },
        );
        const service = tx.getRepository(MessageEntity).create(
          {
            kind: EMessageKind.MESSAGE_PINNED,
            sender: tx.getReference(UserEntity, user.id),
            recipient: serviceRecipient
              ? tx.getReference(UserEntity, serviceRecipient.id)
              : null,
            room: message.room
              ? tx.getReference(RoomEntity, message.room.id)
              : null,
            replyToId: message.id,
            clientId: null,
            content: this.encryptContent(''),
            mentions: {
              userIds: [],
              roleIds: [],
              everyone: false,
            },
          },
          { persist: true },
        );
        await tx.flush();
        await tx.populate(service, ['sender', 'recipient', 'room']);
        return { pin, service };
      });
      createdPin = result.pin;
      serviceMessage = result.service;
    } catch (error) {
      if (error instanceof UniqueConstraintViolationException) {
        this.em.clear();
        const reloaded = await this.messageRepository.findOneOrFail(
          { id: rawId },
          { populate },
        );
        return {
          message: await this.existingMessageDto(user, reloaded),
          serviceMessage: null,
        };
      }
      throw error;
    }

    serviceMessage.replyTo = message;

    const [isReadMap, attachments, reactions] = await Promise.all([
      this.buildIsReadMap([message], user.id),
      this.loadAttachments([message]),
      this.loadReactions([message]),
    ]);
    const id = uuidStringify(message.id);
    const pinnedDto = this.entityToDto(
      message,
      isReadMap.get(id) ?? false,
      attachments.get(id) ?? [],
      reactions.get(id) ?? [],
      { pinnedAt: createdPin.pinnedAt, pinnedById: user.id },
    );
    const serviceDto = this.entityToDto(serviceMessage, true);

    const payload = {
      message: pinnedDto,
      serviceMessage: serviceDto,
    };
    emitTextRoomsDomainEvent(
      this.eventEmitter,
      TextRoomsDomainEvents.MESSAGE_PINNED,
      payload,
    );

    return payload;
  }

  async unpinMessage(user: GetUserSafeDto, messageId: string): Promise<void> {
    const rawId = parse(messageId);
    const message = await this.messageRepository.findOne(
      { id: rawId },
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

    this.assertMessageParticipant(user, message);

    const target = {
      roomId: message.room?.id ?? null,
      recipientId: message.recipient?.id ?? null,
    };
    if (!canPinTextRoomMessage(target, user)) {
      throw AppException.forbidden(
        ApiErrorCode.FORBIDDEN,
        'Permission denied to unpin messages',
      );
    }

    const deleted = await this.em.nativeDelete(PinnedMessageEntity, {
      message: message.id,
    });
    if (deleted > 0) {
      emitTextRoomsDomainEvent(
        this.eventEmitter,
        TextRoomsDomainEvents.MESSAGE_UNPINNED,
        {
          messageId: uuidStringify(message.id),
          roomId: message.room?.id ?? null,
          recipientId: message.recipient?.id ?? null,
          senderId: message.sender.id,
        },
      );
    }
  }

  async unpinAll(user: GetUserSafeDto, dto: UnpinAllDto): Promise<void> {
    await this.buildChatWhere(user, dto);
    const target = {
      roomId: dto.roomId ?? null,
      recipientId: dto.recipientId ?? null,
    };
    if (!canPinTextRoomMessage(target, user)) {
      throw AppException.forbidden(
        ApiErrorCode.FORBIDDEN,
        'Permission denied to unpin messages',
      );
    }

    const deleted = await this.em.nativeDelete(
      PinnedMessageEntity,
      this.pinChatFilter(user.id, dto.roomId, dto.recipientId),
    );
    if (deleted === 0) {
      return;
    }

    emitTextRoomsDomainEvent(
      this.eventEmitter,
      TextRoomsDomainEvents.MESSAGES_UNPINNED_ALL,
      {
        roomId: dto.roomId ?? null,
        recipientId: dto.recipientId ?? null,
        actorId: user.id,
      },
    );
  }

  async listDrafts(user: GetUserSafeDto): Promise<IMessageDraft[]> {
    const rows = await this.draftRepository.find(
      { user: user.id },
      { populate: ['room', 'recipient'] },
    );
    const drafts: IMessageDraft[] = [];
    for (const row of rows) {
      if (row.room) {
        if (!this.roomsFacade.canAccessRoom(user, row.room)) {
          continue;
        }
        drafts.push({
          roomId: row.room.id,
          recipientId: null,
          content: this.decryptDraft(row.content),
          updatedAt: row.updatedAt,
        });
        continue;
      }
      if (row.recipient) {
        drafts.push({
          roomId: null,
          recipientId: row.recipient.id,
          content: this.decryptDraft(row.content),
          updatedAt: row.updatedAt,
        });
      }
    }
    return drafts;
  }

  async upsertDraft(
    user: GetUserSafeDto,
    dto: UpsertMessageDraftDto,
  ): Promise<IMessageDraft> {
    const roomId = dto.roomId ?? null;
    const recipientId = dto.recipientId ?? null;
    if (roomId != null) {
      await this.roomsFacade.assertCanAccessRoom(user, roomId);
    } else if (recipientId != null) {
      await this.usersService.findOne(recipientId);
    }

    const empty = isEmptyMessageHtml(dto.content);
    const base = dto.baseUpdatedAt ?? null;
    let outcome: IMessageDraft;
    try {
      outcome = await this.em.transactional(async (tx) => {
        const repo = tx.getRepository(MessageDraftEntity);
        const existing = await repo.findOne(
          roomId != null
            ? { user: user.id, room: roomId }
            : { user: user.id, recipient: recipientId },
        );
        if (!this.sameDraftVersion(existing?.updatedAt ?? null, base)) {
          throw this.draftConflict(existing, roomId, recipientId);
        }
        if (empty) {
          if (existing) {
            tx.remove(existing);
            await tx.flush();
          }
          return this.clearedDraft(roomId, recipientId);
        }
        const now = new Date();
        const content = this.encryptDraft(dto.content);
        if (existing) {
          existing.content = content;
          existing.updatedAt = now;
          await tx.flush();
          return {
            roomId,
            recipientId,
            content: dto.content,
            updatedAt: now,
          };
        }
        repo.create(
          {
            user: tx.getReference(UserEntity, user.id),
            room: roomId != null ? tx.getReference(RoomEntity, roomId) : null,
            recipient:
              recipientId != null
                ? tx.getReference(UserEntity, recipientId)
                : null,
            content,
            updatedAt: now,
          },
          { persist: true },
        );
        await tx.flush();
        return {
          roomId,
          recipientId,
          content: dto.content,
          updatedAt: now,
        };
      });
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      if (error instanceof UniqueConstraintViolationException) {
        const current = await this.draftRepository.findOne(
          roomId != null
            ? { user: user.id, room: roomId }
            : { user: user.id, recipient: recipientId },
        );
        throw this.draftConflict(current, roomId, recipientId);
      }
      throw error;
    }

    const changed = !empty || (base != null && outcome.content == null);
    if (changed) {
      emitTextRoomsDomainEvent(
        this.eventEmitter,
        TextRoomsDomainEvents.DRAFT_UPDATED,
        { userId: user.id, draft: outcome },
      );
    }
    return outcome;
  }

  private async deleteAuthorDraft(
    userId: number,
    dto: { roomId?: number | null; recipientId?: number | null },
  ): Promise<void> {
    const roomId = dto.roomId ?? null;
    const recipientId = dto.recipientId ?? null;
    if (roomId == null && recipientId == null) {
      return;
    }
    const existing = await this.draftRepository.findOne(
      roomId != null
        ? { user: userId, room: roomId }
        : { user: userId, recipient: recipientId },
    );
    if (existing) {
      this.em.remove(existing);
      await this.em.flush();
    }
    emitTextRoomsDomainEvent(
      this.eventEmitter,
      TextRoomsDomainEvents.DRAFT_UPDATED,
      { userId, draft: this.clearedDraft(roomId, recipientId) },
    );
  }

  private clearedDraft(
    roomId: number | null,
    recipientId: number | null,
  ): IMessageDraft {
    return {
      roomId,
      recipientId,
      content: null,
      updatedAt: null,
    };
  }

  private sameDraftVersion(stored: Date | null, base: Date | null): boolean {
    if (stored == null || base == null) {
      return stored == null && base == null;
    }
    return stored.getTime() === base.getTime();
  }

  private draftConflict(
    existing: MessageDraftEntity | null,
    roomId: number | null,
    recipientId: number | null,
  ): AppException {
    const draft = existing
      ? {
          roomId,
          recipientId,
          content: this.decryptDraft(existing.content),
          updatedAt: existing.updatedAt,
        }
      : null;
    return AppException.conflict(ApiErrorCode.DRAFT_CONFLICT, {
      message: 'Draft was updated on another device',
      draft,
    });
  }

  private encryptDraft(plain: string): string {
    return this.secretBoxService.encrypt(plain, CHAT_DRAFT_PURPOSE);
  }

  private decryptDraft(content: string): string {
    return this.secretBoxService.decrypt(content, CHAT_DRAFT_PURPOSE);
  }

  private get em(): EntityManager {
    return this.messageRepository.getEntityManager();
  }

  private entityToDto(
    data: MessageEntity,
    isRead: boolean,
    attachments: readonly IAttachment[] = [],
    reactions: readonly ITextRoomReactionGroup[] = [],
    pin: { pinnedAt: Date; pinnedById: number | null } | null = null,
  ): ITextRoomMessage {
    const content = this.decryptContent(data.content);
    let replyTo: ITextRoomMessageReply | null = null;
    if (data.replyTo) {
      const replyContent = this.decryptContent(data.replyTo.content);
      replyTo = {
        id: uuidStringify(data.replyTo.id),
        senderId: data.replyTo.sender.id,
        senderUsername: data.replyTo.sender.username,
        content: replyContent,
        isDeleted: false,
      };
    } else if (data.replyToId) {
      replyTo = {
        id: uuidStringify(data.replyToId),
        senderId: null,
        senderUsername: null,
        content: null,
        isDeleted: true,
      };
    }

    return {
      id: uuidStringify(data.id),
      kind: z.enum(EMessageKind).parse(data.kind ?? EMessageKind.DEFAULT),
      senderId: data.sender.id,
      senderUsername: data.sender.username,
      recipientId: data.recipient?.id ?? null,
      roomId: data.room?.id ?? null,
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
      content,
      replyTo,
      isRead,
      attachments: [...attachments],
      clientId: data.clientId ? uuidStringify(data.clientId) : null,
      reactions: [...reactions],
      mentions: data.mentions ?? {
        userIds: [],
        roleIds: [],
        everyone: false,
      },
      pinnedAt: pin?.pinnedAt ?? null,
      pinnedById: pin?.pinnedById ?? null,
    };
  }

  private async loadAttachments(
    messages: readonly MessageEntity[],
  ): Promise<Map<string, IAttachment[]>> {
    return this.attachmentsService.findAttachedByMessageIds(
      messages.map((message) => message.id),
    );
  }

  private async loadReactions(
    messages: readonly MessageEntity[],
  ): Promise<Map<string, ITextRoomReactionGroup[]>> {
    if (messages.length === 0) {
      return new Map();
    }
    const messageIds = messages.map((message) => message.id);
    const rows = await this.messageReactionRepository.find({
      message: { $in: messageIds },
    });

    const map = new Map<string, Map<string, number[]>>();
    for (const row of rows) {
      const msgId = uuidStringify(row.message.id);
      let emojiMap = map.get(msgId);
      if (!emojiMap) {
        emojiMap = new Map();
        map.set(msgId, emojiMap);
      }
      let userIds = emojiMap.get(row.emoji);
      if (!userIds) {
        userIds = [];
        emojiMap.set(row.emoji, userIds);
      }
      userIds.push(row.user.id);
    }

    const result = new Map<string, ITextRoomReactionGroup[]>();
    for (const [msgId, emojiMap] of map.entries()) {
      const groups: ITextRoomReactionGroup[] = [];
      for (const [emoji, userIds] of emojiMap.entries()) {
        groups.push({
          emoji,
          count: userIds.length,
          userIds,
        });
      }
      result.set(msgId, groups);
    }
    return result;
  }

  private async loadPins(
    messages: readonly MessageEntity[],
  ): Promise<Map<string, { pinnedAt: Date; pinnedById: number | null }>> {
    if (messages.length === 0) {
      return new Map();
    }
    const rows = await this.pinnedMessageRepository.find({
      message: { $in: messages.map((message) => message.id) },
    });
    const result = new Map<
      string,
      { pinnedAt: Date; pinnedById: number | null }
    >();
    for (const row of rows) {
      result.set(uuidStringify(row.message.id), {
        pinnedAt: row.pinnedAt,
        pinnedById: row.pinnedBy?.id ?? null,
      });
    }
    return result;
  }

  private isEmptyContent(content: string): boolean {
    return htmlToPlainText(content).length === 0;
  }

  private messagePreview(
    content: string,
    attachments: readonly IAttachment[],
  ): string {
    const plain = htmlToPlainText(content);
    if (plain.length > 0) {
      return plain;
    }
    return `📎 ${attachments.map((item) => item.name).join(', ')}`;
  }

  private mentionMessagePreview(
    content: string,
    attachments: readonly IAttachment[],
    usersById: Record<number, { username: string }>,
    rolesById: Record<number, { name: string }>,
  ): string {
    const mentionText = htmlToMentionText(content);
    const rendered = this.mentionsService
      .renderPlainPreview(mentionText, usersById, rolesById)
      .trim();
    if (rendered.length > 0) {
      return rendered;
    }
    return `📎 ${attachments.map((item) => item.name).join(', ')}`;
  }

  private sameMessageTarget(
    message: MessageEntity,
    dto: CreateMessageDto,
  ): boolean {
    return (
      (message.room?.id ?? null) === (dto.roomId ?? null) &&
      (message.recipient?.id ?? null) === (dto.recipientId ?? null)
    );
  }

  private async existingMessageDto(
    user: GetUserSafeDto,
    message: MessageEntity,
  ): Promise<ITextRoomMessage> {
    const [attachments, reactions, isReadMap, pins] = await Promise.all([
      this.loadAttachments([message]),
      this.loadReactions([message]),
      this.buildIsReadMap([message], user.id),
      this.loadPins([message]),
    ]);
    const id = uuidStringify(message.id);
    return this.entityToDto(
      message,
      isReadMap.get(id) ?? false,
      attachments.get(id) ?? [],
      reactions.get(id) ?? [],
      pins.get(id) ?? null,
    );
  }

  /**
   * Batch-load read status for a list of messages for a given user.
   * For own messages: isRead = true if at least one other user has a read record.
   * For others' messages: isRead = true if the current user has a read record.
   */
  private async buildIsReadMap(
    messages: MessageEntity[],
    currentUserId: number,
  ): Promise<Map<string, boolean>> {
    const map = new Map<string, boolean>();
    if (messages.length === 0) return map;

    const rawIds = messages.map((m) => m.id);

    const reads = await this.messageReadRepository.find(
      { message: { $in: rawIds } },
      { fields: ['message', 'reader'] },
    );

    // Group readers by message id (hex string key)
    const readersByMsg = new Map<string, Set<number>>();
    for (const r of reads) {
      const key = uuidStringify(r.message.id);
      const readers = readersByMsg.get(key) ?? new Set<number>();
      readers.add(r.reader.id);
      readersByMsg.set(key, readers);
    }

    for (const msg of messages) {
      const key = uuidStringify(msg.id);
      const readers = readersByMsg.get(key) ?? new Set<number>();
      const isSelfMessage =
        msg.recipient != null && msg.sender.id === msg.recipient.id;
      if (isSelfMessage) {
        map.set(key, true);
      } else if (msg.sender.id === currentUserId) {
        // isRead = at least one OTHER user has read it
        const othersRead = [...readers].some((id) => id !== currentUserId);
        map.set(key, othersRead);
      } else {
        // isRead = current user has read it
        map.set(key, readers.has(currentUserId));
      }
    }

    return map;
  }

  private get messageQueryBuilder(): SqlEntityRepository<MessageEntity> {
    return this
      .messageRepository as unknown as SqlEntityRepository<MessageEntity>;
  }

  private createUnreadMessageIdsSubquery(userId: number) {
    // toRaw() is required: MessageEntity.id is Uint8Array, and FilterQuery
    // processWhere would otherwise convert the QueryBuilder via Uint8ArrayType.
    return (
      this
        .messageReadRepository as unknown as SqlEntityRepository<MessageReadEntity>
    )
      .createQueryBuilder('mr')
      .select('mr.message')
      .where({ reader: userId })
      .toRaw();
  }

  private async findFirstUnreadId(
    user: GetUserSafeDto,
    baseWhere: FilterQuery<MessageEntity>,
  ): Promise<Uint8Array | null> {
    const unread = await this.messageRepository.findOne(
      {
        ...baseWhere,
        kind: EMessageKind.DEFAULT,
        sender: { $ne: user.id },
        id: { $nin: this.createUnreadMessageIdsSubquery(user.id) },
      } as FilterQuery<MessageEntity>,
      {
        orderBy: { createdAt: 'ASC' },
        fields: ['id'],
      },
    );
    return unread?.id ?? null;
  }

  private async toListItems(
    messages: MessageEntity[],
    userId: number,
  ): Promise<MessageDto[]> {
    const [isReadMap, attachments, reactions, pins] = await Promise.all([
      this.buildIsReadMap(messages, userId),
      this.loadAttachments(messages),
      this.loadReactions(messages),
      this.loadPins(messages),
    ]);
    return messages.map((m) => {
      const id = uuidStringify(m.id);
      return this.entityToDto(
        m,
        isReadMap.get(id) ?? false,
        attachments.get(id) ?? [],
        reactions.get(id) ?? [],
        pins.get(id) ?? null,
      );
    });
  }

  private async buildChatWhere(
    user: GetUserSafeDto,
    target: { roomId?: number | null; recipientId?: number | null },
  ): Promise<
    FilterQuery<MessageEntity> & { $and?: FilterQuery<MessageEntity>[] }
  > {
    const { roomId, recipientId } = target;
    if (!isExactlyOneChatTarget(target)) {
      throw new Error('Either recipientId or chatRoomId must be provided');
    }
    const baseWhere: FilterQuery<MessageEntity> & {
      $and?: FilterQuery<MessageEntity>[];
    } = {};

    if (recipientId) {
      if (recipientId === user.id) {
        baseWhere.sender = user.id;
        baseWhere.recipient = user.id;
      } else {
        baseWhere.$or = [
          { sender: user.id, recipient: recipientId },
          { sender: recipientId, recipient: user.id },
        ];
      }
    } else if (roomId) {
      await this.roomsFacade.assertCanAccessRoom(user, roomId);
      baseWhere.room = roomId;
    } else {
      throw new Error('Either recipientId or chatRoomId must be provided');
    }

    return baseWhere;
  }

  /**
   * Ids of messages that contain every trigram hash.
   * A `searchTokens` condition per trigram is a separate to-many join, and
   * those joins multiply token rows before the hash predicate is applied.
   */
  private messagesMatchingEveryToken(hashes: readonly string[]) {
    const em = this.em as unknown as SqlEntityManager;
    return em
      .createQueryBuilder(MessageSearchTokenEntity, 't')
      .select('t.message')
      .where({ tokenHash: { $in: [...hashes] } })
      .groupBy('t.message')
      .having('count(distinct t.token_hash) = ?', [hashes.length])
      .toRaw();
  }

  private pinChatFilter(
    userId: number,
    roomId: number | null | undefined,
    recipientId: number | null | undefined,
  ): PinChatFilter {
    if (!isExactlyOneChatTarget({ roomId, recipientId })) {
      throw new Error('Either recipientId or chatRoomId must be provided');
    }
    if (recipientId) {
      return {
        userLow: Math.min(userId, recipientId),
        userHigh: Math.max(userId, recipientId),
      };
    }
    if (roomId) {
      return { room: roomId };
    }
    throw new Error('Either recipientId or chatRoomId must be provided');
  }

  private pinParticipantIds(message: MessageEntity): {
    roomId: number | null;
    userLowId: number | null;
    userHighId: number | null;
  } {
    if (message.room) {
      return { roomId: message.room.id, userLowId: null, userHighId: null };
    }
    const left = message.sender.id;
    const right = message.recipient?.id ?? left;
    return {
      roomId: null,
      userLowId: Math.min(left, right),
      userHighId: Math.max(left, right),
    };
  }

  private searchHashes(search: string | undefined): string[] {
    if (!search) {
      return [];
    }
    return [
      ...new Set(
        extractTrigrams(search).map((trigram) =>
          this.searchTokenService.hash(trigram),
        ),
      ),
    ];
  }

  private compareMessageIds(left: Uint8Array, right: Uint8Array): number {
    return Buffer.compare(Buffer.from(left), Buffer.from(right));
  }

  /** Pin ids in this chat that match the search. `null` means the search is not applied. */
  private async pinnedIdsMatchingSearch(
    chatFilter: FilterQuery<PinnedMessageEntity>,
    search: string | undefined,
  ): Promise<Uint8Array[] | null> {
    const hashes = this.searchHashes(search);
    if (hashes.length === 0) {
      return null;
    }
    const pins = await this.pinnedMessageRepository.find(chatFilter);
    const pinIds = pins.map((pin) => pin.message.id);
    if (pinIds.length === 0) {
      return [];
    }
    const matched = await this.messageRepository.find(
      {
        id: { $in: pinIds },
        $and: [{ id: { $in: this.messagesMatchingEveryToken(hashes) } }],
      } as FilterQuery<MessageEntity>,
      { fields: ['id'] },
    );
    return matched.map((message) => message.id);
  }

  private pagePinnedIdList(
    ids: readonly Uint8Array[],
    dto: PinnedMessageListRequestDto,
  ): {
    ids: Uint8Array[];
    hasMoreBefore: boolean;
    hasMoreAfter: boolean;
  } {
    const newestFirst = [...ids].sort((left, right) =>
      this.compareMessageIds(right, left),
    );
    const oldestFirst = [...newestFirst].reverse();
    if (dto.aroundId) {
      const around = parse(dto.aroundId);
      const index = oldestFirst.findIndex(
        (id) => this.compareMessageIds(id, around) === 0,
      );
      if (index < 0) {
        return { ids: [], hasMoreBefore: false, hasMoreAfter: false };
      }
      const beforeLimit = Math.floor((dto.limit - 1) / 2);
      const afterLimit = dto.limit - 1 - beforeLimit;
      const before = oldestFirst.slice(Math.max(0, index - beforeLimit), index);
      const after = oldestFirst.slice(index + 1, index + 1 + afterLimit);
      return {
        ids: [...before, oldestFirst[index], ...after],
        hasMoreBefore: index > before.length,
        hasMoreAfter: oldestFirst.length - index - 1 > after.length,
      };
    }
    if (dto.beforeId) {
      const cursor = parse(dto.beforeId);
      const older = newestFirst.filter(
        (id) => this.compareMessageIds(id, cursor) < 0,
      );
      return {
        ids: older.slice(0, dto.limit),
        hasMoreBefore: older.length > dto.limit,
        hasMoreAfter: true,
      };
    }
    if (dto.afterId) {
      const cursor = parse(dto.afterId);
      const newer = oldestFirst.filter(
        (id) => this.compareMessageIds(id, cursor) > 0,
      );
      return {
        ids: newer.slice(0, dto.limit),
        hasMoreBefore: true,
        hasMoreAfter: newer.length > dto.limit,
      };
    }
    return {
      ids: newestFirst.slice(0, dto.limit),
      hasMoreBefore: newestFirst.length > dto.limit,
      hasMoreAfter: false,
    };
  }

  private async loadMessagesInOrder(
    ids: readonly Uint8Array[],
  ): Promise<MessageEntity[]> {
    if (ids.length === 0) {
      return [];
    }
    const rows = await this.messageRepository.find(
      { id: { $in: [...ids] } },
      {
        populate: ['sender', 'recipient', 'room', 'replyTo', 'replyTo.sender'],
      },
    );
    const byId = new Map(rows.map((row) => [uuidStringify(row.id), row]));
    return ids.flatMap((id) => {
      const row = byId.get(uuidStringify(id));
      return row ? [row] : [];
    });
  }

  private async queryPinnedPage(
    chatFilter: PinChatFilter,
    dto: PinnedMessageListRequestDto,
  ): Promise<{
    ids: Uint8Array[];
    hasMoreBefore: boolean;
    hasMoreAfter: boolean;
  }> {
    if (dto.aroundId) {
      const around = parse(dto.aroundId);
      const target = await this.pinnedMessageRepository.findOne({
        ...chatFilter,
        message: around,
      });
      if (!target) {
        return { ids: [], hasMoreBefore: false, hasMoreAfter: false };
      }
      const beforeLimit = Math.floor((dto.limit - 1) / 2);
      const afterLimit = dto.limit - 1 - beforeLimit;
      const [beforeRows, afterRows] = await Promise.all([
        beforeLimit > 0
          ? this.pinnedMessageRepository.find(
              { ...chatFilter, message: { $lt: around } },
              { limit: beforeLimit + 1, orderBy: { message: { id: 'DESC' } } },
            )
          : Promise.resolve([]),
        afterLimit > 0
          ? this.pinnedMessageRepository.find(
              { ...chatFilter, message: { $gt: around } },
              { limit: afterLimit + 1, orderBy: { message: { id: 'ASC' } } },
            )
          : Promise.resolve([]),
      ]);
      const trimmedBefore = beforeRows.slice(0, beforeLimit);
      const trimmedAfter = afterRows.slice(0, afterLimit);
      return {
        ids: [
          ...trimmedBefore.reverse().map((row) => row.message.id),
          target.message.id,
          ...trimmedAfter.map((row) => row.message.id),
        ],
        hasMoreBefore: beforeRows.length > beforeLimit,
        hasMoreAfter: afterRows.length > afterLimit,
      };
    }

    if (dto.beforeId) {
      const rows = await this.pinnedMessageRepository.find(
        { ...chatFilter, message: { $lt: parse(dto.beforeId) } },
        { limit: dto.limit + 1, orderBy: { message: { id: 'DESC' } } },
      );
      return {
        ids: rows.slice(0, dto.limit).map((row) => row.message.id),
        hasMoreBefore: rows.length > dto.limit,
        hasMoreAfter: true,
      };
    }

    if (dto.afterId) {
      const rows = await this.pinnedMessageRepository.find(
        { ...chatFilter, message: { $gt: parse(dto.afterId) } },
        { limit: dto.limit + 1, orderBy: { message: { id: 'ASC' } } },
      );
      return {
        ids: rows.slice(0, dto.limit).map((row) => row.message.id),
        hasMoreBefore: true,
        hasMoreAfter: rows.length > dto.limit,
      };
    }

    const rows = await this.pinnedMessageRepository.find(chatFilter, {
      limit: dto.limit + 1,
      orderBy: { message: { id: dto.oldest ? 'ASC' : 'DESC' } },
    });
    return {
      ids: rows.slice(0, dto.limit).map((row) => row.message.id),
      hasMoreBefore: dto.oldest ? false : rows.length > dto.limit,
      hasMoreAfter: dto.oldest ? rows.length > dto.limit : false,
    };
  }

  async listPinned(
    user: GetUserSafeDto,
    dto: PinnedMessageListRequestDto,
  ): Promise<PinnedMessageListResponseDto> {
    await this.buildChatWhere(user, {
      roomId: dto.roomId,
      recipientId: dto.recipientId,
    });
    const chatFilter = this.pinChatFilter(user.id, dto.roomId, dto.recipientId);
    const allowedIds = await this.pinnedIdsMatchingSearch(
      chatFilter,
      dto.search,
    );
    const total = allowedIds
      ? allowedIds.length
      : await this.pinnedMessageRepository.count(chatFilter);
    const page = allowedIds
      ? this.pagePinnedIdList(allowedIds, dto)
      : await this.queryPinnedPage(chatFilter, dto);
    const index = await this.pinnedBannerIndex(chatFilter, dto, page.ids);
    return {
      items: await this.toListItems(
        await this.loadMessagesInOrder(page.ids),
        user.id,
      ),
      firstUnreadMessageId: null,
      hasMoreBefore: page.hasMoreBefore,
      hasMoreAfter: page.hasMoreAfter,
      total,
      ...(index != null ? { index } : {}),
    };
  }

  /** Older-pin count for a one-pin banner lookup. `0` is the oldest pin. */
  private async pinnedBannerIndex(
    chatFilter: PinChatFilter,
    dto: PinnedMessageListRequestDto,
    ids: readonly Uint8Array[],
  ): Promise<number | null> {
    if (dto.search?.trim() || dto.limit !== 1 || ids.length !== 1) {
      return null;
    }
    return this.pinnedMessageRepository.count({
      ...chatFilter,
      message: { $lt: ids[0] },
    });
  }

  private encryptContent(plain: string): string {
    return this.secretBoxService.encrypt(plain, CHAT_MESSAGE_PURPOSE);
  }

  private decryptContent(content: string): string {
    return this.secretBoxService.decrypt(content, CHAT_MESSAGE_PURPOSE);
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

  /**
   * SQLite and PostgreSQL ignore an existing `(message_id, reader_id)` pair
   * with `ON CONFLICT`. MySQL uses `INSERT IGNORE` for the same unique key.
   */
  private messageReadsInsertSql(where: string): string {
    const platformName = this.em.getPlatform().constructor.name;
    const mysql = platformName.includes('MySql');
    const verb = mysql ? 'insert ignore into' : 'insert into';
    const conflict = mysql
      ? ''
      : ' on conflict (message_id, reader_id) do nothing';
    return `${verb} message_reads (message_id, reader_id, read_at) select m.id, ?, CURRENT_TIMESTAMP from messages m where ${where}${conflict}`;
  }

  private async lockPinChat(
    tx: EntityManager,
    participants: {
      roomId: number | null;
      userLowId: number | null;
    },
  ): Promise<void> {
    const sqlite = this.em.getPlatform().constructor.name.includes('Sqlite');
    const connection = tx.getConnection();
    if (participants.roomId != null) {
      await connection.execute(
        sqlite
          ? 'update rooms set name = name where id = ?'
          : 'select id from rooms where id = ? for update',
        [participants.roomId],
      );
      return;
    }
    if (participants.userLowId == null) {
      return;
    }
    await connection.execute(
      sqlite
        ? 'update users set username = username where id = ?'
        : 'select id from users where id = ? for update',
      [participants.userLowId],
    );
  }

  private assertMessageParticipant(
    user: GetUserSafeDto,
    message: MessageEntity,
  ): void {
    const isParticipant = message.room
      ? this.roomsFacade.canAccessRoom(user, message.room)
      : message.sender.id === user.id || message.recipient?.id === user.id;

    if (!isParticipant) {
      throw AppException.forbidden(
        ApiErrorCode.MESSAGE_ACCESS_DENIED,
        'Access denied',
      );
    }
  }

  private assertDefaultMessageKind(message: MessageEntity): void {
    if ((message.kind ?? EMessageKind.DEFAULT) !== EMessageKind.DEFAULT) {
      throw AppException.badRequest(
        ApiErrorCode.MESSAGE_SERVICE_ACTION_FORBIDDEN,
        'Action is not allowed on a service message',
      );
    }
  }
}

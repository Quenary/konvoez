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
  ESettingKey,
  canPinTextRoomMessage,
} from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { extractTrigrams } from '@shared/utils/trigrams.util';
import { SearchTokenService } from '@shared/services/search-token.service';
import { SettingsService } from '../settings/settings.service';
import { GetUserSafeDto } from '../users/users.dto';
import { UserEntity } from '../users/users.entity';
import { RoomEntity } from '../rooms/rooms.entity';
import { ChatMessageProjectionService } from './chat-message-projection.service';
import { ChatScopeService, PinChatFilter } from './chat-scope.service';
import { messagesMatchingEveryToken } from './message-search';
import {
  PinMessageResponseDto,
  PinnedMessageListRequestDto,
  PinnedMessageListResponseDto,
  UnpinAllDto,
} from './text-rooms.dto';
import { MessageEntity, PinnedMessageEntity } from './text-rooms.entity';
import {
  TextRoomsDomainEvents,
  emitTextRoomsDomainEvent,
} from './text-rooms.events';

@Injectable()
export class ChatPinnedService {
  constructor(
    @InjectRepository(MessageEntity)
    private readonly messageRepository: EntityRepository<MessageEntity>,
    @InjectRepository(PinnedMessageEntity)
    private readonly pinnedMessageRepository: EntityRepository<PinnedMessageEntity>,
    private readonly settingsService: SettingsService,
    private readonly searchTokenService: SearchTokenService,
    private readonly eventEmitter: EventEmitter2,
    private readonly chatScopeService: ChatScopeService,
    private readonly chatMessageProjectionService: ChatMessageProjectionService,
  ) {}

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

    this.chatScopeService.assertMessageParticipant(user, message);
    this.chatScopeService.assertDefaultMessageKind(message);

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
        message: await this.chatMessageProjectionService.existingMessageDto(
          user,
          message,
        ),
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
            content: this.chatMessageProjectionService.encryptContent(''),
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
          message: await this.chatMessageProjectionService.existingMessageDto(
            user,
            reloaded,
          ),
          serviceMessage: null,
        };
      }
      throw error;
    }

    serviceMessage.replyTo = message;

    const [isReadMap, attachments, reactions] = await Promise.all([
      this.chatMessageProjectionService.buildIsReadMap([message], user.id),
      this.chatMessageProjectionService.loadAttachments([message]),
      this.chatMessageProjectionService.loadReactions([message]),
    ]);
    const id = uuidStringify(message.id);
    const pinnedDto = this.chatMessageProjectionService.entityToDto(
      message,
      isReadMap.get(id) ?? false,
      attachments.get(id) ?? [],
      reactions.get(id) ?? [],
      { pinnedAt: createdPin.pinnedAt, pinnedById: user.id },
    );
    const serviceDto = this.chatMessageProjectionService.entityToDto(
      serviceMessage,
      true,
    );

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

    this.chatScopeService.assertMessageParticipant(user, message);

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
    await this.chatScopeService.buildChatWhere(user, dto);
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
      this.chatScopeService.pinChatFilter(user.id, dto.roomId, dto.recipientId),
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

  async listPinned(
    user: GetUserSafeDto,
    dto: PinnedMessageListRequestDto,
  ): Promise<PinnedMessageListResponseDto> {
    await this.chatScopeService.buildChatWhere(user, {
      roomId: dto.roomId,
      recipientId: dto.recipientId,
    });
    const chatFilter = this.chatScopeService.pinChatFilter(
      user.id,
      dto.roomId,
      dto.recipientId,
    );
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
      items: await this.chatMessageProjectionService.toListItems(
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

  private get em(): EntityManager {
    return this.messageRepository.getEntityManager();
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
        $and: [{ id: { $in: messagesMatchingEveryToken(this.em, hashes) } }],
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
}

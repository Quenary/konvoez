import { Injectable } from '@nestjs/common';
import {
  EntityManager,
  EntityRepository,
  FilterQuery,
  raw,
  UniqueConstraintViolationException,
} from '@mikro-orm/core';
import type { SqlEntityRepository } from '@mikro-orm/sql';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { parse, stringify as uuidStringify } from 'uuid';
import {
  ApiErrorCode,
  EMessageKind,
  ITextRoomUnreadCounts,
} from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { GetUserSafeDto } from '../users/users.dto';
import { RoomsFacade } from '../rooms/rooms.facade';
import { UsersService } from '../users/users.service';
import { UserEntity } from '../users/users.entity';
import { ChatScopeService } from './chat-scope.service';
import { MarkReadDto, ReadAllDto } from './text-rooms.dto';
import {
  MessageEntity,
  MessageMentionEntity,
  MessageReadEntity,
} from './text-rooms.entity';
import {
  TextRoomsDomainEvents,
  emitTextRoomsDomainEvent,
} from './text-rooms.events';

@Injectable()
export class ChatReadsService {
  constructor(
    @InjectRepository(MessageEntity)
    private readonly messageRepository: EntityRepository<MessageEntity>,
    @InjectRepository(MessageReadEntity)
    private readonly messageReadRepository: EntityRepository<MessageReadEntity>,
    @InjectRepository(MessageMentionEntity)
    private readonly messageMentionRepository: EntityRepository<MessageMentionEntity>,
    private readonly usersService: UsersService,
    private readonly roomsFacade: RoomsFacade,
    private readonly eventEmitter: EventEmitter2,
    private readonly chatScopeService: ChatScopeService,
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

    const baseWhere = await this.chatScopeService.buildChatWhere(user, dto);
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

    this.chatScopeService.assertDefaultMessageKind(message);
    this.chatScopeService.assertMessageParticipant(user, message);

    const reads = await this.messageReadRepository.find(
      { message: parse(messageId) },
      { populate: ['reader'] },
    );

    return reads.map((r) => this.usersService.toSafeDto(r.reader));
  }

  async findFirstUnreadId(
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

  private get em(): EntityManager {
    return this.messageRepository.getEntityManager();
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
}

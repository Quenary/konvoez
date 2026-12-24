import { Injectable } from '@nestjs/common';
import {
  EntityManager,
  EntityRepository,
  UniqueConstraintViolationException,
} from '@mikro-orm/core';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  ApiErrorCode,
  ERoomType,
  IUnreadChatMark,
  IUnreadChatMarkList,
} from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { RoomsFacade } from '../rooms/rooms.facade';
import { RoomEntity } from '../rooms/rooms.entity';
import { GetUserSafeDto } from '../users/users.dto';
import { UsersService } from '../users/users.service';
import { UserEntity } from '../users/users.entity';
import { UnreadChatMarkDto } from './chat.dto';
import { MessageEntity, UnreadChatMarkEntity } from './chat.entity';
import { ChatDomainEvents, emitChatDomainEvent } from './chat.events';
import { assertDirectChatExists, hasDirectChat } from './direct-chat-exists';

@Injectable()
export class ChatUnreadMarksService {
  constructor(
    @InjectRepository(UnreadChatMarkEntity)
    private readonly markRepository: EntityRepository<UnreadChatMarkEntity>,
    @InjectRepository(MessageEntity)
    private readonly messageRepository: EntityRepository<MessageEntity>,
    private readonly usersService: UsersService,
    private readonly roomsFacade: RoomsFacade,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async listUnreadMarks(user: GetUserSafeDto): Promise<IUnreadChatMarkList> {
    return this.readMarks(user);
  }

  async markUnread(
    user: GetUserSafeDto,
    dto: UnreadChatMarkDto,
  ): Promise<IUnreadChatMarkList> {
    const target = this.normalizeTarget(dto);
    await this.assertCanMark(user, target);
    const inserted = await this.insertMark(user.id, target);
    if (inserted) {
      await this.broadcastChange(user);
    }
    return this.readMarks(user);
  }

  async unmarkUnread(
    user: GetUserSafeDto,
    dto: UnreadChatMarkDto,
  ): Promise<IUnreadChatMarkList> {
    const target = this.normalizeTarget(dto);
    const existing = await this.findMark(user.id, target);
    if (existing) {
      this.em.remove(existing);
      await this.em.flush();
      await this.broadcastChange(user);
    }
    return this.readMarks(user);
  }

  async clearMarksForNewMessage(message: {
    roomId: number | null;
    senderId: number;
    recipientId: number | null;
  }): Promise<void> {
    const rows = await this.markRepository.find(
      message.roomId != null
        ? { room: message.roomId }
        : {
            $or: [
              { user: message.senderId, recipient: message.recipientId },
              { user: message.recipientId, recipient: message.senderId },
            ],
          },
      { populate: ['user'] },
    );
    if (rows.length === 0) {
      return;
    }
    const userIds = [...new Set(rows.map((row) => row.user.id))];
    for (const row of rows) {
      this.em.remove(row);
    }
    await this.em.flush();
    for (const userId of userIds) {
      await this.broadcastChangeForUserId(userId);
    }
  }

  async dropMarksForEmptyDirectChat(
    userId: number,
    chatUserId: number,
  ): Promise<void> {
    if (await hasDirectChat(this.messageRepository, userId, chatUserId)) {
      return;
    }
    const owners = userId === chatUserId ? [userId] : [userId, chatUserId];
    for (const ownerId of owners) {
      const peerId = ownerId === userId ? chatUserId : userId;
      const existing = await this.findMark(ownerId, {
        roomId: null,
        recipientId: peerId,
      });
      if (!existing) {
        continue;
      }
      this.em.remove(existing);
      await this.em.flush();
      await this.broadcastChangeForUserId(ownerId);
    }
  }

  private async readMarks(user: GetUserSafeDto): Promise<IUnreadChatMarkList> {
    const rows = await this.markRepository.find(
      { user: user.id },
      {
        populate: [
          'room',
          'room.allowedRoles',
          'room.allowedUsers',
          'recipient',
        ],
      },
    );
    const marks: IUnreadChatMark[] = [];
    for (const row of rows) {
      if (row.room) {
        if (
          row.room.type !== ERoomType.TEXT ||
          !this.roomsFacade.canAccessRoom(user, row.room)
        ) {
          continue;
        }
        marks.push({ roomId: row.room.id, recipientId: null });
        continue;
      }
      if (row.recipient) {
        marks.push({ roomId: null, recipientId: row.recipient.id });
      }
    }
    return marks;
  }

  private async assertCanMark(
    user: GetUserSafeDto,
    target: { roomId: number | null; recipientId: number | null },
  ): Promise<void> {
    if (target.roomId != null) {
      const room = await this.roomsFacade.assertCanAccessRoom(
        user,
        target.roomId,
      );
      if (room.type !== ERoomType.TEXT) {
        throw AppException.badRequest(ApiErrorCode.BAD_REQUEST, {
          message: 'Only text rooms can be marked unread',
        });
      }
      return;
    }
    if (target.recipientId == null) {
      throw AppException.badRequest(ApiErrorCode.BAD_REQUEST, {
        message: 'Invalid chat target',
      });
    }
    await this.usersService.findOne(target.recipientId);
    await assertDirectChatExists(
      this.messageRepository,
      user.id,
      target.recipientId,
    );
  }

  private async insertMark(
    userId: number,
    target: { roomId: number | null; recipientId: number | null },
  ): Promise<boolean> {
    const existing = await this.findMark(userId, target);
    if (existing) {
      return false;
    }
    try {
      this.markRepository.create(
        {
          user: this.em.getReference(UserEntity, userId),
          room:
            target.roomId != null
              ? this.em.getReference(RoomEntity, target.roomId)
              : null,
          recipient:
            target.recipientId != null
              ? this.em.getReference(UserEntity, target.recipientId)
              : null,
        },
        { persist: true },
      );
      await this.em.flush();
      return true;
    } catch (error) {
      if (!(error instanceof UniqueConstraintViolationException)) {
        throw error;
      }
      this.em.clear();
      return false;
    }
  }

  private async findMark(
    userId: number,
    target: { roomId: number | null; recipientId: number | null },
  ): Promise<UnreadChatMarkEntity | null> {
    return this.markRepository.findOne(
      target.roomId != null
        ? { user: userId, room: target.roomId }
        : { user: userId, recipient: target.recipientId },
    );
  }

  private normalizeTarget(dto: UnreadChatMarkDto): {
    roomId: number | null;
    recipientId: number | null;
  } {
    return {
      roomId: dto.roomId ?? null,
      recipientId: dto.recipientId ?? null,
    };
  }

  private async broadcastChange(user: GetUserSafeDto): Promise<void> {
    emitChatDomainEvent(
      this.eventEmitter,
      ChatDomainEvents.UNREAD_MARKS_CHANGED,
      {
        userId: user.id,
        marks: await this.readMarks(user),
      },
    );
  }

  private async broadcastChangeForUserId(userId: number): Promise<void> {
    const user = await this.usersService.findOne(userId);
    const dto = await this.usersService.toSafeDtoWithPermissions(user);
    await this.broadcastChange(dto);
  }

  private get em(): EntityManager {
    return this.markRepository.getEntityManager();
  }
}

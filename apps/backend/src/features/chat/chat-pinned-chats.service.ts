import { Injectable } from '@nestjs/common';
import {
  EntityManager,
  EntityRepository,
  UniqueConstraintViolationException,
} from '@mikro-orm/core';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ApiErrorCode } from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { GetUserSafeDto } from '../users/users.dto';
import { UsersService } from '../users/users.service';
import { UserEntity } from '../users/users.entity';
import { PinChatDto, PinnedChatsReorderDto } from './chat.dto';
import { MessageEntity, PinnedChatEntity } from './chat.entity';
import { ChatDomainEvents, emitChatDomainEvent } from './chat.events';

@Injectable()
export class ChatPinnedChatsService {
  constructor(
    @InjectRepository(PinnedChatEntity)
    private readonly pinnedChatRepository: EntityRepository<PinnedChatEntity>,
    @InjectRepository(MessageEntity)
    private readonly messageRepository: EntityRepository<MessageEntity>,
    private readonly usersService: UsersService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async listPinnedChats(user: GetUserSafeDto): Promise<GetUserSafeDto[]> {
    if (await this.pruneOrphanPins(user.id)) {
      await this.broadcastChange(user.id);
    }
    return this.readPinnedChats(user);
  }

  async pinChat(
    user: GetUserSafeDto,
    dto: PinChatDto,
  ): Promise<GetUserSafeDto[]> {
    const chatUser = await this.usersService.findOne(dto.chatUserId);
    await this.assertDirectChatExists(user.id, chatUser.id);
    const pruned = await this.pruneOrphanPins(user.id);
    const inserted = await this.insertPin(user.id, chatUser.id);
    if (pruned || inserted) {
      await this.broadcastChange(user.id);
    }
    return this.readPinnedChats(user);
  }

  async unpinChat(
    user: GetUserSafeDto,
    chatUserId: number,
  ): Promise<GetUserSafeDto[]> {
    this.assertChatUserId(chatUserId);
    await this.pruneOrphanPins(user.id);
    const existing = await this.pinnedChatRepository.findOne({
      user: user.id,
      chatUser: chatUserId,
    });
    if (!existing) {
      throw AppException.notFound(ApiErrorCode.NOT_FOUND, {
        message: 'Pinned chat not found',
      });
    }
    this.em.remove(existing);
    await this.em.flush();
    await this.reindex(user.id);
    await this.broadcastChange(user.id);
    return this.readPinnedChats(user);
  }

  async reorderPinnedChats(
    user: GetUserSafeDto,
    dto: PinnedChatsReorderDto,
  ): Promise<GetUserSafeDto[]> {
    await this.pruneOrphanPins(user.id);
    const rows = await this.pinnedChatRepository.find({ user: user.id });
    if (dto.chatUserIds.length !== rows.length) {
      throw AppException.badRequest(ApiErrorCode.BAD_REQUEST, {
        message: 'Pinned chat order must include every pinned chat',
      });
    }
    const rowsByChatUserId = new Map<number, PinnedChatEntity>(
      rows.map((row) => [row.chatUser.id, row]),
    );
    const ordered: PinnedChatEntity[] = [];
    for (const chatUserId of dto.chatUserIds) {
      const row = rowsByChatUserId.get(chatUserId);
      if (!row) {
        throw AppException.badRequest(ApiErrorCode.BAD_REQUEST, {
          message: 'Unknown pinned chat',
        });
      }
      ordered.push(row);
    }
    await this.writePositions(ordered);
    await this.broadcastChange(user.id);
    return this.readPinnedChats(user);
  }

  async dropPinsForEmptyDirectChat(
    userId: number,
    chatUserId: number,
  ): Promise<void> {
    if (await this.hasDirectChat(userId, chatUserId)) {
      return;
    }
    const owners = userId === chatUserId ? [userId] : [userId, chatUserId];
    for (const ownerId of owners) {
      const peerId = ownerId === userId ? chatUserId : userId;
      const existing = await this.pinnedChatRepository.findOne({
        user: ownerId,
        chatUser: peerId,
      });
      if (!existing) {
        continue;
      }
      this.em.remove(existing);
      await this.em.flush();
      await this.reindex(ownerId);
      await this.broadcastChange(ownerId);
    }
  }

  private async insertPin(
    userId: number,
    chatUserId: number,
  ): Promise<boolean> {
    const existing = await this.pinnedChatRepository.findOne({
      user: userId,
      chatUser: chatUserId,
    });
    if (existing) {
      return false;
    }
    try {
      const position = await this.nextPosition(userId);
      this.pinnedChatRepository.create(
        {
          user: this.em.getReference(UserEntity, userId),
          chatUser: this.em.getReference(UserEntity, chatUserId),
          position,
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

  private async pruneOrphanPins(userId: number): Promise<boolean> {
    const rows = await this.pinnedChatRepository.find(
      { user: userId },
      { populate: ['chatUser'] },
    );
    if (rows.length === 0) {
      return false;
    }
    const partners = await this.directChatPartnerIds(userId);
    let removed = false;
    for (const row of rows) {
      if (partners.has(row.chatUser.id)) {
        continue;
      }
      this.em.remove(row);
      removed = true;
    }
    if (!removed) {
      return false;
    }
    await this.em.flush();
    await this.reindex(userId);
    return true;
  }

  private async readPinnedChats(
    user: GetUserSafeDto,
  ): Promise<GetUserSafeDto[]> {
    const rows = await this.findPinnedRows(user.id);
    return rows.map((row) => this.usersService.toSafeDto(row.chatUser));
  }

  private async findPinnedRows(userId: number): Promise<PinnedChatEntity[]> {
    return this.pinnedChatRepository.find(
      { user: userId },
      { orderBy: { position: 'ASC', id: 'ASC' }, populate: ['chatUser'] },
    );
  }

  private async assertDirectChatExists(
    userId: number,
    chatUserId: number,
  ): Promise<void> {
    if (await this.hasDirectChat(userId, chatUserId)) {
      return;
    }
    throw AppException.notFound(ApiErrorCode.NOT_FOUND, {
      message: 'Direct chat not found',
    });
  }

  private assertChatUserId(chatUserId: number): void {
    if (!Number.isInteger(chatUserId) || chatUserId <= 0) {
      throw AppException.badRequest(ApiErrorCode.BAD_REQUEST, {
        message: 'Invalid chat user',
      });
    }
  }

  private async hasDirectChat(
    userId: number,
    chatUserId: number,
  ): Promise<boolean> {
    const existing = await this.messageRepository.findOne({
      room: null,
      $or: [
        { sender: userId, recipient: chatUserId },
        { sender: chatUserId, recipient: userId },
      ],
    });
    return existing != null;
  }

  private async directChatPartnerIds(userId: number): Promise<Set<number>> {
    const messages = await this.messageRepository.find(
      {
        room: null,
        $or: [
          { sender: userId, recipient: { $ne: null } },
          { recipient: userId },
        ],
      },
      { fields: ['sender', 'recipient'], populate: ['sender', 'recipient'] },
    );
    const partners = new Set<number>();
    for (const message of messages) {
      const partnerId =
        message.sender.id === userId
          ? message.recipient?.id
          : message.sender.id;
      if (partnerId != null) {
        partners.add(partnerId);
      }
    }
    return partners;
  }

  private async nextPosition(userId: number): Promise<number> {
    const rows = await this.pinnedChatRepository.find(
      { user: userId },
      { fields: ['position'], orderBy: { position: 'DESC' }, limit: 1 },
    );
    if (rows.length === 0) {
      return 0;
    }
    return rows[0].position + 1;
  }

  private async reindex(userId: number): Promise<void> {
    const rows = await this.pinnedChatRepository.find(
      { user: userId },
      { orderBy: { position: 'ASC', id: 'ASC' } },
    );
    await this.writePositions(rows);
  }

  private async writePositions(rows: PinnedChatEntity[]): Promise<void> {
    if (rows.every((row, index) => row.position === index)) {
      return;
    }
    for (const [index, row] of rows.entries()) {
      row.position = index;
    }
    await this.em.flush();
  }

  private async broadcastChange(userId: number): Promise<void> {
    const rows = await this.findPinnedRows(userId);
    emitChatDomainEvent(
      this.eventEmitter,
      ChatDomainEvents.PINNED_CHATS_CHANGED,
      {
        userId,
        chatUserIds: rows.map((row) => row.chatUser.id),
      },
    );
  }

  private get em(): EntityManager {
    return this.pinnedChatRepository.getEntityManager();
  }
}

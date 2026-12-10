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
  IMessageDraft,
  isEmptyMessageHtml,
} from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { CHAT_DRAFT_PURPOSE } from '@shared/master-key/master-key.registry';
import { SecretBoxService } from '@shared/services/secret-box.service';
import { RoomsFacade } from '../rooms/rooms.facade';
import { RoomEntity } from '../rooms/rooms.entity';
import { GetUserSafeDto } from '../users/users.dto';
import { UsersService } from '../users/users.service';
import { UserEntity } from '../users/users.entity';
import { UpsertMessageDraftDto } from './text-rooms.dto';
import { MessageDraftEntity } from './text-rooms.entity';
import {
  TextRoomsDomainEvents,
  emitTextRoomsDomainEvent,
} from './text-rooms.events';

@Injectable()
export class ChatDraftsService {
  constructor(
    @InjectRepository(MessageDraftEntity)
    private readonly draftRepository: EntityRepository<MessageDraftEntity>,
    private readonly usersService: UsersService,
    private readonly roomsFacade: RoomsFacade,
    private readonly secretBoxService: SecretBoxService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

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

  async deleteAuthorDraft(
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

  private get em(): EntityManager {
    return this.draftRepository.getEntityManager();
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
}

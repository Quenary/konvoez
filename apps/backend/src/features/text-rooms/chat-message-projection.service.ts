import { Injectable } from '@nestjs/common';
import { EntityRepository } from '@mikro-orm/core';
import { InjectRepository } from '@mikro-orm/nestjs';
import { stringify as uuidStringify } from 'uuid';
import * as z from 'zod';
import { CHAT_MESSAGE_PURPOSE } from '@shared/master-key/master-key.registry';
import { SecretBoxService } from '@shared/services/secret-box.service';
import {
  htmlToMentionText,
  htmlToPlainText,
} from '@shared/utils/html-text.util';
import {
  EMessageKind,
  IAttachment,
  ITextRoomMessage,
  ITextRoomMessageReply,
  ITextRoomReactionGroup,
} from '@konvoez/shared';
import { AttachmentsService } from '../attachments/attachments.service';
import { GetUserSafeDto } from '../users/users.dto';
import { MentionsService } from './mentions.service';
import {
  MessageEntity,
  MessageReadEntity,
  MessageReactionEntity,
  PinnedMessageEntity,
} from './text-rooms.entity';
import { MessageDto } from './text-rooms.dto';

@Injectable()
export class ChatMessageProjectionService {
  constructor(
    @InjectRepository(MessageReadEntity)
    private readonly messageReadRepository: EntityRepository<MessageReadEntity>,
    @InjectRepository(MessageReactionEntity)
    private readonly messageReactionRepository: EntityRepository<MessageReactionEntity>,
    @InjectRepository(PinnedMessageEntity)
    private readonly pinnedMessageRepository: EntityRepository<PinnedMessageEntity>,
    private readonly secretBoxService: SecretBoxService,
    private readonly attachmentsService: AttachmentsService,
    private readonly mentionsService: MentionsService,
  ) {}

  encryptContent(plain: string): string {
    return this.secretBoxService.encrypt(plain, CHAT_MESSAGE_PURPOSE);
  }

  decryptContent(content: string): string {
    return this.secretBoxService.decrypt(content, CHAT_MESSAGE_PURPOSE);
  }

  entityToDto(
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

  async loadAttachments(
    messages: readonly MessageEntity[],
  ): Promise<Map<string, IAttachment[]>> {
    return this.attachmentsService.findAttachedByMessageIds(
      messages.map((message) => message.id),
    );
  }

  async loadReactions(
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

  async loadPins(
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

  isEmptyContent(content: string): boolean {
    return htmlToPlainText(content).length === 0;
  }

  messagePreview(content: string, attachments: readonly IAttachment[]): string {
    const plain = htmlToPlainText(content);
    if (plain.length > 0) {
      return plain;
    }
    return `📎 ${attachments.map((item) => item.name).join(', ')}`;
  }

  mentionMessagePreview(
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

  async existingMessageDto(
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
  async buildIsReadMap(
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
        const othersRead = [...readers].some((id) => id !== currentUserId);
        map.set(key, othersRead);
      } else {
        map.set(key, readers.has(currentUserId));
      }
    }

    return map;
  }

  async toListItems(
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
}

import { defineEntity, p, Cascade } from '@mikro-orm/core';
import { EMessageKind, type IMentionSet } from '@konvoez/shared';
import { KonvoezBaseEntitySchema } from '@shared/types/base.entity';
import { UserEntitySchema } from '../users/users.entity';
import { RoomEntitySchema } from '../rooms/rooms.entity';
import { v7, parse } from 'uuid';

export const MessageEntitySchema = defineEntity({
  name: 'MessageEntity',
  tableName: 'messages',
  extends: KonvoezBaseEntitySchema,
  uniques: [{ properties: ['sender', 'clientId'] }],
  indexes: [
    { properties: ['room', 'id'] },
    { properties: ['recipient', 'id'] },
    { properties: ['sender', 'id'] },
    { properties: ['sender', 'createdAt'] },
    { properties: ['recipient', 'createdAt'] },
    { properties: ['room', 'createdAt'] },
  ],
  properties: {
    id: p
      .uint8array()
      .length(16)
      .primary()
      .onCreate(() => parse(v7())),

    /** Encrypted content (`v1:` secret box) */
    content: p.text(),

    kind: p.string().length(32).default(EMessageKind.DEFAULT),

    sender: () => p.manyToOne(UserEntitySchema).index(),

    recipient: () => p.manyToOne(UserEntitySchema).index().nullable(),

    room: () => p.manyToOne(RoomEntitySchema).index().nullable(),

    replyToId: p.uint8array().length(16).nullable().index(),

    /** Client-side message ID for deduplication */
    clientId: p.uint8array().length(16).nullable(),

    replyTo: () =>
      p
        .manyToOne(MessageEntitySchema)
        .nullable()
        .fieldName('reply_to_id')
        .persist(false),

    searchTokens: () =>
      p
        .oneToMany(MessageSearchTokenEntitySchema)
        .mappedBy('message')
        .cascade(Cascade.REMOVE, Cascade.SCHEDULE_ORPHAN_REMOVAL)
        .orphanRemoval(),

    mentions: p
      .json<IMentionSet>()
      .default('{"userIds":[],"roleIds":[],"everyone":false}'),
  },
});

MessageEntitySchema.addHook('beforeUpsert', (ev) => {
  if (!ev.entity.recipient && !ev.entity.room) {
    throw new Error('Message must have either a recipient or a chat room');
  }
  if (ev.entity.recipient && ev.entity.room) {
    throw new Error('Message cannot have both a recipient and a chat room');
  }
});

export const MessageSearchTokenEntitySchema = defineEntity({
  name: 'MessageSearchTokenEntity',
  tableName: 'message_search_tokens',
  properties: {
    id: p.integer().primary().autoincrement(),
    message: () =>
      p
        .manyToOne(MessageEntitySchema)
        .updateRule('cascade')
        .deleteRule('cascade'),
    tokenHash: p.string().index(),
  },
});

export const MessageReadEntitySchema = defineEntity({
  name: 'MessageReadEntity',
  tableName: 'message_reads',
  indexes: [{ properties: ['message'] }, { properties: ['reader'] }],
  uniques: [{ properties: ['message', 'reader'] }],
  properties: {
    id: p.integer().primary().autoincrement(),
    message: () =>
      p
        .manyToOne(MessageEntitySchema)
        .updateRule('cascade')
        .deleteRule('cascade'),
    reader: () => p.manyToOne(UserEntitySchema).deleteRule('cascade'),
    readAt: p.datetime().defaultRaw('CURRENT_TIMESTAMP'),
  },
});

export const MessageReactionEntitySchema = defineEntity({
  name: 'MessageReactionEntity',
  tableName: 'message_reactions',
  indexes: [
    { properties: ['message'] },
    { properties: ['user'] },
    { properties: ['message', 'emoji'] },
  ],
  uniques: [{ properties: ['message', 'user'] }],
  properties: {
    id: p.integer().primary().autoincrement(),
    message: () =>
      p
        .manyToOne(MessageEntitySchema)
        .updateRule('cascade')
        .deleteRule('cascade'),
    user: () => p.manyToOne(UserEntitySchema).deleteRule('cascade'),
    emoji: p.string().length(32),
    createdAt: p.datetime().defaultRaw('CURRENT_TIMESTAMP'),
  },
});

export const MessageMentionEntitySchema = defineEntity({
  name: 'MessageMentionEntity',
  tableName: 'message_mentions',
  indexes: [{ properties: ['user'] }],
  uniques: [{ properties: ['message', 'user'] }],
  properties: {
    id: p.integer().primary().autoincrement(),
    message: () =>
      p
        .manyToOne(MessageEntitySchema)
        .updateRule('cascade')
        .deleteRule('cascade'),
    user: () => p.manyToOne(UserEntitySchema).deleteRule('cascade'),
    createdAt: p.datetime().defaultRaw('CURRENT_TIMESTAMP'),
  },
});

export const PinnedMessageEntitySchema = defineEntity({
  name: 'PinnedMessageEntity',
  tableName: 'pinned_messages',
  indexes: [
    { properties: ['room', 'message'] },
    { properties: ['userLow', 'userHigh', 'message'] },
  ],
  uniques: [{ properties: ['message'] }],
  properties: {
    id: p.integer().primary().autoincrement(),
    message: () =>
      p
        .manyToOne(MessageEntitySchema)
        .updateRule('cascade')
        .deleteRule('cascade'),
    pinnedBy: () =>
      p.manyToOne(UserEntitySchema).nullable().deleteRule('set null').index(),
    pinnedAt: p.datetime().defaultRaw('CURRENT_TIMESTAMP'),
    room: () => p.manyToOne(RoomEntitySchema).nullable().deleteRule('cascade'),
    userLow: () => p.manyToOne(UserEntitySchema).nullable(),
    userHigh: () => p.manyToOne(UserEntitySchema).nullable(),
  },
});

export class MessageEntity extends MessageEntitySchema.class {
  declare replyTo: MessageEntity | null;
  declare mentions: IMentionSet;
}

export class MessageSearchTokenEntity
  extends MessageSearchTokenEntitySchema.class {}

export class MessageReadEntity extends MessageReadEntitySchema.class {}

export class MessageReactionEntity extends MessageReactionEntitySchema.class {}

export class MessageMentionEntity extends MessageMentionEntitySchema.class {}

export class PinnedMessageEntity extends PinnedMessageEntitySchema.class {}

export const MessageDraftEntitySchema = defineEntity({
  name: 'MessageDraftEntity',
  tableName: 'message_drafts',
  uniques: [
    { properties: ['user', 'room'] },
    { properties: ['user', 'recipient'] },
  ],
  properties: {
    id: p.integer().primary().autoincrement(),
    user: () =>
      p.manyToOne(UserEntitySchema).deleteRule('cascade').fieldName('user_id'),
    room: () =>
      p
        .manyToOne(RoomEntitySchema)
        .nullable()
        .deleteRule('cascade')
        .fieldName('room_id'),
    recipient: () =>
      p
        .manyToOne(UserEntitySchema)
        .nullable()
        .deleteRule('cascade')
        .fieldName('recipient_id'),
    /** Encrypted composer HTML (`v1:` secret box). */
    content: p.text(),
    updatedAt: p.datetime().fieldName('updated_at'),
  },
});

export class MessageDraftEntity extends MessageDraftEntitySchema.class {}

MessageDraftEntitySchema.setClass(MessageDraftEntity);

export const PinnedChatEntitySchema = defineEntity({
  name: 'PinnedChatEntity',
  tableName: 'pinned_chats',
  uniques: [{ properties: ['user', 'chatUser'] }],
  indexes: [{ properties: ['user', 'position'] }],
  properties: {
    id: p.integer().primary().autoincrement(),
    user: () =>
      p.manyToOne(UserEntitySchema).deleteRule('cascade').fieldName('user_id'),
    chatUser: () =>
      p
        .manyToOne(UserEntitySchema)
        .deleteRule('cascade')
        .fieldName('chat_user_id'),
    position: p.integer(),
  },
});

export class PinnedChatEntity extends PinnedChatEntitySchema.class {}

PinnedChatEntitySchema.setClass(PinnedChatEntity);

export const UnreadChatMarkEntitySchema = defineEntity({
  name: 'UnreadChatMarkEntity',
  tableName: 'unread_chat_marks',
  uniques: [
    { properties: ['user', 'room'] },
    { properties: ['user', 'recipient'] },
  ],
  properties: {
    id: p.integer().primary().autoincrement(),
    user: () =>
      p.manyToOne(UserEntitySchema).deleteRule('cascade').fieldName('user_id'),
    room: () =>
      p
        .manyToOne(RoomEntitySchema)
        .nullable()
        .deleteRule('cascade')
        .fieldName('room_id'),
    recipient: () =>
      p
        .manyToOne(UserEntitySchema)
        .nullable()
        .deleteRule('cascade')
        .fieldName('recipient_id'),
  },
});

export class UnreadChatMarkEntity extends UnreadChatMarkEntitySchema.class {}

UnreadChatMarkEntitySchema.setClass(UnreadChatMarkEntity);

UnreadChatMarkEntitySchema.addHook('beforeCreate', (ev) => {
  assertUnreadChatMarkTarget(ev.entity);
});

UnreadChatMarkEntitySchema.addHook('beforeUpdate', (ev) => {
  assertUnreadChatMarkTarget(ev.entity);
});

MessageDraftEntitySchema.addHook('beforeCreate', (ev) => {
  assertDraftTarget(ev.entity);
});

MessageDraftEntitySchema.addHook('beforeUpdate', (ev) => {
  assertDraftTarget(ev.entity);
});

function assertDraftTarget(entity: {
  room?: unknown;
  recipient?: unknown;
}): void {
  const hasRoom = entity.room != null;
  const hasRecipient = entity.recipient != null;
  if (hasRoom === hasRecipient) {
    throw new Error('Draft must target either a room or a recipient');
  }
}

function assertUnreadChatMarkTarget(entity: {
  room?: unknown;
  recipient?: unknown;
}): void {
  const hasRoom = entity.room != null;
  const hasRecipient = entity.recipient != null;
  if (hasRoom === hasRecipient) {
    throw new Error(
      'Unread chat mark must target either a room or a recipient',
    );
  }
}

MessageEntitySchema.setClass(MessageEntity);
MessageSearchTokenEntitySchema.setClass(MessageSearchTokenEntity);
MessageReadEntitySchema.setClass(MessageReadEntity);
MessageReactionEntitySchema.setClass(MessageReactionEntity);
MessageMentionEntitySchema.setClass(MessageMentionEntity);
PinnedMessageEntitySchema.setClass(PinnedMessageEntity);

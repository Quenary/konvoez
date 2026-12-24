import * as z from 'zod';
import { baseEntitySchema, SCHEMA_ERROR, stringSchema } from './base.schemas';
import {
  attachmentsMaxFilesHardLimit,
  messageListMaxLimit,
  messageListMinLimit,
} from '../const';
import { attachmentSchema } from './attachment.schemas';
import { messageOptionalContentSchema } from './fields.schemas';
import { isExactlyOneChatTarget } from '../chat';
import { userSafeSchema } from './user.schemas';
import { EMessageKind, EChatEvent } from '../enums';
import { apiErrorResponseSchema, type TApiErrorResponse } from '../errors';
import { mentionSetSchema } from '../mentions';
import type { IMessageDraft } from './message-draft.schemas';
import type { IPinnedChatsChanged } from './pinned-chat.schemas';
import type { IUnreadChatMarksChanged } from './unread-chat-mark.schemas';

const nullableInt = z.number().int().positive().nullish();
const nullableString = stringSchema.nullish();

const exactlyOneChatTarget = {
  error: SCHEMA_ERROR.INVALID_CHAT_TARGET,
} as const;

export const chatJoinSchema = z
  .object({
    roomId: nullableInt,
    recipientId: nullableInt,
  })
  .refine(isExactlyOneChatTarget, exactlyOneChatTarget);
export type TChatJoin = z.infer<typeof chatJoinSchema>;

export const chatUserTypingSchema = z.object({
  id: z.number().int(),
  username: stringSchema,
});
export type TChatUserTyping = z.infer<typeof chatUserTypingSchema>;

export const chatPeerSchema = userSafeSchema.extend({
  clientId: stringSchema,
});
export type TChatPeer = z.infer<typeof chatPeerSchema>;

export const chatMessageDeletedSchema = z.object({
  id: z.uuid(),
});
export type TChatMessageDeleted = z.infer<typeof chatMessageDeletedSchema>;

export const chatErrorSchema = apiErrorResponseSchema;
export type TChatError = TApiErrorResponse;

export const emojiRegex =
  /^(?:(?=.*\p{Extended_Pictographic})(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]+)|\p{Regional_Indicator}{2})$/u;

export const messageReactionGroupSchema = z.object({
  emoji: stringSchema,
  count: z.number().int().positive(),
  userIds: z.array(z.number().int()),
});

export const messageReactionToggleSchema = z.object({
  emoji: stringSchema.min(1).max(32).regex(emojiRegex),
});

export const messageReplyToSchema = z.object({
  id: z.uuid(),
  senderId: z.number().int().nullish(),
  senderUsername: stringSchema.nullish(),
  content: stringSchema.nullish(),
  isDeleted: z.boolean().default(false),
});

export const messageCreateSchema = z
  .object({
    recipientId: nullableInt,
    roomId: nullableInt,
    content: messageOptionalContentSchema.default(''),
    replyToId: z.uuid().nullish(),
    attachmentIds: z
      .array(z.uuid())
      .max(attachmentsMaxFilesHardLimit)
      .default([]),
    clientId: z.uuid().optional(),
  })
  .refine(isExactlyOneChatTarget, exactlyOneChatTarget);

export const messageEditSchema = z.object({
  content: messageOptionalContentSchema,
});

export const messageSchema = baseEntitySchema.extend({
  id: z.uuid(),
  kind: z.enum(EMessageKind),
  senderId: z.number().int(),
  senderUsername: stringSchema,
  recipientId: nullableInt,
  roomId: nullableInt,
  content: messageOptionalContentSchema,
  replyTo: messageReplyToSchema.nullish(),
  isRead: z.boolean(),
  attachments: z.array(attachmentSchema).default([]),
  clientId: z.uuid().nullable(),
  reactions: z.array(messageReactionGroupSchema).default([]),
  mentions: mentionSetSchema.default({
    userIds: [],
    roleIds: [],
    everyone: false,
  }),
  pinnedAt: z.coerce.date().nullable(),
  pinnedById: z.number().int().nullable(),
});

export const markReadSchema = z.object({
  messageIds: z.array(z.uuid()).min(1),
});

export const unreadCountsSchema = z.object({
  rooms: z.record(z.string(), z.number().int().nonnegative()),
  roomMentions: z
    .record(z.string(), z.number().int().nonnegative())
    .default({}),
  direct: z.record(z.string(), z.number().int().nonnegative()),
  directTotal: z.number().int().nonnegative(),
});

const messageListRequestObject = z.object({
  beforeId: nullableString,
  afterId: nullableString,
  aroundId: nullableString.nullish(),
  limit: z.number().int().min(messageListMinLimit).max(messageListMaxLimit),
  recipientId: nullableInt,
  roomId: nullableInt,
  search: z.string().optional(),
  latest: z.boolean().optional(),
});

export const messageListRequestSchema = messageListRequestObject.refine(
  isExactlyOneChatTarget,
  exactlyOneChatTarget,
);

export const messageListResponseSchema = z.object({
  items: z.array(messageSchema),
  firstUnreadMessageId: z.uuid().nullable().default(null),
  hasMoreBefore: z.boolean().default(false),
  hasMoreAfter: z.boolean().default(false),
});

export const pinnedMessageListRequestSchema = messageListRequestObject
  .extend({
    /** One oldest pin. Used when the viewport is above every pin. */
    oldest: z.boolean().optional(),
  })
  .refine(isExactlyOneChatTarget, exactlyOneChatTarget);

export const pinnedMessageListResponseSchema = messageListResponseSchema.extend(
  {
    total: z.number().int().nonnegative(),
    /**
     * Chronological place of the single pin in a banner lookup.
     * `0` is the oldest pin. Omitted for every other page.
     */
    index: z.number().int().nonnegative().optional(),
  },
);

export const readAllSchema = z
  .object({
    roomId: nullableInt,
    recipientId: nullableInt,
  })
  .refine(isExactlyOneChatTarget, {
    error: SCHEMA_ERROR.INVALID_CHAT_TARGET,
  });

export const messagesReadEventSchema = z.object({
  readerId: z.number().int(),
  roomId: nullableInt,
  recipientId: nullableInt,
  messageIds: z.array(z.uuid()).default([]),
  maxMessageId: z.uuid().nullable().default(null),
});

export const chatReactionUpdatedSchema = z.object({
  messageId: z.uuid(),
  roomId: nullableInt,
  recipientId: nullableInt,
  senderId: nullableInt,
  reactions: z.array(messageReactionGroupSchema),
});
export type TChatReactionUpdated = z.infer<typeof chatReactionUpdatedSchema>;

export const unpinAllSchema = readAllSchema;
export type TUnpinAll = z.infer<typeof unpinAllSchema>;

export const pinMessageResponseSchema = z.object({
  message: messageSchema,
  serviceMessage: messageSchema.nullable(),
});
export type TPinMessageResponse = z.infer<typeof pinMessageResponseSchema>;

export const chatMessagePinnedSchema = pinMessageResponseSchema;
export type TChatMessagePinned = z.infer<typeof chatMessagePinnedSchema>;

export const chatMessageUnpinnedSchema = z.object({
  messageId: z.uuid(),
  roomId: nullableInt,
  recipientId: nullableInt,
  senderId: nullableInt,
});
export type TChatMessageUnpinned = z.infer<typeof chatMessageUnpinnedSchema>;

export const chatMessagesUnpinnedAllSchema = z.object({
  roomId: nullableInt,
  recipientId: nullableInt,
  actorId: z.number().int(),
});
export type TChatMessagesUnpinnedAll = z.infer<
  typeof chatMessagesUnpinnedAllSchema
>;

export type IChatMessageReply = z.infer<typeof messageReplyToSchema>;
export type IChatCreateMessage = z.infer<typeof messageCreateSchema>;
export type IChatEditMessage = z.infer<typeof messageEditSchema>;
export type IChatMessage = z.infer<typeof messageSchema>;
export type IChatReactionGroup = z.infer<typeof messageReactionGroupSchema>;
export type IChatReactionToggle = z.infer<typeof messageReactionToggleSchema>;
export type IChatListRequest = z.infer<typeof messageListRequestSchema>;
export type IChatListResponse = z.infer<typeof messageListResponseSchema>;
export type IPinnedMessageListRequest = z.infer<
  typeof pinnedMessageListRequestSchema
>;
export type IPinnedMessageListResponse = z.infer<
  typeof pinnedMessageListResponseSchema
>;
export type IChatMarkRead = z.infer<typeof markReadSchema>;
export type IChatReadAll = z.infer<typeof readAllSchema>;
export type TChatReadAll = IChatReadAll;
export type TChatMessagesRead = z.infer<typeof messagesReadEventSchema>;
export type IChatMessagesRead = TChatMessagesRead;
export type IChatUnreadCounts = z.infer<typeof unreadCountsSchema>;

export type TChatEventPayloadMap = {
  [EChatEvent.JOIN]: TChatJoin;
  [EChatEvent.LEAVE]: object;
  [EChatEvent.MESSAGE_CREATED]: IChatMessage;
  [EChatEvent.MESSAGE_EDITED]: IChatMessage;
  [EChatEvent.MESSAGE_DELETED]: TChatMessageDeleted;
  [EChatEvent.MESSAGE_REACTION_UPDATED]: TChatReactionUpdated;
  [EChatEvent.MESSAGE_PINNED]: TChatMessagePinned;
  [EChatEvent.MESSAGE_UNPINNED]: TChatMessageUnpinned;
  [EChatEvent.MESSAGES_UNPINNED_ALL]: TChatMessagesUnpinnedAll;
  [EChatEvent.USER_TYPING]: TChatUserTyping;
  [EChatEvent.UNREAD_COUNTS_CHANGED]: IChatUnreadCounts;
  [EChatEvent.MESSAGES_READ]: TChatMessagesRead;
  [EChatEvent.DRAFT_UPDATED]: IMessageDraft;
  [EChatEvent.PINNED_CHATS_CHANGED]: IPinnedChatsChanged;
  [EChatEvent.UNREAD_MARKS_CHANGED]: IUnreadChatMarksChanged;
  [EChatEvent.ERROR]: TChatError;
};

export type TChatEventMap = {
  [K in EChatEvent]: (
    data: TChatEventPayloadMap[K],
    ...args: unknown[]
  ) => void;
};

export type TChatEvent = {
  [K in EChatEvent]: {
    event: K;
    data: TChatEventPayloadMap[K];
  };
}[EChatEvent];

import type {
  IMessageDraft,
  IChatMessage,
  IChatUnreadCounts,
  TMentionRecipient,
  TChatMessagePinned,
  TChatMessageUnpinned,
  TChatMessagesRead,
  TChatMessagesUnpinnedAll,
  TChatReactionUpdated,
  IPinnedChatsChanged,
  IUnreadChatMarksChanged,
} from '@konvoez/shared';
import { createDomainEventEmitter } from '@shared/events';

export const ChatDomainEvents = {
  MESSAGE_CREATED: 'chat.message.created',
  MESSAGE_UPDATED: 'chat.message.updated',
  MESSAGE_DELETED: 'chat.message.deleted',
  MESSAGE_REACTION_UPDATED: 'chat.message.reaction.updated',
  MESSAGE_PINNED: 'chat.message.pinned',
  MESSAGE_UNPINNED: 'chat.message.unpinned',
  MESSAGES_UNPINNED_ALL: 'chat.messages.unpinned-all',
  MESSAGES_READ: 'chat.messages.read',
  UNREAD_COUNTS_CHANGED: 'chat.unread-counts.changed',
  DIRECT_MESSAGE_CREATED: 'chat.direct-message.created',
  MENTION_CREATED: 'chat.mention.created',
  REPLY_CREATED: 'chat.reply.created',
  REACTION_ADDED: 'chat.reaction.added',
  REACTION_REMOVED: 'chat.reaction.removed',
  MESSAGE_NOTIFICATION_UPDATED: 'chat.message.notification-updated',
  DRAFT_UPDATED: 'chat.draft.updated',
  PINNED_CHATS_CHANGED: 'chat.pinned-chats.changed',
  UNREAD_MARKS_CHANGED: 'chat.unread-marks.changed',
} as const;

export type TChatDomainEvent =
  (typeof ChatDomainEvents)[keyof typeof ChatDomainEvents];

export type TChatDirectMessageCreatedPayload = {
  recipientId: number;
  senderId: number;
  senderUsername: string;
  messagePreview: string;
  messageId: string;
};

export type TChatMentionCreatedPayload = {
  recipients: TMentionRecipient[];
  senderId: number;
  senderUsername: string;
  roomId: number;
  roomName: string;
  messageId: string;
  messagePreview: string;
};

export type TChatReplyCreatedPayload = {
  recipientId: number;
  senderId: number;
  senderUsername: string;
  roomId: number;
  roomName: string;
  messageId: string;
  messagePreview: string;
};

export type TChatReactionAddedPayload = {
  recipientId: number;
  senderId: number;
  senderUsername: string;
  emoji: string;
  roomId?: number | null;
  roomName?: string | null;
  messageId: string;
  messagePreview: string;
};

export type TChatReactionRemovedPayload = {
  recipientId: number;
  senderId: number;
  messageId: string;
  roomId?: number | null;
};

export type TChatMessageNotificationUpdatedPayload = {
  recipientIds: number[];
  senderId: number;
  senderUsername: string;
  roomId: number | null;
  roomName: string | null;
  messageId: string;
  messagePreview: string;
};

export type TChatDomainPayloadMap = {
  [ChatDomainEvents.MESSAGE_CREATED]: IChatMessage;
  [ChatDomainEvents.MESSAGE_UPDATED]: IChatMessage;
  [ChatDomainEvents.MESSAGE_DELETED]: {
    id: string;
    recipientUserIds?: number[];
    senderId?: number;
    reactionSenderIds?: number[];
  };
  [ChatDomainEvents.MESSAGE_REACTION_UPDATED]: TChatReactionUpdated;
  [ChatDomainEvents.MESSAGE_PINNED]: TChatMessagePinned;
  [ChatDomainEvents.MESSAGE_UNPINNED]: TChatMessageUnpinned;
  [ChatDomainEvents.MESSAGES_UNPINNED_ALL]: TChatMessagesUnpinnedAll;
  [ChatDomainEvents.MESSAGES_READ]: TChatMessagesRead;
  [ChatDomainEvents.UNREAD_COUNTS_CHANGED]: {
    userId: number;
    counts: IChatUnreadCounts;
  };
  [ChatDomainEvents.DIRECT_MESSAGE_CREATED]: TChatDirectMessageCreatedPayload;
  [ChatDomainEvents.MENTION_CREATED]: TChatMentionCreatedPayload;
  [ChatDomainEvents.REPLY_CREATED]: TChatReplyCreatedPayload;
  [ChatDomainEvents.REACTION_ADDED]: TChatReactionAddedPayload;
  [ChatDomainEvents.REACTION_REMOVED]: TChatReactionRemovedPayload;
  [ChatDomainEvents.MESSAGE_NOTIFICATION_UPDATED]: TChatMessageNotificationUpdatedPayload;
  [ChatDomainEvents.DRAFT_UPDATED]: {
    userId: number;
    draft: IMessageDraft;
  };
  [ChatDomainEvents.PINNED_CHATS_CHANGED]: {
    userId: number;
    chatUserIds: IPinnedChatsChanged;
  };
  [ChatDomainEvents.UNREAD_MARKS_CHANGED]: {
    userId: number;
    marks: IUnreadChatMarksChanged;
  };
};

export const emitChatDomainEvent =
  createDomainEventEmitter<TChatDomainPayloadMap>();

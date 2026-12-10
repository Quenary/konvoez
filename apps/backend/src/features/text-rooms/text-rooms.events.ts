import type {
  IMessageDraft,
  ITextRoomMessage,
  ITextRoomUnreadCounts,
  TMentionRecipient,
  TTextRoomMessagePinned,
  TTextRoomMessageUnpinned,
  TTextRoomMessagesRead,
  TTextRoomMessagesUnpinnedAll,
  TTextRoomReactionUpdated,
} from '@konvoez/shared';
import { createDomainEventEmitter } from '@shared/events';

export const TextRoomsDomainEvents = {
  MESSAGE_CREATED: 'text-room.message.created',
  MESSAGE_UPDATED: 'text-room.message.updated',
  MESSAGE_DELETED: 'text-room.message.deleted',
  MESSAGE_REACTION_UPDATED: 'text-room.message.reaction.updated',
  MESSAGE_PINNED: 'text-room.message.pinned',
  MESSAGE_UNPINNED: 'text-room.message.unpinned',
  MESSAGES_UNPINNED_ALL: 'text-room.messages.unpinned-all',
  MESSAGES_READ: 'text-room.messages.read',
  UNREAD_COUNTS_CHANGED: 'text-room.unread-counts.changed',
  DIRECT_MESSAGE_CREATED: 'text-room.direct-message.created',
  MENTION_CREATED: 'text-room.mention.created',
  REPLY_CREATED: 'text-room.reply.created',
  REACTION_ADDED: 'text-room.reaction.added',
  REACTION_REMOVED: 'text-room.reaction.removed',
  MESSAGE_NOTIFICATION_UPDATED: 'text-room.message.notification-updated',
  DRAFT_UPDATED: 'text-room.draft.updated',
} as const;

export type TTextRoomsDomainEvent =
  (typeof TextRoomsDomainEvents)[keyof typeof TextRoomsDomainEvents];

export type TTextRoomDirectMessageCreatedPayload = {
  recipientId: number;
  senderId: number;
  senderUsername: string;
  messagePreview: string;
  messageId: string;
};

export type TTextRoomMentionCreatedPayload = {
  recipients: TMentionRecipient[];
  senderId: number;
  senderUsername: string;
  roomId: number;
  roomName: string;
  messageId: string;
  messagePreview: string;
};

export type TTextRoomReplyCreatedPayload = {
  recipientId: number;
  senderId: number;
  senderUsername: string;
  roomId: number;
  roomName: string;
  messageId: string;
  messagePreview: string;
};

export type TTextRoomReactionAddedPayload = {
  recipientId: number;
  senderId: number;
  senderUsername: string;
  emoji: string;
  roomId?: number | null;
  roomName?: string | null;
  messageId: string;
  messagePreview: string;
};

export type TTextRoomReactionRemovedPayload = {
  recipientId: number;
  senderId: number;
  messageId: string;
  roomId?: number | null;
};

export type TTextRoomMessageNotificationUpdatedPayload = {
  recipientIds: number[];
  senderId: number;
  senderUsername: string;
  roomId: number | null;
  roomName: string | null;
  messageId: string;
  messagePreview: string;
};

export type TTextRoomsDomainPayloadMap = {
  [TextRoomsDomainEvents.MESSAGE_CREATED]: ITextRoomMessage;
  [TextRoomsDomainEvents.MESSAGE_UPDATED]: ITextRoomMessage;
  [TextRoomsDomainEvents.MESSAGE_DELETED]: {
    id: string;
    recipientUserIds?: number[];
    senderId?: number;
    reactionSenderIds?: number[];
  };
  [TextRoomsDomainEvents.MESSAGE_REACTION_UPDATED]: TTextRoomReactionUpdated;
  [TextRoomsDomainEvents.MESSAGE_PINNED]: TTextRoomMessagePinned;
  [TextRoomsDomainEvents.MESSAGE_UNPINNED]: TTextRoomMessageUnpinned;
  [TextRoomsDomainEvents.MESSAGES_UNPINNED_ALL]: TTextRoomMessagesUnpinnedAll;
  [TextRoomsDomainEvents.MESSAGES_READ]: TTextRoomMessagesRead;
  [TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED]: {
    userId: number;
    counts: ITextRoomUnreadCounts;
  };
  [TextRoomsDomainEvents.DIRECT_MESSAGE_CREATED]: TTextRoomDirectMessageCreatedPayload;
  [TextRoomsDomainEvents.MENTION_CREATED]: TTextRoomMentionCreatedPayload;
  [TextRoomsDomainEvents.REPLY_CREATED]: TTextRoomReplyCreatedPayload;
  [TextRoomsDomainEvents.REACTION_ADDED]: TTextRoomReactionAddedPayload;
  [TextRoomsDomainEvents.REACTION_REMOVED]: TTextRoomReactionRemovedPayload;
  [TextRoomsDomainEvents.MESSAGE_NOTIFICATION_UPDATED]: TTextRoomMessageNotificationUpdatedPayload;
  [TextRoomsDomainEvents.DRAFT_UPDATED]: {
    userId: number;
    draft: IMessageDraft;
  };
};

export const emitTextRoomsDomainEvent =
  createDomainEventEmitter<TTextRoomsDomainPayloadMap>();

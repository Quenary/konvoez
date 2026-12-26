import { createZodDto } from 'nestjs-zod';
import {
  markReadSchema,
  messageCreateSchema,
  messageEditSchema,
  messageListRequestSchema,
  messageListResponseSchema,
  messageReactionGroupSchema,
  messageReactionToggleSchema,
  messageSchema,
  pinMessageResponseSchema,
  pinnedMessageListRequestSchema,
  pinnedMessageListResponseSchema,
  readAllSchema,
  chatJoinSchema,
  unpinAllSchema,
  unreadCountsSchema,
  messageDraftSchema,
  messageDraftUpsertSchema,
  pinChatSchema,
  pinnedChatsReorderSchema,
  unreadChatMarkSchema,
  unreadChatMarkListSchema,
} from '@konvoez/shared';

export class ChatJoinDto extends createZodDto(chatJoinSchema) {}

export class CreateMessageDto extends createZodDto(messageCreateSchema) {}

export class EditMessageDto extends createZodDto(messageEditSchema) {}

export class MessageDto extends createZodDto(messageSchema) {}

export class MessageListRequestDto extends createZodDto(
  messageListRequestSchema,
) {}

export class MessageListResponseDto extends createZodDto(
  messageListResponseSchema,
) {}

export class PinnedMessageListRequestDto extends createZodDto(
  pinnedMessageListRequestSchema,
) {}

export class PinnedMessageListResponseDto extends createZodDto(
  pinnedMessageListResponseSchema,
) {}

export class MarkReadDto extends createZodDto(markReadSchema) {}

export class ReadAllDto extends createZodDto(readAllSchema) {}

export class UnreadCountsResponseDto extends createZodDto(unreadCountsSchema) {}

export class ToggleReactionDto extends createZodDto(
  messageReactionToggleSchema,
) {}

export class ReactionGroupDto extends createZodDto(
  messageReactionGroupSchema,
) {}

export class UnpinAllDto extends createZodDto(unpinAllSchema) {}

export class PinMessageResponseDto extends createZodDto(
  pinMessageResponseSchema,
) {}

export class MessageDraftDto extends createZodDto(messageDraftSchema) {}

export class UpsertMessageDraftDto extends createZodDto(
  messageDraftUpsertSchema,
) {}

export class PinChatDto extends createZodDto(pinChatSchema) {}

export class PinnedChatsReorderDto extends createZodDto(
  pinnedChatsReorderSchema,
) {}

export class UnreadChatMarkDto extends createZodDto(unreadChatMarkSchema) {}

export class UnreadChatMarkListDto extends createZodDto(
  unreadChatMarkListSchema,
) {}

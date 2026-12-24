import { Injectable } from '@nestjs/common';
import {
  IMessageDraft,
  IChatMessage,
  IChatReactionGroup,
  IChatUnreadCounts,
  IUnreadChatMarkList,
} from '@konvoez/shared';
import { GetUserSafeDto } from '../users/users.dto';
import { ChatDraftsService } from './chat-drafts.service';
import { ChatMessagesService } from './chat-messages.service';
import { ChatPinnedChatsService } from './chat-pinned-chats.service';
import { ChatUnreadMarksService } from './chat-unread-marks.service';
import { ChatPinnedService } from './chat-pinned.service';
import { ChatReactionsService } from './chat-reactions.service';
import { ChatReadsService } from './chat-reads.service';
import {
  CreateMessageDto,
  EditMessageDto,
  MarkReadDto,
  MessageListRequestDto,
  MessageListResponseDto,
  PinMessageResponseDto,
  PinnedMessageListRequestDto,
  PinnedMessageListResponseDto,
  PinChatDto,
  PinnedChatsReorderDto,
  ReadAllDto,
  UnreadChatMarkDto,
  UnpinAllDto,
  UpsertMessageDraftDto,
} from './chat.dto';

@Injectable()
export class ChatService {
  constructor(
    private readonly chatMessagesService: ChatMessagesService,
    private readonly chatReadsService: ChatReadsService,
    private readonly chatReactionsService: ChatReactionsService,
    private readonly chatPinnedService: ChatPinnedService,
    private readonly chatDraftsService: ChatDraftsService,
    private readonly chatPinnedChatsService: ChatPinnedChatsService,
    private readonly chatUnreadMarksService: ChatUnreadMarksService,
  ) {}

  getUnreadCounts(user: GetUserSafeDto): Promise<IChatUnreadCounts> {
    return this.chatReadsService.getUnreadCounts(user);
  }

  getDirectChats(user: GetUserSafeDto): Promise<GetUserSafeDto[]> {
    return this.chatMessagesService.getDirectChats(user);
  }

  list(
    user: GetUserSafeDto,
    dto: MessageListRequestDto,
  ): Promise<MessageListResponseDto> {
    return this.chatMessagesService.list(user, dto);
  }

  create(user: GetUserSafeDto, dto: CreateMessageDto): Promise<IChatMessage> {
    return this.chatMessagesService.create(user, dto);
  }

  updateMessage(
    user: GetUserSafeDto,
    messageId: string,
    dto: EditMessageDto,
  ): Promise<IChatMessage> {
    return this.chatMessagesService.updateMessage(user, messageId, dto);
  }

  delete(user: GetUserSafeDto, messageId: string): Promise<void> {
    return this.chatMessagesService.delete(user, messageId);
  }

  markRead(user: GetUserSafeDto, dto: MarkReadDto): Promise<void> {
    return this.chatReadsService.markRead(user, dto);
  }

  readAll(user: GetUserSafeDto, dto: ReadAllDto): Promise<IChatUnreadCounts> {
    return this.chatReadsService.readAll(user, dto);
  }

  getReaders(
    user: GetUserSafeDto,
    messageId: string,
  ): Promise<GetUserSafeDto[]> {
    return this.chatReadsService.getReaders(user, messageId);
  }

  toggleReaction(
    user: GetUserSafeDto,
    messageId: string,
    emoji: string,
  ): Promise<IChatReactionGroup[]> {
    return this.chatReactionsService.toggleReaction(user, messageId, emoji);
  }

  pinMessage(
    user: GetUserSafeDto,
    messageId: string,
  ): Promise<PinMessageResponseDto> {
    return this.chatPinnedService.pinMessage(user, messageId);
  }

  unpinMessage(user: GetUserSafeDto, messageId: string): Promise<void> {
    return this.chatPinnedService.unpinMessage(user, messageId);
  }

  unpinAll(user: GetUserSafeDto, dto: UnpinAllDto): Promise<void> {
    return this.chatPinnedService.unpinAll(user, dto);
  }

  listPinned(
    user: GetUserSafeDto,
    dto: PinnedMessageListRequestDto,
  ): Promise<PinnedMessageListResponseDto> {
    return this.chatPinnedService.listPinned(user, dto);
  }

  listDrafts(user: GetUserSafeDto): Promise<IMessageDraft[]> {
    return this.chatDraftsService.listDrafts(user);
  }

  upsertDraft(
    user: GetUserSafeDto,
    dto: UpsertMessageDraftDto,
  ): Promise<IMessageDraft> {
    return this.chatDraftsService.upsertDraft(user, dto);
  }

  listPinnedChats(user: GetUserSafeDto): Promise<GetUserSafeDto[]> {
    return this.chatPinnedChatsService.listPinnedChats(user);
  }

  pinChat(user: GetUserSafeDto, dto: PinChatDto): Promise<GetUserSafeDto[]> {
    return this.chatPinnedChatsService.pinChat(user, dto);
  }

  unpinChat(
    user: GetUserSafeDto,
    chatUserId: number,
  ): Promise<GetUserSafeDto[]> {
    return this.chatPinnedChatsService.unpinChat(user, chatUserId);
  }

  reorderPinnedChats(
    user: GetUserSafeDto,
    dto: PinnedChatsReorderDto,
  ): Promise<GetUserSafeDto[]> {
    return this.chatPinnedChatsService.reorderPinnedChats(user, dto);
  }

  listUnreadMarks(user: GetUserSafeDto): Promise<IUnreadChatMarkList> {
    return this.chatUnreadMarksService.listUnreadMarks(user);
  }

  markUnread(
    user: GetUserSafeDto,
    dto: UnreadChatMarkDto,
  ): Promise<IUnreadChatMarkList> {
    return this.chatUnreadMarksService.markUnread(user, dto);
  }

  unmarkUnread(
    user: GetUserSafeDto,
    dto: UnreadChatMarkDto,
  ): Promise<IUnreadChatMarkList> {
    return this.chatUnreadMarksService.unmarkUnread(user, dto);
  }
}

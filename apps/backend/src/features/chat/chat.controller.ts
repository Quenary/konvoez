import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { ApiNoContentResponse, ApiOkResponse } from '@nestjs/swagger';
import { ChatService } from './chat.service';
import { Author } from '../auth/auth.decorator';
import { GetUserSafeDto } from '../users/users.dto';
import {
  MarkReadDto,
  MessageDto,
  CreateMessageDto,
  MessageListRequestDto,
  MessageListResponseDto,
  EditMessageDto,
  PinMessageResponseDto,
  PinnedMessageListRequestDto,
  PinnedMessageListResponseDto,
  ReadAllDto,
  UnreadCountsResponseDto,
  MessageDraftDto,
  UpsertMessageDraftDto,
  ToggleReactionDto,
  ReactionGroupDto,
  UnpinAllDto,
  PinChatDto,
  PinnedChatsReorderDto,
  UnreadChatMarkDto,
  UnreadChatMarkListDto,
} from './chat.dto';

// TODO: remove 'text-rooms' in the next release, when installed PWAs call /api/v1/chat.
@Controller(['chat', 'text-rooms'])
@UseGuards(AuthGuard)
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Get('direct')
  @ApiOkResponse({
    type: GetUserSafeDto,
    isArray: true,
    description:
      'Get list of users with whom the current user has direct messages',
  })
  async getDirectChats(
    @Author() author: GetUserSafeDto,
  ): Promise<GetUserSafeDto[]> {
    return await this.chatService.getDirectChats(author);
  }

  @Get('pinned-chats')
  @ApiOkResponse({
    type: GetUserSafeDto,
    isArray: true,
    description: 'Get pinned direct chats ordered by the user position',
  })
  async getPinnedChats(
    @Author() author: GetUserSafeDto,
  ): Promise<GetUserSafeDto[]> {
    return await this.chatService.listPinnedChats(author);
  }

  @Post('pinned-chats')
  @ApiOkResponse({
    type: GetUserSafeDto,
    isArray: true,
    description: 'Pin a direct chat and return the updated list',
  })
  async pinChat(
    @Author() author: GetUserSafeDto,
    @Body() dto: PinChatDto,
  ): Promise<GetUserSafeDto[]> {
    return await this.chatService.pinChat(author, dto);
  }

  @Delete('pinned-chats/:chatUserId')
  @ApiOkResponse({
    type: GetUserSafeDto,
    isArray: true,
    description: 'Unpin a direct chat and return the updated list',
  })
  async unpinChat(
    @Author() author: GetUserSafeDto,
    @Param('chatUserId', ParseIntPipe) chatUserId: number,
  ): Promise<GetUserSafeDto[]> {
    return await this.chatService.unpinChat(author, chatUserId);
  }

  @Put('pinned-chats/reorder')
  @ApiOkResponse({
    type: GetUserSafeDto,
    isArray: true,
    description: 'Reorder pinned direct chats and return the updated list',
  })
  async reorderPinnedChats(
    @Author() author: GetUserSafeDto,
    @Body() dto: PinnedChatsReorderDto,
  ): Promise<GetUserSafeDto[]> {
    return await this.chatService.reorderPinnedChats(author, dto);
  }

  @Get('unread-marks')
  @ApiOkResponse({
    type: UnreadChatMarkListDto,
    description: 'Get chats marked unread by the current user',
  })
  async getUnreadMarks(
    @Author() author: GetUserSafeDto,
  ): Promise<UnreadChatMarkListDto> {
    return await this.chatService.listUnreadMarks(author);
  }

  @Post('unread-marks')
  @ApiOkResponse({
    type: UnreadChatMarkListDto,
    description: 'Mark a text room or direct chat unread',
  })
  async markUnread(
    @Author() author: GetUserSafeDto,
    @Body() dto: UnreadChatMarkDto,
  ): Promise<UnreadChatMarkListDto> {
    return await this.chatService.markUnread(author, dto);
  }

  @Delete('unread-marks')
  @ApiOkResponse({
    type: UnreadChatMarkListDto,
    description: 'Clear the unread mark of a text room or direct chat',
  })
  async unmarkUnread(
    @Author() author: GetUserSafeDto,
    @Body() dto: UnreadChatMarkDto,
  ): Promise<UnreadChatMarkListDto> {
    return await this.chatService.unmarkUnread(author, dto);
  }

  @Get('unread-counts')
  @ApiOkResponse({
    type: UnreadCountsResponseDto,
    description: 'Get unread message counts for text rooms and direct chats',
  })
  async getUnreadCounts(
    @Author() author: GetUserSafeDto,
  ): Promise<UnreadCountsResponseDto> {
    return await this.chatService.getUnreadCounts(author);
  }

  @Get('drafts')
  @ApiOkResponse({
    type: MessageDraftDto,
    isArray: true,
    description: 'List message drafts of the current user',
  })
  async listDrafts(
    @Author() author: GetUserSafeDto,
  ): Promise<MessageDraftDto[]> {
    return await this.chatService.listDrafts(author);
  }

  @Put('drafts')
  @ApiOkResponse({
    type: MessageDraftDto,
    description: 'Create, replace or clear a message draft',
  })
  async upsertDraft(
    @Author() author: GetUserSafeDto,
    @Body() body: UpsertMessageDraftDto,
  ): Promise<MessageDraftDto> {
    return await this.chatService.upsertDraft(author, body);
  }

  @Post('unpin-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description: 'Unpin all messages in a text room or direct chat',
  })
  async unpinAll(
    @Author() author: GetUserSafeDto,
    @Body() body: UnpinAllDto,
  ): Promise<void> {
    await this.chatService.unpinAll(author, body);
  }

  @Post('list')
  @ApiOkResponse({
    type: MessageListResponseDto,
    description: 'Get messages list (chunked)',
  })
  async list(
    @Author() author: GetUserSafeDto,
    @Body() body: MessageListRequestDto,
  ): Promise<MessageListResponseDto> {
    return await this.chatService.list(author, body);
  }

  @Post('list-pinned')
  @ApiOkResponse({
    type: PinnedMessageListResponseDto,
    description: 'Get pinned messages list (chunked)',
  })
  async listPinned(
    @Author() author: GetUserSafeDto,
    @Body() body: PinnedMessageListRequestDto,
  ): Promise<PinnedMessageListResponseDto> {
    return await this.chatService.listPinned(author, body);
  }

  @Post('read')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Mark messages as read' })
  async markRead(
    @Author() author: GetUserSafeDto,
    @Body() body: MarkReadDto,
  ): Promise<void> {
    await this.chatService.markRead(author, body);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: UnreadCountsResponseDto,
    description: 'Mark all messages in a chat as read',
  })
  async readAll(
    @Author() author: GetUserSafeDto,
    @Body() body: ReadAllDto,
  ): Promise<UnreadCountsResponseDto> {
    return await this.chatService.readAll(author, body);
  }

  @Post()
  @ApiOkResponse({
    type: MessageDto,
    description: 'Create message',
  })
  async create(
    @Author() author: GetUserSafeDto,
    @Body() body: CreateMessageDto,
  ) {
    const message = await this.chatService.create(author, body);
    return message;
  }

  @Get(':id/readers')
  @ApiOkResponse({
    type: GetUserSafeDto,
    isArray: true,
    description: 'Get list of users who have read a message',
  })
  async getReaders(
    @Author() author: GetUserSafeDto,
    @Param('id') id: string,
  ): Promise<GetUserSafeDto[]> {
    return await this.chatService.getReaders(author, id);
  }

  @Put(':id')
  @ApiOkResponse({
    type: MessageDto,
    description: 'Update message',
  })
  async updateMessage(
    @Author() author: GetUserSafeDto,
    @Param('id') id: string,
    @Body() body: EditMessageDto,
  ) {
    const message = await this.chatService.updateMessage(author, id, body);
    return message;
  }

  @Put(':id/reactions')
  @ApiOkResponse({
    type: ReactionGroupDto,
    isArray: true,
    description: 'Toggle emoji reaction on message',
  })
  async toggleReaction(
    @Author() author: GetUserSafeDto,
    @Param('id') id: string,
    @Body() body: ToggleReactionDto,
  ): Promise<ReactionGroupDto[]> {
    return await this.chatService.toggleReaction(author, id, body.emoji);
  }

  @Put(':id/pin')
  @ApiOkResponse({
    type: PinMessageResponseDto,
    description: 'Pin message',
  })
  async pinMessage(
    @Author() author: GetUserSafeDto,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PinMessageResponseDto> {
    return await this.chatService.pinMessage(author, id);
  }

  @Delete(':id/pin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Unpin message' })
  async unpinMessage(
    @Author() author: GetUserSafeDto,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.chatService.unpinMessage(author, id);
  }

  @Delete(':id')
  @ApiOkResponse({
    description: 'Delete message',
  })
  async delete(@Author() author: GetUserSafeDto, @Param('id') id: string) {
    await this.chatService.delete(author, id);
  }
}

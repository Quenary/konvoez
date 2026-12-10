import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { ApiNoContentResponse, ApiOkResponse } from '@nestjs/swagger';
import { TextRoomsService } from './text-rooms.service';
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
} from './text-rooms.dto';

@Controller('text-rooms')
@UseGuards(AuthGuard)
export class TextRoomsController {
  constructor(private readonly textRoomsService: TextRoomsService) {}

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
    return await this.textRoomsService.getDirectChats(author);
  }

  @Get('unread-counts')
  @ApiOkResponse({
    type: UnreadCountsResponseDto,
    description: 'Get unread message counts for text rooms and direct chats',
  })
  async getUnreadCounts(
    @Author() author: GetUserSafeDto,
  ): Promise<UnreadCountsResponseDto> {
    return await this.textRoomsService.getUnreadCounts(author);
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
    return await this.textRoomsService.listDrafts(author);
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
    return await this.textRoomsService.upsertDraft(author, body);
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
    await this.textRoomsService.unpinAll(author, body);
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
    return await this.textRoomsService.list(author, body);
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
    return await this.textRoomsService.listPinned(author, body);
  }

  @Post('read')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Mark messages as read' })
  async markRead(
    @Author() author: GetUserSafeDto,
    @Body() body: MarkReadDto,
  ): Promise<void> {
    await this.textRoomsService.markRead(author, body);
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
    return await this.textRoomsService.readAll(author, body);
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
    const message = await this.textRoomsService.create(author, body);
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
    return await this.textRoomsService.getReaders(author, id);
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
    const message = await this.textRoomsService.updateMessage(author, id, body);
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
    return await this.textRoomsService.toggleReaction(author, id, body.emoji);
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
    return await this.textRoomsService.pinMessage(author, id);
  }

  @Delete(':id/pin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Unpin message' })
  async unpinMessage(
    @Author() author: GetUserSafeDto,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.textRoomsService.unpinMessage(author, id);
  }

  @Delete(':id')
  @ApiOkResponse({
    description: 'Delete message',
  })
  async delete(@Author() author: GetUserSafeDto, @Param('id') id: string) {
    await this.textRoomsService.delete(author, id);
  }
}

import { Module } from '@nestjs/common';
import { ChatGateway } from './chat.gateway';
import { ChatLegacyGateway } from './chat-legacy.gateway';
import { ChatRealtimeService } from './chat-realtime.service';
import { ChatService } from './chat.service';
import { ChatController } from './chat.controller';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import {
  MessageEntity,
  MessageMentionEntity,
  MessageReadEntity,
  MessageReactionEntity,
  MessageSearchTokenEntity,
  PinnedMessageEntity,
  MessageDraftEntity,
  PinnedChatEntity,
  UnreadChatMarkEntity,
} from './chat.entity';
import { AttachmentsModule } from '../attachments/attachments.module';
import { SettingsModule } from '../settings/settings.module';
import { UsersModule } from '../users/users.module';
import { RoomsModule } from '../rooms/rooms.module';
import { RolesModule } from '../roles/roles.module';
import { MentionsService } from './mentions.service';
import { ChatScopeService } from './chat-scope.service';
import { ChatMessageProjectionService } from './chat-message-projection.service';
import { ChatDraftsService } from './chat-drafts.service';
import { ChatReactionsService } from './chat-reactions.service';
import { ChatReadsService } from './chat-reads.service';
import { ChatPinnedService } from './chat-pinned.service';
import { ChatPinnedChatsService } from './chat-pinned-chats.service';
import { ChatUnreadMarksService } from './chat-unread-marks.service';
import { ChatMessagesService } from './chat-messages.service';

@Module({
  imports: [
    MikroOrmModule.forFeature([
      MessageEntity,
      MessageMentionEntity,
      MessageReadEntity,
      MessageReactionEntity,
      MessageSearchTokenEntity,
      PinnedMessageEntity,
      MessageDraftEntity,
      PinnedChatEntity,
      UnreadChatMarkEntity,
    ]),
    AttachmentsModule,
    SettingsModule,
    UsersModule,
    RoomsModule,
    RolesModule,
  ],
  controllers: [ChatController],
  providers: [
    ChatGateway,
    ChatLegacyGateway,
    ChatRealtimeService,
    ChatService,
    MentionsService,
    ChatScopeService,
    ChatMessageProjectionService,
    ChatDraftsService,
    ChatReactionsService,
    ChatReadsService,
    ChatPinnedService,
    ChatPinnedChatsService,
    ChatUnreadMarksService,
    ChatMessagesService,
  ],
})
export class ChatModule {}

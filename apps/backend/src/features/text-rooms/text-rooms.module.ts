import { Module } from '@nestjs/common';
import { TextRoomsGateway } from './text-rooms.gateway';
import { TextRoomsService } from './text-rooms.service';
import { TextRoomsController } from './text-rooms.controller';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import {
  MessageEntity,
  MessageMentionEntity,
  MessageReadEntity,
  MessageReactionEntity,
  MessageSearchTokenEntity,
  PinnedMessageEntity,
  MessageDraftEntity,
} from './text-rooms.entity';
import { AttachmentsModule } from '../attachments/attachments.module';
import { SettingsModule } from '../settings/settings.module';
import { MentionsService } from './mentions.service';
import { ChatScopeService } from './chat-scope.service';
import { ChatMessageProjectionService } from './chat-message-projection.service';
import { ChatDraftsService } from './chat-drafts.service';
import { ChatReactionsService } from './chat-reactions.service';
import { ChatReadsService } from './chat-reads.service';
import { ChatPinnedService } from './chat-pinned.service';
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
    ]),
    AttachmentsModule,
    SettingsModule,
  ],
  controllers: [TextRoomsController],
  providers: [
    TextRoomsGateway,
    TextRoomsService,
    MentionsService,
    ChatScopeService,
    ChatMessageProjectionService,
    ChatDraftsService,
    ChatReactionsService,
    ChatReadsService,
    ChatPinnedService,
    ChatMessagesService,
  ],
  exports: [TextRoomsService, MentionsService],
})
export class TextRoomsModule {}

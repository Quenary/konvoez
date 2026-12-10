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
  providers: [TextRoomsGateway, TextRoomsService, MentionsService],
  exports: [TextRoomsService, MentionsService],
})
export class TextRoomsModule {}

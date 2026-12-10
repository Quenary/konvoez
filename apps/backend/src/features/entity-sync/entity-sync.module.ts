import { Module } from '@nestjs/common';
import { EntitySyncGateway } from './entity-sync.gateway';
import { UserPresenceService } from './user-presence.service';
import { VoiceRoomGrantsModule } from '../voice-rooms/voice-room-grants.module';
import { UsersModule } from '../users/users.module';
import { RoomsModule } from '../rooms/rooms.module';

@Module({
  imports: [VoiceRoomGrantsModule, UsersModule, RoomsModule],
  providers: [EntitySyncGateway, UserPresenceService],
})
export class EntitySyncModule {}

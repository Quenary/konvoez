import { Module } from '@nestjs/common';
import { VoiceRoomsGateway } from './voice-rooms.gateway';
import { VoiceRoomsStateService } from './voice-rooms.state';
import { DirectCallsStateService } from './direct-calls.state';
import { VoiceRoomGrantsModule } from './voice-room-grants.module';
import { RoomsModule } from '../rooms/rooms.module';

@Module({
  imports: [VoiceRoomGrantsModule, RoomsModule],
  providers: [
    VoiceRoomsGateway,
    VoiceRoomsStateService,
    DirectCallsStateService,
  ],
})
export class VoiceRoomsModule {}

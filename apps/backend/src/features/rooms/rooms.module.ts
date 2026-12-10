import { Module } from '@nestjs/common';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { RoomEntity } from './rooms.entity';
import { RoomsService } from './rooms.service';
import { RoomsFacade } from './rooms.facade';
import { RoomsController } from './rooms.controller';
import { RoomsAvatarsService } from './rooms-avatars.service';
import { VoiceRoomGrantsModule } from '../voice-rooms/voice-room-grants.module';
import { UsersModule } from '../users/users.module';
import { RolesModule } from '../roles/roles.module';

@Module({
  imports: [
    MikroOrmModule.forFeature([RoomEntity]),
    VoiceRoomGrantsModule,
    UsersModule,
    RolesModule,
  ],
  controllers: [RoomsController],
  providers: [RoomsService, RoomsAvatarsService, RoomsFacade],
  exports: [RoomsFacade],
})
export class RoomsModule {}

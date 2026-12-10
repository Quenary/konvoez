import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module';
import { RoomsModule } from '../rooms/rooms.module';
import { ProfileController } from './profile.controller';
import { ProfileService } from './profile.service';

@Module({
  imports: [UsersModule, RoomsModule],
  controllers: [ProfileController],
  providers: [ProfileService],
})
export class ProfileModule {}

import { MikroOrmModule } from '@mikro-orm/nestjs';
import { Module } from '@nestjs/common';
import { RolesModule } from '../roles/roles.module';
import { UserEntity } from './users.entity';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { UsersAvatarsService } from './users-avatars.service';

@Module({
  imports: [MikroOrmModule.forFeature([UserEntity]), RolesModule],
  controllers: [UsersController],
  providers: [UsersService, UsersAvatarsService],
  exports: [UsersService, UsersAvatarsService],
})
export class UsersModule {}

import { Module } from '@nestjs/common';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PermissionsFacade } from '../permissions/permissions.facade';
import { RoleEntitySchema } from './roles.entity';
import { RolesService } from './roles.service';
import { RolesController } from './roles.controller';

@Module({
  imports: [MikroOrmModule.forFeature([RoleEntitySchema])],
  providers: [RolesService, PermissionsFacade],
  controllers: [RolesController],
  exports: [PermissionsFacade],
})
export class RolesModule {}

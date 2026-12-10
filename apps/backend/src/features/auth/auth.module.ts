import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from './auth.guard';
import { SettingsModule } from '../settings/settings.module';
import { InvitesModule } from '../invites/invites.module';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PasswordRecoveryCodeEntity } from './password-recovery-code.entity';
import { EmailVerificationCodeEntity } from './email-verification-code.entity';
import { TwoFactorModule } from '../two-factor/two-factor.module';
import { UsersModule } from '../users/users.module';
import { RolesModule } from '../roles/roles.module';

@Global()
@Module({
  imports: [
    JwtModule,
    SettingsModule,
    InvitesModule,
    TwoFactorModule,
    UsersModule,
    RolesModule,
    MikroOrmModule.forFeature([
      PasswordRecoveryCodeEntity,
      EmailVerificationCodeEntity,
    ]),
  ],
  controllers: [AuthController],
  providers: [AuthService, AuthGuard],
  exports: [AuthService, AuthGuard],
})
export class AuthModule {}

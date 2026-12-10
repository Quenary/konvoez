import {
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ApiErrorCode } from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { JwtService } from '@nestjs/jwt';
import { JsonWebTokenError } from '@nestjs/jwt';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { HashService } from '@shared/services/hash.service';
import { AppService } from '@shared/services/app.service';
import { MailService } from '@shared/services/mail.service';
import { UsersDomainEvents, emitUsersDomainEvent } from '../users/users.events';
import { CookieOptions, Request, Response } from 'express';
import {
  ACCESS_TOKEN_KEY,
  REFRESH_TOKEN_KEY,
  TWO_FACTOR_TOKEN_KEY,
} from './auth.const';
import { AuthJWTData, AuthRegisterDto } from './auth.dto';
import { UsersService } from '../users/users.service';
import { TwoFactorService } from '../two-factor/two-factor.service';
import {
  get2faPendingCacheKey,
  TWO_FACTOR_PENDING_TTL_MS,
} from '../two-factor/two-factor.const';
import * as cookie from 'cookie';
import * as crypto from 'crypto';
import { UserEntity } from '../users/users.entity';
import { GetUserFullDto } from '../users/users.dto';
import {
  EPermission,
  ESettingKey,
  IPasswordRecoveryConfirm,
  IPasswordRecoveryRequest,
  type IUserSafe,
  emailVerificationCodeDefaultTtl,
  emailVerificationCodeLength,
  emailVerificationMaxAttempts,
  emailVerificationRequestCooldownMs,
  passwordRecoveryCodeLength,
  passwordRecoveryMaxAttempts,
  passwordRecoveryRequestCooldownMs,
} from '@konvoez/shared';
import { Cache } from '@nestjs/cache-manager';
import { SettingsService } from '../settings/settings.service';
import { InvitesService } from '../invites/invites.service';
import { PermissionsFacade } from '../permissions/permissions.facade';
import { InviteEntity } from '../invites/invites.entity';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityManager, EntityRepository, raw } from '@mikro-orm/core';
import { PasswordRecoveryCodeEntity } from './password-recovery-code.entity';
import { EmailVerificationCodeEntity } from './email-verification-code.entity';
import { VerifiedMailerService } from '@shared/services/verified-mailer.service';
import { PerUserMutex } from '@shared/utils/per-user-mutex';

@Injectable()
export class AuthService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuthService.name);
  private readonly ownerSetupTokenCacheKey = 'auth:owner_setup_token';
  private readonly ownerSetupTokenTtl = 5 * 60 * 1000; // 5 minutes
  private readonly passwordRecoveryCooldownKeyPrefix =
    'auth:password_recovery_cooldown:';
  private readonly emailVerificationCooldownKeyPrefix =
    'auth:email_verification_cooldown:';
  private readonly sessionStateCacheKeyPrefix = 'auth:session_state:';
  private readonly sessionStateCacheTtlMs = 15_000;
  private readonly sessionStateMutex = new PerUserMutex();
  private readonly em: EntityManager;

  constructor(
    private readonly jwt: JwtService,
    private readonly appService: AppService,
    private readonly hashService: HashService,
    private readonly mailService: MailService,
    private readonly verifiedMailerService: VerifiedMailerService,
    private readonly usersService: UsersService,
    private readonly settingsService: SettingsService,
    private readonly invitesService: InvitesService,
    private readonly twoFactorService: TwoFactorService,
    private readonly permissionsFacade: PermissionsFacade,
    private readonly eventEmitter: EventEmitter2,
    @InjectRepository(PasswordRecoveryCodeEntity)
    private readonly recoveryCodeRepo: EntityRepository<PasswordRecoveryCodeEntity>,
    @InjectRepository(EmailVerificationCodeEntity)
    private readonly emailVerificationCodeRepo: EntityRepository<EmailVerificationCodeEntity>,
    private readonly cacheManager: Cache,
  ) {
    this.em = this.recoveryCodeRepo.getEntityManager();
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.checkAndGenerateOwnerToken();
  }

  async isOwnerSetupRequired(): Promise<boolean> {
    const count = await this.usersService.count();
    return count === 0;
  }

  async register(dto: AuthRegisterDto): Promise<GetUserFullDto> {
    const isOwnerSetup = await this.isOwnerSetupRequired();
    if (isOwnerSetup) {
      const cachedToken = await this.cacheManager.get<string>(
        this.ownerSetupTokenCacheKey,
      );
      if (!cachedToken) {
        throw AppException.forbidden(
          ApiErrorCode.AUTH_SETUP_TOKEN_EXPIRED,
          'Owner setup token has expired. Please restart the instance.',
        );
      }
      if (!dto.setupToken || dto.setupToken !== cachedToken) {
        throw AppException.forbidden(
          ApiErrorCode.AUTH_SETUP_TOKEN_INVALID,
          'Invalid or missing owner setup token',
        );
      }
      const user = await this.createUser(dto, true);
      await this.cacheManager.del(this.ownerSetupTokenCacheKey);
      this.logger.log(`Owner account created. Setup token consumed.`);
      if (this.mailService.isConfigured) {
        try {
          await this.sendVerificationCodeToEmail(user, user.email);
        } catch (err) {
          this.logger.warn(
            `Failed to send verification email on register: ${err}`,
          );
        }
      }
      return this.emitUserCreated(user);
    }

    const inviteOnlySignUp = await this.settingsService.getValue(
      ESettingKey.INVITE_ONLY_SIGN_UP,
    );

    if (inviteOnlySignUp && !dto.inviteCode) {
      throw AppException.forbidden(
        ApiErrorCode.AUTH_INVITE_REQUIRED,
        'Registration is only allowed with a valid invite code',
      );
    }

    let invite: InviteEntity | undefined;
    if (dto.inviteCode) {
      invite = await this.invitesService.validate(dto.inviteCode, dto.email);
    }

    const user = await this.createUser(dto, false);

    if (invite) {
      try {
        await this.invitesService.consume(invite, user);
      } catch (error) {
        this.em.remove(user);
        await this.em.flush();
        throw error;
      }
    }

    if (this.mailService.isConfigured) {
      try {
        await this.sendVerificationCodeToEmail(user, user.email);
      } catch (err) {
        this.logger.warn(
          `Failed to send verification email on register: ${err}`,
        );
      }
    }

    return await this.emitUserCreated(user);
  }

  /**
   * Verify user credentials by username or email
   * @param login username or email
   * @param password
   * @returns User DTO and current session version
   * @throws AppException
   */
  async validateUser(
    login: string,
    password: string,
  ): Promise<{ user: GetUserFullDto; sessionVersion: number }> {
    let user: UserEntity | null;
    try {
      user = await this.usersService.findOneByUsernameOrEmail(login.trim());
    } catch {
      throw AppException.unauthorized(
        ApiErrorCode.AUTH_INVALID_CREDENTIALS,
        'Invalid credentials',
      );
    }
    if (!user) {
      throw AppException.unauthorized(
        ApiErrorCode.AUTH_INVALID_CREDENTIALS,
        'Invalid credentials',
      );
    }
    const result = await this.hashService.verify(password, user.password);
    if (!result || user.deletedAt) {
      throw AppException.unauthorized(
        ApiErrorCode.AUTH_INVALID_CREDENTIALS,
        'Invalid credentials',
      );
    }
    const fullDto = await this.usersService.toFullDtoWithPermissions(user);
    return { user: fullDto, sessionVersion: user.sessionVersion };
  }

  async requestPasswordRecovery(
    dto: IPasswordRecoveryRequest,
  ): Promise<{ ok: true }> {
    if (!this.mailService.isConfigured) {
      throw AppException.serviceUnavailable(
        ApiErrorCode.EMAIL_NOT_CONFIGURED,
        'Email delivery is not configured',
      );
    }

    const email = dto.email.trim().toLowerCase();
    const cooldownKey = `${this.passwordRecoveryCooldownKeyPrefix}${email}`;
    const coolingDown = await this.cacheManager.get<boolean>(cooldownKey);
    if (coolingDown) {
      return { ok: true };
    }

    let user: UserEntity;
    try {
      user = await this.usersService.findOneBy({ email });
    } catch (error) {
      if (
        (error instanceof AppException &&
          error.code === ApiErrorCode.USER_NOT_FOUND) ||
        error instanceof NotFoundException
      ) {
        // Same response shape; still apply cooldown to limit probing.
        await this.cacheManager.set(
          cooldownKey,
          true,
          passwordRecoveryRequestCooldownMs,
        );
        return { ok: true };
      }
      throw error;
    }

    if (user.deletedAt) {
      await this.cacheManager.set(
        cooldownKey,
        true,
        passwordRecoveryRequestCooldownMs,
      );
      return { ok: true };
    }

    const ttlMs = await this.settingsService.getValue(
      ESettingKey.PASSWORD_RECOVERY_CODE_TTL,
    );
    const code = this.generateRecoveryCode();
    const codeHash = await this.hashService.hash(code);
    const now = new Date();

    const unusedCodes = await this.recoveryCodeRepo.find({
      user: user.id,
      usedAt: null,
    });
    for (const existing of unusedCodes) {
      this.recoveryCodeRepo.assign(existing, { usedAt: now });
      this.em.persist(existing);
    }

    const recoveryCode = this.recoveryCodeRepo.create({
      user,
      codeHash,
      attempts: 0,
      expiresAt: new Date(now.getTime() + ttlMs),
      usedAt: null,
    });
    this.em.persist(recoveryCode);
    await this.em.flush();

    const ttlMinutes = Math.max(1, Math.round(ttlMs / 60_000));
    try {
      await this.mailService.sendMail({
        to: user.email,
        subject: 'Password recovery code',
        text: `Your Konvoez password recovery code is ${code}. It expires in ${ttlMinutes} minute(s). If you did not request this, you can ignore this email.`,
        html: `<p>Your Konvoez password recovery code is <strong>${code}</strong>.</p><p>It expires in ${ttlMinutes} minute(s).</p><p>If you did not request this, you can ignore this email.</p>`,
      });
    } catch (error) {
      this.recoveryCodeRepo.assign(recoveryCode, { usedAt: new Date() });
      this.em.persist(recoveryCode);
      await this.em.flush();
      throw error;
    }

    await this.cacheManager.set(
      cooldownKey,
      true,
      passwordRecoveryRequestCooldownMs,
    );

    return { ok: true };
  }

  async confirmPasswordRecovery(
    dto: IPasswordRecoveryConfirm,
  ): Promise<{ ok: true }> {
    const email = dto.email.trim().toLowerCase();
    let user: UserEntity;
    try {
      user = await this.usersService.findOneBy({ email });
    } catch (error) {
      if (
        (error instanceof AppException &&
          error.code === ApiErrorCode.USER_NOT_FOUND) ||
        error instanceof NotFoundException
      ) {
        throw AppException.badRequest(
          ApiErrorCode.AUTH_RECOVERY_CODE_INVALID,
          'Invalid or expired recovery code',
        );
      }
      throw error;
    }

    if (user.deletedAt) {
      throw AppException.badRequest(
        ApiErrorCode.AUTH_RECOVERY_CODE_INVALID,
        'Invalid or expired recovery code',
      );
    }

    const candidates = await this.recoveryCodeRepo.find(
      {
        user: user.id,
        usedAt: null,
        expiresAt: { $gt: new Date() },
        attempts: { $lt: passwordRecoveryMaxAttempts },
      },
      { orderBy: { createdAt: 'DESC' } },
    );

    let matched: PasswordRecoveryCodeEntity | null = null;
    for (const candidate of candidates) {
      const reserved = await this.recoveryCodeRepo.nativeUpdate(
        {
          id: candidate.id,
          usedAt: null,
          attempts: { $lt: passwordRecoveryMaxAttempts },
        },
        { attempts: raw('attempts + 1') },
      );
      if (reserved === 0) {
        continue;
      }

      const ok = await this.hashService.verify(dto.code, candidate.codeHash);
      if (ok) {
        const consumed = await this.recoveryCodeRepo.nativeUpdate(
          { id: candidate.id, usedAt: null },
          { usedAt: new Date() },
        );
        if (consumed > 0) {
          candidate.usedAt = new Date();
          matched = candidate;
          break;
        }
        continue;
      }

      await this.recoveryCodeRepo.nativeUpdate(
        {
          id: candidate.id,
          usedAt: null,
          attempts: { $gte: passwordRecoveryMaxAttempts },
        },
        { usedAt: new Date() },
      );
    }

    if (!matched) {
      throw AppException.badRequest(
        ApiErrorCode.AUTH_RECOVERY_CODE_INVALID,
        'Invalid or expired recovery code',
      );
    }

    user.emailVerified = true;
    user.pendingEmail = null;
    this.em.persist(user);
    await this.em.flush();

    await this.usersService.setPassword(user.id, dto.password);

    await this.verifiedMailerService.sendNotification(user, {
      subject: 'Password reset',
      text: 'The password for your Konvoez account has been reset successfully.',
      html: '<p>The password for your Konvoez account has been reset successfully.</p>',
    });

    return { ok: true };
  }

  signToken(userId: number, sv: number, type: 'access' | 'refresh'): string {
    const payload: AuthJWTData = {
      type,
      userId,
      sv,
    };
    return this.jwt.sign(payload, {
      secret: this.appService.JWT_SECRET,
      expiresIn: this.tokenTtlSeconds(type),
      algorithm: 'HS256',
    });
  }

  setAuthCookies(userId: number, sessionVersion: number, res: Response): void {
    const accessToken = this.signToken(userId, sessionVersion, 'access');
    const refreshToken = this.signToken(userId, sessionVersion, 'refresh');
    res.cookie(
      ACCESS_TOKEN_KEY,
      accessToken,
      this.cookieOptions('access', true),
    );
    res.cookie(
      REFRESH_TOKEN_KEY,
      refreshToken,
      this.cookieOptions('refresh', true),
    );
  }

  clearAuthCookies(res: Response): void {
    res.clearCookie(ACCESS_TOKEN_KEY, this.cookieOptions('access', false));
    res.clearCookie(REFRESH_TOKEN_KEY, this.cookieOptions('refresh', false));
  }

  async startTwoFactorChallenge(userId: number, res: Response): Promise<void> {
    const pendingId = crypto.randomBytes(32).toString('base64url');
    const sha256PendingId = crypto
      .createHash('sha256')
      .update(pendingId)
      .digest('hex');
    const cacheKey = get2faPendingCacheKey(sha256PendingId);

    await this.cacheManager.set(cacheKey, userId, TWO_FACTOR_PENDING_TTL_MS);

    res.cookie(TWO_FACTOR_TOKEN_KEY, pendingId, {
      ...this.baseCookieOptions(),
      maxAge: TWO_FACTOR_PENDING_TTL_MS,
    });
  }

  async completeTwoFactorLogin(
    pendingId: string,
    code: string,
  ): Promise<{ user: GetUserFullDto; sessionVersion: number }> {
    const sha256PendingId = crypto
      .createHash('sha256')
      .update(pendingId)
      .digest('hex');
    const cacheKey = get2faPendingCacheKey(sha256PendingId);

    const userId = await this.cacheManager.get<number>(cacheKey);
    if (!userId) {
      throw AppException.unauthorized(
        ApiErrorCode.UNAUTHORIZED,
        'Unauthorized',
      );
    }

    const { user, sessionVersion } = await this.requireActiveUser(userId);
    await this.twoFactorService.verifyLoginCode(userId, code);
    await this.cacheManager.del(cacheKey);
    const loggedInUser = await this.recordLogin(user);

    return { user: loggedInUser, sessionVersion };
  }

  async recordLogin(user: GetUserFullDto): Promise<GetUserFullDto> {
    const now = new Date();
    await this.usersService.updateLastLoginAt(user.id, now);
    return {
      ...user,
      lastLoginAt: now,
      lastSeenAt: now,
    };
  }

  clearTwoFactorPendingCookie(res: Response): void {
    res.clearCookie(TWO_FACTOR_TOKEN_KEY, this.baseCookieOptions());
  }

  verifyToken(
    token: string,
    type: AuthJWTData['type'],
  ): AuthJWTData & { exp: number; iat: number } {
    let data: (AuthJWTData & { exp?: number; iat?: number }) | undefined;
    try {
      data = this.jwt.verify<AuthJWTData & { exp?: number; iat?: number }>(
        token,
        {
          secret: this.appService.JWT_SECRET,
          algorithms: ['HS256'],
        },
      );
    } catch (error) {
      if (error instanceof JsonWebTokenError) {
        throw AppException.unauthorized(
          ApiErrorCode.UNAUTHORIZED,
          'Unauthorized',
        );
      }
      throw error;
    }
    if (
      !data ||
      data.type !== type ||
      typeof data.exp !== 'number' ||
      typeof data.sv !== 'number'
    ) {
      throw AppException.unauthorized(
        ApiErrorCode.UNAUTHORIZED,
        'Unauthorized',
      );
    }
    return data as AuthJWTData & { exp: number; iat: number };
  }

  hasAllPermissions(
    user: GetUserFullDto,
    permissions: readonly EPermission[],
  ): Promise<boolean> {
    return this.permissionsFacade.hasAllPermissions(user, permissions);
  }

  /**
   * Get current user info by access token
   * @param req request
   * @returns
   */
  async getMe(req: Request): Promise<GetUserFullDto> {
    const accessToken = req.cookies?.[ACCESS_TOKEN_KEY];
    if (!accessToken) {
      throw AppException.unauthorized(
        ApiErrorCode.UNAUTHORIZED,
        'Unauthorized',
      );
    }

    return await this.getUserFromAccessToken(accessToken);
  }

  async verifyAccessSession(req: Request): Promise<void> {
    const accessToken = req.cookies?.[ACCESS_TOKEN_KEY];
    if (!accessToken) {
      throw AppException.unauthorized(
        ApiErrorCode.UNAUTHORIZED,
        'Unauthorized',
      );
    }

    const res = this.verifyToken(accessToken, 'access');
    await this.requireActiveSession(res.userId, res.sv);
  }

  @OnEvent(UsersDomainEvents.USER_SESSIONS_REVOKED)
  @OnEvent(UsersDomainEvents.USER_DELETED)
  async handleUserSessionInvalidated(payload: { id: number }): Promise<void> {
    await this.sessionStateMutex.runExclusive(payload.id, () =>
      this.cacheManager.del(this.getSessionStateCacheKey(payload.id)),
    );
  }

  @OnEvent(UsersDomainEvents.USER_UPDATED)
  async handleUserUpdated(payload: IUserSafe): Promise<void> {
    if (payload.deletedAt) {
      await this.sessionStateMutex.runExclusive(payload.id, () =>
        this.cacheManager.del(this.getSessionStateCacheKey(payload.id)),
      );
    }
  }

  async getUserFromAccessToken(accessToken: string): Promise<GetUserFullDto> {
    const res = this.verifyToken(accessToken, 'access');
    const { user } = await this.requireActiveUser(res.userId, res.sv);
    return user;
  }

  async getActiveUserById(userId: number): Promise<GetUserFullDto> {
    const { user } = await this.requireActiveUser(userId);
    return user;
  }

  async resolveRefreshToken(
    refreshToken: string,
  ): Promise<{ user: GetUserFullDto; sessionVersion: number }> {
    const data = this.verifyToken(refreshToken, 'refresh');
    return await this.requireActiveUser(data.userId, data.sv);
  }

  async getUserFromRawCookies(
    cookies: string | null | undefined,
  ): Promise<GetUserFullDto | null> {
    if (!cookies) {
      return null;
    }
    const parsedCookies = cookie.parse(cookies);
    const accessToken = parsedCookies[ACCESS_TOKEN_KEY];
    if (!accessToken) {
      return null;
    }
    return await this.getUserFromAccessToken(accessToken);
  }

  private async checkAndGenerateOwnerToken(): Promise<void> {
    const count = await this.usersService.count();
    if (count === 0) {
      const token = crypto.randomBytes(16).toString('hex');
      await this.cacheManager.set(
        this.ownerSetupTokenCacheKey,
        token,
        this.ownerSetupTokenTtl,
      );
      this.logger.warn(`
================================================================================
[OWNER SETUP] Fresh installation detected! No users exist in the database.
[OWNER SETUP] One-time registration token for OWNER account (valid for 5 minutes):
${token}
[OWNER SETUP] If the token expires, restart the instance to generate a new one.
================================================================================
`);
    }
  }

  private generateRecoveryCode(): string {
    const max = 10 ** passwordRecoveryCodeLength;
    const num = crypto.randomInt(0, max);
    return num.toString().padStart(passwordRecoveryCodeLength, '0');
  }

  generateVerificationCode(): string {
    const max = 10 ** emailVerificationCodeLength;
    const num = crypto.randomInt(0, max);
    return num.toString().padStart(emailVerificationCodeLength, '0');
  }

  async sendVerificationCodeToEmail(
    user: UserEntity,
    email: string,
  ): Promise<void> {
    if (!this.mailService.isConfigured) {
      return;
    }
    const normalizedEmail = email.trim().toLowerCase();
    const code = this.generateVerificationCode();
    const codeHash = await this.hashService.hash(code);
    const now = new Date();

    const em = this.em.fork();
    const repo = em.getRepository(EmailVerificationCodeEntity);
    const unusedCodes = await repo.find({
      user: user.id,
      usedAt: null,
    });
    for (const existing of unusedCodes) {
      repo.assign(existing, { usedAt: now });
    }

    const verificationCode = repo.create({
      user: em.getReference(UserEntity, user.id),
      email: normalizedEmail,
      codeHash,
      attempts: 0,
      expiresAt: new Date(now.getTime() + emailVerificationCodeDefaultTtl),
      usedAt: null,
    });
    em.persist(verificationCode);
    await em.flush();

    const ttlMinutes = Math.max(
      1,
      Math.round(emailVerificationCodeDefaultTtl / 60_000),
    );
    try {
      await this.mailService.sendMail({
        to: normalizedEmail,
        subject: 'Email verification code',
        text: `Your Konvoez verification code is ${code}. It expires in ${ttlMinutes} minute(s). If you did not request this, you can ignore this email.`,
        html: `<p>Your Konvoez verification code is <strong>${code}</strong>.</p><p>It expires in ${ttlMinutes} minute(s).</p><p>If you did not request this, you can ignore this email.</p>`,
      });
    } catch (error) {
      repo.assign(verificationCode, { usedAt: new Date() });
      await em.flush();
      throw error;
    }

    const userCooldownKey = `${this.emailVerificationCooldownKeyPrefix}${user.id}`;
    await this.cacheManager.set(
      userCooldownKey,
      true,
      emailVerificationRequestCooldownMs,
    );
  }

  async isUserCoolingDown(userId: number): Promise<boolean> {
    const key = `${this.emailVerificationCooldownKeyPrefix}${userId}`;
    return Boolean(await this.cacheManager.get(key));
  }

  async verifyCodeForUser(
    userId: number,
    email: string,
    code: string,
  ): Promise<boolean> {
    const candidates = await this.emailVerificationCodeRepo.find(
      {
        user: userId,
        email: email.trim().toLowerCase(),
        usedAt: null,
        expiresAt: { $gt: new Date() },
        attempts: { $lt: emailVerificationMaxAttempts },
      },
      { orderBy: { createdAt: 'DESC' } },
    );

    for (const candidate of candidates) {
      const reserved = await this.emailVerificationCodeRepo.nativeUpdate(
        {
          id: candidate.id,
          usedAt: null,
          attempts: { $lt: emailVerificationMaxAttempts },
        },
        { attempts: raw('attempts + 1') },
      );
      if (reserved === 0) {
        continue;
      }

      const ok = await this.hashService.verify(code, candidate.codeHash);
      if (ok) {
        const consumed = await this.emailVerificationCodeRepo.nativeUpdate(
          { id: candidate.id, usedAt: null },
          { usedAt: new Date() },
        );
        if (consumed > 0) {
          return true;
        }
        continue;
      }

      await this.emailVerificationCodeRepo.nativeUpdate(
        {
          id: candidate.id,
          usedAt: null,
          attempts: { $gte: emailVerificationMaxAttempts },
        },
        { usedAt: new Date() },
      );
    }
    return false;
  }

  async cancelPendingVerificationCodes(userId: number): Promise<void> {
    const unused = await this.emailVerificationCodeRepo.find({
      user: userId,
      usedAt: null,
    });
    const now = new Date();
    for (const code of unused) {
      this.emailVerificationCodeRepo.assign(code, { usedAt: now });
      this.em.persist(code);
    }
    await this.em.flush();
  }

  private async requireActiveSession(
    userId: number,
    sessionVersion: number,
  ): Promise<void> {
    await this.sessionStateMutex.runExclusive(userId, async () => {
      const cacheKey = this.getSessionStateCacheKey(userId);
      let cached = await this.cacheManager.get<{ sessionVersion: number }>(
        cacheKey,
      );
      if (!cached) {
        const state = await this.usersService.findSessionState(userId);
        if (!state || state.deletedAt) {
          throw AppException.unauthorized(
            ApiErrorCode.UNAUTHORIZED,
            'Unauthorized',
          );
        }
        cached = { sessionVersion: state.sessionVersion };
        await this.cacheManager.set(
          cacheKey,
          cached,
          this.sessionStateCacheTtlMs,
        );
      }
      if (cached.sessionVersion !== sessionVersion) {
        throw AppException.unauthorized(
          ApiErrorCode.UNAUTHORIZED,
          'Unauthorized',
        );
      }
    });
  }

  private getSessionStateCacheKey(userId: number): string {
    return `${this.sessionStateCacheKeyPrefix}${userId}`;
  }

  private async requireActiveUser(
    userId: number,
    sessionVersion?: number,
  ): Promise<{ user: GetUserFullDto; sessionVersion: number }> {
    let user: UserEntity;
    try {
      user = await this.usersService.findOneBy({
        id: userId,
      });
    } catch (error) {
      if (
        error instanceof AppException &&
        error.code === ApiErrorCode.USER_NOT_FOUND
      ) {
        throw AppException.unauthorized(
          ApiErrorCode.UNAUTHORIZED,
          'Unauthorized',
        );
      }
      throw error;
    }
    if (user.deletedAt) {
      throw AppException.unauthorized(
        ApiErrorCode.UNAUTHORIZED,
        'Unauthorized',
      );
    }
    if (
      sessionVersion !== undefined &&
      user.sessionVersion !== sessionVersion
    ) {
      throw AppException.unauthorized(
        ApiErrorCode.UNAUTHORIZED,
        'Unauthorized',
      );
    }
    const fullDto = await this.usersService.toFullDtoWithPermissions(user);
    return { user: fullDto, sessionVersion: user.sessionVersion };
  }

  private async emitUserCreated(user: UserEntity): Promise<GetUserFullDto> {
    const publicDto = await this.usersService.toSafeDtoWithPermissions(user);
    emitUsersDomainEvent(
      this.eventEmitter,
      UsersDomainEvents.USER_CREATED,
      publicDto,
    );
    return this.usersService.toFullDto(user, publicDto.permissions);
  }

  private async createUser(
    dto: AuthRegisterDto,
    isOwner: boolean,
  ): Promise<UserEntity> {
    const usernameTaken = await this.usersService.isUsernameTaken(dto.username);
    if (usernameTaken) {
      throw AppException.conflict(
        ApiErrorCode.AUTH_USERNAME_TAKEN,
        'Username already taken',
      );
    }

    const emailTaken = await this.usersService.isEmailTaken(dto.email);
    if (emailTaken) {
      throw AppException.conflict(
        ApiErrorCode.AUTH_EMAIL_TAKEN,
        'Email already taken',
      );
    }

    const anyUser = (await this.usersService.count()) > 0;
    if (!anyUser && !isOwner) {
      throw AppException.forbidden(
        ApiErrorCode.AUTH_SETUP_REQUIRED,
        'Initial setup required: first user must be registered as OWNER with a valid setup token',
      );
    }

    const passwordHash = await this.hashService.hash(dto.password);
    return this.usersService.create({
      username: dto.username,
      fullname: dto.fullname,
      email: dto.email,
      passwordHash,
      isOwner,
    });
  }

  private tokenTtlSeconds(type: 'access' | 'refresh'): number {
    const minutes =
      type === 'access'
        ? this.appService.ACCESS_TTL
        : this.appService.REFRESH_TTL;
    return minutes * 60;
  }

  private baseCookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      sameSite: this.appService.COOKIE_SAME_SITE,
      secure: this.appService.COOKIE_SECURE,
      domain: this.appService.COOKIE_DOMAIN,
      path: '/',
    };
  }

  private cookieOptions(
    type: 'access' | 'refresh',
    withMaxAge = false,
  ): CookieOptions {
    const options: CookieOptions = this.baseCookieOptions();
    if (withMaxAge) {
      options.maxAge = this.tokenTtlSeconds(type) * 1000;
    }
    return options;
  }
}

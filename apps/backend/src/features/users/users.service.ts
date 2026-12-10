import { randomBytes } from 'node:crypto';
import { InjectRepository } from '@mikro-orm/nestjs';
import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { EntityManager, EntityRepository, FilterQuery } from '@mikro-orm/core';
import {
  ApiErrorCode,
  EPermission,
  FALLBACK_LANGUAGE,
  TLanguage,
  userAvatarKeyRegexp,
} from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { ensureRequestContext } from '@shared/utils/request-context.util';
import { HashService } from '@shared/services/hash.service';
import {
  FileServiceInjectionToken,
  USER_AVATARS_BUCKET,
  type FileService,
} from '@shared/services/file.service';
import { UsersDomainEvents, emitUsersDomainEvent } from './users.events';
import { MessageEntity } from '../chat/chat.entity';
import { UserEntity } from './users.entity';
import { GetUserSafeDto, GetUserFullDto } from './users.dto';
import { PermissionsFacade } from '../permissions/permissions.facade';
import type { RoleEntity } from '../roles/roles.entity';
import { VerifiedMailerService } from '@shared/services/verified-mailer.service';

@Injectable()
export class UsersService {
  private readonly em!: EntityManager;

  constructor(
    @InjectRepository(UserEntity)
    private readonly repo: EntityRepository<UserEntity>,
    private readonly hashService: HashService,
    @Inject(FileServiceInjectionToken)
    private readonly fileService: FileService,
    private readonly eventEmitter: EventEmitter2,
    private readonly permissionsFacade: PermissionsFacade,
    private readonly verifiedMailerService: VerifiedMailerService,
  ) {
    this.em = this.repo.getEntityManager();
  }

  async findOne(id: number): Promise<UserEntity> {
    return ensureRequestContext(this.em, async () => {
      const user = await this.repo.findOne({ id }, { populate: ['roles'] });
      if (!user) {
        throw AppException.notFound(
          ApiErrorCode.USER_NOT_FOUND,
          'User not found',
        );
      }
      return user;
    });
  }

  async findOneAsSafeDto(id: number): Promise<GetUserSafeDto> {
    const user = await this.findOne(id);
    return this.toSafeDtoWithPermissions(user);
  }

  async findOneBy(where: Partial<UserEntity>): Promise<UserEntity> {
    const em = this.em.fork();
    const user = await em.findOne(UserEntity, where, { populate: ['roles'] });
    if (!user) {
      throw AppException.notFound(
        ApiErrorCode.USER_NOT_FOUND,
        'User not found',
      );
    }
    return user;
  }

  async isUsernameTaken(username: string, exceptId?: number): Promise<boolean> {
    return this.isTaken(
      exceptId == null ? { username } : { username, id: { $ne: exceptId } },
    );
  }

  async isEmailTaken(email: string, exceptId?: number): Promise<boolean> {
    return this.isTaken(
      exceptId == null ? { email } : { email, id: { $ne: exceptId } },
    );
  }

  async create(data: {
    username: string;
    fullname: string;
    email: string;
    passwordHash: string;
    isOwner: boolean;
  }): Promise<UserEntity> {
    return ensureRequestContext(this.em, async () => {
      const user = this.repo.create(
        {
          username: data.username,
          fullname: data.fullname,
          email: data.email,
          password: data.passwordHash,
          isOwner: data.isOwner,
        },
        { persist: true },
      );
      await this.em.flush();
      return user;
    });
  }

  async save(user: UserEntity): Promise<void> {
    await ensureRequestContext(this.em, async () => {
      this.em.persist(user);
      await this.em.flush();
    });
  }

  async findSessionState(id: number): Promise<{
    id: number;
    deletedAt: Date | null;
    sessionVersion: number;
  } | null> {
    const em = this.em.fork();
    const user = await em.findOne(
      UserEntity,
      { id },
      { fields: ['id', 'deletedAt', 'sessionVersion'] },
    );
    if (!user) {
      return null;
    }
    return {
      id: user.id,
      deletedAt: user.deletedAt ?? null,
      sessionVersion: user.sessionVersion,
    };
  }

  async findOneByUsernameOrEmail(login: string): Promise<UserEntity> {
    const em = this.em.fork();
    const user = await em.findOne(
      UserEntity,
      {
        $or: [{ username: login }, { email: login.toLowerCase() }],
      },
      { populate: ['roles'] },
    );
    if (!user) {
      throw AppException.notFound(
        ApiErrorCode.USER_NOT_FOUND,
        'User not found',
      );
    }
    return user;
  }

  async findOneByAsSafeDto(
    where: Partial<UserEntity>,
  ): Promise<GetUserSafeDto> {
    const user = await this.findOneBy(where);
    return this.toSafeDtoWithPermissions(user);
  }

  async findAll(): Promise<UserEntity[]> {
    return ensureRequestContext(this.em, async () => {
      return this.repo.findAll({ populate: ['roles'] });
    });
  }

  async findAllAsSafeDto(): Promise<GetUserSafeDto[]> {
    const users = await this.findAll();
    return Promise.all(
      users.map((user) => this.toSafeDtoWithPermissions(user)),
    );
  }

  async findByIds(ids: number[]): Promise<UserEntity[]> {
    return ensureRequestContext(this.em, async () => {
      if (!ids.length) {
        return [];
      }
      return this.repo.find({ id: { $in: ids } });
    });
  }

  async findMentionCandidates(options: {
    everyone: boolean;
    userIds: number[];
    roleIds: number[];
  }): Promise<UserEntity[]> {
    return ensureRequestContext(this.em, async () => {
      if (options.everyone) {
        return this.repo.find({ deletedAt: null }, { populate: ['roles'] });
      }

      const orConditions: FilterQuery<UserEntity>[] = [];
      if (options.userIds.length > 0) {
        orConditions.push({ id: { $in: options.userIds } });
      }
      if (options.roleIds.length > 0) {
        orConditions.push({ roles: { $in: options.roleIds } });
      }

      if (orConditions.length === 0) {
        return [];
      }

      return this.repo.find(
        {
          deletedAt: null,
          $or: orConditions,
        },
        { populate: ['roles'] },
      );
    });
  }

  async updateUserRoles(
    user: UserEntity,
    roles: RoleEntity[],
  ): Promise<UserEntity> {
    return ensureRequestContext(this.em, async () => {
      user.roles.set(roles);
      this.em.persist(user);
      await this.em.flush();

      const publicDto = await this.toSafeDtoWithPermissions(user);
      emitUsersDomainEvent(
        this.eventEmitter,
        UsersDomainEvents.USER_UPDATED,
        publicDto,
      );
      emitUsersDomainEvent(
        this.eventEmitter,
        UsersDomainEvents.USER_PERMISSIONS_CHANGED,
        { userIds: [user.id] },
      );

      return user;
    });
  }

  async count(): Promise<number> {
    const em = this.em.fork();
    return em.count(UserEntity);
  }

  async revokeSessions(user: UserEntity): Promise<number> {
    return ensureRequestContext(this.em, async () => {
      user.sessionVersion = (user.sessionVersion ?? 0) + 1;
      this.em.persist(user);
      await this.em.flush();
      emitUsersDomainEvent(
        this.eventEmitter,
        UsersDomainEvents.USER_SESSIONS_REVOKED,
        { id: user.id },
      );
      return user.sessionVersion;
    });
  }

  async setPassword(
    userOrId: number | UserEntity,
    password: string,
  ): Promise<UserEntity> {
    return ensureRequestContext(this.em, async () => {
      const user =
        typeof userOrId === 'number' ? await this.findOne(userOrId) : userOrId;
      const passwordHash = await this.hashService.hash(password);
      this.repo.assign(user, { password: passwordHash });
      await this.revokeSessions(user);
      return user;
    });
  }

  async anonymizeLoaded(user: UserEntity): Promise<GetUserFullDto> {
    const originalEmail = user.email;
    const originalEmailVerified = user.emailVerified;
    const previousAvatar = user.avatar;
    const password = await this.hashService.hash(
      randomBytes(24).toString('base64url'),
    );
    this.repo.assign(user, {
      username: `deleted-${user.id}`,
      fullname: 'Deleted user',
      email: `deleted-${user.id}@users.invalid`,
      avatar: null,
      password,
      deletedAt: user.deletedAt ?? new Date(),
      twoFactorSecret: null,
      twoFactorEnabledAt: null,
      twoFactorLastStep: null,
      emailVerified: false,
      pendingEmail: null,
    });
    await this.revokeSessions(user);
    await this.deleteStoredFile(previousAvatar, USER_AVATARS_BUCKET);
    const publicDto = this.toSafeDto(user);
    emitUsersDomainEvent(
      this.eventEmitter,
      UsersDomainEvents.USER_UPDATED,
      publicDto,
    );

    if (originalEmailVerified) {
      await this.verifiedMailerService.sendNotification(
        { email: originalEmail, emailVerified: true },
        {
          subject: 'Account deactivated',
          text: 'Your Konvoez account has been deleted and anonymized.',
          html: '<p>Your Konvoez account has been deleted and anonymized.</p>',
        },
      );
    }

    return this.toFullDto(user);
  }

  async removeLoaded(id: number): Promise<void> {
    const files = await this.em.transactional(async (em) => {
      const user = await em.findOne(UserEntity, { id });
      if (!user) {
        throw AppException.notFound(
          ApiErrorCode.USER_NOT_FOUND,
          'User not found',
        );
      }

      const email = user.email;
      const emailVerified = user.emailVerified;

      const messageFilter: FilterQuery<MessageEntity>[] = [
        { sender: id },
        { recipient: id },
      ];
      const messages = await em.find(
        MessageEntity,
        { $or: messageFilter },
        { fields: ['id'] },
      );
      const messageIds = messages.map((message) => message.id);

      if (messageIds.length > 0) {
        await em.nativeUpdate(
          MessageEntity,
          { replyToId: { $in: messageIds } },
          { replyToId: null },
        );
        await em.nativeDelete(MessageEntity, { id: { $in: messageIds } });
      }

      em.remove(user);
      await em.flush();

      return {
        avatar: user.avatar,
        email,
        emailVerified,
      };
    });

    await this.deleteStoredFile(files.avatar, USER_AVATARS_BUCKET);
    emitUsersDomainEvent(this.eventEmitter, UsersDomainEvents.USER_DELETED, {
      id,
    });
    emitUsersDomainEvent(
      this.eventEmitter,
      UsersDomainEvents.USER_SESSIONS_REVOKED,
      { id },
    );

    if (files.emailVerified && files.email) {
      await this.verifiedMailerService.sendNotification(
        { email: files.email, emailVerified: true },
        {
          subject: 'Account permanently deleted',
          text: 'Your Konvoez account and associated data have been permanently deleted.',
          html: '<p>Your Konvoez account and associated data have been permanently deleted.</p>',
        },
      );
    }
  }

  toSafeDto(user: UserEntity, permissions?: EPermission[]): GetUserSafeDto {
    const roles = user.roles?.isInitialized?.()
      ? user.roles.getItems().map((r) => ({
          id: r.id,
          name: r.name,
          color: r.color ?? null,
          priority: r.priority,
          mentionable: r.mentionable,
        }))
      : [];

    const effectivePermissions =
      permissions ?? (user.isOwner ? Object.values(EPermission) : []);

    return {
      id: user.id,
      username: user.username,
      fullname: user.fullname,
      isOwner: user.isOwner,
      roles,
      permissions: effectivePermissions,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      avatar: user.avatar,
      avatarUrl: this.getAvatarUrl(user.avatar),
      deletedAt: user.deletedAt ?? null,
      lastSeenAt: user.lastSeenAt ?? null,
    };
  }

  toFullDto(user: UserEntity, permissions?: EPermission[]): GetUserFullDto {
    return {
      ...this.toSafeDto(user, permissions),
      email: user.email,
      twoFactorEnabled: user.twoFactorEnabledAt != null,
      emailVerified: user.emailVerified ?? false,
      pendingEmail: user.pendingEmail ?? null,
      language: (user.language as TLanguage) ?? null,
      lastDetectedLocale: user.lastDetectedLocale ?? FALLBACK_LANGUAGE,
      lastLoginAt: user.lastLoginAt ?? null,
    };
  }

  async updateLastDetectedLocale(
    userId: number,
    locale: string,
  ): Promise<void> {
    const em = this.em.fork();
    await em.nativeUpdate(
      UserEntity,
      { id: userId },
      { lastDetectedLocale: locale },
    );
  }

  async updateLastSeenAt(
    userId: number,
    date: Date = new Date(),
  ): Promise<void> {
    const em = this.em.fork();
    await em.nativeUpdate(UserEntity, { id: userId }, { lastSeenAt: date });
  }

  async updateLastLoginAt(
    userId: number,
    date: Date = new Date(),
  ): Promise<void> {
    const em = this.em.fork();
    await em.nativeUpdate(
      UserEntity,
      { id: userId },
      { lastLoginAt: date, lastSeenAt: date },
    );
  }

  async setTwoFactorSecret(
    user: UserEntity,
    secret: string,
  ): Promise<UserEntity> {
    return ensureRequestContext(this.em, async () => {
      this.repo.assign(user, {
        twoFactorSecret: secret,
        twoFactorEnabledAt: null,
        twoFactorLastStep: null,
      });
      this.em.persist(user);
      await this.em.flush();
      return user;
    });
  }

  async enableTwoFactor(user: UserEntity, step: number): Promise<UserEntity> {
    return ensureRequestContext(this.em, async () => {
      this.repo.assign(user, {
        twoFactorEnabledAt: new Date(),
        twoFactorLastStep: step,
      });
      this.em.persist(user);
      await this.em.flush();
      return user;
    });
  }

  async clearTwoFactor(user: UserEntity): Promise<UserEntity> {
    return ensureRequestContext(this.em, async () => {
      this.repo.assign(user, {
        twoFactorSecret: null,
        twoFactorEnabledAt: null,
        twoFactorLastStep: null,
      });
      this.em.persist(user);
      await this.em.flush();
      return user;
    });
  }

  async touchTwoFactorStep(
    user: UserEntity,
    step: number,
  ): Promise<UserEntity> {
    return ensureRequestContext(this.em, async () => {
      this.repo.assign(user, {
        twoFactorLastStep: step,
      });
      this.em.persist(user);
      await this.em.flush();
      return user;
    });
  }

  async toSafeDtoWithPermissions(user: UserEntity): Promise<GetUserSafeDto> {
    if (!user.roles?.isInitialized?.()) {
      await this.em.populate(user, ['roles']);
    }
    const permissions = await this.permissionsFacade.getUserPermissions(user);
    return this.toSafeDto(user, permissions);
  }

  async toFullDtoWithPermissions(user: UserEntity): Promise<GetUserFullDto> {
    if (!user.roles?.isInitialized?.()) {
      await this.em.populate(user, ['roles']);
    }
    const permissions = await this.permissionsFacade.getUserPermissions(user);
    return this.toFullDto(user, permissions);
  }

  async findOneAsFullDto(id: number): Promise<GetUserFullDto> {
    const user = await this.findOne(id);
    return this.toFullDtoWithPermissions(user);
  }

  async findOneByAsFullDto(
    where: Partial<UserEntity>,
  ): Promise<GetUserFullDto> {
    const user = await this.findOneBy(where);
    return this.toFullDtoWithPermissions(user);
  }

  async findAllAsFullDto(): Promise<GetUserFullDto[]> {
    const users = await this.findAll();
    return Promise.all(
      users.map((user) => this.toFullDtoWithPermissions(user)),
    );
  }

  getAvatarUrl(key: string | null | undefined): string | null {
    return key ? `/api/v1/users/avatar/stream?key=${key}` : null;
  }

  private async isTaken(where: FilterQuery<UserEntity>): Promise<boolean> {
    const em = this.em.fork();
    const existing = await em.findOne(UserEntity, where, { fields: ['id'] });
    return existing != null;
  }

  private async deleteStoredFile(
    key: string | null | undefined,
    bucket: string,
  ): Promise<void> {
    if (!key || !userAvatarKeyRegexp.test(key)) {
      return;
    }
    await this.fileService.delete(key, bucket);
  }
}

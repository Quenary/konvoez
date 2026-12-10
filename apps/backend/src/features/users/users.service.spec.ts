jest.mock('@mikro-orm/nestjs', () => ({
  InjectRepository: () => () => undefined,
}));
jest.mock('@mikro-orm/core', () => {
  const createProxy = (): unknown =>
    new Proxy(() => createProxy(), {
      get: () => createProxy(),
      apply: () => createProxy(),
    });
  return {
    defineEntity: () => ({
      class: class {},
      setClass: () => undefined,
      addHook: () => undefined,
    }),
    p: createProxy(),
    Cascade: {},
    EntityManager: class EntityManager {},
  };
});

import { ApiErrorCode } from '@konvoez/shared';
import { UsersService } from './users.service';
import { UserEntity } from './users.entity';
import { HashService } from '@shared/services/hash.service';
import { MessageEntity } from '../chat/chat.entity';
import {
  USER_AVATARS_BUCKET,
  type FileService,
} from '@shared/services/file.service';
import type { EntityManager, EntityRepository } from '@mikro-orm/core';
import { UsersDomainEvents } from './users.events';
import { VerifiedMailerService } from '@shared/services/verified-mailer.service';

describe('UsersService', () => {
  let service: UsersService;
  let mockRepo: jest.Mocked<EntityRepository<UserEntity>>;
  let mockEm: jest.Mocked<EntityManager>;
  let mockForkedEm: jest.Mocked<EntityManager>;
  let hashService: jest.Mocked<HashService>;
  let fileService: jest.Mocked<FileService>;
  let eventEmitter: { emit: jest.Mock };
  let verifiedMailerService: jest.Mocked<
    Pick<VerifiedMailerService, 'sendNotification'>
  >;

  const mockUser: UserEntity = {
    id: 1,
    username: 'test_user',
    password: 'hashed_password',
    fullname: 'Test User',
    email: 'test@example.com',
    isOwner: false,
    sessionVersion: 0,
    avatar: null,
    deletedAt: null,
    createdAt: new Date(),
    updatedAt: null,
  } as unknown as UserEntity;

  beforeEach(() => {
    mockForkedEm = {
      count: jest.fn().mockResolvedValue(1),
      findOne: jest.fn().mockResolvedValue(mockUser),
      nativeUpdate: jest.fn().mockResolvedValue(1),
    } as unknown as jest.Mocked<EntityManager>;

    mockEm = {
      fork: jest.fn().mockReturnValue(mockForkedEm),
      flush: jest.fn().mockResolvedValue(undefined),
      persist: jest.fn(),
      populate: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn(),
      nativeUpdate: jest.fn().mockResolvedValue(0),
      nativeDelete: jest.fn().mockResolvedValue(0),
      transactional: jest.fn(
        async (callback: (em: EntityManager) => Promise<unknown>) =>
          callback(mockEm),
      ),
    } as unknown as jest.Mocked<EntityManager>;

    mockRepo = {
      getEntityManager: jest.fn().mockReturnValue(mockEm),
      findOne: jest.fn(),
      findAll: jest.fn().mockResolvedValue([mockUser]),
      create: jest.fn().mockReturnValue(mockUser),
      assign: jest
        .fn()
        .mockImplementation((entity, data) => Object.assign(entity, data)),
    } as unknown as jest.Mocked<EntityRepository<UserEntity>>;

    hashService = {
      hash: jest.fn().mockResolvedValue('hashed_new_password'),
      verify: jest.fn(),
    } as unknown as jest.Mocked<HashService>;

    fileService = {
      delete: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<FileService>;

    eventEmitter = { emit: jest.fn() };
    verifiedMailerService = {
      sendNotification: jest.fn().mockResolvedValue(undefined),
    };
    const permissionsFacade = {
      getUserPermissions: jest.fn().mockResolvedValue([]),
      getDefaultPermissions: jest.fn().mockResolvedValue([]),
      findRolesByIds: jest.fn().mockResolvedValue([]),
      hasPermission: jest.fn().mockResolvedValue(true),
      hasAllPermissions: jest.fn().mockResolvedValue(true),
    };

    service = new UsersService(
      mockRepo,
      hashService,
      fileService,
      eventEmitter as never,
      permissionsFacade as never,
      verifiedMailerService as unknown as VerifiedMailerService,
    );
  });

  describe('findOne', () => {
    it('should return user if found', async () => {
      mockRepo.findOne.mockResolvedValueOnce(mockUser);
      const result = await service.findOne(1);
      expect(result).toBe(mockUser);
    });

    it('should throw NotFoundException if user not found', async () => {
      mockRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.findOne(999)).rejects.toMatchObject({
        code: ApiErrorCode.USER_NOT_FOUND,
      });
    });
  });

  describe('findOneByUsernameOrEmail', () => {
    it('should look up by username and lowercased email', async () => {
      mockForkedEm.findOne.mockResolvedValueOnce(mockUser);

      const result = await service.findOneByUsernameOrEmail('Test_User');

      expect(mockForkedEm.findOne).toHaveBeenCalledWith(
        UserEntity,
        {
          $or: [{ username: 'Test_User' }, { email: 'test_user' }],
        },
        { populate: ['roles'] },
      );
      expect(result).toBe(mockUser);
    });

    it('should lowercase mixed-case email login for email branch', async () => {
      mockForkedEm.findOne.mockResolvedValueOnce(mockUser);

      await service.findOneByUsernameOrEmail('User@Example.COM');

      expect(mockForkedEm.findOne).toHaveBeenCalledWith(
        UserEntity,
        {
          $or: [
            { username: 'User@Example.COM' },
            { email: 'user@example.com' },
          ],
        },
        { populate: ['roles'] },
      );
    });

    it('should throw NotFoundException when no user matches', async () => {
      mockForkedEm.findOne.mockResolvedValueOnce(null);

      await expect(
        service.findOneByUsernameOrEmail('missing'),
      ).rejects.toMatchObject({
        code: ApiErrorCode.USER_NOT_FOUND,
      });
    });
  });

  describe('toSafeDto', () => {
    it('should map deletedAt and lastSeenAt and omit email, twoFactorEnabled, and lastLoginAt', () => {
      const deletedAt = new Date('2026-09-30T12:00:00.000Z');
      const lastSeenAt = new Date('2026-09-29T10:00:00.000Z');
      const lastLoginAt = new Date('2026-09-29T09:00:00.000Z');
      const dto = service.toSafeDto({
        ...mockUser,
        deletedAt,
        lastSeenAt,
        lastLoginAt,
        twoFactorSecret: 'enc_secret',
        twoFactorEnabledAt: new Date(),
        twoFactorLastStep: 100,
      } as UserEntity);

      expect(dto.deletedAt).toEqual(deletedAt);
      expect(dto.lastSeenAt).toEqual(lastSeenAt);
      expect(dto).not.toHaveProperty('lastLoginAt');
      expect(dto).not.toHaveProperty('password');
      expect(dto).not.toHaveProperty('email');
      expect(dto).not.toHaveProperty('sessionVersion');
      expect(dto).not.toHaveProperty('twoFactorEnabled');
      expect(dto).not.toHaveProperty('twoFactorSecret');
      expect(dto).not.toHaveProperty('twoFactorEnabledAt');
      expect(dto).not.toHaveProperty('twoFactorLastStep');
    });
  });

  describe('toFullDto', () => {
    it('should include email, twoFactorEnabled, lastSeenAt, and lastLoginAt for self and admin responses', () => {
      const dto = service.toFullDto(mockUser);

      expect(dto.email).toBe('test@example.com');
      expect(dto.twoFactorEnabled).toBe(false);
      expect(dto.language).toBeNull();
      expect(dto.lastDetectedLocale).toBe('en');
      expect(dto.lastSeenAt).toBeNull();
      expect(dto.lastLoginAt).toBeNull();
      expect(dto).not.toHaveProperty('password');
      expect(dto).not.toHaveProperty('sessionVersion');
      expect(dto).not.toHaveProperty('twoFactorSecret');

      const lastSeenAt = new Date('2026-09-29T10:00:00.000Z');
      const lastLoginAt = new Date('2026-09-29T09:00:00.000Z');
      const enabledDto = service.toFullDto({
        ...mockUser,
        twoFactorEnabledAt: new Date(),
        language: 'ru',
        lastDetectedLocale: 'ru-RU',
        lastSeenAt,
        lastLoginAt,
      } as UserEntity);
      expect(enabledDto.twoFactorEnabled).toBe(true);
      expect(enabledDto.language).toBe('ru');
      expect(enabledDto.lastDetectedLocale).toBe('ru-RU');
      expect(enabledDto.lastSeenAt).toEqual(lastSeenAt);
      expect(enabledDto.lastLoginAt).toEqual(lastLoginAt);
    });
  });

  describe('updateLastDetectedLocale', () => {
    it('should natively update lastDetectedLocale for given user', async () => {
      await service.updateLastDetectedLocale(10, 'ru-RU');

      expect(mockEm.fork).toHaveBeenCalled();
      expect(mockForkedEm.nativeUpdate).toHaveBeenCalledWith(
        UserEntity,
        { id: 10 },
        { lastDetectedLocale: 'ru-RU' },
      );
    });
  });

  describe('updateLastSeenAt', () => {
    it('should natively update lastSeenAt for given user', async () => {
      const date = new Date('2026-10-01T12:00:00.000Z');
      await service.updateLastSeenAt(10, date);

      expect(mockEm.fork).toHaveBeenCalled();
      expect(mockForkedEm.nativeUpdate).toHaveBeenCalledWith(
        UserEntity,
        { id: 10 },
        { lastSeenAt: date },
      );
    });
  });

  describe('updateLastLoginAt', () => {
    it('should natively update lastLoginAt and lastSeenAt for given user', async () => {
      const date = new Date('2026-10-01T12:00:00.000Z');
      await service.updateLastLoginAt(10, date);

      expect(mockEm.fork).toHaveBeenCalled();
      expect(mockForkedEm.nativeUpdate).toHaveBeenCalledWith(
        UserEntity,
        { id: 10 },
        { lastLoginAt: date, lastSeenAt: date },
      );
    });
  });

  describe('updateUserRoles', () => {
    it('should set roles, persist, flush, and emit USER_UPDATED and USER_PERMISSIONS_CHANGED', async () => {
      const mockSet = jest.fn();
      const roles = [
        {
          id: 2,
          name: 'Moderator',
          priority: 10,
          mentionable: true,
          color: null,
        },
      ] as never[];
      const target = {
        ...mockUser,
        id: 5,
        roles: {
          set: mockSet,
          isInitialized: () => true,
          getItems: () => roles,
        },
      } as unknown as UserEntity;

      const result = await service.updateUserRoles(target, roles);

      expect(result).toBe(target);
      expect(mockSet).toHaveBeenCalledWith(roles);
      expect(mockEm.persist).toHaveBeenCalledWith(target);
      expect(mockEm.flush).toHaveBeenCalled();
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        UsersDomainEvents.USER_UPDATED,
        expect.objectContaining({ id: 5 }),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        UsersDomainEvents.USER_PERMISSIONS_CHANGED,
        { userIds: [5] },
      );
    });
  });

  describe('revokeSessions', () => {
    it('should increment sessionVersion, persist, flush, and emit USER_SESSIONS_REVOKED', async () => {
      const target = { ...mockUser, id: 10, sessionVersion: 3 } as UserEntity;

      const newVersion = await service.revokeSessions(target);

      expect(newVersion).toBe(4);
      expect(target.sessionVersion).toBe(4);
      expect(mockEm.persist).toHaveBeenCalledWith(target);
      expect(mockEm.flush).toHaveBeenCalled();
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        UsersDomainEvents.USER_SESSIONS_REVOKED,
        { id: 10 },
      );
    });
  });

  describe('setPassword', () => {
    it('should hash password, revoke sessions, and return user', async () => {
      mockRepo.findOne.mockResolvedValueOnce(mockUser);

      const result = await service.setPassword(1, 'NewPass123!');

      expect(hashService.hash).toHaveBeenCalledWith('NewPass123!');
      expect(mockRepo.assign).toHaveBeenCalledWith(
        mockUser,
        expect.objectContaining({ password: 'hashed_new_password' }),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        UsersDomainEvents.USER_SESSIONS_REVOKED,
        { id: 1 },
      );
      expect(result).toBe(mockUser);
    });
  });

  describe('anonymizeLoaded', () => {
    it('should replace identity fields and keep the user row', async () => {
      const target = {
        ...mockUser,
        id: 5,
        email: 'user5@example.com',
        emailVerified: true,
        avatar: 'avatar-key',
        sessionVersion: 0,
      } as UserEntity;

      const result = await service.anonymizeLoaded(target);

      expect(mockRepo.assign).toHaveBeenCalledWith(target, {
        username: 'deleted-5',
        fullname: 'Deleted user',
        email: 'deleted-5@users.invalid',
        avatar: null,
        password: 'hashed_new_password',
        deletedAt: expect.any(Date),
        twoFactorSecret: null,
        twoFactorEnabledAt: null,
        twoFactorLastStep: null,
        emailVerified: false,
        pendingEmail: null,
      });
      expect(target.sessionVersion).toBe(1);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        UsersDomainEvents.USER_SESSIONS_REVOKED,
        { id: 5 },
      );
      expect(mockEm.remove).not.toHaveBeenCalled();
      expect(fileService.delete).toHaveBeenCalledWith(
        'avatar-key',
        USER_AVATARS_BUCKET,
      );
      expect(result.isOwner).toBe(false);
      expect(result.email).toBe('deleted-5@users.invalid');
      expect(verifiedMailerService.sendNotification).toHaveBeenCalledWith(
        { email: 'user5@example.com', emailVerified: true },
        expect.objectContaining({ subject: 'Account deactivated' }),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        UsersDomainEvents.USER_UPDATED,
        expect.objectContaining({ id: 5, isOwner: false }),
      );
      const emitted = eventEmitter.emit.mock.calls.find(
        (call) => call[0] === UsersDomainEvents.USER_UPDATED,
      )?.[1];
      expect(emitted).not.toHaveProperty('email');
    });

    it('should not delete avatar file if avatar key contains path traversal', async () => {
      const target = {
        ...mockUser,
        id: 6,
        email: 'user6@example.com',
        emailVerified: false,
        avatar: '../attachments/secret.png',
      } as UserEntity;

      await service.anonymizeLoaded(target);

      expect(fileService.delete).not.toHaveBeenCalled();
    });
  });

  describe('removeLoaded', () => {
    it('should delete the user and their direct messages, and clean up avatar file', async () => {
      const target = {
        ...mockUser,
        id: 5,
        email: 'user5@example.com',
        emailVerified: true,
        avatar: 'avatar-key',
      } as UserEntity;
      const messageId = new Uint8Array(16);
      mockEm.findOne.mockResolvedValueOnce(target);
      mockEm.find.mockResolvedValueOnce([{ id: messageId }] as never);

      await service.removeLoaded(5);

      expect(verifiedMailerService.sendNotification).toHaveBeenCalledWith(
        { email: 'user5@example.com', emailVerified: true },
        expect.objectContaining({ subject: 'Account permanently deleted' }),
      );

      expect(mockEm.find).toHaveBeenCalledWith(
        MessageEntity,
        {
          $or: [{ sender: 5 }, { recipient: 5 }],
        },
        { fields: ['id'] },
      );
      expect(mockEm.nativeUpdate).toHaveBeenCalledWith(
        MessageEntity,
        { replyToId: { $in: [messageId] } },
        { replyToId: null },
      );
      expect(mockEm.nativeDelete).toHaveBeenCalledWith(MessageEntity, {
        id: { $in: [messageId] },
      });
      expect(mockEm.remove).toHaveBeenCalledWith(target);
      expect(fileService.delete).toHaveBeenCalledWith(
        'avatar-key',
        USER_AVATARS_BUCKET,
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        UsersDomainEvents.USER_DELETED,
        { id: 5 },
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        UsersDomainEvents.USER_SESSIONS_REVOKED,
        { id: 5 },
      );
    });

    it('should handle user deletion when user has no messages', async () => {
      const target = {
        ...mockUser,
        id: 5,
        avatar: null,
      } as UserEntity;
      mockEm.findOne.mockResolvedValueOnce(target);
      mockEm.find.mockResolvedValueOnce([]);

      await service.removeLoaded(5);

      expect(mockEm.find).toHaveBeenCalledWith(
        MessageEntity,
        {
          $or: [{ sender: 5 }, { recipient: 5 }],
        },
        { fields: ['id'] },
      );
      expect(mockEm.nativeDelete).not.toHaveBeenCalled();
      expect(mockEm.remove).toHaveBeenCalledWith(target);
      expect(fileService.delete).not.toHaveBeenCalled();
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        UsersDomainEvents.USER_DELETED,
        { id: 5 },
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        UsersDomainEvents.USER_SESSIONS_REVOKED,
        { id: 5 },
      );
    });
  });

  describe('findSessionState', () => {
    it('queries only id, deletedAt, and sessionVersion without populating roles', async () => {
      mockForkedEm.findOne.mockResolvedValueOnce({
        id: 5,
        deletedAt: null,
        sessionVersion: 3,
      });

      const result = await service.findSessionState(5);

      expect(mockForkedEm.findOne).toHaveBeenCalledWith(
        UserEntity,
        { id: 5 },
        { fields: ['id', 'deletedAt', 'sessionVersion'] },
      );
      expect(result).toEqual({
        id: 5,
        deletedAt: null,
        sessionVersion: 3,
      });
    });

    it('returns null when user is not found', async () => {
      mockForkedEm.findOne.mockResolvedValueOnce(null);

      await expect(service.findSessionState(999)).resolves.toBeNull();
    });
  });

  describe('create and uniqueness', () => {
    it('creates a user with the already hashed password', async () => {
      mockRepo.create.mockReturnValueOnce(mockUser);

      const created = await service.create({
        username: 'new_user',
        fullname: 'New User',
        email: 'new@example.com',
        passwordHash: 'hashed_password',
        isOwner: false,
      });

      expect(mockRepo.create).toHaveBeenCalledWith(
        {
          username: 'new_user',
          fullname: 'New User',
          email: 'new@example.com',
          password: 'hashed_password',
          isOwner: false,
        },
        { persist: true },
      );
      expect(mockEm.persist).not.toHaveBeenCalled();
      expect(mockEm.flush).toHaveBeenCalled();
      expect(created).toBe(mockUser);
    });

    it('saves an existing user in the request context', async () => {
      await service.save(mockUser);

      expect(mockEm.persist).toHaveBeenCalledWith(mockUser);
      expect(mockEm.flush).toHaveBeenCalled();
    });

    it('reports a taken username, including when another id is excluded', async () => {
      mockForkedEm.findOne.mockResolvedValueOnce(mockUser);
      await expect(service.isUsernameTaken('test_user')).resolves.toBe(true);
      expect(mockForkedEm.findOne).toHaveBeenCalledWith(
        UserEntity,
        { username: 'test_user' },
        { fields: ['id'] },
      );

      mockForkedEm.findOne.mockResolvedValueOnce(null);
      await expect(service.isUsernameTaken('test_user', 1)).resolves.toBe(
        false,
      );
      expect(mockForkedEm.findOne).toHaveBeenCalledWith(
        UserEntity,
        { username: 'test_user', id: { $ne: 1 } },
        { fields: ['id'] },
      );
    });

    it('reports a taken email', async () => {
      mockForkedEm.findOne.mockResolvedValueOnce(null);
      await expect(service.isEmailTaken('free@example.com')).resolves.toBe(
        false,
      );
      expect(mockForkedEm.findOne).toHaveBeenCalledWith(
        UserEntity,
        { email: 'free@example.com' },
        { fields: ['id'] },
      );
    });
  });
});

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
    raw: (sql: string) => sql,
    UniqueConstraintViolationException: class UniqueConstraintViolationException extends Error {},
  };
});

import { AppException } from '@shared/errors/app.exception';
import { TextRoomsService } from './text-rooms.service';
import {
  MessageEntity,
  MessageMentionEntity,
  MessageReadEntity,
  MessageReactionEntity,
  MessageSearchTokenEntity,
  MessageDraftEntity,
  PinnedMessageEntity,
} from './text-rooms.entity';
import { UsersService } from '../users/users.service';
import { RoomsFacade } from '../rooms/rooms.facade';
import { SecretBoxService } from '@shared/services/secret-box.service';
import { SearchTokenService } from '@shared/services/search-token.service';
import {
  EntityRepository,
  EntityManager,
  UniqueConstraintViolationException,
} from '@mikro-orm/core';
import { parse, v7, stringify as uuidStringify } from 'uuid';
import { ConflictException } from '@nestjs/common';
import { GetUserSafeDto } from '../users/users.dto';
import { UserEntity } from '../users/users.entity';
import {
  ApiErrorCode,
  EAttachmentKind,
  EMessageKind,
  EPermission,
  ESettingKey,
  IAttachment,
} from '@konvoez/shared';
import { AttachmentsService } from '../attachments/attachments.service';
import { SettingsService } from '../settings/settings.service';
import { TextRoomsDomainEvents } from './text-rooms.events';
import { CHAT_DRAFT_PURPOSE } from '@shared/master-key/master-key.registry';
import { MentionsService } from './mentions.service';
import { RoomEntity } from '../rooms/rooms.entity';
import { ReadAllDto } from './text-rooms.dto';

describe('TextRoomsService', () => {
  let service: TextRoomsService;
  let messageRepository: jest.Mocked<EntityRepository<MessageEntity>>;
  let messageReadRepository: jest.Mocked<EntityRepository<MessageReadEntity>>;
  let messageReactionRepository: jest.Mocked<
    EntityRepository<MessageReactionEntity>
  >;
  let messageMentionRepository: jest.Mocked<
    EntityRepository<MessageMentionEntity>
  >;
  let pinnedMessageRepository: jest.Mocked<
    EntityRepository<PinnedMessageEntity>
  >;
  let draftRepository: jest.Mocked<EntityRepository<MessageDraftEntity>>;
  let usersService: jest.Mocked<UsersService>;
  let roomsFacade: jest.Mocked<RoomsFacade>;
  let secretBoxService: jest.Mocked<SecretBoxService>;
  let searchTokenService: jest.Mocked<SearchTokenService>;
  let mentionsService: jest.Mocked<MentionsService>;
  let eventEmitter: { emit: jest.Mock };
  let em: jest.Mocked<EntityManager>;
  let connection: { execute: jest.Mock };
  let dbPlatformName: string;
  let attachmentsService: {
    findAttachedByMessageIds: jest.Mock;
    claimForMessage: jest.Mock;
  };
  let settingsService: { getValue: jest.Mock };

  const mockUser: GetUserSafeDto = {
    id: 1,
    username: 'test_user',
    fullname: 'Test User',
    isOwner: false,
    roles: [],
    permissions: [EPermission.SEND_MESSAGES, EPermission.USE_ATTACHMENTS],
    avatarUrl: null,
    createdAt: new Date(),
    updatedAt: null,
  };

  beforeEach(() => {
    dbPlatformName = 'SqlitePlatform';
    connection = {
      execute: jest.fn().mockResolvedValue({ affectedRows: 1, insertId: 1 }),
    };

    em = {
      getConnection: jest.fn().mockReturnValue(connection),
      getPlatform: jest.fn(() => ({
        constructor: { name: dbPlatformName },
      })),
      flush: jest.fn().mockResolvedValue(undefined),
      populate: jest.fn().mockResolvedValue(undefined),
      persist: jest.fn(),
      remove: jest.fn(),
      clear: jest.fn(),
      getReference: jest.fn().mockImplementation((_entityName, id) => ({ id })),
      getRepository: jest.fn(),
      create: jest.fn().mockImplementation((_entityName, data) => data),
      nativeDelete: jest.fn().mockResolvedValue(1),
      transactional: jest.fn(async (work: (tx: EntityManager) => unknown) =>
        work(em),
      ),
      createQueryBuilder: jest.fn().mockImplementation(() => ({
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        having: jest.fn().mockReturnThis(),
        toRaw: jest.fn().mockReturnValue('raw-search-subquery'),
      })),
    } as unknown as jest.Mocked<EntityManager>;

    messageRepository = {
      getEntityManager: jest.fn().mockReturnValue(em),
      find: jest.fn(),
      findOne: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      assign: jest.fn(),
      remove: jest.fn(),
      createQueryBuilder: jest.fn().mockImplementation(() => ({
        select: jest.fn().mockReturnThis(),
        join: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue([]),
      })),
    } as unknown as jest.Mocked<EntityRepository<MessageEntity>>;

    messageReadRepository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      create: jest.fn().mockImplementation((data) => data),
      createQueryBuilder: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        toRaw: jest.fn().mockReturnValue('raw-read-subquery'),
      }),
    } as unknown as jest.Mocked<EntityRepository<MessageReadEntity>>;

    messageReactionRepository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      create: jest.fn().mockImplementation((data) => data),
      assign: jest.fn(),
      remove: jest.fn(),
    } as unknown as jest.Mocked<EntityRepository<MessageReactionEntity>>;

    messageMentionRepository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      create: jest.fn().mockImplementation((data) => data),
      createQueryBuilder: jest.fn().mockImplementation(() => ({
        select: jest.fn().mockReturnThis(),
        join: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue([]),
      })),
    } as unknown as jest.Mocked<EntityRepository<MessageMentionEntity>>;

    pinnedMessageRepository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((data) => data),
      count: jest.fn().mockResolvedValue(0),
    } as unknown as jest.Mocked<EntityRepository<PinnedMessageEntity>>;

    draftRepository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation((data) => data),
    } as unknown as jest.Mocked<EntityRepository<MessageDraftEntity>>;

    usersService = {
      findOne: jest.fn(),
      toSafeDto: jest.fn(),
      toSafeDtoWithPermissions: jest.fn().mockImplementation(async (u) => ({
        id: u.id,
        username: u.username,
        isOwner: false,
        roles: [],
        permissions: [],
      })),
    } as unknown as jest.Mocked<UsersService>;

    roomsFacade = {
      assertCanAccessRoom: jest.fn().mockResolvedValue({
        id: 10,
        name: 'general',
        isPrivate: false,
      } as RoomEntity),
      getAccessibleRoomIds: jest.fn().mockResolvedValue(new Set([10])),
      canAccessRoom: jest.fn().mockReturnValue(true),
    } as unknown as jest.Mocked<RoomsFacade>;

    mentionsService = {
      resolve: jest.fn().mockResolvedValue({
        effective: { userIds: [], roleIds: [], everyone: false },
        recipientIds: [],
        recipients: [],
      }),
      replace: jest.fn().mockResolvedValue([]),
      renderPlainPreview: jest.fn().mockReturnValue('preview'),
    } as unknown as jest.Mocked<MentionsService>;

    secretBoxService = {
      encrypt: jest.fn().mockReturnValue('v1:boxed'),
      decrypt: jest.fn().mockReturnValue('Decrypted content'),
    } as unknown as jest.Mocked<SecretBoxService>;
    searchTokenService = {
      hash: jest.fn().mockReturnValue('hashedToken'),
    } as unknown as jest.Mocked<SearchTokenService>;

    eventEmitter = { emit: jest.fn() };
    attachmentsService = {
      findAttachedByMessageIds: jest.fn().mockResolvedValue(new Map()),
      claimForMessage: jest.fn().mockResolvedValue(undefined),
    };
    settingsService = {
      getValue: jest.fn().mockImplementation(async (key: ESettingKey) => {
        if (key === ESettingKey.ATTACHMENTS_ENABLED) {
          return true;
        }
        if (key === ESettingKey.ATTACHMENTS_MAX_FILES_PER_MESSAGE) {
          return 10;
        }
        if (key === ESettingKey.MAX_PINNED_MESSAGES) {
          return 0;
        }
        return null;
      }),
    };
    em.getRepository.mockImplementation((entity: unknown) => {
      if (entity === PinnedMessageEntity) {
        return pinnedMessageRepository as unknown as EntityRepository<object>;
      }
      if (entity === MessageDraftEntity) {
        return draftRepository as unknown as EntityRepository<object>;
      }
      return messageRepository as unknown as EntityRepository<object>;
    });

    service = new TextRoomsService(
      messageRepository,
      messageReadRepository,
      messageReactionRepository,
      messageMentionRepository,
      pinnedMessageRepository,
      draftRepository,
      usersService,
      roomsFacade,
      secretBoxService,
      searchTokenService,
      eventEmitter as never,
      attachmentsService as unknown as AttachmentsService,
      settingsService as unknown as SettingsService,
      mentionsService,
    );
  });

  describe('create', () => {
    it('creates a direct message addressed to the sender (self message) with isRead=true and without push notification', async () => {
      usersService.findOne.mockResolvedValue({
        id: mockUser.id,
        username: mockUser.username,
      } as unknown as UserEntity);

      const msgId = parse(v7());
      const mockCreated = {
        id: msgId,
        sender: { id: mockUser.id, username: mockUser.username },
        room: null,
        recipient: { id: mockUser.id },
        createdAt: new Date(),
        updatedAt: null,
        content: 'v1:boxed',
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;

      messageRepository.create.mockReturnValue(mockCreated);

      const result = await service.create(mockUser, {
        attachmentIds: [],
        content: 'Note to self',
        roomId: null,
        recipientId: mockUser.id,
      });

      expect(result.content).toBe('Decrypted content');
      expect(result.senderId).toBe(mockUser.id);
      expect(result.recipientId).toBe(mockUser.id);
      expect(result.isRead).toBe(true);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_CREATED,
        expect.objectContaining({
          recipientId: mockUser.id,
          senderId: mockUser.id,
          isRead: true,
        }),
      );
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.DIRECT_MESSAGE_CREATED,
        expect.anything(),
      );
    });

    it('should create a room message successfully', async () => {
      const roomId = 10;

      const msgId = parse(v7());
      const mockCreated = {
        id: msgId,
        sender: { id: 1, username: 'test_user' },
        room: { id: roomId },
        recipient: null,
        createdAt: new Date(),
        updatedAt: null,
        content: 'v1:boxed',
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;

      messageRepository.create.mockReturnValue(mockCreated);

      const result = await service.create(mockUser, {
        attachmentIds: [],
        content: 'Hello World',
        roomId,
        recipientId: null,
      });

      expect(result.content).toBe('Decrypted content');
      expect(result.senderUsername).toBe('test_user');
      expect(result.roomId).toBe(roomId);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_CREATED,
        result,
      );
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.DIRECT_MESSAGE_CREATED,
        expect.anything(),
      );
    });

    it('should emit a push notification event for a direct message', async () => {
      usersService.findOne.mockResolvedValue({
        id: 2,
        username: 'other_user',
      } as unknown as UserEntity);

      const msgId = parse(v7());
      const mockCreated = {
        id: msgId,
        sender: { id: 1, username: 'test_user' },
        room: null,
        recipient: { id: 2 },
        createdAt: new Date(),
        updatedAt: null,
        content: 'v1:boxed',
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;

      messageRepository.create.mockReturnValue(mockCreated);

      const result = await service.create(mockUser, {
        attachmentIds: [],
        content: 'Hello',
        roomId: null,
        recipientId: 2,
      });

      expect(result.recipientId).toBe(2);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.DIRECT_MESSAGE_CREATED,
        {
          recipientId: 2,
          senderId: 1,
          senderUsername: 'test_user',
          messagePreview: 'Decrypted content',
          messageId: uuidStringify(msgId),
        },
      );
    });

    it('should create a reply message and attach replyTarget', async () => {
      const roomId = 10;
      const targetId = v7();
      const targetEntity = {
        id: parse(targetId),
        sender: { id: 2, username: 'other_user' },
        room: { id: roomId },
        content: 'v1:boxed',
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(targetEntity);

      const newMsgId = parse(v7());
      const mockCreated = {
        id: newMsgId,
        sender: { id: 1, username: 'test_user' },
        room: { id: roomId },
        recipient: null,
        replyToId: parse(targetId),
        replyTo: targetEntity,
        createdAt: new Date(),
        updatedAt: null,
        content: 'v1:boxed',
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;

      messageRepository.create.mockReturnValue(mockCreated);

      const result = await service.create(mockUser, {
        attachmentIds: [],
        content: 'Reply message',
        roomId,
        recipientId: null,
        replyToId: targetId,
      });

      expect(result.replyTo).toEqual({
        id: uuidStringify(parse(targetId)),
        senderId: 2,
        senderUsername: 'other_user',
        content: 'Decrypted content',
        isDeleted: false,
      });
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.REPLY_CREATED,
        expect.objectContaining({
          recipientId: 2,
          senderId: mockUser.id,
          roomId,
          messagePreview: 'Decrypted content',
        }),
      );
    });

    it('should not emit REPLY_CREATED event on self-reply', async () => {
      const roomId = 10;
      const targetId = v7();
      const targetEntity = {
        id: parse(targetId),
        sender: { id: mockUser.id, username: mockUser.username },
        room: { id: roomId },
        content: 'v1:boxed',
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(targetEntity);

      const newMsgId = parse(v7());
      const mockCreated = {
        id: newMsgId,
        sender: { id: mockUser.id, username: mockUser.username },
        room: { id: roomId },
        recipient: null,
        replyToId: parse(targetId),
        replyTo: targetEntity,
        createdAt: new Date(),
        updatedAt: null,
        content: 'v1:boxed',
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;

      messageRepository.create.mockReturnValue(mockCreated);

      await service.create(mockUser, {
        attachmentIds: [],
        content: 'Self reply',
        roomId,
        recipientId: null,
        replyToId: targetId,
      });

      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.REPLY_CREATED,
        expect.anything(),
      );
    });

    it('should throw AppException if reply target message does not exist', async () => {
      messageRepository.findOne.mockResolvedValue(null);

      await expect(
        service.create(mockUser, {
          attachmentIds: [],
          content: 'Hello',
          roomId: 1,
          recipientId: null,
          replyToId: v7(),
        }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.REPLY_TARGET_NOT_FOUND,
      });
    });

    it('should throw AppException if reply target is in another room', async () => {
      const targetEntity = {
        id: parse(v7()),
        sender: { id: 2, username: 'other' },
        room: { id: 999 }, // different room
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(targetEntity);

      await expect(
        service.create(mockUser, {
          attachmentIds: [],
          content: 'Hello',
          roomId: 1,
          recipientId: null,
          replyToId: v7(),
        }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.REPLY_TARGET_FOREIGN,
      });
    });

    it('should generate and associate search token entities when creating message', async () => {
      const roomId = 10;

      const searchTokensAdd = jest.fn();
      const mockCreated = {
        id: parse(v7()),
        sender: { id: 1, username: 'test_user' },
        room: { id: roomId },
        recipient: null,
        createdAt: new Date(),
        updatedAt: null,
        content: 'v1:boxed',
        searchTokens: { add: searchTokensAdd },
      } as unknown as MessageEntity;

      messageRepository.create.mockReturnValue(mockCreated);

      await service.create(mockUser, {
        attachmentIds: [],
        content: '<p>Searchable message</p>',
        roomId,
        recipientId: null,
      });

      expect(searchTokenService.hash).toHaveBeenCalled();
      expect(em.create).toHaveBeenCalledWith(
        MessageSearchTokenEntity,
        expect.objectContaining({
          tokenHash: 'hashedToken',
          message: mockCreated,
        }),
      );
      expect(searchTokensAdd).toHaveBeenCalled();
      expect(em.flush).toHaveBeenCalled();
    });

    function createdMessage(roomId: number, clientId?: string): MessageEntity {
      return {
        id: parse(v7()),
        sender: { id: 1, username: 'test_user' },
        room: { id: roomId },
        recipient: null,
        clientId: clientId ? parse(clientId) : null,
        createdAt: new Date(),
        updatedAt: null,
        content: 'v1:boxed',
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;
    }

    it('returns the existing message for a duplicate clientId without a second event', async () => {
      const clientId = v7();
      const existing = createdMessage(10, clientId);
      messageRepository.findOne.mockResolvedValue(existing);
      const attachment: IAttachment = {
        id: v7(),
        kind: EAttachmentKind.FILE,
        name: 'notes.md',
        mime: 'application/octet-stream',
        size: 4,
        width: null,
        height: null,
        durationMs: null,
        url: '/api/v1/attachments/x/content',
        thumbnailUrl: null,
      };
      attachmentsService.findAttachedByMessageIds.mockResolvedValue(
        new Map([[uuidStringify(existing.id), [attachment]]]),
      );

      const result = await service.create(mockUser, {
        content: 'Hello',
        roomId: 10,
        recipientId: null,
        clientId,
        attachmentIds: [v7()],
      });

      expect(result.id).toBe(uuidStringify(existing.id));
      expect(result.clientId).toBe(clientId);
      expect(result.attachments).toEqual([attachment]);
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_CREATED,
        expect.anything(),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.DRAFT_UPDATED,
        expect.objectContaining({
          userId: mockUser.id,
          draft: expect.objectContaining({
            roomId: 10,
            recipientId: null,
            content: null,
            updatedAt: null,
          }),
        }),
      );
      expect(attachmentsService.claimForMessage).not.toHaveBeenCalled();
    });

    it('creates a new message when the same clientId belongs to another sender', async () => {
      const clientId = v7();
      messageRepository.findOne.mockResolvedValue(null);
      const created = createdMessage(10, clientId);
      messageRepository.create.mockReturnValue(created);

      await service.create(mockUser, {
        attachmentIds: [],
        content: 'Hello',
        roomId: 10,
        recipientId: null,
        clientId,
      });

      expect(messageRepository.findOne).toHaveBeenCalledWith(
        { sender: mockUser.id, clientId: parse(clientId) },
        expect.anything(),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_CREATED,
        expect.objectContaining({ clientId }),
      );
    });

    it('rejects a reused clientId aimed at a different chat', async () => {
      const clientId = v7();
      messageRepository.findOne.mockResolvedValue(createdMessage(99, clientId));

      await expect(
        service.create(mockUser, {
          attachmentIds: [],
          content: 'Hello',
          roomId: 10,
          recipientId: null,
          clientId,
        }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_CLIENT_ID_CONFLICT,
      });
    });

    it('returns the winner when a concurrent insert hits the unique index', async () => {
      const clientId = v7();
      const winner = createdMessage(10, clientId);
      messageRepository.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(winner);
      messageRepository.create.mockReturnValue(createdMessage(10, clientId));
      em.flush.mockRejectedValueOnce(
        new UniqueConstraintViolationException(new Error('unique')),
      );

      const result = await service.create(mockUser, {
        attachmentIds: [],
        content: 'Hello',
        roomId: 10,
        recipientId: null,
        clientId,
      });

      expect(result.id).toBe(uuidStringify(winner.id));
      expect(em.clear).toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_CREATED,
        expect.anything(),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.DRAFT_UPDATED,
        expect.objectContaining({
          userId: mockUser.id,
          draft: expect.objectContaining({ content: null, updatedAt: null }),
        }),
      );
    });

    it('deletes the author draft when the message is stored', async () => {
      const draft = { id: 7 };
      draftRepository.findOne.mockResolvedValue(draft);
      messageRepository.create.mockReturnValue(createdMessage(10));

      await service.create(mockUser, {
        content: 'Hello',
        roomId: 10,
        recipientId: null,
        attachmentIds: [],
      });

      expect(draftRepository.findOne).toHaveBeenCalledWith({
        user: mockUser.id,
        room: 10,
      });
      expect(em.remove).toHaveBeenCalledWith(draft);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.DRAFT_UPDATED,
        {
          userId: mockUser.id,
          draft: {
            roomId: 10,
            recipientId: null,
            content: null,
            updatedAt: null,
          },
        },
      );
    });

    it('rejects empty text without attachments', async () => {
      await expect(
        service.create(mockUser, {
          attachmentIds: [],
          content: '<p></p>',
          roomId: 10,
          recipientId: null,
        }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_EMPTY,
      });
      await expect(
        service.create(mockUser, {
          attachmentIds: [],
          content: '<p><br></p>',
          roomId: 10,
          recipientId: null,
        }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_EMPTY,
      });
    });

    it('creates a message that only has files', async () => {
      const roomId = 10;
      const attachmentId = v7();
      const created = createdMessage(roomId);
      messageRepository.create.mockReturnValue(created);
      const attachment: IAttachment = {
        id: attachmentId,
        kind: EAttachmentKind.FILE,
        name: 'notes.md',
        mime: 'application/octet-stream',
        size: 4,
        width: null,
        height: null,
        durationMs: null,
        url: '/api/v1/attachments/x/content',
        thumbnailUrl: null,
      };
      attachmentsService.findAttachedByMessageIds.mockResolvedValue(
        new Map([[uuidStringify(created.id), [attachment]]]),
      );

      const result = await service.create(mockUser, {
        content: '',
        roomId,
        recipientId: null,
        attachmentIds: [attachmentId],
      });

      expect(attachmentsService.claimForMessage).toHaveBeenCalledWith(
        em,
        mockUser.id,
        created.id,
        [attachmentId],
      );
      expect(result.attachments).toEqual([attachment]);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_CREATED,
        expect.objectContaining({ attachments: [attachment] }),
      );
    });

    it('rolls back when an attachment cannot be claimed', async () => {
      const attachmentId = v7();
      messageRepository.create.mockReturnValue(createdMessage(10));
      attachmentsService.claimForMessage.mockRejectedValue(
        new ConflictException({
          message: 'ATTACHMENTS_UNAVAILABLE',
          attachmentIds: [attachmentId],
        }),
      );

      await expect(
        service.create(mockUser, {
          content: '',
          roomId: 10,
          recipientId: null,
          attachmentIds: [attachmentId],
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('rejects more attachments than the setting allows', async () => {
      settingsService.getValue.mockImplementation(async (key: ESettingKey) => {
        if (key === ESettingKey.ATTACHMENTS_ENABLED) return true;
        if (key === ESettingKey.ATTACHMENTS_MAX_FILES_PER_MESSAGE) return 1;
        return null;
      });

      await expect(
        service.create(mockUser, {
          content: 'Hello',
          roomId: 10,
          recipientId: null,
          attachmentIds: [v7(), v7()],
        }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.ATTACHMENTS_TOO_MANY,
      });
    });

    it('throws when user cannot access the room', async () => {
      roomsFacade.assertCanAccessRoom.mockRejectedValueOnce(
        AppException.forbidden(
          ApiErrorCode.ROOM_ACCESS_DENIED,
          'Access to room is denied',
        ),
      );

      await expect(
        service.create(mockUser, {
          attachmentIds: [],
          content: 'Hello',
          roomId: 99,
          recipientId: null,
        }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.ROOM_ACCESS_DENIED,
      });
    });

    it('resolves mentions for room message and persists message_mentions rows', async () => {
      const roomId = 10;
      const created = createdMessage(roomId);
      messageRepository.create.mockImplementation(
        (data) =>
          ({
            ...created,
            ...data,
            sender: created.sender,
          }) as MessageEntity,
      );

      mentionsService.resolve.mockResolvedValueOnce({
        effective: { userIds: [2], roleIds: [5], everyone: false },
        recipientIds: [2, 3],
        recipients: [
          { userId: 2, types: ['username'] },
          { userId: 3, types: ['username'] },
        ],
        usersById: { 2: { username: 'user2' } },
        rolesById: { 5: { name: 'role5' } },
      });
      mentionsService.replace.mockResolvedValueOnce([2, 3]);
      mentionsService.renderPlainPreview.mockReturnValue(
        'Hey @user2 and @role5',
      );

      const result = await service.create(mockUser, {
        attachmentIds: [],
        content: 'Hey <@2> and <@&5>',
        roomId,
        recipientId: null,
      });

      expect(mentionsService.resolve).toHaveBeenCalledWith(
        mockUser,
        expect.objectContaining({ id: roomId }),
        'Hey <@2> and <@&5>',
      );
      expect(mentionsService.replace).toHaveBeenCalledWith(
        em,
        created.id,
        [2, 3],
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MENTION_CREATED,
        expect.objectContaining({
          recipients: [
            { userId: 2, types: ['username'] },
            { userId: 3, types: ['username'] },
          ],
          senderId: mockUser.id,
          senderUsername: mockUser.username,
          roomId,
          roomName: 'general',
          messageId: result.id,
          messagePreview: 'Hey @user2 and @role5',
        }),
      );
      expect(result.mentions).toEqual({
        userIds: [2],
        roleIds: [5],
        everyone: false,
      });
    });

    it('bypasses mentions resolution and storage for direct messages', async () => {
      usersService.findOne.mockResolvedValue({
        id: 2,
        username: 'bob',
      } as unknown as UserEntity);

      const msgId = parse(v7());
      const mockCreated = {
        id: msgId,
        sender: { id: mockUser.id, username: mockUser.username },
        room: null,
        recipient: { id: 2 },
        createdAt: new Date(),
        updatedAt: null,
        content: 'v1:boxed',
        mentions: { userIds: [], roleIds: [], everyone: false },
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;
      messageRepository.create.mockReturnValue(mockCreated);

      const result = await service.create(mockUser, {
        attachmentIds: [],
        content: 'DM with <@2> and @everyone',
        roomId: null,
        recipientId: 2,
      });

      expect(mentionsService.resolve).not.toHaveBeenCalled();
      expect(mentionsService.replace).not.toHaveBeenCalled();
      expect(result.mentions).toEqual({
        userIds: [],
        roleIds: [],
        everyone: false,
      });
    });
  });

  describe('list', () => {
    it('should list messages by roomId', async () => {
      const mockItem = {
        id: parse(v7()),
        sender: { id: 1, username: 'user1' },
        room: { id: 10 },
        recipient: null,
        createdAt: new Date(),
        updatedAt: null,
        content: 'v1:boxed',
      } as unknown as MessageEntity;

      messageRepository.find.mockResolvedValue([mockItem]);

      const result = await service.list(mockUser, {
        roomId: 10,
        recipientId: null,
        limit: 20,
        beforeId: null,
        afterId: null,
      });

      expect(result.items.length).toBe(1);
      expect(result.items[0].senderUsername).toBe('user1');
      expect(result.items[0].isRead).toBe(false);
      expect(messageReadRepository.find).toHaveBeenCalled();
    });

    it('should mark own message as read when another user has a read record', async () => {
      const msgId = parse(v7());
      const mockItem = {
        id: msgId,
        sender: { id: mockUser.id, username: mockUser.username },
        room: { id: 10 },
        recipient: null,
        createdAt: new Date(),
        updatedAt: null,
        content: 'v1:boxed',
      } as unknown as MessageEntity;

      messageRepository.find.mockResolvedValue([mockItem]);
      messageReadRepository.find.mockResolvedValue([
        {
          message: { id: msgId },
          reader: { id: 2 },
        } as unknown as MessageReadEntity,
      ]);

      const result = await service.list(mockUser, {
        roomId: 10,
        recipientId: null,
        limit: 20,
        beforeId: null,
        afterId: null,
      });

      expect(result.items[0].isRead).toBe(true);
    });

    it('should mark self messages as read without needing other readers', async () => {
      const msgId = parse(v7());
      const mockItem = {
        id: msgId,
        sender: { id: mockUser.id, username: mockUser.username },
        room: null,
        recipient: { id: mockUser.id },
        createdAt: new Date(),
        updatedAt: null,
        content: 'v1:boxed',
      } as unknown as MessageEntity;

      messageRepository.find.mockResolvedValue([mockItem]);
      messageReadRepository.find.mockResolvedValue([]);

      const result = await service.list(mockUser, {
        roomId: null,
        recipientId: mockUser.id,
        limit: 20,
        beforeId: null,
        afterId: null,
      });

      expect(result.items[0].isRead).toBe(true);
      expect(messageRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          sender: mockUser.id,
          recipient: mockUser.id,
        }),
        expect.anything(),
      );
    });

    it('should list messages around a target id', async () => {
      const targetUuid = v7();
      const targetItem = {
        id: parse(targetUuid),
        sender: { id: 2, username: 'target_user' },
        room: { id: 10 },
        recipient: null,
        createdAt: new Date('2026-01-02'),
        updatedAt: null,
        content: 'v1:boxed',
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(targetItem);
      messageRepository.find
        .mockResolvedValueOnce([]) // beforeItems
        .mockResolvedValueOnce([]); // afterItems

      const result = await service.list(mockUser, {
        roomId: 10,
        recipientId: null,
        aroundId: targetUuid,
        limit: 25,
        beforeId: null,
        afterId: null,
      });

      expect(result.items.length).toBe(1);
      expect(result.items[0].id).toBe(targetUuid);
    });

    it('should filter messages by search tokens when search parameter is provided', async () => {
      messageRepository.find.mockResolvedValue([]);
      searchTokenService.hash.mockImplementation(
        (trigram: string) => `hash:${trigram}`,
      );
      const tokenQuery = {
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        having: jest.fn().mockReturnThis(),
        toRaw: jest.fn().mockReturnValue('raw-search-subquery'),
      };
      em.createQueryBuilder.mockReturnValue(tokenQuery);

      await service.list(mockUser, {
        roomId: 10,
        recipientId: null,
        search: 'keyword',
        limit: 20,
        beforeId: null,
        afterId: null,
      });

      expect(em.createQueryBuilder).toHaveBeenCalledWith(
        MessageSearchTokenEntity,
        't',
      );
      expect(tokenQuery.where).toHaveBeenCalledWith({
        tokenHash: {
          $in: ['key', 'eyw', 'ywo', 'wor', 'ord'].map(
            (trigram) => `hash:${trigram}`,
          ),
        },
      });
      expect(tokenQuery.groupBy).toHaveBeenCalledWith('t.message');
      expect(tokenQuery.having).toHaveBeenCalledWith(
        'count(distinct t.token_hash) = ?',
        [5],
      );
      expect(messageRepository.find).toHaveBeenCalledWith(
        {
          room: 10,
          $and: [{ id: { $in: 'raw-search-subquery' } }],
        },
        expect.anything(),
      );
    });

    it('keeps the search constraint when paging with beforeId', async () => {
      messageRepository.find.mockResolvedValue([]);

      await service.list(mockUser, {
        roomId: 10,
        recipientId: null,
        search: 'keyword',
        limit: 20,
        beforeId: v7(),
        afterId: null,
      });

      expect(messageRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          room: 10,
          id: { $lt: expect.any(Uint8Array) },
          $and: [{ id: { $in: 'raw-search-subquery' } }],
        }),
        expect.anything(),
      );
    });

    it('should not add search filter if query produces no trigrams', async () => {
      messageRepository.find.mockResolvedValue([]);

      await service.list(mockUser, {
        roomId: 10,
        recipientId: null,
        search: 'hi',
        limit: 20,
        beforeId: null,
        afterId: null,
      });

      expect(messageRepository.find).toHaveBeenCalledWith(
        expect.not.objectContaining({
          $and: expect.anything(),
        }),
        expect.anything(),
      );
    });

    it('should list messages by recipientId for direct messages', async () => {
      messageRepository.find.mockResolvedValue([]);

      await service.list(mockUser, {
        roomId: null,
        recipientId: 2,
        limit: 20,
        beforeId: null,
        afterId: null,
      });

      expect(messageRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          $or: [
            { sender: mockUser.id, recipient: 2 },
            { sender: 2, recipient: mockUser.id },
          ],
        }),
        expect.anything(),
      );
    });

    it('should throw an Error if neither roomId nor recipientId is provided', async () => {
      await expect(
        service.list(mockUser, {
          roomId: null,
          recipientId: null,
          limit: 20,
          beforeId: null,
          afterId: null,
        }),
      ).rejects.toThrow('Either recipientId or chatRoomId must be provided');
    });

    it('throws when user cannot access the room', async () => {
      roomsFacade.assertCanAccessRoom.mockRejectedValueOnce(
        AppException.forbidden(
          ApiErrorCode.ROOM_ACCESS_DENIED,
          'Access to room is denied',
        ),
      );

      await expect(
        service.list(mockUser, {
          roomId: 99,
          recipientId: null,
          limit: 20,
          beforeId: null,
          afterId: null,
        }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.ROOM_ACCESS_DENIED,
      });
    });

    describe('unread anchor mode', () => {
      const makeMsg = (idStr: string, senderId = 2, createdAt = new Date()) =>
        ({
          id: parse(idStr),
          sender: { id: senderId, username: `user_${senderId}` },
          room: { id: 10 },
          recipient: null,
          createdAt,
          updatedAt: null,
          content: 'v1:boxed',
        }) as unknown as MessageEntity;

      it('never read, 50 unread -> 25 items, first is oldest unread, hasMoreBefore false, hasMoreAfter true, firstUnreadMessageId = first item', async () => {
        const anchorUuid = v7();
        const anchorMsg = makeMsg(anchorUuid, 2);
        messageRepository.findOne.mockResolvedValueOnce(anchorMsg);

        const unreadAfter = [
          anchorMsg,
          ...Array.from({ length: 25 }, () => makeMsg(v7(), 2)),
        ];

        messageRepository.find
          .mockResolvedValueOnce([]) // B: 0 before
          .mockResolvedValueOnce(unreadAfter); // C: 26 >= anchor

        const result = await service.list(mockUser, {
          roomId: 10,
          recipientId: null,
          limit: 25,
          beforeId: null,
          afterId: null,
        });

        expect(result.items.length).toBe(25);
        expect(result.items[0].id).toBe(anchorUuid);
        expect(result.hasMoreBefore).toBe(false);
        expect(result.hasMoreAfter).toBe(true);
        expect(result.firstUnreadMessageId).toBe(anchorUuid);
      });

      it('never read in DM -> anchors on peer message', async () => {
        const anchorUuid = v7();
        const anchorMsg = {
          ...makeMsg(anchorUuid, 2),
          room: null,
          recipient: { id: mockUser.id },
        } as unknown as MessageEntity;
        messageRepository.findOne.mockResolvedValueOnce(anchorMsg);

        const unreadAfter = [
          anchorMsg,
          ...Array.from({ length: 25 }, () => ({
            ...makeMsg(v7(), 2),
            room: null,
            recipient: { id: mockUser.id },
          })),
        ] as unknown as MessageEntity[];

        messageRepository.find
          .mockResolvedValueOnce([]) // B
          .mockResolvedValueOnce(unreadAfter); // C

        const result = await service.list(mockUser, {
          roomId: null,
          recipientId: 2,
          limit: 25,
          beforeId: null,
          afterId: null,
        });

        expect(result.items.length).toBe(25);
        expect(result.items[0].id).toBe(anchorUuid);
        expect(result.hasMoreBefore).toBe(false);
        expect(result.hasMoreAfter).toBe(true);
        expect(result.firstUnreadMessageId).toBe(anchorUuid);
      });

      it('40 read + 25 unread -> 12 read + 13 unread, both flags true', async () => {
        const anchorUuid = v7();
        const anchorMsg = makeMsg(anchorUuid, 2);
        messageRepository.findOne.mockResolvedValueOnce(anchorMsg);

        const readBefore = Array.from({ length: 26 }, () => makeMsg(v7(), 2));
        const unreadAfter = [
          anchorMsg,
          ...Array.from({ length: 24 }, () => makeMsg(v7(), 2)),
        ];

        messageRepository.find
          .mockResolvedValueOnce(readBefore) // B: 26 items < anchor
          .mockResolvedValueOnce(unreadAfter); // C: 25 items >= anchor

        const result = await service.list(mockUser, {
          roomId: 10,
          recipientId: null,
          limit: 25,
          beforeId: null,
          afterId: null,
        });

        expect(result.items.length).toBe(25);
        expect(result.hasMoreBefore).toBe(true);
        expect(result.hasMoreAfter).toBe(true);
        expect(result.firstUnreadMessageId).toBe(anchorUuid);
        expect(result.items[12].id).toBe(anchorUuid);
      });

      it('40 read + 3 unread -> 22 read + 3 unread, hasMoreAfter false', async () => {
        const anchorUuid = v7();
        const anchorMsg = makeMsg(anchorUuid, 2);
        messageRepository.findOne.mockResolvedValueOnce(anchorMsg);

        const readBefore = Array.from({ length: 26 }, () => makeMsg(v7(), 2));
        const unreadAfter = [
          anchorMsg,
          ...Array.from({ length: 2 }, () => makeMsg(v7(), 2)),
        ];

        messageRepository.find
          .mockResolvedValueOnce(readBefore) // B: 26 items < anchor
          .mockResolvedValueOnce(unreadAfter); // C: 3 items >= anchor

        const result = await service.list(mockUser, {
          roomId: 10,
          recipientId: null,
          limit: 25,
          beforeId: null,
          afterId: null,
        });

        expect(result.items.length).toBe(25);
        expect(result.hasMoreBefore).toBe(true);
        expect(result.hasMoreAfter).toBe(false);
        expect(result.firstUnreadMessageId).toBe(anchorUuid);
        expect(result.items[22].id).toBe(anchorUuid);
      });

      it('all read -> latest 25, firstUnreadMessageId null, hasMoreAfter false', async () => {
        messageRepository.findOne.mockResolvedValueOnce(null); // No unread
        const latestRows = Array.from({ length: 26 }, () => makeMsg(v7(), 2));
        messageRepository.find.mockResolvedValueOnce(latestRows);

        const result = await service.list(mockUser, {
          roomId: 10,
          recipientId: null,
          limit: 25,
          beforeId: null,
          afterId: null,
        });

        expect(result.items.length).toBe(25);
        expect(result.firstUnreadMessageId).toBeNull();
        expect(result.hasMoreBefore).toBe(true);
        expect(result.hasMoreAfter).toBe(false);
      });

      it('own messages never count as unread; a self-DM returns the latest page', async () => {
        messageRepository.findOne.mockResolvedValueOnce(null);
        const selfMessages = Array.from({ length: 5 }, () => ({
          ...makeMsg(v7(), mockUser.id),
          room: null,
          recipient: { id: mockUser.id },
        })) as unknown as MessageEntity[];
        messageRepository.find.mockResolvedValueOnce(selfMessages);

        const result = await service.list(mockUser, {
          roomId: null,
          recipientId: mockUser.id,
          limit: 25,
          beforeId: null,
          afterId: null,
        });

        expect(result.items.length).toBe(5);
        expect(result.firstUnreadMessageId).toBeNull();
        expect(result.hasMoreBefore).toBe(false);
        expect(result.hasMoreAfter).toBe(false);
      });

      it('latest: true with unread -> latest page', async () => {
        const latestRows = Array.from({ length: 26 }, () => makeMsg(v7(), 2));
        messageRepository.find.mockResolvedValueOnce(latestRows);

        const result = await service.list(mockUser, {
          roomId: 10,
          recipientId: null,
          limit: 25,
          beforeId: null,
          afterId: null,
          latest: true,
        });

        expect(messageRepository.findOne).not.toHaveBeenCalled();
        expect(result.items.length).toBe(25);
        expect(result.firstUnreadMessageId).toBeNull();
        expect(result.hasMoreBefore).toBe(true);
        expect(result.hasMoreAfter).toBe(false);
      });

      it('beforeId / afterId flags at the edges', async () => {
        const cursorId = v7();

        // beforeId with extra row
        messageRepository.find.mockResolvedValueOnce(
          Array.from({ length: 26 }, () => makeMsg(v7(), 2)),
        );
        const beforeRes = await service.list(mockUser, {
          roomId: 10,
          recipientId: null,
          limit: 25,
          beforeId: cursorId,
          afterId: null,
        });
        expect(beforeRes.hasMoreBefore).toBe(true);
        expect(beforeRes.hasMoreAfter).toBe(true);
        expect(beforeRes.firstUnreadMessageId).toBeNull();

        // beforeId without extra row (at the oldest edge)
        messageRepository.find.mockResolvedValueOnce(
          Array.from({ length: 10 }, () => makeMsg(v7(), 2)),
        );
        const beforeEdgeRes = await service.list(mockUser, {
          roomId: 10,
          recipientId: null,
          limit: 25,
          beforeId: cursorId,
          afterId: null,
        });
        expect(beforeEdgeRes.hasMoreBefore).toBe(false);
        expect(beforeEdgeRes.hasMoreAfter).toBe(true);

        // afterId with extra row
        messageRepository.find.mockResolvedValueOnce(
          Array.from({ length: 26 }, () => makeMsg(v7(), 2)),
        );
        const afterRes = await service.list(mockUser, {
          roomId: 10,
          recipientId: null,
          limit: 25,
          beforeId: null,
          afterId: cursorId,
        });
        expect(afterRes.hasMoreBefore).toBe(true);
        expect(afterRes.hasMoreAfter).toBe(true);
        expect(afterRes.firstUnreadMessageId).toBeNull();

        // afterId without extra row (at the newest edge)
        messageRepository.find.mockResolvedValueOnce(
          Array.from({ length: 10 }, () => makeMsg(v7(), 2)),
        );
        const afterEdgeRes = await service.list(mockUser, {
          roomId: 10,
          recipientId: null,
          limit: 25,
          beforeId: null,
          afterId: cursorId,
        });
        expect(afterEdgeRes.hasMoreBefore).toBe(true);
        expect(afterEdgeRes.hasMoreAfter).toBe(false);
      });

      it('aroundId returns flags and firstUnreadMessageId', async () => {
        const targetUuid = v7();
        const anchorUuid = v7();
        const targetMsg = makeMsg(targetUuid, 2);
        const anchorMsg = makeMsg(anchorUuid, 2);

        messageRepository.findOne
          .mockResolvedValueOnce(targetMsg) // target
          .mockResolvedValueOnce(anchorMsg); // anchor from findFirstUnreadId

        const beforeRows = Array.from({ length: 13 }, () => makeMsg(v7(), 2));
        const afterRows = Array.from({ length: 13 }, () => makeMsg(v7(), 2));

        messageRepository.find
          .mockResolvedValueOnce(beforeRows)
          .mockResolvedValueOnce(afterRows);

        const result = await service.list(mockUser, {
          roomId: 10,
          recipientId: null,
          aroundId: targetUuid,
          limit: 25,
          beforeId: null,
          afterId: null,
        });

        expect(result.items.length).toBe(25);
        expect(result.hasMoreBefore).toBe(true);
        expect(result.hasMoreAfter).toBe(true);
        expect(result.firstUnreadMessageId).toBe(anchorUuid);
      });

      it('search ignores the anchor', async () => {
        messageRepository.find.mockResolvedValueOnce([makeMsg(v7(), 2)]);

        const result = await service.list(mockUser, {
          roomId: 10,
          recipientId: null,
          search: 'keyword',
          limit: 25,
          beforeId: null,
          afterId: null,
        });

        expect(messageRepository.findOne).not.toHaveBeenCalled();
        expect(result.firstUnreadMessageId).toBeNull();
      });
    });
  });

  describe('updateMessage', () => {
    it('should update message content if sender is author', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
        content: 'v1:boxed',
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(existing);
      messageRepository.assign.mockReturnValue(existing);

      const result = await service.updateMessage(mockUser, msgId, {
        content: 'New content',
      });

      expect(result).toBeDefined();
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_UPDATED,
        expect.anything(),
      );
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.DRAFT_UPDATED,
        expect.anything(),
      );
      expect(draftRepository.findOne).not.toHaveBeenCalled();
    });

    it('updates old mention recipients when an edit removes or changes mentions', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
        room: { id: 10, name: 'general', isPrivate: false },
        content: 'v1:boxed',
        mentions: { userIds: [3], roleIds: [], everyone: false },
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;
      messageRepository.findOne.mockResolvedValue(existing);
      messageRepository.assign.mockImplementation(
        (target, patch) => Object.assign(target, patch) as MessageEntity,
      );
      messageMentionRepository.find.mockResolvedValueOnce([
        { user: { id: 3 } } as unknown as MessageMentionEntity,
      ]);
      mentionsService.resolve.mockResolvedValueOnce({
        effective: { userIds: [4], roleIds: [], everyone: false },
        recipientIds: [4],
        recipients: [{ userId: 4, types: ['username'] }],
        usersById: { 4: { username: 'user4' } },
        rolesById: {},
      });
      mentionsService.replace.mockResolvedValueOnce([4]);

      await service.updateMessage(mockUser, msgId, {
        content: 'Edited <@4>',
      });

      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_NOTIFICATION_UPDATED,
        expect.objectContaining({
          recipientIds: [3],
          messageId: msgId,
        }),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MENTION_CREATED,
        expect.objectContaining({
          recipients: [{ userId: 4, types: ['username'] }],
        }),
      );
    });

    it('updates a reply recipient in place when the edit also mentions them', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
        room: { id: 10, name: 'general', isPrivate: false },
        replyTo: {
          id: parse(v7()),
          sender: { id: 5, username: 'reply_user', deletedAt: null },
        },
        content: 'v1:boxed',
        mentions: { userIds: [], roleIds: [], everyone: false },
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;
      messageRepository.findOne.mockResolvedValue(existing);
      messageRepository.assign.mockImplementation(
        (target, patch) => Object.assign(target, patch) as MessageEntity,
      );
      messageMentionRepository.find.mockResolvedValueOnce([]);
      mentionsService.resolve.mockResolvedValueOnce({
        effective: { userIds: [4, 5], roleIds: [], everyone: false },
        recipientIds: [4, 5],
        recipients: [
          { userId: 4, types: ['username'] },
          { userId: 5, types: ['username'] },
        ],
        usersById: {
          4: { username: 'user4' },
          5: { username: 'reply_user' },
        },
        rolesById: {},
      });
      mentionsService.replace.mockResolvedValueOnce([4, 5]);

      await service.updateMessage(mockUser, msgId, {
        content: 'Edited <@4> <@5>',
      });

      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_NOTIFICATION_UPDATED,
        expect.objectContaining({
          recipientIds: [5],
          messageId: msgId,
        }),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MENTION_CREATED,
        expect.objectContaining({
          recipients: [{ userId: 4, types: ['username'] }],
        }),
      );
    });

    it('updates previous recipients who lost room access and skips deleted users', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
        room: { id: 10, name: 'private', isPrivate: true },
        replyTo: {
          id: parse(v7()),
          content: 'v1:reply',
          sender: { id: 5, username: 'removed_reply', deletedAt: null },
        },
        content: 'v1:boxed',
        mentions: { userIds: [3, 4], roleIds: [], everyone: false },
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;
      messageRepository.findOne.mockResolvedValue(existing);
      messageRepository.assign.mockImplementation(
        (target, patch) => Object.assign(target, patch) as MessageEntity,
      );
      messageMentionRepository.find.mockResolvedValueOnce([
        {
          user: { id: 3, username: 'deleted_user', deletedAt: new Date() },
        } as unknown as MessageMentionEntity,
        {
          user: { id: 4, username: 'allowed_user', deletedAt: null },
        } as unknown as MessageMentionEntity,
      ]);
      mentionsService.resolve.mockResolvedValueOnce({
        effective: { userIds: [4], roleIds: [], everyone: false },
        recipientIds: [4],
        recipients: [{ userId: 4, types: ['username'] }],
        usersById: { 4: { username: 'allowed_user' } },
        rolesById: {},
      });
      mentionsService.replace.mockResolvedValueOnce([]);

      await service.updateMessage(mockUser, msgId, {
        content: 'Edited <@4>',
      });

      expect(usersService.toSafeDtoWithPermissions).not.toHaveBeenCalled();
      expect(roomsFacade.canAccessRoom).not.toHaveBeenCalled();
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_NOTIFICATION_UPDATED,
        expect.objectContaining({
          recipientIds: [4, 5],
          messageId: msgId,
        }),
      );
    });

    it('should delete existing search tokens and index new tokens on update', async () => {
      const msgId = v7();
      const searchTokensAdd = jest.fn();
      const existing = {
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
        content: 'v1:boxed',
        searchTokens: { add: searchTokensAdd },
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(existing);
      messageRepository.assign.mockReturnValue(existing);

      await service.updateMessage(mockUser, msgId, {
        content: 'Updated searchable content',
      });

      expect(em.nativeDelete).toHaveBeenCalledWith(MessageSearchTokenEntity, {
        message: existing.id,
      });
      expect(searchTokenService.hash).toHaveBeenCalled();
      expect(searchTokensAdd).toHaveBeenCalled();
      expect(em.persist).toHaveBeenCalledWith(existing);
      expect(em.flush).toHaveBeenCalled();
    });

    it('should throw NotFoundException when updating non-existent message', async () => {
      messageRepository.findOne.mockResolvedValue(null);

      await expect(
        service.updateMessage(mockUser, v7(), { content: 'Update' }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_NOT_FOUND,
      });
    });

    it('should throw ForbiddenException if user is not the sender', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: 999, username: 'someone_else' },
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(existing);

      await expect(
        service.updateMessage(mockUser, msgId, { content: 'Edit' }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_NOT_OWNER,
      });
    });

    it('resolves and replaces mentions when editing a room message', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
        room: { id: 10, name: 'general', isPrivate: false },
        content: 'v1:boxed',
        mentions: { userIds: [], roleIds: [], everyone: false },
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(existing);
      messageRepository.assign.mockImplementation(
        (target, patch) => Object.assign(target, patch) as MessageEntity,
      );

      mentionsService.resolve.mockResolvedValueOnce({
        effective: { userIds: [3], roleIds: [], everyone: true },
        recipientIds: [3, 4],
        recipients: [
          { userId: 3, types: ['username'] },
          { userId: 4, types: ['username'] },
        ],
        usersById: { 3: { username: 'user3' } },
        rolesById: {},
      });
      mentionsService.replace.mockResolvedValueOnce([4]);
      mentionsService.renderPlainPreview.mockReturnValue(
        'Edited @user3 @everyone',
      );

      const result = await service.updateMessage(mockUser, msgId, {
        content: 'Edited <@3> @everyone',
      });

      expect(mentionsService.resolve).toHaveBeenCalledWith(
        mockUser,
        existing.room,
        'Edited <@3> @everyone',
      );
      expect(mentionsService.replace).toHaveBeenCalledWith(
        em,
        existing.id,
        [3, 4],
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MENTION_CREATED,
        expect.objectContaining({
          recipients: [{ userId: 4, types: ['username'] }],
          senderId: mockUser.id,
          senderUsername: mockUser.username,
          roomId: 10,
          roomName: 'general',
          messageId: result.id,
          messagePreview: 'Edited @user3 @everyone',
        }),
      );
      expect(result.mentions).toEqual({
        userIds: [3],
        roleIds: [],
        everyone: true,
      });
    });

    it('does not emit MENTION when editing a room message without newly added recipients', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
        room: { id: 10, name: 'general', isPrivate: false },
        content: 'v1:boxed',
        mentions: { userIds: [3], roleIds: [], everyone: false },
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(existing);
      messageRepository.assign.mockImplementation(
        (target, patch) => Object.assign(target, patch) as MessageEntity,
      );

      mentionsService.resolve.mockResolvedValueOnce({
        effective: { userIds: [3], roleIds: [], everyone: false },
        recipientIds: [3],
        recipients: [{ userId: 3, types: ['username'] }],
        usersById: { 3: { username: 'user3' } },
        rolesById: {},
      });
      mentionsService.replace.mockResolvedValueOnce([]);

      await service.updateMessage(mockUser, msgId, {
        content: 'Same <@3>',
      });

      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.MENTION_CREATED,
        expect.anything(),
      );
    });

    it('bypasses mentions resolution and replace when editing a direct chat message', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
        room: null,
        recipient: { id: 2 },
        content: 'v1:boxed',
        mentions: { userIds: [], roleIds: [], everyone: false },
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(existing);
      messageRepository.assign.mockImplementation(
        (target, patch) => Object.assign(target, patch) as MessageEntity,
      );

      const result = await service.updateMessage(mockUser, msgId, {
        content: 'Edited DM with <@2>',
      });

      expect(mentionsService.resolve).not.toHaveBeenCalled();
      expect(mentionsService.replace).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.MENTION_CREATED,
        expect.anything(),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_NOTIFICATION_UPDATED,
        expect.objectContaining({ recipientIds: [2] }),
      );
      expect(result.mentions).toEqual({
        userIds: [],
        roleIds: [],
        everyone: false,
      });
    });
  });

  describe('delete', () => {
    it('should delete message and notify gateway', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(existing);

      await service.delete(mockUser, msgId);

      expect(em.remove).toHaveBeenCalledWith(existing);
      expect(em.flush).toHaveBeenCalled();
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_DELETED,
        expect.objectContaining({ id: msgId }),
      );
    });

    it('should collect recipientUserIds for DM recipient, replyTo sender, and mentions on delete', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
        recipient: { id: 2 },
        replyTo: { sender: { id: 3 } },
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(existing);
      messageMentionRepository.find.mockResolvedValueOnce([
        { user: { id: 4 } } as MessageMentionEntity,
        { user: { id: mockUser.id } } as MessageMentionEntity, // self-mention should be skipped
      ]);

      await service.delete(mockUser, msgId);

      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_DELETED,
        expect.objectContaining({
          id: msgId,
          recipientUserIds: expect.arrayContaining([2, 3, 4]),
          senderId: mockUser.id,
        }),
      );
    });

    it('should collect reactionSenderIds on delete', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
        recipient: null,
        replyTo: null,
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(existing);
      messageMentionRepository.find.mockResolvedValueOnce([]);
      messageReactionRepository.find.mockResolvedValueOnce([
        { user: { id: 5 } } as MessageReactionEntity,
        { user: { id: 6 } } as MessageReactionEntity,
        { user: { id: mockUser.id } } as MessageReactionEntity,
      ]);

      await service.delete(mockUser, msgId);

      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_DELETED,
        expect.objectContaining({
          id: msgId,
          reactionSenderIds: expect.arrayContaining([5, 6]),
        }),
      );
    });

    it('should throw NotFoundException when deleting non-existent message', async () => {
      messageRepository.findOne.mockResolvedValue(null);

      await expect(service.delete(mockUser, v7())).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_NOT_FOUND,
      });
    });

    it('should throw ForbiddenException when deleting another user message', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: 999, username: 'another_user' },
        recipient: null,
        room: { id: 1 },
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(existing);

      await expect(service.delete(mockUser, msgId)).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_NOT_OWNER,
      });
    });

    it.each([
      {
        description: 'moderator',
        isOwner: false,
        permissions: [EPermission.MODERATE_MESSAGES],
      },
      { description: 'owner', isOwner: true, permissions: [] },
    ])(
      'should let $description delete another user room message',
      async ({ isOwner, permissions }) => {
        const msgId = v7();
        const existing = {
          id: parse(msgId),
          sender: { id: 999, username: 'another_user' },
          recipient: null,
          room: { id: 1 },
        } as unknown as MessageEntity;

        messageRepository.findOne.mockResolvedValue(existing);

        await service.delete(
          {
            ...mockUser,
            isOwner,
            permissions,
          },
          msgId,
        );

        expect(em.remove).toHaveBeenCalledWith(existing);
        expect(em.flush).toHaveBeenCalled();
        expect(eventEmitter.emit).toHaveBeenCalledWith(
          TextRoomsDomainEvents.MESSAGE_DELETED,
          expect.objectContaining({ id: msgId }),
        );
      },
    );

    it.each([
      {
        description: 'moderator',
        isOwner: false,
        permissions: [EPermission.MODERATE_MESSAGES],
      },
      { description: 'owner', isOwner: true, permissions: [] },
    ])(
      'should throw ForbiddenException when $description deletes another user direct message',
      async ({ isOwner, permissions }) => {
        const msgId = v7();
        const existing = {
          id: parse(msgId),
          sender: { id: 999, username: 'another_user' },
          recipient: { id: mockUser.id },
          room: null,
        } as unknown as MessageEntity;

        messageRepository.findOne.mockResolvedValue(existing);

        await expect(
          service.delete(
            {
              ...mockUser,
              isOwner,
              permissions,
            },
            msgId,
          ),
        ).rejects.toMatchObject({
          code: ApiErrorCode.MESSAGE_NOT_OWNER,
        });
      },
    );
  });

  describe('getDirectChats', () => {
    it('should return unique interlocutors sorted by latest message', async () => {
      const user2 = { id: 2, username: 'user2' } as unknown as UserEntity;
      const user3 = { id: 3, username: 'user3' } as unknown as UserEntity;
      const messages = [
        {
          sender: mockUser,
          recipient: user2,
          createdAt: new Date('2026-01-02'),
        },
        {
          sender: user3,
          recipient: mockUser,
          createdAt: new Date('2026-01-01'),
        },
        {
          sender: user2,
          recipient: mockUser,
          createdAt: new Date('2025-12-31'),
        },
      ] as unknown as MessageEntity[];

      messageRepository.find.mockResolvedValue(messages);
      usersService.toSafeDto.mockImplementation(
        (u) =>
          ({
            id: u.id,
            username: u.username,
          }) as unknown as GetUserSafeDto,
      );

      const result = await service.getDirectChats(mockUser);

      expect(messageRepository.find).toHaveBeenCalledWith(
        {
          room: null,
          $or: [
            { sender: mockUser.id, recipient: { $ne: null } },
            { recipient: mockUser.id },
          ],
        },
        {
          fields: ['sender', 'recipient', 'createdAt'],
          orderBy: { createdAt: 'DESC' },
          populate: ['sender', 'recipient'],
        },
      );
      expect(result).toHaveLength(2);
      expect(result[0].id).toBe(2);
      expect(result[1].id).toBe(3);
    });
  });

  describe('getUnreadCounts', () => {
    const mockQueryBuilder = (rows: unknown[]) => ({
      select: jest.fn().mockReturnThis(),
      join: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue(rows),
    });

    it('should aggregate unread room, direct counts, and unread room mentions', async () => {
      const roomQb = mockQueryBuilder([{ roomId: 10, count: '2' }]);
      const directQb = mockQueryBuilder([{ senderId: 5, count: '3' }]);
      const mentionQb = mockQueryBuilder([{ roomId: 10, count: '1' }]);
      (
        messageRepository as unknown as { createQueryBuilder: jest.Mock }
      ).createQueryBuilder
        .mockReturnValueOnce(roomQb)
        .mockReturnValueOnce(directQb);
      (
        messageMentionRepository as unknown as { createQueryBuilder: jest.Mock }
      ).createQueryBuilder.mockReturnValueOnce(mentionQb);

      const result = await service.getUnreadCounts(mockUser);

      expect(result).toEqual({
        rooms: { '10': 2 },
        roomMentions: { '10': 1 },
        direct: { '5': 3 },
        directTotal: 3,
      });
      expect(roomQb.where).toHaveBeenCalledWith(
        expect.objectContaining({
          id: { $nin: 'raw-read-subquery' },
        }),
      );
      expect(directQb.where).toHaveBeenCalledWith(
        expect.objectContaining({
          id: { $nin: 'raw-read-subquery' },
          recipient: mockUser.id,
          sender: { $ne: mockUser.id },
          room: null,
        }),
      );
      expect(mentionQb.join).toHaveBeenCalledWith('mm.message', 'm');
      expect(mentionQb.where).toHaveBeenCalledWith(
        expect.objectContaining({
          user: mockUser.id,
          'm.sender': { $ne: mockUser.id },
          'm.room': { $ne: null },
          'm.id': { $nin: 'raw-read-subquery' },
        }),
      );
    });

    it('should filter unread room mentions by accessible rooms', async () => {
      const roomQb = mockQueryBuilder([{ roomId: 10, count: '1' }]);
      const directQb = mockQueryBuilder([]);
      const mentionQb = mockQueryBuilder([
        { roomId: 10, count: '1' },
        { roomId: 99, count: '2' },
      ]);
      (
        messageRepository as unknown as { createQueryBuilder: jest.Mock }
      ).createQueryBuilder
        .mockReturnValueOnce(roomQb)
        .mockReturnValueOnce(directQb);
      (
        messageMentionRepository as unknown as { createQueryBuilder: jest.Mock }
      ).createQueryBuilder.mockReturnValueOnce(mentionQb);

      const result = await service.getUnreadCounts(mockUser);

      expect(result.roomMentions).toEqual({ '10': 1 });
    });
  });

  describe('markRead', () => {
    it('should ignore an empty message set', async () => {
      messageRepository.find.mockResolvedValue([]);

      await service.markRead(mockUser, { messageIds: [v7()] });

      expect(messageReadRepository.find).not.toHaveBeenCalled();
      expect(em.flush).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_READ,
        expect.anything(),
      );
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED,
        expect.anything(),
      );
    });

    it('should skip the sender own messages and persist reads for others', async () => {
      const ownId = parse(v7());
      const otherId = parse(v7());
      const ownMessage = {
        id: ownId,
        sender: { id: mockUser.id, username: mockUser.username },
        room: { id: 10 },
        recipient: null,
      } as unknown as MessageEntity;
      const otherMessage = {
        id: otherId,
        sender: { id: 2, username: 'bob' },
        room: { id: 10 },
        recipient: null,
      } as unknown as MessageEntity;

      messageRepository.find.mockResolvedValue([ownMessage, otherMessage]);
      messageReadRepository.find.mockResolvedValue([]);

      await service.markRead(mockUser, {
        messageIds: [uuidStringify(ownId), uuidStringify(otherId)],
      });

      expect(messageRepository.find).toHaveBeenCalledWith(
        { id: { $in: [ownId, otherId] } },
        expect.anything(),
      );
      expect(messageReadRepository.create).toHaveBeenCalledTimes(1);
      expect(messageReadRepository.create).toHaveBeenCalledWith({
        message: otherMessage,
        reader: { id: mockUser.id },
      });
      expect(em.flush).toHaveBeenCalled();
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_READ,
        {
          readerId: mockUser.id,
          roomId: 10,
          recipientId: null,
          messageIds: [uuidStringify(otherId)],
          maxMessageId: null,
        },
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED,
        {
          userId: mockUser.id,
          counts: {
            rooms: {},
            roomMentions: {},
            direct: {},
            directTotal: 0,
          },
        },
      );
    });

    it('should skip messages in rooms the user cannot access', async () => {
      const otherId = parse(v7());
      const otherMessage = {
        id: otherId,
        sender: { id: 2, username: 'bob' },
        room: { id: 10, isPrivate: true },
        recipient: null,
      } as unknown as MessageEntity;

      messageRepository.find.mockResolvedValue([otherMessage]);
      roomsFacade.canAccessRoom.mockReturnValueOnce(false);

      await service.markRead(mockUser, {
        messageIds: [uuidStringify(otherId)],
      });

      expect(messageReadRepository.find).not.toHaveBeenCalled();
      expect(messageReadRepository.create).not.toHaveBeenCalled();
      expect(em.flush).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_READ,
        expect.anything(),
      );
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED,
        expect.anything(),
      );
    });

    it('should not insert a read or emit events when all messages are already read', async () => {
      const otherId = parse(v7());
      const otherMessage = {
        id: otherId,
        sender: { id: 2, username: 'bob' },
        room: { id: 10 },
        recipient: null,
      } as unknown as MessageEntity;

      messageRepository.find.mockResolvedValue([otherMessage]);
      messageReadRepository.find.mockResolvedValue([
        {
          message: { id: otherId },
          reader: { id: mockUser.id },
        } as unknown as MessageReadEntity,
      ]);

      await service.markRead(mockUser, {
        messageIds: [uuidStringify(otherId)],
      });

      expect(messageReadRepository.create).not.toHaveBeenCalled();
      expect(em.flush).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_READ,
        expect.anything(),
      );
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED,
        expect.anything(),
      );
    });

    it('should only persist and emit reads for unread messages in a mixed batch', async () => {
      const readId = parse(v7());
      const unreadId = parse(v7());
      const readMsg = {
        id: readId,
        sender: { id: 2, username: 'bob' },
        room: { id: 10 },
        recipient: null,
      } as unknown as MessageEntity;
      const unreadMsg = {
        id: unreadId,
        sender: { id: 2, username: 'bob' },
        room: { id: 10 },
        recipient: null,
      } as unknown as MessageEntity;

      messageRepository.find.mockResolvedValue([readMsg, unreadMsg]);
      messageReadRepository.find.mockResolvedValueOnce([
        {
          message: { id: readId },
          reader: { id: mockUser.id },
        } as unknown as MessageReadEntity,
      ]);

      await service.markRead(mockUser, {
        messageIds: [uuidStringify(readId), uuidStringify(unreadId)],
      });

      expect(messageReadRepository.create).toHaveBeenCalledTimes(1);
      expect(messageReadRepository.create).toHaveBeenCalledWith({
        message: unreadMsg,
        reader: { id: mockUser.id },
      });
      expect(em.flush).toHaveBeenCalledTimes(1);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_READ,
        {
          readerId: mockUser.id,
          roomId: 10,
          recipientId: null,
          messageIds: [uuidStringify(unreadId)],
          maxMessageId: null,
        },
      );
    });

    it('should group MESSAGES_READ events by room for messages from multiple rooms', async () => {
      const room10MsgId = parse(v7());
      const room20MsgId = parse(v7());
      const room10Msg = {
        id: room10MsgId,
        sender: { id: 2, username: 'bob' },
        room: { id: 10 },
        recipient: null,
      } as unknown as MessageEntity;
      const room20Msg = {
        id: room20MsgId,
        sender: { id: 3, username: 'charlie' },
        room: { id: 20 },
        recipient: null,
      } as unknown as MessageEntity;

      messageRepository.find.mockResolvedValue([room10Msg, room20Msg]);
      messageReadRepository.find.mockResolvedValue([]);

      await service.markRead(mockUser, {
        messageIds: [uuidStringify(room10MsgId), uuidStringify(room20MsgId)],
      });

      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_READ,
        {
          readerId: mockUser.id,
          roomId: 10,
          recipientId: null,
          messageIds: [uuidStringify(room10MsgId)],
          maxMessageId: null,
        },
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_READ,
        {
          readerId: mockUser.id,
          roomId: 20,
          recipientId: null,
          messageIds: [uuidStringify(room20MsgId)],
          maxMessageId: null,
        },
      );
    });

    it('should emit MESSAGES_READ with recipientId as peer for direct messages', async () => {
      const dmMsgId = parse(v7());
      const peerId = 5;
      const dmMsg = {
        id: dmMsgId,
        sender: { id: peerId, username: 'peer' },
        room: null,
        recipient: { id: mockUser.id, username: mockUser.username },
      } as unknown as MessageEntity;

      messageRepository.find.mockResolvedValue([dmMsg]);
      messageReadRepository.find.mockResolvedValue([]);

      await service.markRead(mockUser, {
        messageIds: [uuidStringify(dmMsgId)],
      });

      expect(messageReadRepository.create).toHaveBeenCalledWith({
        message: dmMsg,
        reader: { id: mockUser.id },
      });
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_READ,
        {
          readerId: mockUser.id,
          roomId: null,
          recipientId: peerId,
          messageIds: [uuidStringify(dmMsgId)],
          maxMessageId: null,
        },
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED,
        expect.objectContaining({ userId: mockUser.id }),
      );
    });

    it('should not allow a third user to mark a direct message as read', async () => {
      const dmMsgId = parse(v7());
      const dmMsg = {
        id: dmMsgId,
        sender: { id: 2, username: 'sender' },
        room: null,
        recipient: { id: 3, username: 'recipient' },
      } as unknown as MessageEntity;
      const thirdUser = { ...mockUser, id: 4 };

      messageRepository.find.mockResolvedValue([dmMsg]);

      await service.markRead(thirdUser, {
        messageIds: [uuidStringify(dmMsgId)],
      });

      expect(messageReadRepository.find).not.toHaveBeenCalled();
      expect(messageReadRepository.create).not.toHaveBeenCalled();
      expect(em.flush).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_READ,
        expect.anything(),
      );
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED,
        expect.anything(),
      );
    });

    it('should catch UniqueConstraintViolationException, clear EM, re-query and succeed idempotently', async () => {
      const msgId = parse(v7());
      const msg = {
        id: msgId,
        sender: { id: 2, username: 'bob' },
        room: { id: 10 },
        recipient: null,
      } as unknown as MessageEntity;

      messageRepository.find.mockResolvedValue([msg]);
      messageReadRepository.find
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            message: { id: msgId },
            reader: { id: mockUser.id },
          } as unknown as MessageReadEntity,
        ]);
      em.flush.mockRejectedValueOnce(
        new UniqueConstraintViolationException(new Error('duplicate key')),
      );

      await expect(
        service.markRead(mockUser, { messageIds: [uuidStringify(msgId)] }),
      ).resolves.not.toThrow();

      expect(em.clear).toHaveBeenCalled();
      expect(messageReadRepository.find).toHaveBeenCalledTimes(2);
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_READ,
        expect.anything(),
      );
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED,
        expect.anything(),
      );
    });

    it('should emit UNREAD_COUNTS_CHANGED with updated counts when messages are marked as read', async () => {
      const otherId = parse(v7());
      const otherMessage = {
        id: otherId,
        sender: { id: 2, username: 'bob' },
        room: { id: 10 },
        recipient: null,
      } as unknown as MessageEntity;

      messageRepository.find.mockResolvedValue([otherMessage]);
      messageReadRepository.find.mockResolvedValue([]);

      await service.markRead(mockUser, {
        messageIds: [uuidStringify(otherId)],
      });

      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED,
        {
          userId: mockUser.id,
          counts: {
            rooms: {},
            roomMentions: {},
            direct: {},
            directTotal: 0,
          },
        },
      );
    });

    it('ignores service messages (EMessageKind.MESSAGE_PINNED) when marking read', async () => {
      const serviceId = parse(v7());
      const serviceMessage = {
        id: serviceId,
        kind: EMessageKind.MESSAGE_PINNED,
        sender: { id: 2, username: 'bob' },
        room: { id: 10 },
        recipient: null,
      } as unknown as MessageEntity;

      messageRepository.find.mockResolvedValue([serviceMessage]);

      await service.markRead(mockUser, {
        messageIds: [uuidStringify(serviceId)],
      });

      expect(em.persist).not.toHaveBeenCalled();
      expect(em.flush).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });
  });

  describe('getReaders', () => {
    it('should throw NotFoundException when message does not exist', async () => {
      messageRepository.findOne.mockResolvedValue(null);

      await expect(service.getReaders(mockUser, v7())).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_NOT_FOUND,
      });
    });

    it('should throw ForbiddenException when user is not a participant', async () => {
      messageRepository.findOne.mockResolvedValue({
        id: parse(v7()),
        sender: { id: 9, username: 'other' },
        recipient: null,
        room: null,
      } as unknown as MessageEntity);

      await expect(service.getReaders(mockUser, v7())).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_ACCESS_DENIED,
      });
    });

    it('should throw ForbiddenException when user cannot access the room', async () => {
      roomsFacade.canAccessRoom.mockReturnValueOnce(false);
      messageRepository.findOne.mockResolvedValue({
        id: parse(v7()),
        sender: { id: 9, username: 'other' },
        recipient: null,
        room: { id: 10, isPrivate: true },
      } as unknown as MessageEntity);

      await expect(service.getReaders(mockUser, v7())).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_ACCESS_DENIED,
      });
      expect(roomsFacade.canAccessRoom).toHaveBeenCalledWith(
        mockUser,
        expect.objectContaining({ id: 10 }),
      );
    });

    it('should return readers for a participant', async () => {
      const msgId = v7();
      const reader = { id: 2, username: 'bob' } as unknown as UserEntity;
      messageRepository.findOne.mockResolvedValue({
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
        recipient: null,
        room: { id: 10 },
      } as unknown as MessageEntity);
      messageReadRepository.find.mockResolvedValue([
        { reader } as unknown as MessageReadEntity,
      ]);
      usersService.toSafeDto.mockReturnValue({
        id: 2,
        username: 'bob',
      } as unknown as GetUserSafeDto);

      const result = await service.getReaders(mockUser, msgId);

      expect(result).toEqual([{ id: 2, username: 'bob' }]);
    });
  });

  describe('toggleReaction', () => {
    it('should throw NotFoundException if message does not exist', async () => {
      messageRepository.findOne.mockResolvedValue(null);

      await expect(
        service.toggleReaction(mockUser, v7(), '👍'),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_NOT_FOUND,
      });
    });

    it('should throw ForbiddenException if user is not participant', async () => {
      messageRepository.findOne.mockResolvedValue({
        id: parse(v7()),
        sender: { id: 99, username: 'stranger' },
        recipient: { id: 88, username: 'other' },
        room: null,
      } as unknown as MessageEntity);

      await expect(
        service.toggleReaction(mockUser, v7(), '👍'),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_ACCESS_DENIED,
      });
    });

    it('should throw ForbiddenException if user cannot access the room', async () => {
      roomsFacade.canAccessRoom.mockReturnValueOnce(false);
      messageRepository.findOne.mockResolvedValue({
        id: parse(v7()),
        sender: { id: 99, username: 'stranger' },
        recipient: null,
        room: { id: 10, isPrivate: true },
      } as unknown as MessageEntity);

      await expect(
        service.toggleReaction(mockUser, v7(), '👍'),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_ACCESS_DENIED,
      });
      expect(roomsFacade.canAccessRoom).toHaveBeenCalledWith(
        mockUser,
        expect.objectContaining({ id: 10 }),
      );
    });

    it('should add reaction when user has no reaction on message', async () => {
      const msgId = v7();
      const rawId = parse(msgId);
      const message = {
        id: rawId,
        sender: { id: mockUser.id, username: mockUser.username },
        recipient: null,
        room: { id: 10 },
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(message);
      messageReactionRepository.findOne.mockResolvedValueOnce(null);
      messageReactionRepository.find.mockResolvedValueOnce([
        {
          message: { id: rawId },
          emoji: '👍',
          user: { id: mockUser.id },
        } as unknown as MessageReactionEntity,
      ]); // loadReactions

      const result = await service.toggleReaction(mockUser, msgId, '👍');

      expect(em.persist).toHaveBeenCalled();
      expect(em.flush).toHaveBeenCalled();
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_REACTION_UPDATED,
        expect.objectContaining({
          messageId: msgId,
          roomId: 10,
          reactions: [{ emoji: '👍', count: 1, userIds: [mockUser.id] }],
        }),
      );
      expect(result).toEqual([
        { emoji: '👍', count: 1, userIds: [mockUser.id] },
      ]);
    });

    it('should remove reaction when same emoji is clicked (toggle off)', async () => {
      const msgId = v7();
      const rawId = parse(msgId);
      const message = {
        id: rawId,
        sender: { id: mockUser.id, username: mockUser.username },
        recipient: null,
        room: { id: 10 },
      } as unknown as MessageEntity;

      const existingReaction = {
        id: 1,
        message: { id: rawId },
        emoji: '👍',
        user: { id: mockUser.id },
      } as unknown as MessageReactionEntity;

      messageRepository.findOne.mockResolvedValue(message);
      messageReactionRepository.findOne.mockResolvedValueOnce(existingReaction);
      messageReactionRepository.find.mockResolvedValueOnce([]); // loadReactions after removal

      const result = await service.toggleReaction(mockUser, msgId, '👍');

      expect(em.remove).toHaveBeenCalledWith(existingReaction);
      expect(em.flush).toHaveBeenCalled();
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_REACTION_UPDATED,
        expect.objectContaining({
          messageId: msgId,
          roomId: 10,
          reactions: [],
        }),
      );
      expect(result).toEqual([]);
    });

    it('should emit REACTION_REMOVED when removing reaction from another user message', async () => {
      const msgId = v7();
      const rawId = parse(msgId);
      const message = {
        id: rawId,
        sender: { id: 2, username: 'other_user' },
        recipient: null,
        room: { id: 10, isPrivate: false },
      } as unknown as MessageEntity;

      const existingReaction = {
        id: 1,
        message: { id: rawId },
        emoji: '👍',
        user: { id: mockUser.id },
      } as unknown as MessageReactionEntity;

      messageRepository.findOne.mockResolvedValue(message);
      messageReactionRepository.findOne.mockResolvedValueOnce(existingReaction);
      messageReactionRepository.find.mockResolvedValueOnce([]);

      await service.toggleReaction(mockUser, msgId, '👍');

      expect(em.remove).toHaveBeenCalledWith(existingReaction);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.REACTION_REMOVED,
        {
          recipientId: 2,
          senderId: mockUser.id,
          messageId: msgId,
          roomId: 10,
        },
      );
    });

    it('should replace previous reaction when different emoji is clicked (Telegram style)', async () => {
      const msgId = v7();
      const rawId = parse(msgId);
      const message = {
        id: rawId,
        sender: { id: mockUser.id, username: mockUser.username },
        recipient: null,
        room: { id: 10 },
      } as unknown as MessageEntity;

      const oldReaction = {
        id: 1,
        message: { id: rawId },
        emoji: '👍',
        user: { id: mockUser.id },
      } as unknown as MessageReactionEntity;

      messageRepository.findOne.mockResolvedValue(message);
      messageReactionRepository.findOne.mockResolvedValueOnce(oldReaction);
      messageReactionRepository.find.mockResolvedValueOnce([
        {
          message: { id: rawId },
          emoji: '❤️',
          user: { id: mockUser.id },
        } as unknown as MessageReactionEntity,
      ]); // loadReactions after replace

      const result = await service.toggleReaction(mockUser, msgId, '❤️');

      expect(oldReaction.emoji).toBe('❤️');
      expect(em.flush).toHaveBeenCalled();
      expect(result).toEqual([
        { emoji: '❤️', count: 1, userIds: [mockUser.id] },
      ]);
    });

    it('should throw NotFoundException when message is not found', async () => {
      const msgId = v7();
      messageRepository.findOne.mockResolvedValue(null);

      await expect(
        service.toggleReaction(mockUser, msgId, '👍'),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_NOT_FOUND,
      });
    });

    it('should throw ForbiddenException when user is not a participant in DM', async () => {
      const msgId = v7();
      const rawId = parse(msgId);
      const foreignMessage = {
        id: rawId,
        sender: { id: 99, username: 'stranger1' },
        recipient: { id: 100, username: 'stranger2' },
        room: null,
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(foreignMessage);

      await expect(
        service.toggleReaction(mockUser, msgId, '👍'),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_ACCESS_DENIED,
      });
    });

    it('should normalize uppercase message id for reaction lookup and domain event', async () => {
      const msgId = v7().toUpperCase();
      const rawId = parse(msgId);
      const normalizedMsgId = msgId.toLowerCase();
      const message = {
        id: rawId,
        sender: { id: mockUser.id, username: mockUser.username },
        recipient: null,
        room: { id: 10 },
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(message);
      messageReactionRepository.findOne.mockResolvedValueOnce(null);
      messageReactionRepository.find.mockResolvedValueOnce([
        {
          message: { id: rawId },
          emoji: '👍',
          user: { id: mockUser.id },
        } as unknown as MessageReactionEntity,
      ]);

      const result = await service.toggleReaction(mockUser, msgId, '👍');

      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_REACTION_UPDATED,
        expect.objectContaining({
          messageId: normalizedMsgId,
          reactions: [{ emoji: '👍', count: 1, userIds: [mockUser.id] }],
        }),
      );
      expect(result).toEqual([
        { emoji: '👍', count: 1, userIds: [mockUser.id] },
      ]);
    });

    it('should emit REACTION_ADDED when reacting to another user message in room', async () => {
      const msgId = v7();
      const rawId = parse(msgId);
      const otherUser = { id: 2, username: 'bob', deletedAt: null };
      const message = {
        id: rawId,
        sender: otherUser,
        recipient: null,
        room: { id: 10, name: 'general' },
        content: 'v1:boxed',
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(message);
      messageReactionRepository.findOne.mockResolvedValueOnce(null);
      messageReactionRepository.find.mockResolvedValueOnce([
        {
          message: { id: rawId },
          emoji: '🎉',
          user: { id: mockUser.id },
        } as unknown as MessageReactionEntity,
      ]);
      secretBoxService.decrypt.mockReturnValue('Hello bob!');

      await service.toggleReaction(mockUser, msgId, '🎉');

      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.REACTION_ADDED,
        expect.objectContaining({
          recipientId: 2,
          senderId: mockUser.id,
          senderUsername: mockUser.username,
          emoji: '🎉',
          roomId: 10,
          roomName: 'general',
          messageId: msgId,
          messagePreview: 'Hello bob!',
        }),
      );
    });

    it('should emit REACTION_ADDED when reacting to another user message in DM', async () => {
      const msgId = v7();
      const rawId = parse(msgId);
      const otherUser = { id: 2, username: 'bob', deletedAt: null };
      const message = {
        id: rawId,
        sender: otherUser,
        recipient: { id: mockUser.id, username: mockUser.username },
        room: null,
        content: 'v1:boxed',
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(message);
      messageReactionRepository.findOne.mockResolvedValueOnce(null);
      messageReactionRepository.find.mockResolvedValueOnce([
        {
          message: { id: rawId },
          emoji: '❤️',
          user: { id: mockUser.id },
        } as unknown as MessageReactionEntity,
      ]);
      secretBoxService.decrypt.mockReturnValue('Direct message');

      await service.toggleReaction(mockUser, msgId, '❤️');

      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.REACTION_ADDED,
        expect.objectContaining({
          recipientId: 2,
          senderId: mockUser.id,
          senderUsername: mockUser.username,
          emoji: '❤️',
          roomId: null,
          roomName: null,
          messageId: msgId,
          messagePreview: 'Direct message',
        }),
      );
    });

    it('should not emit REACTION_ADDED if recipient cannot access room', async () => {
      const msgId = v7();
      const rawId = parse(msgId);
      const otherUser = { id: 2, username: 'bob', deletedAt: null };
      const message = {
        id: rawId,
        sender: otherUser,
        recipient: null,
        room: { id: 10, name: 'general' },
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(message);
      messageReactionRepository.findOne.mockResolvedValueOnce(null);
      messageReactionRepository.find.mockResolvedValueOnce([]);
      roomsFacade.canAccessRoom.mockImplementation((u) => u.id === mockUser.id);

      await service.toggleReaction(mockUser, msgId, '👍');

      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.REACTION_ADDED,
        expect.anything(),
      );
    });
  });

  describe('readAll', () => {
    it('marks all room messages as read up to maxId and emits MESSAGES_READ and UNREAD_COUNTS_CHANGED', async () => {
      const maxUuid = v7();
      const maxId = parse(maxUuid);
      messageRepository.findOne.mockResolvedValueOnce({
        id: maxId,
      } as MessageEntity);
      connection.execute.mockResolvedValueOnce({ affectedRows: 5 });

      const result = await service.readAll(mockUser, {
        roomId: 10,
        recipientId: null,
      });

      expect(roomsFacade.assertCanAccessRoom).toHaveBeenCalledWith(
        mockUser,
        10,
      );
      expect(connection.execute).toHaveBeenCalledWith(
        'insert into message_reads (message_id, reader_id, read_at) select m.id, ?, CURRENT_TIMESTAMP from messages m where m.room_id = ? and m.sender_id != ? and m.kind = ? and m.id <= ? on conflict (message_id, reader_id) do nothing',
        [
          mockUser.id,
          10,
          mockUser.id,
          EMessageKind.DEFAULT,
          Buffer.from(maxId),
        ],
        'run',
      );
      expect(messageRepository.findOne).toHaveBeenCalledWith(
        {
          room: 10,
          kind: EMessageKind.DEFAULT,
        },
        expect.anything(),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_READ,
        {
          readerId: mockUser.id,
          roomId: 10,
          recipientId: null,
          messageIds: [],
          maxMessageId: maxUuid,
        },
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.UNREAD_COUNTS_CHANGED,
        expect.objectContaining({
          userId: mockUser.id,
          counts: result,
        }),
      );
    });

    it('is idempotent and does not emit MESSAGES_READ when affectedRows is 0', async () => {
      const maxUuid = v7();
      const maxId = parse(maxUuid);
      messageRepository.findOne.mockResolvedValueOnce({
        id: maxId,
      } as MessageEntity);
      connection.execute.mockResolvedValueOnce({ affectedRows: 0 });

      await service.readAll(mockUser, {
        roomId: 10,
        recipientId: null,
      });

      expect(connection.execute).toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_READ,
        expect.anything(),
      );
    });

    it('marks all DM messages as read up to maxId', async () => {
      const peerId = 2;
      const maxUuid = v7();
      const maxId = parse(maxUuid);
      messageRepository.findOne.mockResolvedValueOnce({
        id: maxId,
      } as MessageEntity);
      connection.execute.mockResolvedValueOnce({ affectedRows: 3 });

      await service.readAll(mockUser, {
        roomId: null,
        recipientId: peerId,
      });

      expect(connection.execute).toHaveBeenCalledWith(
        'insert into message_reads (message_id, reader_id, read_at) select m.id, ?, CURRENT_TIMESTAMP from messages m where m.sender_id = ? and m.recipient_id = ? and m.kind = ? and m.id <= ? on conflict (message_id, reader_id) do nothing',
        [
          mockUser.id,
          peerId,
          mockUser.id,
          EMessageKind.DEFAULT,
          Buffer.from(maxId),
        ],
        'run',
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_READ,
        {
          readerId: mockUser.id,
          roomId: null,
          recipientId: peerId,
          messageIds: [],
          maxMessageId: maxUuid,
        },
      );
    });

    it.each([
      {
        platform: 'SqlitePlatform',
        insert: 'insert into message_reads',
        conflict: true,
      },
      {
        platform: 'PostgreSqlPlatform',
        insert: 'insert into message_reads',
        conflict: true,
      },
      {
        platform: 'MySqlPlatform',
        insert: 'insert ignore into message_reads',
        conflict: false,
      },
    ])(
      'uses $platform syntax for read-all inserts',
      async ({ platform, insert, conflict }) => {
        dbPlatformName = platform;
        const maxId = parse(v7());
        messageRepository.findOne.mockResolvedValueOnce({
          id: maxId,
        } as MessageEntity);
        connection.execute.mockResolvedValueOnce({ affectedRows: 1 });

        await service.readAll(mockUser, {
          roomId: 10,
          recipientId: null,
        });

        const sql = connection.execute.mock.calls[0]?.[0] as string;
        expect(sql.startsWith(insert)).toBe(true);
        expect(sql).toContain(
          'where m.room_id = ? and m.sender_id != ? and m.kind = ? and m.id <= ?',
        );
        expect(
          sql.includes('on conflict (message_id, reader_id) do nothing'),
        ).toBe(conflict);
        expect(sql).not.toContain('insert or ignore');
      },
    );

    it('returns counts without writes for self-DM', async () => {
      const result = await service.readAll(mockUser, {
        roomId: null,
        recipientId: mockUser.id,
      });

      expect(connection.execute).not.toHaveBeenCalled();
      expect(messageRepository.findOne).not.toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('returns counts without executing SQL when chat has no messages', async () => {
      messageRepository.findOne.mockResolvedValueOnce(null);

      const result = await service.readAll(mockUser, {
        roomId: 10,
        recipientId: null,
      });

      expect(connection.execute).not.toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('throws when user cannot access private room', async () => {
      roomsFacade.assertCanAccessRoom.mockRejectedValueOnce(
        AppException.forbidden(
          ApiErrorCode.ROOM_ACCESS_DENIED,
          'Access to room is denied',
        ),
      );

      await expect(
        service.readAll(mockUser, { roomId: 99, recipientId: null }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.ROOM_ACCESS_DENIED,
      });
    });

    describe('ReadAllDto validation', () => {
      it('validates targets through ReadAllDto', () => {
        expect(
          ReadAllDto.schema.safeParse({ roomId: 10, recipientId: null })
            .success,
        ).toBe(true);
        expect(
          ReadAllDto.schema.safeParse({ roomId: null, recipientId: 2 }).success,
        ).toBe(true);
        expect(
          ReadAllDto.schema.safeParse({ roomId: 10, recipientId: 2 }).success,
        ).toBe(false);
        expect(
          ReadAllDto.schema.safeParse({ roomId: null, recipientId: null })
            .success,
        ).toBe(false);
      });
    });
  });

  describe('pinned messages', () => {
    const pinUser: GetUserSafeDto = {
      ...mockUser,
      permissions: [EPermission.SEND_MESSAGES, EPermission.PIN_MESSAGES],
    };

    it('lists a pinned page with total and skips the unread anchor', async () => {
      const msgId = parse(v7());
      const pinnedAt = new Date('2026-11-28T01:00:00.000Z');
      pinnedMessageRepository.count.mockResolvedValueOnce(4);
      pinnedMessageRepository.find.mockResolvedValue([
        {
          message: { id: msgId },
          pinnedBy: { id: pinUser.id },
          pinnedAt,
        } as unknown as PinnedMessageEntity,
      ]);
      messageRepository.find.mockResolvedValueOnce([
        {
          id: msgId,
          kind: EMessageKind.DEFAULT,
          sender: { id: 2, username: 'bob' },
          recipient: null,
          room: { id: 10 },
          content: 'v1:boxed',
          replyToId: null,
          replyTo: null,
          clientId: null,
          mentions: { userIds: [], roleIds: [], everyone: false },
          createdAt: new Date('2026-11-28T00:00:00.000Z'),
          updatedAt: null,
        } as unknown as MessageEntity,
      ]);

      const result = await service.listPinned(pinUser, {
        roomId: 10,
        recipientId: null,
        beforeId: null,
        afterId: null,
        limit: 2,
        latest: true,
      });

      expect(roomsFacade.assertCanAccessRoom).toHaveBeenCalledWith(pinUser, 10);
      expect(messageRepository.findOne).not.toHaveBeenCalled();
      expect(messageRepository.count).not.toHaveBeenCalled();
      expect(pinnedMessageRepository.count).toHaveBeenCalledWith({ room: 10 });
      expect(pinnedMessageRepository.find).toHaveBeenCalledWith(
        { room: 10 },
        expect.objectContaining({
          limit: 3,
          orderBy: { message: { id: 'DESC' } },
        }),
      );
      expect(result.total).toBe(4);
      expect(result.items).toHaveLength(1);
      expect(result.items[0].pinnedAt).toEqual(pinnedAt);
      expect(result.items[0].pinnedById).toBe(pinUser.id);
      expect(result.firstUnreadMessageId).toBeNull();
    });

    it('orders a latest pin page by message id, not by when the pin was created', async () => {
      const olderId = parse(v7());
      const newerId = parse(v7());
      const pins = [
        {
          pinId: 1,
          message: { id: newerId },
          pinnedBy: { id: pinUser.id },
          pinnedAt: new Date('2026-11-28T01:00:00.000Z'),
        },
        {
          pinId: 2,
          message: { id: olderId },
          pinnedBy: { id: pinUser.id },
          pinnedAt: new Date('2026-11-28T02:00:00.000Z'),
        },
      ];
      pinnedMessageRepository.find.mockImplementation(
        async (_where, options) => {
          const order = options?.orderBy?.message;
          const byMessageId =
            order != null &&
            typeof order === 'object' &&
            'id' in order &&
            (order.id === 'DESC' || order.id === 'ASC');
          const sorted = [...pins].sort((left, right) => {
            if (
              byMessageId &&
              typeof order === 'object' &&
              order &&
              'id' in order
            ) {
              const cmp = Buffer.compare(
                Buffer.from(left.message.id),
                Buffer.from(right.message.id),
              );
              return order.id === 'ASC' ? cmp : -cmp;
            }
            return right.pinId - left.pinId;
          });
          return sorted.slice(0, options?.limit ?? sorted.length);
        },
      );
      messageRepository.find.mockResolvedValueOnce([
        {
          id: olderId,
          kind: EMessageKind.DEFAULT,
          sender: { id: 2, username: 'bob' },
          recipient: null,
          room: { id: 10 },
          content: 'v1:boxed',
          replyToId: null,
          replyTo: null,
          clientId: null,
          mentions: { userIds: [], roleIds: [], everyone: false },
          createdAt: new Date('2012-12-10T00:00:00.000Z'),
          updatedAt: null,
        } as unknown as MessageEntity,
        {
          id: newerId,
          kind: EMessageKind.DEFAULT,
          sender: { id: 2, username: 'bob' },
          recipient: null,
          room: { id: 10 },
          content: 'v1:boxed',
          replyToId: null,
          replyTo: null,
          clientId: null,
          mentions: { userIds: [], roleIds: [], everyone: false },
          createdAt: new Date('2012-12-12T00:00:00.000Z'),
          updatedAt: null,
        } as unknown as MessageEntity,
      ]);

      const result = await service.listPinned(pinUser, {
        roomId: 10,
        recipientId: null,
        beforeId: null,
        afterId: null,
        limit: 2,
        latest: true,
      });

      expect(result.items.map((item) => item.id)).toEqual([
        uuidStringify(newerId),
        uuidStringify(olderId),
      ]);
    });

    it('returns the oldest pin first when the banner is above every pin', async () => {
      const olderId = parse(v7());
      const newerId = parse(v7());
      pinnedMessageRepository.find.mockImplementation(
        async (_where, options) => {
          const order = options?.orderBy?.message;
          const direction =
            order != null && typeof order === 'object' && 'id' in order
              ? order.id
              : 'DESC';
          const rows = [
            {
              message: { id: newerId },
              pinnedBy: { id: pinUser.id },
              pinnedAt: new Date('2026-11-28T02:00:00.000Z'),
            },
            {
              message: { id: olderId },
              pinnedBy: { id: pinUser.id },
              pinnedAt: new Date('2026-11-28T01:00:00.000Z'),
            },
          ];
          const sorted = [...rows].sort((left, right) => {
            const cmp = Buffer.compare(
              Buffer.from(left.message.id),
              Buffer.from(right.message.id),
            );
            return direction === 'ASC' ? cmp : -cmp;
          });
          return sorted.slice(0, options?.limit ?? sorted.length);
        },
      );
      messageRepository.find.mockResolvedValueOnce([
        {
          id: olderId,
          kind: EMessageKind.DEFAULT,
          sender: { id: 2, username: 'bob' },
          recipient: null,
          room: { id: 10 },
          content: 'v1:boxed',
          replyToId: null,
          replyTo: null,
          clientId: null,
          mentions: { userIds: [], roleIds: [], everyone: false },
          createdAt: new Date('2012-12-10T00:00:00.000Z'),
          updatedAt: null,
        } as unknown as MessageEntity,
      ]);

      const result = await service.listPinned(pinUser, {
        roomId: 10,
        recipientId: null,
        beforeId: null,
        afterId: null,
        limit: 1,
        oldest: true,
      });

      expect(result.items[0]?.id).toBe(uuidStringify(olderId));
      expect(result.index).toBe(0);
    });

    it('returns the older-pin count for a single banner pin', async () => {
      const msgId = parse(v7());
      pinnedMessageRepository.count
        .mockResolvedValueOnce(4)
        .mockResolvedValueOnce(1);
      pinnedMessageRepository.find.mockResolvedValue([
        {
          message: { id: msgId },
          pinnedBy: { id: pinUser.id },
          pinnedAt: new Date('2026-11-28T01:00:00.000Z'),
        } as unknown as PinnedMessageEntity,
      ]);
      messageRepository.find.mockResolvedValueOnce([
        {
          id: msgId,
          kind: EMessageKind.DEFAULT,
          sender: { id: 2, username: 'bob' },
          recipient: null,
          room: { id: 10 },
          content: 'v1:boxed',
          replyToId: null,
          replyTo: null,
          clientId: null,
          mentions: { userIds: [], roleIds: [], everyone: false },
          createdAt: new Date('2026-11-28T00:00:00.000Z'),
          updatedAt: null,
        } as unknown as MessageEntity,
      ]);

      const result = await service.listPinned(pinUser, {
        roomId: 10,
        recipientId: null,
        beforeId: null,
        afterId: null,
        limit: 1,
        latest: true,
      });

      expect(pinnedMessageRepository.count).toHaveBeenNthCalledWith(2, {
        room: 10,
        message: { $lt: msgId },
      });
      expect(result.index).toBe(1);
      expect(result.total).toBe(4);
    });

    it('returns the pin total for every pinned page', async () => {
      pinnedMessageRepository.count.mockResolvedValueOnce(0);
      pinnedMessageRepository.find.mockResolvedValue([]);

      const result = await service.listPinned(pinUser, {
        roomId: 10,
        recipientId: null,
        beforeId: null,
        afterId: null,
        limit: 2,
      });

      expect(pinnedMessageRepository.count).toHaveBeenCalledWith({ room: 10 });
      expect(result.total).toBe(0);
      expect(result.items).toEqual([]);
    });

    it('pages a direct chat from the canonical participant pair', async () => {
      pinnedMessageRepository.find.mockResolvedValue([]);

      await service.listPinned(pinUser, {
        roomId: null,
        recipientId: 2,
        beforeId: null,
        afterId: null,
        limit: 2,
      });

      expect(pinnedMessageRepository.find).toHaveBeenCalledWith(
        { userLow: pinUser.id, userHigh: 2 },
        expect.objectContaining({ orderBy: { message: { id: 'DESC' } } }),
      );
    });

    it('combines pinned and search filters', async () => {
      const msgId = parse(v7());
      pinnedMessageRepository.find.mockResolvedValue([
        {
          message: { id: msgId },
          pinnedBy: { id: pinUser.id },
          pinnedAt: new Date('2026-11-28T01:00:00.000Z'),
        } as unknown as PinnedMessageEntity,
      ]);
      messageRepository.find
        .mockResolvedValueOnce([{ id: msgId } as unknown as MessageEntity])
        .mockResolvedValueOnce([]);

      const result = await service.listPinned(pinUser, {
        roomId: 10,
        recipientId: null,
        beforeId: null,
        afterId: null,
        limit: 20,
        search: 'keyword',
      });

      expect(messageRepository.find).toHaveBeenCalledWith(
        {
          id: { $in: [msgId] },
          $and: [{ id: { $in: 'raw-search-subquery' } }],
        },
        { fields: ['id'] },
      );
      expect(result.total).toBe(1);
      expect(result.firstUnreadMessageId).toBeNull();
    });

    it('pins a room message, creates a service message, and emits MESSAGE_PINNED', async () => {
      const msgUuid = v7();
      const msgId = parse(msgUuid);
      const serviceId = parse(v7());
      const targetMsg = {
        id: msgId,
        kind: EMessageKind.DEFAULT,
        sender: { id: 2, username: 'bob' },
        recipient: null,
        room: { id: 10, name: 'general' },
        content: 'v1:boxed',
        replyToId: null,
        replyTo: null,
        clientId: null,
        mentions: { userIds: [], roleIds: [], everyone: false },
        createdAt: new Date('2026-11-28T00:00:00.000Z'),
        updatedAt: null,
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValueOnce(targetMsg);
      pinnedMessageRepository.findOne.mockResolvedValueOnce(null);
      messageRepository.count.mockResolvedValueOnce(0);
      messageRepository.create.mockImplementationOnce(
        (data) =>
          ({
            id: serviceId,
            ...data,
            sender: { id: pinUser.id, username: pinUser.username },
            room: { id: 10 },
            recipient: null,
            createdAt: new Date(),
            updatedAt: null,
          }) as unknown as MessageEntity,
      );

      const res = await service.pinMessage(pinUser, msgUuid);

      expect(res.message.id).toBe(msgUuid);
      expect(res.message.pinnedById).toBe(pinUser.id);
      expect(res.message.pinnedAt).toBeInstanceOf(Date);
      expect(pinnedMessageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          room: { id: 10 },
          userLow: null,
          userHigh: null,
        }),
        { persist: true },
      );
      expect(res.serviceMessage).not.toBeNull();
      expect(res.serviceMessage?.kind).toBe(EMessageKind.MESSAGE_PINNED);
      expect(res.serviceMessage?.replyTo?.id).toBe(msgUuid);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_PINNED,
        res,
      );
    });

    it('pins a direct message from peer with recipient set to the peer on service message', async () => {
      const msgUuid = v7();
      const msgId = parse(msgUuid);
      const serviceId = parse(v7());
      const targetMsg = {
        id: msgId,
        kind: EMessageKind.DEFAULT,
        sender: { id: 2, username: 'bob' },
        recipient: { id: mockUser.id },
        room: null,
        content: 'v1:boxed',
        replyToId: null,
        replyTo: null,
        clientId: null,
        mentions: { userIds: [], roleIds: [], everyone: false },
        createdAt: new Date('2026-11-28T00:00:00.000Z'),
        updatedAt: null,
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValueOnce(targetMsg);
      pinnedMessageRepository.findOne.mockResolvedValueOnce(null);
      messageRepository.count.mockResolvedValueOnce(0);
      messageRepository.create.mockImplementationOnce(
        (data) =>
          ({
            id: serviceId,
            ...data,
            sender: { id: mockUser.id, username: mockUser.username },
            room: null,
            recipient: { id: 2 },
            createdAt: new Date(),
            updatedAt: null,
          }) as unknown as MessageEntity,
      );

      const res = await service.pinMessage(mockUser, msgUuid);

      expect(res.serviceMessage?.recipientId).toBe(2);
      expect(res.serviceMessage?.senderId).toBe(mockUser.id);
      expect(pinnedMessageRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          room: null,
          userLow: { id: 1 },
          userHigh: { id: 2 },
        }),
        { persist: true },
      );
    });

    it('is idempotent when pinning an already pinned message', async () => {
      const msgUuid = v7();
      const msgId = parse(msgUuid);
      const targetMsg = {
        id: msgId,
        kind: EMessageKind.DEFAULT,
        sender: { id: 2, username: 'bob' },
        recipient: null,
        room: { id: 10 },
        content: 'v1:boxed',
        replyToId: null,
        replyTo: null,
        clientId: null,
        mentions: { userIds: [], roleIds: [], everyone: false },
        createdAt: new Date(),
        updatedAt: null,
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValueOnce(targetMsg);
      pinnedMessageRepository.findOne.mockResolvedValueOnce({
        id: 1,
        message: { id: msgId },
        pinnedAt: new Date(),
        pinnedBy: { id: pinUser.id },
      } as unknown as PinnedMessageEntity);

      const res = await service.pinMessage(pinUser, msgUuid);

      expect(res.serviceMessage).toBeNull();
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('rejects pinning in a room without PIN_MESSAGES permission', async () => {
      const msgUuid = v7();
      messageRepository.findOne.mockResolvedValueOnce({
        id: parse(msgUuid),
        kind: EMessageKind.DEFAULT,
        sender: { id: 2, username: 'bob' },
        recipient: null,
        room: { id: 10 },
      } as unknown as MessageEntity);

      await expect(service.pinMessage(mockUser, msgUuid)).rejects.toMatchObject(
        {
          code: ApiErrorCode.FORBIDDEN,
        },
      );
    });

    it('rejects pinning when the configured limit is reached', async () => {
      const msgUuid = v7();
      settingsService.getValue.mockImplementation(async (key: ESettingKey) => {
        if (key === ESettingKey.MAX_PINNED_MESSAGES) return 2;
        return 0;
      });
      messageRepository.findOne.mockResolvedValueOnce({
        id: parse(msgUuid),
        kind: EMessageKind.DEFAULT,
        sender: { id: 2, username: 'bob' },
        recipient: null,
        room: { id: 10 },
      } as unknown as MessageEntity);
      pinnedMessageRepository.findOne.mockResolvedValueOnce(null);
      pinnedMessageRepository.count.mockResolvedValueOnce(2);

      await expect(service.pinMessage(pinUser, msgUuid)).rejects.toMatchObject({
        code: ApiErrorCode.PINNED_MESSAGES_LIMIT_REACHED,
      });
      expect(pinnedMessageRepository.count).toHaveBeenCalledWith({ room: 10 });
      expect(connection.execute).toHaveBeenCalledWith(
        'update rooms set name = name where id = ?',
        [10],
      );
      expect(messageRepository.count).not.toHaveBeenCalled();
    });

    it('pins when the limit setting is 0', async () => {
      const msgUuid = v7();
      const msgId = parse(msgUuid);
      const serviceId = parse(v7());
      messageRepository.findOne.mockResolvedValueOnce({
        id: msgId,
        kind: EMessageKind.DEFAULT,
        sender: { id: 2, username: 'bob' },
        recipient: null,
        room: { id: 10 },
        content: 'v1:boxed',
        replyToId: null,
        replyTo: null,
        clientId: null,
        mentions: { userIds: [], roleIds: [], everyone: false },
        createdAt: new Date(),
        updatedAt: null,
      } as unknown as MessageEntity);
      pinnedMessageRepository.findOne.mockResolvedValueOnce(null);
      messageRepository.create.mockImplementationOnce(
        (data) =>
          ({
            id: serviceId,
            ...data,
            sender: { id: pinUser.id, username: pinUser.username },
            room: { id: 10 },
            recipient: null,
            createdAt: new Date(),
            updatedAt: null,
          }) as unknown as MessageEntity,
      );

      const res = await service.pinMessage(pinUser, msgUuid);

      expect(res.message.id).toBe(msgUuid);
      expect(messageRepository.count).not.toHaveBeenCalled();
      expect(pinnedMessageRepository.count).not.toHaveBeenCalled();
      expect(connection.execute).not.toHaveBeenCalledWith(
        'update rooms set name = name where id = ?',
        [10],
      );
    });

    it('rejects pinning, editing, reacting, or replying to a service message', async () => {
      const msgUuid = v7();
      const serviceMsg = {
        id: parse(msgUuid),
        kind: EMessageKind.MESSAGE_PINNED,
        sender: { id: pinUser.id, username: pinUser.username },
        recipient: null,
        room: { id: 10 },
      } as unknown as MessageEntity;

      messageRepository.findOne.mockResolvedValue(serviceMsg);

      await expect(service.pinMessage(pinUser, msgUuid)).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_SERVICE_ACTION_FORBIDDEN,
      });
      await expect(
        service.updateMessage(pinUser, msgUuid, { content: '<p>x</p>' }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_SERVICE_ACTION_FORBIDDEN,
      });
      await expect(
        service.toggleReaction(pinUser, msgUuid, '👍'),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_SERVICE_ACTION_FORBIDDEN,
      });
      await expect(
        service.create(pinUser, {
          roomId: 10,
          recipientId: null,
          content: '<p>hi</p>',
          replyToId: msgUuid,
          attachmentIds: [],
        }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_SERVICE_ACTION_FORBIDDEN,
      });
    });

    it('unpins a single message and emits MESSAGE_UNPINNED', async () => {
      const msgUuid = v7();
      const msgId = parse(msgUuid);
      messageRepository.findOne.mockResolvedValueOnce({
        id: msgId,
        sender: { id: 2, username: 'bob' },
        recipient: null,
        room: { id: 10 },
      } as unknown as MessageEntity);
      em.nativeDelete.mockResolvedValueOnce(1);

      await service.unpinMessage(pinUser, msgUuid);

      expect(em.nativeDelete).toHaveBeenCalledWith(PinnedMessageEntity, {
        message: msgId,
      });
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_UNPINNED,
        {
          messageId: msgUuid,
          roomId: 10,
          recipientId: null,
          senderId: 2,
        },
      );
    });

    it('emits MESSAGE_UNPINNED when deleting a pinned message', async () => {
      const msgUuid = v7();
      messageRepository.findOne.mockResolvedValueOnce({
        id: parse(msgUuid),
        kind: EMessageKind.DEFAULT,
        sender: { id: pinUser.id, username: pinUser.username },
        recipient: null,
        room: { id: 10 },
      } as unknown as MessageEntity);
      pinnedMessageRepository.findOne.mockResolvedValueOnce({
        id: 1,
      } as unknown as PinnedMessageEntity);

      await service.delete(pinUser, msgUuid);

      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_UNPINNED,
        {
          messageId: msgUuid,
          roomId: 10,
          recipientId: null,
          senderId: pinUser.id,
        },
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGE_DELETED,
        expect.objectContaining({ id: msgUuid }),
      );
    });

    it('unpins all messages in a chat and emits MESSAGES_UNPINNED_ALL', async () => {
      await service.unpinAll(pinUser, { roomId: 10, recipientId: null });

      expect(em.nativeDelete).toHaveBeenCalledWith(PinnedMessageEntity, {
        room: 10,
      });
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.MESSAGES_UNPINNED_ALL,
        {
          roomId: 10,
          recipientId: null,
          actorId: pinUser.id,
        },
      );
    });
  });

  describe('drafts', () => {
    const updatedAt = new Date('2026-12-10T00:00:00.000Z');

    it('returns only the author drafts the user can still open, decrypted', async () => {
      secretBoxService.decrypt.mockReturnValue('hello draft');
      draftRepository.find.mockResolvedValue([
        {
          content: 'v1:boxed',
          updatedAt,
          room: { id: 10, isPrivate: false },
          recipient: null,
        },
        {
          content: 'v1:hidden',
          updatedAt,
          room: { id: 11, isPrivate: true },
          recipient: null,
        },
      ] as unknown as MessageDraftEntity[]);
      roomsFacade.canAccessRoom.mockImplementation(
        (_user, room) => (room as { id: number }).id === 10,
      );

      const drafts = await service.listDrafts(mockUser);

      expect(drafts).toEqual([
        {
          roomId: 10,
          recipientId: null,
          content: 'hello draft',
          updatedAt,
        },
      ]);
      expect(drafts[0]?.content).not.toContain('v1:');
    });

    it('rejects a draft for a room the user cannot access', async () => {
      roomsFacade.assertCanAccessRoom.mockRejectedValue(
        AppException.forbidden(ApiErrorCode.ROOM_ACCESS_DENIED, 'denied'),
      );

      await expect(
        service.upsertDraft(mockUser, {
          roomId: 99,
          recipientId: null,
          content: '<p>secret</p>',
          baseUpdatedAt: null,
        }),
      ).rejects.toBeInstanceOf(AppException);
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.DRAFT_UPDATED,
        expect.anything(),
      );
    });

    it('stores a draft and emits it only for the author', async () => {
      draftRepository.findOne.mockResolvedValue(null);
      const saved = await service.upsertDraft(mockUser, {
        roomId: null,
        recipientId: 2,
        content: '<p>later</p>',
        baseUpdatedAt: null,
      });

      expect(saved.content).toBe('<p>later</p>');
      expect(saved.content).not.toBe('v1:boxed');
      expect(secretBoxService.encrypt).toHaveBeenCalledWith(
        '<p>later</p>',
        CHAT_DRAFT_PURPOSE,
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.DRAFT_UPDATED,
        {
          userId: mockUser.id,
          draft: saved,
        },
      );
    });

    it('clears a draft when the text is empty', async () => {
      draftRepository.findOne.mockResolvedValue({
        content: 'v1:boxed',
        updatedAt,
      } as MessageDraftEntity);

      const cleared = await service.upsertDraft(mockUser, {
        roomId: 10,
        recipientId: null,
        content: '<p></p>',
        baseUpdatedAt: updatedAt,
      });

      expect(cleared).toEqual({
        roomId: 10,
        recipientId: null,
        content: null,
        updatedAt: null,
      });
      expect(em.remove).toHaveBeenCalled();
      expect(secretBoxService.encrypt).not.toHaveBeenCalled();
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.DRAFT_UPDATED,
        { userId: mockUser.id, draft: cleared },
      );
    });

    it('returns the current draft when baseUpdatedAt is stale', async () => {
      secretBoxService.decrypt.mockReturnValue('server copy');
      draftRepository.findOne.mockResolvedValue({
        content: 'v1:boxed',
        updatedAt,
      } as MessageDraftEntity);

      await expect(
        service.upsertDraft(mockUser, {
          roomId: 10,
          recipientId: null,
          content: '<p>stale</p>',
          baseUpdatedAt: null,
        }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.DRAFT_CONFLICT,
        draft: {
          roomId: 10,
          recipientId: null,
          content: 'server copy',
          updatedAt,
        },
      });
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        TextRoomsDomainEvents.DRAFT_UPDATED,
        expect.anything(),
      );
    });
  });
});

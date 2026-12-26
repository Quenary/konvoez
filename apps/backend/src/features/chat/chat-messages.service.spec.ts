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
import { ChatMessagesService } from './chat-messages.service';
import { ChatPinnedChatsService } from './chat-pinned-chats.service';
import { ChatUnreadMarksService } from './chat-unread-marks.service';
import {
  MessageEntity,
  MessageMentionEntity,
  MessageReadEntity,
  MessageReactionEntity,
  MessageSearchTokenEntity,
  MessageDraftEntity,
} from './chat.entity';
import { UsersService } from '../users/users.service';
import { RoomsFacade } from '../rooms/rooms.facade';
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
import { ChatDomainEvents } from './chat.events';
import { MentionsService } from './mentions.service';
import { createChatTestContext, mockUser } from './chat-testing';

describe('ChatMessagesService', () => {
  let service: ChatMessagesService;
  let messageRepository: jest.Mocked<EntityRepository<MessageEntity>>;
  let messageReadRepository: jest.Mocked<EntityRepository<MessageReadEntity>>;
  let messageReactionRepository: jest.Mocked<
    EntityRepository<MessageReactionEntity>
  >;
  let messageMentionRepository: jest.Mocked<
    EntityRepository<MessageMentionEntity>
  >;
  let draftRepository: jest.Mocked<EntityRepository<MessageDraftEntity>>;
  let usersService: jest.Mocked<UsersService>;
  let roomsFacade: jest.Mocked<RoomsFacade>;
  let searchTokenService: jest.Mocked<SearchTokenService>;
  let mentionsService: jest.Mocked<MentionsService>;
  let eventEmitter: { emit: jest.Mock };
  let em: jest.Mocked<EntityManager>;
  let attachmentsService: {
    findAttachedByMessageIds: jest.Mock;
    claimForMessage: jest.Mock;
  };
  let settingsService: { getValue: jest.Mock };
  let chatPinnedChatsService: ChatPinnedChatsService;
  let chatUnreadMarksService: ChatUnreadMarksService;

  beforeEach(() => {
    const ctx = createChatTestContext();
    service = ctx.chatMessagesService;
    chatPinnedChatsService = ctx.chatPinnedChatsService;
    chatUnreadMarksService = ctx.chatUnreadMarksService;
    messageRepository = ctx.messageRepository;
    messageReadRepository = ctx.messageReadRepository;
    messageReactionRepository = ctx.messageReactionRepository;
    messageMentionRepository = ctx.messageMentionRepository;
    draftRepository = ctx.draftRepository;
    usersService = ctx.usersService;
    roomsFacade = ctx.roomsFacade;
    searchTokenService = ctx.searchTokenService;
    mentionsService = ctx.mentionsService;
    eventEmitter = ctx.eventEmitter;
    em = ctx.em;
    attachmentsService = ctx.attachmentsService;
    settingsService = ctx.settingsService;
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
        ChatDomainEvents.MESSAGE_CREATED,
        expect.objectContaining({
          recipientId: mockUser.id,
          senderId: mockUser.id,
          isRead: true,
        }),
      );
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        ChatDomainEvents.DIRECT_MESSAGE_CREATED,
        expect.anything(),
      );
    });

    it('clears unread marks after a new default message is created', async () => {
      const clearMarks = jest
        .spyOn(chatUnreadMarksService, 'clearMarksForNewMessage')
        .mockResolvedValue(undefined);
      const msgId = parse(v7());
      messageRepository.create.mockReturnValue({
        id: msgId,
        sender: { id: mockUser.id, username: mockUser.username },
        recipient: { id: 2 },
        room: null,
        createdAt: new Date(),
        updatedAt: null,
        content: 'v1:boxed',
        searchTokens: { add: jest.fn() },
      } as unknown as MessageEntity);
      usersService.findOne.mockResolvedValue({
        id: 2,
        username: 'bob',
      } as never);

      await service.create(mockUser, {
        attachmentIds: [],
        content: 'Hello',
        roomId: null,
        recipientId: 2,
      });

      expect(clearMarks).toHaveBeenCalledWith({
        roomId: null,
        senderId: mockUser.id,
        recipientId: 2,
      });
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
        ChatDomainEvents.MESSAGE_CREATED,
        result,
      );
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        ChatDomainEvents.DIRECT_MESSAGE_CREATED,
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
        ChatDomainEvents.DIRECT_MESSAGE_CREATED,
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
        ChatDomainEvents.REPLY_CREATED,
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
        ChatDomainEvents.REPLY_CREATED,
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

    it('rejects a reply aimed at a message from another direct chat', async () => {
      usersService.findOne.mockResolvedValue({
        id: 2,
        username: 'bob',
      } as unknown as UserEntity);
      messageRepository.findOne.mockResolvedValue({
        id: parse(v7()),
        sender: { id: 3, username: 'carol' },
        recipient: { id: 4 },
        room: null,
      } as unknown as MessageEntity);

      await expect(
        service.create(mockUser, {
          attachmentIds: [],
          content: 'Hello',
          roomId: null,
          recipientId: 2,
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
        ChatDomainEvents.MESSAGE_CREATED,
        expect.anything(),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        ChatDomainEvents.DRAFT_UPDATED,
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
        ChatDomainEvents.MESSAGE_CREATED,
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
        ChatDomainEvents.MESSAGE_CREATED,
        expect.anything(),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        ChatDomainEvents.DRAFT_UPDATED,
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
        ChatDomainEvents.DRAFT_UPDATED,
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
        ChatDomainEvents.MESSAGE_CREATED,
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

    it('rejects attachments when they are disabled', async () => {
      settingsService.getValue.mockImplementation(async (key: ESettingKey) => {
        if (key === ESettingKey.ATTACHMENTS_ENABLED) return false;
        return null;
      });

      await expect(
        service.create(mockUser, {
          content: 'Hello',
          roomId: 10,
          recipientId: null,
          attachmentIds: [v7()],
        }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.ATTACHMENTS_DISABLED,
      });
      expect(messageRepository.create).not.toHaveBeenCalled();
    });

    it('rejects a sender without SEND_MESSAGES', async () => {
      const muted = { ...mockUser, permissions: [] };

      await expect(
        service.create(muted, {
          attachmentIds: [],
          content: 'Hello',
          roomId: 10,
          recipientId: null,
        }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.FORBIDDEN,
      });
      expect(roomsFacade.assertCanAccessRoom).not.toHaveBeenCalled();
    });

    it('rejects attachments when the sender lacks USE_ATTACHMENTS', async () => {
      const noFiles = {
        ...mockUser,
        permissions: [EPermission.SEND_MESSAGES],
      };

      await expect(
        service.create(noFiles, {
          content: 'Hello',
          roomId: 10,
          recipientId: null,
          attachmentIds: [v7()],
        }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.FORBIDDEN,
      });
      expect(attachmentsService.claimForMessage).not.toHaveBeenCalled();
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
        ChatDomainEvents.MENTION_CREATED,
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
        ChatDomainEvents.MESSAGE_UPDATED,
        expect.anything(),
      );
      expect(eventEmitter.emit).not.toHaveBeenCalledWith(
        ChatDomainEvents.DRAFT_UPDATED,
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
        ChatDomainEvents.MESSAGE_NOTIFICATION_UPDATED,
        expect.objectContaining({
          recipientIds: [3],
          messageId: msgId,
        }),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        ChatDomainEvents.MENTION_CREATED,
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
        ChatDomainEvents.MESSAGE_NOTIFICATION_UPDATED,
        expect.objectContaining({
          recipientIds: [5],
          messageId: msgId,
        }),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        ChatDomainEvents.MENTION_CREATED,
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
        ChatDomainEvents.MESSAGE_NOTIFICATION_UPDATED,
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

    it('rejects an edit that would leave the message empty', async () => {
      const msgId = v7();
      messageRepository.findOne.mockResolvedValue({
        id: parse(msgId),
        kind: EMessageKind.DEFAULT,
        sender: { id: mockUser.id, username: mockUser.username },
        content: 'v1:boxed',
      } as unknown as MessageEntity);

      await expect(
        service.updateMessage(mockUser, msgId, { content: '<p></p>' }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_EMPTY,
      });
      expect(em.flush).not.toHaveBeenCalled();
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
        ChatDomainEvents.MENTION_CREATED,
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
        ChatDomainEvents.MENTION_CREATED,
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
        ChatDomainEvents.MENTION_CREATED,
        expect.anything(),
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        ChatDomainEvents.MESSAGE_NOTIFICATION_UPDATED,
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
        ChatDomainEvents.MESSAGE_DELETED,
        expect.objectContaining({ id: msgId }),
      );
    });

    it('drops direct-chat pins after the last message is deleted', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
        recipient: { id: 2 },
        room: null,
      } as unknown as MessageEntity;
      const dropPins = jest
        .spyOn(chatPinnedChatsService, 'dropPinsForEmptyDirectChat')
        .mockResolvedValue(undefined);

      messageRepository.findOne.mockResolvedValue(existing);

      await service.delete(mockUser, msgId);

      expect(dropPins).toHaveBeenCalledWith(mockUser.id, 2);
    });

    it('drops unread marks after the last direct message is deleted', async () => {
      const msgId = v7();
      const existing = {
        id: parse(msgId),
        sender: { id: mockUser.id, username: mockUser.username },
        recipient: { id: 2 },
        room: null,
      } as unknown as MessageEntity;
      const dropMarks = jest
        .spyOn(chatUnreadMarksService, 'dropMarksForEmptyDirectChat')
        .mockResolvedValue(undefined);

      messageRepository.findOne.mockResolvedValue(existing);

      await service.delete(mockUser, msgId);

      expect(dropMarks).toHaveBeenCalledWith(mockUser.id, 2);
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
        ChatDomainEvents.MESSAGE_DELETED,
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
        ChatDomainEvents.MESSAGE_DELETED,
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
          ChatDomainEvents.MESSAGE_DELETED,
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
});

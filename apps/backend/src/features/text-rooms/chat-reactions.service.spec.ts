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

import { ChatReactionsService } from './chat-reactions.service';
import { MessageEntity, MessageReactionEntity } from './text-rooms.entity';
import { RoomsFacade } from '../rooms/rooms.facade';
import { SecretBoxService } from '@shared/services/secret-box.service';
import { EntityRepository, EntityManager } from '@mikro-orm/core';
import { parse, v7 } from 'uuid';
import { ApiErrorCode } from '@konvoez/shared';
import { TextRoomsDomainEvents } from './text-rooms.events';
import { createTextRoomsTestContext, mockUser } from './text-rooms-testing';

describe('ChatReactionsService', () => {
  let service: ChatReactionsService;
  let messageRepository: jest.Mocked<EntityRepository<MessageEntity>>;
  let messageReactionRepository: jest.Mocked<
    EntityRepository<MessageReactionEntity>
  >;
  let roomsFacade: jest.Mocked<RoomsFacade>;
  let secretBoxService: jest.Mocked<SecretBoxService>;
  let eventEmitter: { emit: jest.Mock };
  let em: jest.Mocked<EntityManager>;

  beforeEach(() => {
    const ctx = createTextRoomsTestContext();
    service = ctx.chatReactionsService;
    messageRepository = ctx.messageRepository;
    messageReactionRepository = ctx.messageReactionRepository;
    roomsFacade = ctx.roomsFacade;
    secretBoxService = ctx.secretBoxService;
    eventEmitter = ctx.eventEmitter;
    em = ctx.em;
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
});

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
import { ChatReadsService } from './chat-reads.service';
import {
  MessageEntity,
  MessageMentionEntity,
  MessageReadEntity,
} from './text-rooms.entity';
import { UsersService } from '../users/users.service';
import { RoomsFacade } from '../rooms/rooms.facade';
import {
  EntityRepository,
  EntityManager,
  UniqueConstraintViolationException,
} from '@mikro-orm/core';
import { parse, v7, stringify as uuidStringify } from 'uuid';
import { GetUserSafeDto } from '../users/users.dto';
import { UserEntity } from '../users/users.entity';
import { ApiErrorCode, EMessageKind } from '@konvoez/shared';
import { TextRoomsDomainEvents } from './text-rooms.events';
import { ReadAllDto } from './text-rooms.dto';
import { createTextRoomsTestContext, mockUser } from './text-rooms-testing';

describe('ChatReadsService', () => {
  let service: ChatReadsService;
  let messageRepository: jest.Mocked<EntityRepository<MessageEntity>>;
  let messageReadRepository: jest.Mocked<EntityRepository<MessageReadEntity>>;
  let messageMentionRepository: jest.Mocked<
    EntityRepository<MessageMentionEntity>
  >;
  let usersService: jest.Mocked<UsersService>;
  let roomsFacade: jest.Mocked<RoomsFacade>;
  let eventEmitter: { emit: jest.Mock };
  let em: jest.Mocked<EntityManager>;
  let connection: { execute: jest.Mock };
  let dbPlatform: { name: string };

  beforeEach(() => {
    const ctx = createTextRoomsTestContext();
    service = ctx.chatReadsService;
    messageRepository = ctx.messageRepository;
    messageReadRepository = ctx.messageReadRepository;
    messageMentionRepository = ctx.messageMentionRepository;
    usersService = ctx.usersService;
    roomsFacade = ctx.roomsFacade;
    eventEmitter = ctx.eventEmitter;
    em = ctx.em;
    connection = ctx.connection;
    dbPlatform = ctx.platform;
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
        dbPlatform.name = platform;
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
});

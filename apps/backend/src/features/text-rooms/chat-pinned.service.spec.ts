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

import { TextRoomsService } from './text-rooms.service';
import { MessageEntity, PinnedMessageEntity } from './text-rooms.entity';
import { RoomsFacade } from '../rooms/rooms.facade';
import {
  EntityRepository,
  EntityManager,
  UniqueConstraintViolationException,
} from '@mikro-orm/core';
import { parse, v7, stringify as uuidStringify } from 'uuid';
import { GetUserSafeDto } from '../users/users.dto';
import {
  ApiErrorCode,
  EMessageKind,
  EPermission,
  ESettingKey,
} from '@konvoez/shared';
import { TextRoomsDomainEvents } from './text-rooms.events';
import { createTextRoomsTestContext, mockUser } from './text-rooms-testing';

describe('ChatPinnedService', () => {
  let service: TextRoomsService;
  let messageRepository: jest.Mocked<EntityRepository<MessageEntity>>;
  let pinnedMessageRepository: jest.Mocked<
    EntityRepository<PinnedMessageEntity>
  >;
  let roomsFacade: jest.Mocked<RoomsFacade>;
  let eventEmitter: { emit: jest.Mock };
  let em: jest.Mocked<EntityManager>;
  let connection: { execute: jest.Mock };
  let settingsService: { getValue: jest.Mock };

  beforeEach(() => {
    const ctx = createTextRoomsTestContext();
    service = ctx.service;
    messageRepository = ctx.messageRepository;
    pinnedMessageRepository = ctx.pinnedMessageRepository;
    roomsFacade = ctx.roomsFacade;
    eventEmitter = ctx.eventEmitter;
    em = ctx.em;
    connection = ctx.connection;
    settingsService = ctx.settingsService;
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

    it('rejects pinning a missing message', async () => {
      messageRepository.findOne.mockResolvedValueOnce(null);

      await expect(service.pinMessage(pinUser, v7())).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_NOT_FOUND,
      });
    });

    it('rejects pinning a direct message the user is not part of', async () => {
      const msgUuid = v7();
      messageRepository.findOne.mockResolvedValueOnce({
        id: parse(msgUuid),
        kind: EMessageKind.DEFAULT,
        sender: { id: 2, username: 'bob' },
        recipient: { id: 3 },
        room: null,
      } as unknown as MessageEntity);

      await expect(service.pinMessage(pinUser, msgUuid)).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_ACCESS_DENIED,
      });
    });

    it('returns the existing pin when a concurrent pin hits the unique index', async () => {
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
      messageRepository.findOneOrFail = jest
        .fn()
        .mockResolvedValue(targetMsg) as never;
      pinnedMessageRepository.findOne.mockResolvedValueOnce(null);
      em.transactional.mockRejectedValueOnce(
        new UniqueConstraintViolationException(new Error('unique')),
      );

      const res = await service.pinMessage(pinUser, msgUuid);

      expect(res.serviceMessage).toBeNull();
      expect(res.message.id).toBe(msgUuid);
      expect(em.clear).toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('rejects unpinning a missing message', async () => {
      messageRepository.findOne.mockResolvedValueOnce(null);

      await expect(service.unpinMessage(pinUser, v7())).rejects.toMatchObject({
        code: ApiErrorCode.MESSAGE_NOT_FOUND,
      });
    });

    it('rejects unpinning in a room without PIN_MESSAGES permission', async () => {
      const msgUuid = v7();
      messageRepository.findOne.mockResolvedValueOnce({
        id: parse(msgUuid),
        kind: EMessageKind.DEFAULT,
        sender: { id: 2, username: 'bob' },
        recipient: null,
        room: { id: 10 },
      } as unknown as MessageEntity);

      await expect(
        service.unpinMessage(mockUser, msgUuid),
      ).rejects.toMatchObject({
        code: ApiErrorCode.FORBIDDEN,
      });
      expect(em.nativeDelete).not.toHaveBeenCalled();
    });

    it('does not emit MESSAGE_UNPINNED when the message was not pinned', async () => {
      const msgUuid = v7();
      messageRepository.findOne.mockResolvedValueOnce({
        id: parse(msgUuid),
        sender: { id: 2, username: 'bob' },
        recipient: null,
        room: { id: 10 },
      } as unknown as MessageEntity);
      em.nativeDelete.mockResolvedValueOnce(0);

      await service.unpinMessage(pinUser, msgUuid);

      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('rejects unpin-all in a room without PIN_MESSAGES permission', async () => {
      await expect(
        service.unpinAll(mockUser, { roomId: 10, recipientId: null }),
      ).rejects.toMatchObject({
        code: ApiErrorCode.FORBIDDEN,
      });
      expect(em.nativeDelete).not.toHaveBeenCalled();
    });

    it('does not emit MESSAGES_UNPINNED_ALL when the chat has no pins', async () => {
      em.nativeDelete.mockResolvedValueOnce(0);

      await service.unpinAll(pinUser, { roomId: 10, recipientId: null });

      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });
  });
});

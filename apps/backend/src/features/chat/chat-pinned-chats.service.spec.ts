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
import { ChatPinnedChatsService } from './chat-pinned-chats.service';
import { MessageEntity, PinnedChatEntity } from './chat.entity';
import {
  EntityRepository,
  EntityManager,
  UniqueConstraintViolationException,
} from '@mikro-orm/core';
import { ApiErrorCode } from '@konvoez/shared';
import { ChatDomainEvents } from './chat.events';
import { createChatTestContext, mockUser } from './chat-testing';
import { GetUserSafeDto } from '../users/users.dto';
import { UsersService } from '../users/users.service';

describe('ChatPinnedChatsService', () => {
  let service: ChatPinnedChatsService;
  let pinnedChatRepository: jest.Mocked<EntityRepository<PinnedChatEntity>>;
  let messageRepository: jest.Mocked<EntityRepository<MessageEntity>>;
  let usersService: jest.Mocked<UsersService>;
  let eventEmitter: { emit: jest.Mock };
  let em: jest.Mocked<EntityManager>;

  const peer: GetUserSafeDto = {
    ...mockUser,
    id: 2,
    username: 'alice',
    fullname: 'Alice',
  };
  const otherPeer: GetUserSafeDto = {
    ...mockUser,
    id: 3,
    username: 'bob',
    fullname: 'Bob',
  };

  beforeEach(() => {
    const ctx = createChatTestContext();
    service = ctx.chatPinnedChatsService;
    pinnedChatRepository = ctx.pinnedChatRepository;
    messageRepository = ctx.messageRepository;
    usersService = ctx.usersService;
    eventEmitter = ctx.eventEmitter;
    em = ctx.em;
    usersService.toSafeDto.mockImplementation(
      (user) =>
        ({
          ...mockUser,
          id: user.id,
          username: user.username,
          fullname: user.fullname,
        }) as GetUserSafeDto,
    );
    messageRepository.findOne.mockResolvedValue({ id: 'm1' } as never);
    messageRepository.find.mockResolvedValue([
      { sender: mockUser, recipient: peer },
      { sender: otherPeer, recipient: mockUser },
    ] as never);
    pinnedChatRepository.find.mockResolvedValue([]);
  });

  it('lists pinned chats in stored order', async () => {
    pinnedChatRepository.find.mockResolvedValue([
      { chatUser: peer, position: 0 },
      { chatUser: otherPeer, position: 1 },
    ] as never);

    await expect(service.listPinnedChats(mockUser)).resolves.toEqual([
      expect.objectContaining({ id: 2 }),
      expect.objectContaining({ id: 3 }),
    ]);
    expect(pinnedChatRepository.find).toHaveBeenCalledWith(
      { user: mockUser.id },
      { orderBy: { position: 'ASC', id: 'ASC' }, populate: ['chatUser'] },
    );
  });

  it('drops pins whose direct chat no longer has messages', async () => {
    const orphan = { chatUser: peer, position: 0 };
    const remaining = { chatUser: otherPeer, position: 1 };
    pinnedChatRepository.find
      .mockResolvedValueOnce([orphan, remaining] as never)
      .mockResolvedValueOnce([remaining] as never)
      .mockResolvedValueOnce([{ chatUser: otherPeer, position: 0 }] as never)
      .mockResolvedValueOnce([{ chatUser: otherPeer, position: 0 }] as never);
    messageRepository.find.mockResolvedValue([
      { sender: otherPeer, recipient: mockUser },
    ] as never);

    await expect(service.listPinnedChats(mockUser)).resolves.toEqual([
      expect.objectContaining({ id: 3 }),
    ]);
    expect(em.remove).toHaveBeenCalledWith(orphan);
    expect(remaining.position).toBe(0);
    expect(messageRepository.find).toHaveBeenCalledTimes(1);
    expect(eventEmitter.emit).toHaveBeenCalledWith(
      ChatDomainEvents.PINNED_CHATS_CHANGED,
      { userId: mockUser.id, chatUserIds: [otherPeer.id] },
    );
  });

  it('pins an existing direct chat at the next position', async () => {
    usersService.findOne.mockResolvedValue(peer as never);
    pinnedChatRepository.findOne.mockResolvedValue(null);
    pinnedChatRepository.find.mockImplementation((async (
      _where: unknown,
      options?: { fields?: string[] },
    ) => {
      if (options?.fields) {
        return [{ position: 0 }];
      }
      return [
        { chatUser: otherPeer, position: 0 },
        { chatUser: peer, position: 1 },
      ];
    }) as never);

    const result = await service.pinChat(mockUser, { chatUserId: peer.id });

    expect(pinnedChatRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ position: 1 }),
      { persist: true },
    );
    expect(em.flush).toHaveBeenCalled();
    expect(eventEmitter.emit).toHaveBeenCalledWith(
      ChatDomainEvents.PINNED_CHATS_CHANGED,
      { userId: mockUser.id, chatUserIds: [otherPeer.id, peer.id] },
    );
    expect(result.map((chat) => chat.id)).toEqual([3, 2]);
  });

  it('does not insert a second pin for the same chat', async () => {
    usersService.findOne.mockResolvedValue(peer as never);
    pinnedChatRepository.findOne.mockResolvedValue({
      chatUser: peer,
      position: 0,
    } as never);
    pinnedChatRepository.find.mockResolvedValue([
      { chatUser: peer, position: 0 },
    ] as never);

    await service.pinChat(mockUser, { chatUserId: peer.id });

    expect(pinnedChatRepository.create).not.toHaveBeenCalled();
    expect(eventEmitter.emit).not.toHaveBeenCalled();
  });

  it('rejects pinning a user without a direct chat', async () => {
    usersService.findOne.mockResolvedValue(peer as never);
    messageRepository.findOne.mockResolvedValue(null);

    await expect(
      service.pinChat(mockUser, { chatUserId: peer.id }),
    ).rejects.toMatchObject({
      code: ApiErrorCode.NOT_FOUND,
    });
    expect(pinnedChatRepository.create).not.toHaveBeenCalled();
  });

  it('treats a concurrent duplicate pin as success', async () => {
    usersService.findOne.mockResolvedValue(peer as never);
    pinnedChatRepository.findOne.mockResolvedValue(null);
    pinnedChatRepository.find.mockImplementation((async (
      _where: unknown,
      options?: { fields?: string[] },
    ) => {
      if (options?.fields) {
        return [];
      }
      return [{ chatUser: peer, position: 0 }];
    }) as never);
    em.flush.mockRejectedValueOnce(
      new UniqueConstraintViolationException(new Error('unique')),
    );

    await expect(
      service.pinChat(mockUser, { chatUserId: peer.id }),
    ).resolves.toEqual([expect.objectContaining({ id: 2 })]);
    expect(em.clear).toHaveBeenCalled();
  });

  it('unpins a chat and closes the remaining position gap', async () => {
    const remaining = { chatUser: otherPeer, position: 1 };
    pinnedChatRepository.findOne.mockResolvedValue({
      chatUser: peer,
      position: 0,
    } as never);
    pinnedChatRepository.find.mockImplementation((async (
      _where: unknown,
      options?: { orderBy?: { position?: string }; populate?: string[] },
    ) => {
      if (options?.orderBy?.position === 'ASC' && !options.populate) {
        return [remaining];
      }
      return [{ chatUser: otherPeer, position: remaining.position }];
    }) as never);

    const result = await service.unpinChat(mockUser, peer.id);

    expect(em.remove).toHaveBeenCalled();
    expect(remaining.position).toBe(0);
    expect(result.map((chat) => chat.id)).toEqual([3]);
  });

  it('rejects unpinning a chat that is not pinned', async () => {
    pinnedChatRepository.findOne.mockResolvedValue(null);

    await expect(service.unpinChat(mockUser, peer.id)).rejects.toBeInstanceOf(
      AppException,
    );
  });

  it.each([0, -1])('rejects unpinning an invalid chat user %s', async (id) => {
    await expect(service.unpinChat(mockUser, id)).rejects.toMatchObject({
      code: ApiErrorCode.BAD_REQUEST,
    });
    expect(pinnedChatRepository.findOne).not.toHaveBeenCalled();
  });

  it('keeps pins when a direct chat still has messages', async () => {
    messageRepository.findOne.mockResolvedValue({ id: 'm1' } as never);

    await service.dropPinsForEmptyDirectChat(mockUser.id, peer.id);

    expect(pinnedChatRepository.findOne).not.toHaveBeenCalled();
    expect(em.remove).not.toHaveBeenCalled();
    expect(eventEmitter.emit).not.toHaveBeenCalled();
  });

  it('drops both pins when the last direct message is gone', async () => {
    const ownPin = { chatUser: peer, position: 0 };
    const peerPin = { chatUser: mockUser, position: 0 };
    messageRepository.findOne.mockResolvedValue(null);
    pinnedChatRepository.findOne
      .mockResolvedValueOnce(ownPin as never)
      .mockResolvedValueOnce(peerPin as never);
    pinnedChatRepository.find.mockResolvedValue([]);

    await service.dropPinsForEmptyDirectChat(mockUser.id, peer.id);

    expect(em.remove).toHaveBeenCalledWith(ownPin);
    expect(em.remove).toHaveBeenCalledWith(peerPin);
    expect(eventEmitter.emit).toHaveBeenCalledWith(
      ChatDomainEvents.PINNED_CHATS_CHANGED,
      { userId: mockUser.id, chatUserIds: [] },
    );
    expect(eventEmitter.emit).toHaveBeenCalledWith(
      ChatDomainEvents.PINNED_CHATS_CHANGED,
      { userId: peer.id, chatUserIds: [] },
    );
  });

  it('reorders every pinned chat', async () => {
    const first = { chatUser: peer, position: 0 };
    const second = { chatUser: otherPeer, position: 1 };
    pinnedChatRepository.find.mockImplementation((async (
      _where: unknown,
      options?: { orderBy?: unknown },
    ) => {
      if (!options?.orderBy) {
        return [first, second];
      }
      return [
        { chatUser: otherPeer, position: second.position },
        { chatUser: peer, position: first.position },
      ];
    }) as never);

    const result = await service.reorderPinnedChats(mockUser, {
      chatUserIds: [otherPeer.id, peer.id],
    });

    expect(first.position).toBe(1);
    expect(second.position).toBe(0);
    expect(result.map((chat) => chat.id)).toEqual([3, 2]);
  });

  it.each([
    { chatUserIds: [2] },
    { chatUserIds: [2, 3, 4] },
    { chatUserIds: [2, 9] },
  ])('rejects an incomplete or unknown reorder $chatUserIds', async (dto) => {
    pinnedChatRepository.find.mockResolvedValue([
      { chatUser: peer, position: 0 },
      { chatUser: otherPeer, position: 1 },
    ] as never);

    await expect(
      service.reorderPinnedChats(mockUser, dto),
    ).rejects.toMatchObject({
      code: ApiErrorCode.BAD_REQUEST,
    });
  });
});

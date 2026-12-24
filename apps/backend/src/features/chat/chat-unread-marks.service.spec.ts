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
import { ChatUnreadMarksService } from './chat-unread-marks.service';
import { MessageEntity, UnreadChatMarkEntity } from './chat.entity';
import {
  EntityRepository,
  EntityManager,
  UniqueConstraintViolationException,
} from '@mikro-orm/core';
import { ApiErrorCode, ERoomType } from '@konvoez/shared';
import { ChatDomainEvents } from './chat.events';
import { createChatTestContext, mockUser } from './chat-testing';
import { RoomsFacade } from '../rooms/rooms.facade';
import { RoomEntity } from '../rooms/rooms.entity';
import { RoomsService } from '../rooms/rooms.service';
import { GetUserSafeDto } from '../users/users.dto';
import { UsersService } from '../users/users.service';

describe('ChatUnreadMarksService', () => {
  let service: ChatUnreadMarksService;
  let markRepository: jest.Mocked<EntityRepository<UnreadChatMarkEntity>>;
  let messageRepository: jest.Mocked<EntityRepository<MessageEntity>>;
  let usersService: jest.Mocked<UsersService>;
  let roomsFacade: jest.Mocked<RoomsFacade>;
  let eventEmitter: { emit: jest.Mock };
  let em: jest.Mocked<EntityManager>;

  const peer: GetUserSafeDto = {
    ...mockUser,
    id: 2,
    username: 'alice',
    fullname: 'Alice',
  };

  beforeEach(() => {
    const ctx = createChatTestContext();
    service = ctx.chatUnreadMarksService;
    markRepository = ctx.unreadChatMarkRepository;
    messageRepository = ctx.messageRepository;
    usersService = ctx.usersService;
    roomsFacade = ctx.roomsFacade;
    eventEmitter = ctx.eventEmitter;
    em = ctx.em;
    usersService.findOne.mockResolvedValue({ id: peer.id } as never);
    usersService.toSafeDtoWithPermissions.mockResolvedValue(mockUser);
    messageRepository.findOne.mockResolvedValue({ id: 'm1' } as never);
    markRepository.find.mockResolvedValue([]);
    markRepository.findOne.mockResolvedValue(null);
  });

  it('lists accessible text-room and direct marks', async () => {
    markRepository.find.mockResolvedValue([
      {
        room: { id: 10, type: ERoomType.TEXT },
        recipient: null,
      },
      {
        room: { id: 11, type: ERoomType.VOICE },
        recipient: null,
      },
      {
        room: { id: 12, type: ERoomType.TEXT },
        recipient: null,
      },
      {
        room: null,
        recipient: { id: 2 },
      },
    ] as never);
    roomsFacade.canAccessRoom.mockImplementation(
      (_user, room) => room.id !== 12,
    );

    await expect(service.listUnreadMarks(mockUser)).resolves.toEqual([
      { roomId: 10, recipientId: null },
      { roomId: null, recipientId: 2 },
    ]);
    expect(markRepository.find).toHaveBeenCalledWith(
      { user: mockUser.id },
      {
        populate: [
          'room',
          'room.allowedRoles',
          'room.allowedUsers',
          'recipient',
        ],
      },
    );
  });

  it('lists a private text-room mark for a member allowed through the room collections', async () => {
    const roomsService = new RoomsService(
      { getEntityManager: () => ({}) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    roomsFacade.canAccessRoom.mockImplementation((user, room) =>
      roomsService.canAccessRoom(user, room),
    );
    const allowedMemberRoom = {
      id: 10,
      type: ERoomType.TEXT,
      isPrivate: true,
      allowedUsers: {
        isInitialized: () => true,
        getItems: () => [{ id: mockUser.id }],
      },
      allowedRoles: {
        isInitialized: () => true,
        getItems: () => [],
      },
    } as unknown as RoomEntity;
    markRepository.find.mockResolvedValue([
      { room: allowedMemberRoom, recipient: null },
    ] as never);

    await expect(service.listUnreadMarks(mockUser)).resolves.toEqual([
      { roomId: 10, recipientId: null },
    ]);
  });

  it('omits a private text-room mark when the room access collections are uninitialized', async () => {
    const roomsService = new RoomsService(
      { getEntityManager: () => ({}) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    roomsFacade.canAccessRoom.mockImplementation((user, room) =>
      roomsService.canAccessRoom(user, room),
    );
    const uninitializedRoom = {
      id: 10,
      type: ERoomType.TEXT,
      isPrivate: true,
      allowedUsers: {
        isInitialized: () => false,
        getItems: () => [{ id: mockUser.id }],
      },
      allowedRoles: {
        isInitialized: () => false,
        getItems: () => [],
      },
    } as unknown as RoomEntity;
    markRepository.find.mockResolvedValue([
      { room: uninitializedRoom, recipient: null },
    ] as never);

    await expect(service.listUnreadMarks(mockUser)).resolves.toEqual([]);
  });

  it('marks a direct chat and broadcasts the updated list', async () => {
    markRepository.find.mockResolvedValue([
      { room: null, recipient: { id: 2 } },
    ] as never);

    await expect(
      service.markUnread(mockUser, { recipientId: 2 }),
    ).resolves.toEqual([{ roomId: null, recipientId: 2 }]);

    expect(markRepository.create).toHaveBeenCalled();
    expect(eventEmitter.emit).toHaveBeenCalledWith(
      ChatDomainEvents.UNREAD_MARKS_CHANGED,
      {
        userId: mockUser.id,
        marks: [{ roomId: null, recipientId: 2 }],
      },
    );
  });

  it('marks a text room the user can access', async () => {
    roomsFacade.assertCanAccessRoom.mockResolvedValue({
      id: 10,
      type: ERoomType.TEXT,
    } as never);
    markRepository.find.mockResolvedValue([
      { room: { id: 10, type: ERoomType.TEXT }, recipient: null },
    ] as never);

    await expect(service.markUnread(mockUser, { roomId: 10 })).resolves.toEqual(
      [{ roomId: 10, recipientId: null }],
    );
  });

  it('rejects marking a voice room', async () => {
    roomsFacade.assertCanAccessRoom.mockResolvedValue({
      id: 20,
      type: ERoomType.VOICE,
    } as never);

    await expect(
      service.markUnread(mockUser, { roomId: 20 }),
    ).rejects.toBeInstanceOf(AppException);
  });

  it('rejects marking a direct chat that does not exist', async () => {
    messageRepository.findOne.mockResolvedValue(null);

    await expect(
      service.markUnread(mockUser, { recipientId: 2 }),
    ).rejects.toMatchObject({ code: ApiErrorCode.NOT_FOUND });
  });

  it('does not broadcast when the chat is already marked', async () => {
    markRepository.findOne.mockResolvedValue({ id: 1 } as never);
    markRepository.find.mockResolvedValue([
      { room: null, recipient: { id: 2 } },
    ] as never);

    await service.markUnread(mockUser, { recipientId: 2 });

    expect(markRepository.create).not.toHaveBeenCalled();
    expect(eventEmitter.emit).not.toHaveBeenCalled();
  });

  it('treats a unique constraint race as an existing mark', async () => {
    em.flush.mockRejectedValueOnce(
      new UniqueConstraintViolationException('duplicate'),
    );
    markRepository.find.mockResolvedValue([
      { room: null, recipient: { id: 2 } },
    ] as never);

    await expect(
      service.markUnread(mockUser, { recipientId: 2 }),
    ).resolves.toEqual([{ roomId: null, recipientId: 2 }]);
    expect(em.clear).toHaveBeenCalled();
    expect(eventEmitter.emit).not.toHaveBeenCalled();
  });

  it('clears a mark and broadcasts', async () => {
    markRepository.findOne.mockResolvedValue({ id: 1 } as never);
    markRepository.find.mockResolvedValue([]);

    await expect(
      service.unmarkUnread(mockUser, { recipientId: 2 }),
    ).resolves.toEqual([]);
    expect(em.remove).toHaveBeenCalled();
    expect(eventEmitter.emit).toHaveBeenCalledWith(
      ChatDomainEvents.UNREAD_MARKS_CHANGED,
      { userId: mockUser.id, marks: [] },
    );
  });

  it('leaves an unmarked chat unchanged', async () => {
    await service.unmarkUnread(mockUser, { recipientId: 2 });
    expect(em.remove).not.toHaveBeenCalled();
    expect(eventEmitter.emit).not.toHaveBeenCalled();
  });

  it('clears marks of every user when a new room message arrives', async () => {
    markRepository.find.mockResolvedValueOnce([
      { user: { id: 1 } },
      { user: { id: 3 } },
    ] as never);
    markRepository.find.mockResolvedValue([]);
    usersService.findOne.mockImplementation(
      async (id: number) => ({ id }) as never,
    );
    usersService.toSafeDtoWithPermissions.mockImplementation(
      async (user) => ({ ...mockUser, id: user.id }) as GetUserSafeDto,
    );

    await service.clearMarksForNewMessage({
      roomId: 10,
      senderId: 2,
      recipientId: null,
    });

    expect(em.remove).toHaveBeenCalledTimes(2);
    expect(eventEmitter.emit).toHaveBeenCalledTimes(2);
  });

  it('drops marks after the last direct message is deleted', async () => {
    messageRepository.findOne.mockResolvedValue(null);
    markRepository.findOne.mockResolvedValue({ id: 1 } as never);
    markRepository.find.mockResolvedValue([]);
    usersService.findOne.mockImplementation(
      async (id: number) => ({ id }) as never,
    );
    usersService.toSafeDtoWithPermissions.mockImplementation(
      async (user) => ({ ...mockUser, id: user.id }) as GetUserSafeDto,
    );

    await service.dropMarksForEmptyDirectChat(1, 2);

    expect(em.remove).toHaveBeenCalledTimes(2);
    expect(eventEmitter.emit).toHaveBeenCalledTimes(2);
  });
});

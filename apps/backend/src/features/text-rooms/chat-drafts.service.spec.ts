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
import { ChatDraftsService } from './chat-drafts.service';
import { MessageDraftEntity } from './text-rooms.entity';
import { RoomsFacade } from '../rooms/rooms.facade';
import { SecretBoxService } from '@shared/services/secret-box.service';
import {
  EntityRepository,
  EntityManager,
  UniqueConstraintViolationException,
} from '@mikro-orm/core';
import { ApiErrorCode } from '@konvoez/shared';
import { TextRoomsDomainEvents } from './text-rooms.events';
import { CHAT_DRAFT_PURPOSE } from '@shared/master-key/master-key.registry';
import { createTextRoomsTestContext, mockUser } from './text-rooms-testing';

describe('ChatDraftsService', () => {
  let service: ChatDraftsService;
  let draftRepository: jest.Mocked<EntityRepository<MessageDraftEntity>>;
  let roomsFacade: jest.Mocked<RoomsFacade>;
  let secretBoxService: jest.Mocked<SecretBoxService>;
  let eventEmitter: { emit: jest.Mock };
  let em: jest.Mocked<EntityManager>;

  beforeEach(() => {
    const ctx = createTextRoomsTestContext();
    service = ctx.chatDraftsService;
    draftRepository = ctx.draftRepository;
    roomsFacade = ctx.roomsFacade;
    secretBoxService = ctx.secretBoxService;
    eventEmitter = ctx.eventEmitter;
    em = ctx.em;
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

    it('replaces a draft when baseUpdatedAt matches the stored version', async () => {
      draftRepository.findOne.mockResolvedValue({
        content: 'v1:old',
        updatedAt,
      } as MessageDraftEntity);

      const saved = await service.upsertDraft(mockUser, {
        roomId: 10,
        recipientId: null,
        content: '<p>newer</p>',
        baseUpdatedAt: updatedAt,
      });

      expect(saved.content).toBe('<p>newer</p>');
      expect(saved.roomId).toBe(10);
      expect(saved.updatedAt).toBeInstanceOf(Date);
      expect(saved.updatedAt).not.toEqual(updatedAt);
      expect(draftRepository.create).not.toHaveBeenCalled();
      expect(secretBoxService.encrypt).toHaveBeenCalledWith(
        '<p>newer</p>',
        CHAT_DRAFT_PURPOSE,
      );
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        TextRoomsDomainEvents.DRAFT_UPDATED,
        { userId: mockUser.id, draft: saved },
      );
    });

    it('does not emit when clearing a draft that was never stored', async () => {
      const cleared = await service.upsertDraft(mockUser, {
        roomId: 10,
        recipientId: null,
        content: '<p></p>',
        baseUpdatedAt: null,
      });

      expect(cleared.content).toBeNull();
      expect(em.remove).not.toHaveBeenCalled();
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });

    it('returns the current draft when a concurrent insert hits the unique index', async () => {
      secretBoxService.decrypt.mockReturnValue('server copy');
      draftRepository.findOne.mockResolvedValue({
        content: 'v1:boxed',
        updatedAt,
      } as MessageDraftEntity);
      em.transactional.mockRejectedValueOnce(
        new UniqueConstraintViolationException(new Error('unique')),
      );

      await expect(
        service.upsertDraft(mockUser, {
          roomId: 10,
          recipientId: null,
          content: '<p>race</p>',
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
      expect(eventEmitter.emit).not.toHaveBeenCalled();
    });
  });
});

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

import { createChatTestContext, mockUser } from './chat-testing';

describe('ChatService', () => {
  it('forwards each chat operation to the service that owns it', async () => {
    const ctx = createChatTestContext();
    const forwarded = [
      [ctx.chatMessagesService, 'getDirectChats', [mockUser]],
      [ctx.chatMessagesService, 'list', [mockUser, { roomId: 1 }]],
      [ctx.chatMessagesService, 'create', [mockUser, { content: 'hi' }]],
      [
        ctx.chatMessagesService,
        'updateMessage',
        [mockUser, 'id', { content: 'hi' }],
      ],
      [ctx.chatMessagesService, 'delete', [mockUser, 'id']],
      [ctx.chatReadsService, 'getUnreadCounts', [mockUser]],
      [ctx.chatReadsService, 'markRead', [mockUser, { messageIds: [] }]],
      [ctx.chatReadsService, 'readAll', [mockUser, { roomId: 1 }]],
      [ctx.chatReadsService, 'getReaders', [mockUser, 'id']],
      [ctx.chatReactionsService, 'toggleReaction', [mockUser, 'id', '👍']],
      [ctx.chatPinnedService, 'pinMessage', [mockUser, 'id']],
      [ctx.chatPinnedService, 'unpinMessage', [mockUser, 'id']],
      [ctx.chatPinnedService, 'unpinAll', [mockUser, { roomId: 1 }]],
      [ctx.chatPinnedService, 'listPinned', [mockUser, { roomId: 1 }]],
      [ctx.chatDraftsService, 'listDrafts', [mockUser]],
      [ctx.chatDraftsService, 'upsertDraft', [mockUser, { content: 'hi' }]],
      [ctx.chatPinnedChatsService, 'listPinnedChats', [mockUser]],
      [ctx.chatPinnedChatsService, 'pinChat', [mockUser, { chatUserId: 2 }]],
      [ctx.chatPinnedChatsService, 'unpinChat', [mockUser, 2]],
      [
        ctx.chatPinnedChatsService,
        'reorderPinnedChats',
        [mockUser, { chatUserIds: [2, 3] }],
      ],
      [ctx.chatUnreadMarksService, 'listUnreadMarks', [mockUser]],
      [ctx.chatUnreadMarksService, 'markUnread', [mockUser, { roomId: 1 }]],
      [ctx.chatUnreadMarksService, 'unmarkUnread', [mockUser, { roomId: 1 }]],
    ] as const;

    for (const [owner, method, args] of forwarded) {
      const spy = jest
        .spyOn(owner, method)
        .mockResolvedValue('forwarded' as never);
      await expect(
        (
          ctx.service[method] as (
            ...params: readonly unknown[]
          ) => Promise<unknown>
        )(...args),
      ).resolves.toBe('forwarded');
      expect(spy).toHaveBeenCalledWith(...args);
    }
  });
});

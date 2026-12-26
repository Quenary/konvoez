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
  };
});

import { EntityRepository } from '@mikro-orm/core';
import { ApiErrorCode } from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { MessageEntity } from './chat.entity';
import { assertDirectChatExists, hasDirectChat } from './direct-chat-exists';

describe('direct chat exists', () => {
  const findOne = jest.fn();
  const messageRepository = {
    findOne,
  } as unknown as EntityRepository<MessageEntity>;

  beforeEach(() => {
    findOne.mockReset();
  });

  it.each([
    { found: { id: 'm1' }, expected: true },
    { found: null, expected: false },
  ])(
    'returns $expected when a direct message is $found',
    async ({ found, expected }) => {
      findOne.mockResolvedValue(found);

      await expect(hasDirectChat(messageRepository, 1, 2)).resolves.toBe(
        expected,
      );
      expect(findOne).toHaveBeenCalledWith({
        room: null,
        $or: [
          { sender: 1, recipient: 2 },
          { sender: 2, recipient: 1 },
        ],
      });
    },
  );

  it('throws when the direct chat has no messages', async () => {
    findOne.mockResolvedValue(null);

    await expect(
      assertDirectChatExists(messageRepository, 1, 2),
    ).rejects.toMatchObject({
      code: ApiErrorCode.NOT_FOUND,
    });
    await expect(
      assertDirectChatExists(messageRepository, 1, 2),
    ).rejects.toBeInstanceOf(AppException);
  });
});

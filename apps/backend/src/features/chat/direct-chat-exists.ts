import { EntityRepository } from '@mikro-orm/core';
import { ApiErrorCode } from '@konvoez/shared';
import { AppException } from '@shared/errors/app.exception';
import { MessageEntity } from './chat.entity';

export async function hasDirectChat(
  messageRepository: EntityRepository<MessageEntity>,
  userId: number,
  chatUserId: number,
): Promise<boolean> {
  const existing = await messageRepository.findOne({
    room: null,
    $or: [
      { sender: userId, recipient: chatUserId },
      { sender: chatUserId, recipient: userId },
    ],
  });
  return existing != null;
}

export async function assertDirectChatExists(
  messageRepository: EntityRepository<MessageEntity>,
  userId: number,
  chatUserId: number,
): Promise<void> {
  if (await hasDirectChat(messageRepository, userId, chatUserId)) {
    return;
  }
  throw AppException.notFound(ApiErrorCode.NOT_FOUND, {
    message: 'Direct chat not found',
  });
}

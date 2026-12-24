import { EntityManager, EntityRepository } from '@mikro-orm/core';
import { EPermission, ESettingKey } from '@konvoez/shared';
import { AttachmentsService } from '../attachments/attachments.service';
import { RoomEntity } from '../rooms/rooms.entity';
import { RoomsFacade } from '../rooms/rooms.facade';
import { SecretBoxService } from '@shared/services/secret-box.service';
import { SearchTokenService } from '@shared/services/search-token.service';
import { SettingsService } from '../settings/settings.service';
import { GetUserSafeDto } from '../users/users.dto';
import { UsersService } from '../users/users.service';
import { ChatDraftsService } from './chat-drafts.service';
import { ChatMessageProjectionService } from './chat-message-projection.service';
import { ChatMessagesService } from './chat-messages.service';
import { ChatPinnedChatsService } from './chat-pinned-chats.service';
import { ChatUnreadMarksService } from './chat-unread-marks.service';
import { ChatPinnedService } from './chat-pinned.service';
import { ChatReactionsService } from './chat-reactions.service';
import { ChatReadsService } from './chat-reads.service';
import { ChatScopeService } from './chat-scope.service';
import { MentionsService } from './mentions.service';
import { ChatService } from './chat.service';
import {
  MessageDraftEntity,
  MessageEntity,
  MessageMentionEntity,
  MessageReadEntity,
  MessageReactionEntity,
  PinnedChatEntity,
  PinnedMessageEntity,
  UnreadChatMarkEntity,
} from './chat.entity';

export const mockUser: GetUserSafeDto = {
  id: 1,
  username: 'test_user',
  fullname: 'Test User',
  isOwner: false,
  roles: [],
  permissions: [EPermission.SEND_MESSAGES, EPermission.USE_ATTACHMENTS],
  avatarUrl: null,
  createdAt: new Date(),
  updatedAt: null,
};

export function createChatTestContext() {
  const platform = { name: 'SqlitePlatform' };
  const connection = {
    execute: jest.fn().mockResolvedValue({ affectedRows: 1, insertId: 1 }),
  };

  const em = {
    getConnection: jest.fn().mockReturnValue(connection),
    getPlatform: jest.fn(() => ({
      constructor: { name: platform.name },
    })),
    flush: jest.fn().mockResolvedValue(undefined),
    populate: jest.fn().mockResolvedValue(undefined),
    persist: jest.fn(),
    remove: jest.fn(),
    clear: jest.fn(),
    getReference: jest.fn().mockImplementation((_entityName, id) => ({ id })),
    getRepository: jest.fn(),
    create: jest.fn().mockImplementation((_entityName, data) => data),
    nativeDelete: jest.fn().mockResolvedValue(1),
    transactional: jest.fn(async (work: (tx: EntityManager) => unknown) =>
      work(em),
    ),
    createQueryBuilder: jest.fn().mockImplementation(() => ({
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      having: jest.fn().mockReturnThis(),
      toRaw: jest.fn().mockReturnValue('raw-search-subquery'),
    })),
  } as unknown as jest.Mocked<EntityManager>;

  const messageRepository = {
    getEntityManager: jest.fn().mockReturnValue(em),
    find: jest.fn(),
    findOne: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn(),
    assign: jest.fn(),
    remove: jest.fn(),
    createQueryBuilder: jest.fn().mockImplementation(() => ({
      select: jest.fn().mockReturnThis(),
      join: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue([]),
    })),
  } as unknown as jest.Mocked<EntityRepository<MessageEntity>>;

  const messageReadRepository = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(),
    create: jest.fn().mockImplementation((data) => data),
    createQueryBuilder: jest.fn().mockReturnValue({
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      toRaw: jest.fn().mockReturnValue('raw-read-subquery'),
    }),
  } as unknown as jest.Mocked<EntityRepository<MessageReadEntity>>;

  const messageReactionRepository = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(),
    create: jest.fn().mockImplementation((data) => data),
    assign: jest.fn(),
    remove: jest.fn(),
  } as unknown as jest.Mocked<EntityRepository<MessageReactionEntity>>;

  const messageMentionRepository = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(),
    create: jest.fn().mockImplementation((data) => data),
    createQueryBuilder: jest.fn().mockImplementation(() => ({
      select: jest.fn().mockReturnThis(),
      join: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue([]),
    })),
  } as unknown as jest.Mocked<EntityRepository<MessageMentionEntity>>;

  const pinnedMessageRepository = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockImplementation((data) => data),
    count: jest.fn().mockResolvedValue(0),
  } as unknown as jest.Mocked<EntityRepository<PinnedMessageEntity>>;

  const draftRepository = {
    getEntityManager: jest.fn().mockReturnValue(em),
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockImplementation((data) => data),
  } as unknown as jest.Mocked<EntityRepository<MessageDraftEntity>>;

  const pinnedChatRepository = {
    getEntityManager: jest.fn().mockReturnValue(em),
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockImplementation((data) => data),
  } as unknown as jest.Mocked<EntityRepository<PinnedChatEntity>>;

  const unreadChatMarkRepository = {
    getEntityManager: jest.fn().mockReturnValue(em),
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn().mockImplementation((data) => data),
  } as unknown as jest.Mocked<EntityRepository<UnreadChatMarkEntity>>;

  const usersService = {
    findOne: jest.fn(),
    toSafeDto: jest.fn(),
    toSafeDtoWithPermissions: jest.fn().mockImplementation(async (u) => ({
      id: u.id,
      username: u.username,
      isOwner: false,
      roles: [],
      permissions: [],
    })),
  } as unknown as jest.Mocked<UsersService>;

  const roomsFacade = {
    assertCanAccessRoom: jest.fn().mockResolvedValue({
      id: 10,
      name: 'general',
      type: 'TEXT',
      isPrivate: false,
    } as RoomEntity),
    getAccessibleRoomIds: jest.fn().mockResolvedValue(new Set([10])),
    canAccessRoom: jest.fn().mockReturnValue(true),
  } as unknown as jest.Mocked<RoomsFacade>;

  const mentionsService = {
    resolve: jest.fn().mockResolvedValue({
      effective: { userIds: [], roleIds: [], everyone: false },
      recipientIds: [],
      recipients: [],
    }),
    replace: jest.fn().mockResolvedValue([]),
    renderPlainPreview: jest.fn().mockReturnValue('preview'),
  } as unknown as jest.Mocked<MentionsService>;

  const secretBoxService = {
    encrypt: jest.fn().mockReturnValue('v1:boxed'),
    decrypt: jest.fn().mockReturnValue('Decrypted content'),
  } as unknown as jest.Mocked<SecretBoxService>;
  const searchTokenService = {
    hash: jest.fn().mockReturnValue('hashedToken'),
  } as unknown as jest.Mocked<SearchTokenService>;

  const eventEmitter = { emit: jest.fn() };
  const attachmentsService = {
    findAttachedByMessageIds: jest.fn().mockResolvedValue(new Map()),
    claimForMessage: jest.fn().mockResolvedValue(undefined),
  };
  const settingsService = {
    getValue: jest.fn().mockImplementation(async (key: ESettingKey) => {
      if (key === ESettingKey.ATTACHMENTS_ENABLED) {
        return true;
      }
      if (key === ESettingKey.ATTACHMENTS_MAX_FILES_PER_MESSAGE) {
        return 10;
      }
      if (key === ESettingKey.MAX_PINNED_MESSAGES) {
        return 0;
      }
      return null;
    }),
  };
  em.getRepository.mockImplementation((entity: unknown) => {
    if (entity === PinnedMessageEntity) {
      return pinnedMessageRepository as unknown as EntityRepository<object>;
    }
    if (entity === MessageDraftEntity) {
      return draftRepository as unknown as EntityRepository<object>;
    }
    if (entity === PinnedChatEntity) {
      return pinnedChatRepository as unknown as EntityRepository<object>;
    }
    if (entity === UnreadChatMarkEntity) {
      return unreadChatMarkRepository as unknown as EntityRepository<object>;
    }
    return messageRepository as unknown as EntityRepository<object>;
  });

  const chatScopeService = new ChatScopeService(roomsFacade);
  const chatMessageProjectionService = new ChatMessageProjectionService(
    messageReadRepository,
    messageReactionRepository,
    pinnedMessageRepository,
    secretBoxService,
    attachmentsService as unknown as AttachmentsService,
    mentionsService,
  );
  const chatDraftsService = new ChatDraftsService(
    draftRepository,
    usersService,
    roomsFacade,
    secretBoxService,
    eventEmitter as never,
  );
  const chatPinnedChatsService = new ChatPinnedChatsService(
    pinnedChatRepository,
    messageRepository,
    usersService,
    eventEmitter as never,
  );
  const chatUnreadMarksService = new ChatUnreadMarksService(
    unreadChatMarkRepository,
    messageRepository,
    usersService,
    roomsFacade,
    eventEmitter as never,
  );
  const chatPinnedService = new ChatPinnedService(
    messageRepository,
    pinnedMessageRepository,
    settingsService as unknown as SettingsService,
    searchTokenService,
    eventEmitter as never,
    chatScopeService,
    chatMessageProjectionService,
  );
  const chatReadsService = new ChatReadsService(
    messageRepository,
    messageReadRepository,
    messageMentionRepository,
    usersService,
    roomsFacade,
    eventEmitter as never,
    chatScopeService,
  );
  const chatReactionsService = new ChatReactionsService(
    messageRepository,
    messageReactionRepository,
    usersService,
    roomsFacade,
    eventEmitter as never,
    chatScopeService,
    chatMessageProjectionService,
  );
  const chatMessagesService = new ChatMessagesService(
    messageRepository,
    messageReactionRepository,
    messageMentionRepository,
    pinnedMessageRepository,
    usersService,
    roomsFacade,
    searchTokenService,
    eventEmitter as never,
    attachmentsService as unknown as AttachmentsService,
    settingsService as unknown as SettingsService,
    mentionsService,
    chatScopeService,
    chatMessageProjectionService,
    chatDraftsService,
    chatReadsService,
    chatPinnedChatsService,
    chatUnreadMarksService,
  );
  const service = new ChatService(
    chatMessagesService,
    chatReadsService,
    chatReactionsService,
    chatPinnedService,
    chatDraftsService,
    chatPinnedChatsService,
    chatUnreadMarksService,
  );

  return {
    platform,
    connection,
    em,
    messageRepository,
    messageReadRepository,
    messageReactionRepository,
    messageMentionRepository,
    pinnedMessageRepository,
    draftRepository,
    pinnedChatRepository,
    unreadChatMarkRepository,
    usersService,
    roomsFacade,
    secretBoxService,
    searchTokenService,
    mentionsService,
    eventEmitter,
    attachmentsService,
    settingsService,
    service,
    chatMessagesService,
    chatReadsService,
    chatReactionsService,
    chatPinnedService,
    chatPinnedChatsService,
    chatUnreadMarksService,
    chatDraftsService,
  };
}

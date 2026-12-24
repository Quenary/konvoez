import { socketReconnected$ } from '@shared/functions/socket-reconnected.function';
import { computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { closeLocalNotifications } from '@core/services/push-notification.service';
import { ChatSocketToken } from '@core/tokens/chat-socket.token';
import { selectCurrentUser } from '@core/auth/auth.selectors';
import {
  EMessageKind,
  EChatEvent,
  IChatCreateMessage,
  IChatEditMessage,
  IChatListRequest,
  IChatMessage,
  IChatReactionGroup,
  MESSAGE_PAGE_SIZE,
  TChatError,
  TChatMessagesRead,
  TChatReactionUpdated,
} from '@konvoez/shared';
import {
  patchState,
  signalStore,
  withComputed,
  withHooks,
  withMethods,
  withState,
} from '@ngrx/signals';
import {
  addEntities,
  removeAllEntities,
  removeEntity,
  setAllEntities,
  setEntity,
  updateEntities,
  updateEntity,
  withEntities,
} from '@ngrx/signals/entities';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { ErrorNotificationService } from '@core/services/error-notification.service';
import { TuiNotificationService } from '@taiga-ui/core';
import {
  catchError,
  concatMap,
  EMPTY,
  exhaustMap,
  finalize,
  fromEvent,
  pipe,
  Subject,
  switchMap,
  takeUntil,
  tap,
  timer,
} from 'rxjs';
import { ChatApiService } from '@core/api/chat-api.service';
import { MessageReadQueueService } from '@core/chat/message-read-queue.service';
import { UnreadCountsStore } from '@core/chat/unread-counts.store';
import { UnreadMarksStore } from '@core/chat/unread-marks.store';
import { OutgoingMessagesStore } from '@core/chat/outgoing/outgoing-messages.store';
import {
  ILocalFile,
  IOutgoingMessage,
} from '@core/chat/outgoing/outgoing.types';
import {
  ChatTarget,
  chatTargetToApiIds,
  messageBelongsToChat,
} from './chat-target';

export enum EMessageStatus {
  LOADING = 'LOADING',
  SUCCESS = 'SUCCESS',
  ERROR = 'ERROR',
}

export interface IMessageEntity extends IChatMessage {
  status: EMessageStatus;
  /** Optimistic create not yet confirmed by the server */
  isPendingCreate?: boolean;
  outgoing?: IOutgoingMessage;
}

type ChatState = {
  target: ChatTarget | null;
  editableMessageId: string | null;
  replyToMessageId: string | null;
  targetScrollMessageId: string | null;
  searchQuery: string | null;
  isSearchOpen: boolean;
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
  unreadDividerMessageId: string | null;
  initialPosition: 'bottom' | 'unread' | 'message';
  missedLiveWhileBehind: boolean;
  loadingOlder: boolean;
  loadingNewer: boolean;
  /**
   * Bumped when the cooldown after a failed older or newer page ends, so the
   * list can retry that edge if the viewport is still there.
   */
  edgeRetryToken: number;
  scrollToLatestToken: number;
  /**
   * Bumped when a jump replaces the loaded window with a slice around a
   * message that was not loaded. The list re-applies its initial position.
   */
  windowVersion: number;
  /** A jump is loading a slice around its target; holds edge prefetch. */
  reloadingWindow: boolean;
};

export function toMessageEntity(
  message: IChatMessage,
  status: EMessageStatus = EMessageStatus.SUCCESS,
): IMessageEntity {
  return {
    ...message,
    kind: message.kind ?? EMessageKind.DEFAULT,
    createdAt: new Date(message.createdAt),
    updatedAt: message.updatedAt ? new Date(message.updatedAt) : null,
    pinnedAt: message.pinnedAt ? new Date(message.pinnedAt) : null,
    pinnedById: message.pinnedById ?? null,
    reactions: message.reactions ?? [],
    status,
  };
}

function toOutgoingMessageEntity(
  message: IOutgoingMessage,
  userId: number,
  username: string,
): IMessageEntity {
  const failed = message.state.phase === 'failed';
  return {
    id: message.tempId,
    kind: EMessageKind.DEFAULT,
    senderId: userId,
    senderUsername: username,
    roomId: message.data.roomId ?? null,
    recipientId: message.data.recipientId ?? null,
    content: message.data.content,
    createdAt: message.createdAt,
    updatedAt: null,
    isRead: false,
    attachments: message.files.flatMap((file) =>
      file.state.status === 'uploaded' ? [file.state.attachment] : [],
    ),
    clientId: message.tempId,
    replyTo: message.replyTo,
    status: failed ? EMessageStatus.ERROR : EMessageStatus.LOADING,
    isPendingCreate: true,
    outgoing: message,
    reactions: [],
    mentions: { userIds: [], roleIds: [], everyone: false },
    pinnedAt: null,
    pinnedById: null,
  };
}

/** Pause before the list retries an older or newer page that failed. */
export const EDGE_PAGE_RETRY_MS = 1000;

/**
 * Open chat session state. Provide on ChatComponent — not root.
 */
export const ChatStore = signalStore(
  withState<ChatState>({
    target: null,
    editableMessageId: null,
    replyToMessageId: null,
    targetScrollMessageId: null,
    searchQuery: null,
    isSearchOpen: false,
    hasMoreBefore: false,
    hasMoreAfter: false,
    unreadDividerMessageId: null,
    initialPosition: 'bottom',
    missedLiveWhileBehind: false,
    loadingOlder: false,
    loadingNewer: false,
    edgeRetryToken: 0,
    scrollToLatestToken: 0,
    windowVersion: 0,
    reloadingWindow: false,
  }),
  withEntities<IMessageEntity>(),
  withComputed(
    (
      {
        entities,
        editableMessageId,
        replyToMessageId,
        entityMap,
        searchQuery,
        target,
      },
      outgoingStore = inject(OutgoingMessagesStore),
      ngrxStore = inject(Store),
    ) => {
      const currentUser = ngrxStore.selectSignal(selectCurrentUser);
      const serverMessages = computed(() =>
        [...entities()].sort(
          (a, b) => a.createdAt.valueOf() - b.createdAt.valueOf(),
        ),
      );
      const isSearchActive = computed(() => Boolean(searchQuery()?.trim()));
      const messages = computed(() => {
        const server = serverMessages();
        const searching = isSearchActive();
        const activeTarget = target();
        const outgoingMessages = outgoingStore.entities();
        const user = currentUser();
        if (searching) {
          return server;
        }
        const knownClientIds = new Set(
          server.flatMap((message) =>
            message.clientId ? [message.clientId] : [],
          ),
        );
        const outgoing = outgoingMessages
          .filter(
            (message) =>
              messageBelongsToChat(
                {
                  roomId: message.data.roomId ?? null,
                  recipientId: message.data.recipientId ?? null,
                  senderId: user?.id ?? 0,
                },
                activeTarget,
                user?.id,
              ) && !knownClientIds.has(message.tempId),
          )
          .map((message) =>
            toOutgoingMessageEntity(
              message,
              user?.id ?? 0,
              user?.username ?? '',
            ),
          );
        return [...server, ...outgoing].sort(
          (a, b) => a.createdAt.valueOf() - b.createdAt.valueOf(),
        );
      });

      return {
        messages,
        isSearchActive,
        editableMessage: computed(() => {
          const id = editableMessageId();
          return id ? (entityMap()[id] ?? null) : null;
        }),
        replyToMessage: computed(() => {
          const id = replyToMessageId();
          return id ? (entityMap()[id] ?? null) : null;
        }),
        newestId: computed(() => serverMessages().at(-1)?.id ?? null),
        oldestId: computed(() => serverMessages().at(0)?.id ?? null),
      };
    },
  ),
  withMethods(
    (
      store,
      chatApiService = inject(ChatApiService),
      socket = inject(ChatSocketToken),
      translateService = inject(TranslateService),
      tuiNotificationsService = inject(TuiNotificationService),
      messageReadQueueService = inject(MessageReadQueueService),
      unreadCountsStore = inject(UnreadCountsStore),
      unreadMarksStore = inject(UnreadMarksStore),
      outgoingStore = inject(OutgoingMessagesStore),
      ngrxStore = inject(Store),
      errorNotificationService = inject(ErrorNotificationService),
    ) => {
      const currentUser = ngrxStore.selectSignal(selectCurrentUser);
      /**
       * Emits on every chat switch. Each list request stops on it, so a slow
       * response for the previous chat never lands in the next one.
       */
      const chatSwitch$ = new Subject<void>();

      const showError = (error: unknown): void => {
        errorNotificationService.showRequestError(error);
      };

      const requestList = rxMethod<IChatListRequest>(
        pipe(
          switchMap((data) =>
            chatApiService.list(data).pipe(
              takeUntil(chatSwitch$),
              tap((res) => {
                patchState(
                  store,
                  setAllEntities(
                    res.items.map((item) => toMessageEntity(item)),
                  ),
                  {
                    hasMoreBefore: res.hasMoreBefore,
                    hasMoreAfter: res.hasMoreAfter,
                  },
                );
              }),
              catchError((error) => {
                showError(error);
                return EMPTY;
              }),
            ),
          ),
        ),
      );

      const apiIds = () => chatTargetToApiIds(store.target());

      const loadInitialMethod = rxMethod<{
        target: ChatTarget;
        initialMessageId?: string | null;
        keepDivider?: boolean;
      }>(
        pipe(
          switchMap(({ target, initialMessageId, keepDivider }) => {
            const { roomId, recipientId } = chatTargetToApiIds(target);
            if (initialMessageId) {
              return chatApiService
                .list({
                  roomId,
                  recipientId,
                  aroundId: initialMessageId,
                  beforeId: null,
                  afterId: null,
                  limit: MESSAGE_PAGE_SIZE,
                })
                .pipe(
                  takeUntil(chatSwitch$),
                  tap((res) => {
                    if (res.items.length === 0) {
                      tuiNotificationsService
                        .open(
                          translateService.instant(
                            'ROOMS.ORIGINAL_MESSAGE_DELETED',
                          ),
                          { appearance: 'info', autoClose: 3000 },
                        )
                        .subscribe();
                      if (store.ids().length === 0) {
                        patchState(store, { targetScrollMessageId: null });
                        loadInitialMethod({ target });
                      }
                      return;
                    }
                    patchState(
                      store,
                      setAllEntities(
                        res.items.map((item) => toMessageEntity(item)),
                      ),
                      {
                        hasMoreBefore: res.hasMoreBefore,
                        hasMoreAfter: res.hasMoreAfter,
                        unreadDividerMessageId: res.firstUnreadMessageId,
                        initialPosition: 'message',
                        targetScrollMessageId: initialMessageId,
                        missedLiveWhileBehind: false,
                      },
                    );
                  }),
                  catchError((error) => {
                    showError(error);
                    return EMPTY;
                  }),
                );
            }

            return chatApiService
              .list({
                roomId,
                recipientId,
                beforeId: null,
                afterId: null,
                limit: MESSAGE_PAGE_SIZE,
              })
              .pipe(
                takeUntil(chatSwitch$),
                tap((res) => {
                  patchState(
                    store,
                    setAllEntities(
                      res.items.map((item) => toMessageEntity(item)),
                    ),
                    {
                      hasMoreBefore: res.hasMoreBefore,
                      hasMoreAfter: res.hasMoreAfter,
                      unreadDividerMessageId: keepDivider
                        ? store.unreadDividerMessageId()
                        : res.firstUnreadMessageId,
                      initialPosition: res.firstUnreadMessageId
                        ? 'unread'
                        : 'bottom',
                      targetScrollMessageId: null,
                      missedLiveWhileBehind: false,
                    },
                  );
                }),
                catchError((error) => {
                  showError(error);
                  return EMPTY;
                }),
              );
          }),
        ),
      );

      const loadLatestMethod = rxMethod<void>(
        pipe(
          switchMap(() => {
            const { roomId, recipientId } = apiIds();
            return chatApiService
              .list({
                roomId,
                recipientId,
                beforeId: null,
                afterId: null,
                limit: MESSAGE_PAGE_SIZE,
                latest: true,
              })
              .pipe(
                takeUntil(chatSwitch$),
                tap((res) => {
                  patchState(
                    store,
                    setAllEntities(
                      res.items.map((item) => toMessageEntity(item)),
                    ),
                    {
                      hasMoreBefore: res.hasMoreBefore,
                      hasMoreAfter: false,
                      targetScrollMessageId: null,
                      initialPosition: 'bottom',
                      missedLiveWhileBehind: false,
                      scrollToLatestToken: store.scrollToLatestToken() + 1,
                    },
                  );
                }),
                catchError((error) => {
                  showError(error);
                  return EMPTY;
                }),
              );
          }),
        ),
      );

      /**
       * Keeps the single-flight gate shut after a failed edge page. The list
       * retries only when `edgeRetryToken` changes, and only if still in range.
       */
      const pauseFailedEdge = () =>
        timer(EDGE_PAGE_RETRY_MS).pipe(
          takeUntil(chatSwitch$),
          tap(() =>
            patchState(store, {
              edgeRetryToken: store.edgeRetryToken() + 1,
            }),
          ),
          switchMap(() => EMPTY),
        );

      const loadOlderMethod = rxMethod<void>(
        pipe(
          exhaustMap(() => {
            if (!store.hasMoreBefore()) {
              return EMPTY;
            }
            const oldestId = store.oldestId();
            if (!oldestId) {
              return EMPTY;
            }
            patchState(store, { loadingOlder: true });
            const { roomId, recipientId } = apiIds();
            return chatApiService
              .list({
                roomId,
                recipientId,
                beforeId: oldestId,
                afterId: null,
                limit: MESSAGE_PAGE_SIZE,
                search: store.searchQuery() || undefined,
              })
              .pipe(
                takeUntil(chatSwitch$),
                tap((res) => {
                  patchState(
                    store,
                    addEntities(res.items.map((item) => toMessageEntity(item))),
                    {
                      hasMoreBefore: res.hasMoreBefore,
                    },
                  );
                }),
                catchError((error) => {
                  showError(error);
                  patchState(store, { loadingOlder: false });
                  return pauseFailedEdge();
                }),
                finalize(() => patchState(store, { loadingOlder: false })),
              );
          }),
        ),
      );

      const loadNewerMethod = rxMethod<void>(
        pipe(
          exhaustMap(() => {
            if (!store.hasMoreAfter()) {
              return EMPTY;
            }
            const newestId = store.newestId();
            if (!newestId) {
              return EMPTY;
            }
            patchState(store, { loadingNewer: true });
            const { roomId, recipientId } = apiIds();
            return chatApiService
              .list({
                roomId,
                recipientId,
                beforeId: null,
                afterId: newestId,
                limit: MESSAGE_PAGE_SIZE,
                search: store.searchQuery() || undefined,
              })
              .pipe(
                takeUntil(chatSwitch$),
                tap((res) => {
                  const missed = store.missedLiveWhileBehind();
                  patchState(
                    store,
                    addEntities(res.items.map((item) => toMessageEntity(item))),
                    {
                      hasMoreAfter: res.hasMoreAfter || missed,
                      missedLiveWhileBehind: false,
                    },
                  );
                  if (!res.hasMoreAfter && missed) {
                    queueMicrotask(() => loadNewerMethod());
                  }
                }),
                catchError((error) => {
                  showError(error);
                  patchState(store, { loadingNewer: false });
                  return pauseFailedEdge();
                }),
                finalize(() => patchState(store, { loadingNewer: false })),
              );
          }),
        ),
      );

      const readAllAndJumpToLatestMethod = rxMethod<void>(
        pipe(
          switchMap(() => {
            const { roomId, recipientId } = apiIds();
            return chatApiService.readAll({ roomId, recipientId }).pipe(
              takeUntil(chatSwitch$),
              tap((counts) => {
                unreadCountsStore.applyCounts(counts);
              }),
              switchMap(() =>
                chatApiService.list({
                  roomId,
                  recipientId,
                  beforeId: null,
                  afterId: null,
                  limit: MESSAGE_PAGE_SIZE,
                  latest: true,
                }),
              ),
              takeUntil(chatSwitch$),
              tap((res) => {
                patchState(
                  store,
                  setAllEntities(
                    res.items.map((item) => toMessageEntity(item)),
                  ),
                  {
                    hasMoreBefore: res.hasMoreBefore,
                    hasMoreAfter: false,
                    unreadDividerMessageId: null,
                    targetScrollMessageId: null,
                    initialPosition: 'bottom',
                    missedLiveWhileBehind: false,
                    scrollToLatestToken: store.scrollToLatestToken() + 1,
                  },
                );
              }),
              catchError((error) => {
                showError(error);
                return EMPTY;
              }),
            );
          }),
        ),
      );

      const jumpToMessageMethod = rxMethod<string>(
        pipe(
          switchMap((messageId) => {
            const existing = store.entityMap()[messageId];
            if (existing) {
              patchState(store, {
                targetScrollMessageId: messageId,
                initialPosition: 'message',
              });
              return EMPTY;
            }

            const { roomId, recipientId } = apiIds();
            patchState(store, { reloadingWindow: true });
            return chatApiService
              .list({
                roomId,
                recipientId,
                aroundId: messageId,
                beforeId: null,
                afterId: null,
                limit: MESSAGE_PAGE_SIZE,
              })
              .pipe(
                takeUntil(chatSwitch$),
                tap((res) => {
                  const items = res.items;
                  if (items.length === 0) {
                    tuiNotificationsService
                      .open(
                        translateService.instant(
                          'ROOMS.ORIGINAL_MESSAGE_DELETED',
                        ),
                        { appearance: 'info', autoClose: 3000 },
                      )
                      .subscribe();
                    if (store.ids().length === 0) {
                      patchState(store, { targetScrollMessageId: null });
                      const currentTarget = store.target();
                      if (currentTarget) {
                        loadInitialMethod({ target: currentTarget });
                      }
                    }
                    return;
                  }
                  patchState(
                    store,
                    setAllEntities(items.map((item) => toMessageEntity(item))),
                    {
                      targetScrollMessageId: messageId,
                      hasMoreBefore: res.hasMoreBefore,
                      hasMoreAfter: res.hasMoreAfter,
                      unreadDividerMessageId: res.firstUnreadMessageId,
                      initialPosition: 'message',
                      missedLiveWhileBehind: false,
                      windowVersion: store.windowVersion() + 1,
                    },
                  );
                }),
                catchError((error) => {
                  showError(error);
                  return EMPTY;
                }),
                finalize(() => patchState(store, { reloadingWindow: false })),
              );
          }),
        ),
      );

      return {
        join(target: ChatTarget, initialMessageId?: string | null): void {
          chatSwitch$.next();
          const { roomId, recipientId } = chatTargetToApiIds(target);
          messageReadQueueService.reset();
          unreadCountsStore.setActiveChat({ roomId, recipientId });
          unreadMarksStore.unmark({
            roomId,
            recipientId,
          });
          patchState(store, removeAllEntities(), {
            target,
            editableMessageId: null,
            replyToMessageId: null,
            targetScrollMessageId: initialMessageId ?? null,
            searchQuery: null,
            isSearchOpen: false,
            hasMoreBefore: false,
            hasMoreAfter: false,
            unreadDividerMessageId: null,
            initialPosition: initialMessageId ? 'message' : 'bottom',
            missedLiveWhileBehind: false,
            loadingOlder: false,
            loadingNewer: false,
            edgeRetryToken: 0,
            reloadingWindow: false,
          });
          socket.emit(EChatEvent.JOIN, { roomId, recipientId });
          loadInitialMethod({ target, initialMessageId });
        },

        leave(): void {
          if (store.target() === null) {
            return;
          }
          chatSwitch$.next();
          messageReadQueueService.reset();
          unreadCountsStore.clearActiveChat();
          unreadCountsStore.load();
          socket.emit(EChatEvent.LEAVE, {});
          patchState(store, removeAllEntities(), {
            target: null,
            editableMessageId: null,
            replyToMessageId: null,
            targetScrollMessageId: null,
            searchQuery: null,
            isSearchOpen: false,
            hasMoreBefore: false,
            hasMoreAfter: false,
            unreadDividerMessageId: null,
            initialPosition: 'bottom',
            missedLiveWhileBehind: false,
            loadingOlder: false,
            loadingNewer: false,
            edgeRetryToken: 0,
            reloadingWindow: false,
          });
        },

        loadInitial(
          target: ChatTarget,
          initialMessageId?: string | null,
        ): void {
          loadInitialMethod({ target, initialMessageId });
        },

        loadLatest(): void {
          loadLatestMethod();
        },

        loadOlder(): void {
          loadOlderMethod();
        },

        loadNewer(): void {
          loadNewerMethod();
        },

        /**
         * The server forgets the room membership of a dropped socket: rejoin it
         * and load what arrived while offline. A view scrolled into history
         * already loads newer pages on its own.
         */
        catchUpAfterReconnect(): void {
          const target = store.target();
          if (!target) {
            return;
          }
          socket.emit(EChatEvent.JOIN, chatTargetToApiIds(target));
          if (
            !store.searchQuery()?.trim() &&
            store.newestId() &&
            !store.hasMoreAfter()
          ) {
            patchState(store, { hasMoreAfter: true });
            loadNewerMethod();
          }
        },

        readAllAndJumpToLatest(): void {
          readAllAndJumpToLatestMethod();
        },

        setSearchQuery(query: string | null): void {
          const trimmed = query?.trim() || null;
          if (store.searchQuery() === trimmed) {
            return;
          }
          const { roomId, recipientId } = apiIds();
          patchState(store, removeAllEntities(), { searchQuery: trimmed });
          requestList({
            afterId: null,
            beforeId: null,
            limit: MESSAGE_PAGE_SIZE,
            roomId,
            recipientId,
            search: trimmed || undefined,
          });
        },

        setSearchOpen(open: boolean): void {
          if (store.isSearchOpen() === open) {
            return;
          }
          if (!open) {
            patchState(store, { isSearchOpen: false });
            this.clearSearch();
          } else {
            patchState(store, { isSearchOpen: true });
          }
        },

        clearSearch(): void {
          const wasSearching = Boolean(store.searchQuery()?.trim());
          patchState(store, { searchQuery: null });
          if (wasSearching) {
            const target = store.target();
            if (target) {
              loadInitialMethod({ target, keepDivider: true });
            }
          }
        },

        requestNextPage(): void {
          loadNewerMethod();
        },

        requestPrevPage(): void {
          loadOlderMethod();
        },

        setEditableMessageId(id: string | null): void {
          patchState(store, {
            editableMessageId: id,
            ...(id ? { replyToMessageId: null } : {}),
          });
        },

        setReplyToMessageId(id: string | null): void {
          patchState(store, {
            replyToMessageId: id,
            ...(id ? { editableMessageId: null } : {}),
          });
        },

        setTargetScrollMessageId(id: string | null): void {
          patchState(store, { targetScrollMessageId: id });
        },

        jumpToMessage(messageId: string): void {
          if (store.isSearchActive()) {
            patchState(store, removeAllEntities(), {
              searchQuery: null,
              isSearchOpen: false,
            });
          }
          jumpToMessageMethod(messageId);
        },

        setMessagePin(
          id: string,
          pinnedAt: Date | null,
          pinnedById: number | null,
        ): void {
          if (!store.entityMap()[id]) {
            return;
          }
          patchState(
            store,
            updateEntity({
              id,
              changes: { pinnedAt, pinnedById },
            }),
          );
        },

        clearMessagePins(): void {
          patchState(
            store,
            updateEntities({
              predicate: (message) => message.pinnedAt !== null,
              changes: { pinnedAt: null, pinnedById: null },
            }),
          );
        },

        upsertServerMessage(message: IChatMessage): void {
          if (store.searchQuery()?.trim()) {
            return;
          }
          if (store.hasMoreAfter()) {
            patchState(store, { missedLiveWhileBehind: true });
            return;
          }
          patchState(store, setEntity(toMessageEntity(message)));
        },

        createMessage({
          tempId,
          data,
          files = [],
        }: {
          tempId: string;
          data: IChatCreateMessage;
          files?: readonly ILocalFile[];
        }): void {
          if (store.hasMoreAfter()) {
            loadLatestMethod();
          }
          const replyTarget = data.replyToId
            ? store.entityMap()[data.replyToId]
            : null;
          outgoingStore.send({
            tempId,
            data,
            files,
            replyTo: replyTarget
              ? {
                  id: replyTarget.id,
                  senderId: replyTarget.senderId,
                  senderUsername: replyTarget.senderUsername,
                  content: replyTarget.content,
                  isDeleted: false,
                }
              : null,
          });
          patchState(store, { replyToMessageId: null });
        },

        setMissedLiveWhileBehind(value: boolean): void {
          patchState(store, { missedLiveWhileBehind: value });
        },

        retryMessage(id: string): void {
          outgoingStore.retry(id);
        },

        cancelOutgoing(id: string): void {
          outgoingStore.cancel(id);
        },

        removeOutgoingFile(id: string, localId: string): void {
          outgoingStore.removeFile(id, localId);
        },

        updateMessage: rxMethod<{
          messageId: string;
          data: IChatEditMessage;
        }>(
          pipe(
            tap(({ messageId }) => {
              patchState(
                store,
                updateEntity({
                  id: messageId,
                  changes: { status: EMessageStatus.LOADING },
                }),
              );
            }),
            switchMap(({ messageId, data }) =>
              chatApiService.update(messageId, data).pipe(
                tap((message) => {
                  patchState(store, setEntity(toMessageEntity(message)), {
                    editableMessageId: null,
                  });
                }),
                catchError((error) => {
                  patchState(
                    store,
                    updateEntity({
                      id: messageId,
                      changes: { status: EMessageStatus.ERROR },
                    }),
                  );
                  showError(error);
                  return EMPTY;
                }),
              ),
            ),
          ),
        ),

        deleteMessage: rxMethod<string>(
          pipe(
            tap((messageId) => {
              patchState(
                store,
                updateEntity({
                  id: messageId,
                  changes: { status: EMessageStatus.LOADING },
                }),
              );
            }),
            switchMap((messageId) =>
              chatApiService.delete(messageId).pipe(
                tap(() => {
                  patchState(store, removeEntity(messageId));
                }),
                catchError((error) => {
                  patchState(
                    store,
                    updateEntity({
                      id: messageId,
                      changes: { status: EMessageStatus.ERROR },
                    }),
                  );
                  showError(error);
                  return EMPTY;
                }),
              ),
            ),
          ),
        ),

        toggleReaction: rxMethod<{ messageId: string; emoji: string }>(
          pipe(
            concatMap(({ messageId, emoji }) => {
              const currentMessage = store.entityMap()[messageId];
              const user = currentUser();
              if (!currentMessage || !user) {
                return EMPTY;
              }
              const previousReactions = currentMessage.reactions ?? [];
              const currentUserId = user.id;
              const userExistingGroup = previousReactions.find((g) =>
                g.userIds.includes(currentUserId),
              );

              let nextReactions: IChatReactionGroup[];
              if (userExistingGroup?.emoji === emoji) {
                // Remove reaction (toggle off)
                nextReactions = previousReactions
                  .map((g) => {
                    if (g.emoji === emoji) {
                      const nextUserIds = g.userIds.filter(
                        (id) => id !== currentUserId,
                      );
                      return {
                        emoji: g.emoji,
                        count: nextUserIds.length,
                        userIds: nextUserIds,
                      };
                    }
                    return g;
                  })
                  .filter((g) => g.count > 0);
              } else {
                // Telegram mode: single reaction per user per message
                const cleaned = previousReactions
                  .map((g) => {
                    if (g.userIds.includes(currentUserId)) {
                      const nextUserIds = g.userIds.filter(
                        (id) => id !== currentUserId,
                      );
                      return {
                        emoji: g.emoji,
                        count: nextUserIds.length,
                        userIds: nextUserIds,
                      };
                    }
                    return g;
                  })
                  .filter((g) => g.count > 0);

                const targetGroup = cleaned.find((g) => g.emoji === emoji);
                if (targetGroup) {
                  nextReactions = cleaned.map((g) =>
                    g.emoji === emoji
                      ? {
                          emoji: g.emoji,
                          count: g.count + 1,
                          userIds: [...g.userIds, currentUserId],
                        }
                      : g,
                  );
                } else {
                  nextReactions = [
                    ...cleaned,
                    {
                      emoji,
                      count: 1,
                      userIds: [currentUserId],
                    },
                  ];
                }
              }

              // Optimistic update
              patchState(
                store,
                updateEntity({
                  id: messageId,
                  changes: { reactions: nextReactions },
                }),
              );

              return chatApiService.toggleReaction(messageId, emoji).pipe(
                tap((reactions) => {
                  patchState(
                    store,
                    updateEntity({
                      id: messageId,
                      changes: { reactions },
                    }),
                  );
                }),
                catchError((error) => {
                  // Roll back optimistic state on error
                  patchState(
                    store,
                    updateEntity({
                      id: messageId,
                      changes: { reactions: previousReactions },
                    }),
                  );
                  showError(error);
                  return EMPTY;
                }),
              );
            }),
          ),
        ),
      };
    },
  ),
  withHooks({
    onInit(store) {
      const socket = inject(ChatSocketToken);
      const emitter = socket as never;
      const outgoingStore = inject(OutgoingMessagesStore);
      const ngrxStore = inject(Store);
      const currentUser = ngrxStore.selectSignal(selectCurrentUser);
      const errorNotificationService = inject(ErrorNotificationService);

      fromEvent<TChatError>(emitter, EChatEvent.ERROR)
        .pipe(takeUntilDestroyed())
        .subscribe((err) => {
          errorNotificationService.showRequestError(err);
        });

      socketReconnected$(socket)
        .pipe(takeUntilDestroyed())
        .subscribe(() => {
          store.catchUpAfterReconnect();
        });

      const belongsToActiveChat = (message: IChatMessage): boolean =>
        messageBelongsToChat(message, store.target(), currentUser()?.id);

      outgoingStore.messageCreated$
        .pipe(takeUntilDestroyed())
        .subscribe((message) => {
          if (store.searchQuery()?.trim()) {
            return;
          }
          if (!belongsToActiveChat(message)) {
            return;
          }
          patchState(store, setEntity(toMessageEntity(message)));
        });

      fromEvent<IChatMessage>(emitter, EChatEvent.MESSAGE_CREATED)
        .pipe(takeUntilDestroyed())
        .subscribe((message) => {
          if (message.clientId) {
            outgoingStore.resolve(message);
          }
          if (store.searchQuery()?.trim()) {
            return;
          }
          if (!belongsToActiveChat(message)) {
            return;
          }
          if (store.hasMoreAfter()) {
            patchState(store, { missedLiveWhileBehind: true });
            return;
          }
          patchState(store, setEntity(toMessageEntity(message)));
        });

      fromEvent<IChatMessage>(emitter, EChatEvent.MESSAGE_EDITED)
        .pipe(takeUntilDestroyed())
        .subscribe((message) => {
          if (!belongsToActiveChat(message)) {
            return;
          }
          const updatedEntity = toMessageEntity(message);
          const existing = store.entityMap()[message.id];
          if (existing) {
            patchState(
              store,
              setEntity({
                ...updatedEntity,
                isRead: existing.isRead,
              }),
            );
          }
        });

      fromEvent<TChatReactionUpdated>(
        emitter,
        EChatEvent.MESSAGE_REACTION_UPDATED,
      )
        .pipe(takeUntilDestroyed())
        .subscribe(({ messageId, reactions }) => {
          if (store.entityMap()[messageId]) {
            patchState(
              store,
              updateEntity({
                id: messageId,
                changes: { reactions },
              }),
            );
          }
        });

      fromEvent<{ id: string }>(emitter, EChatEvent.MESSAGE_DELETED)
        .pipe(takeUntilDestroyed())
        .subscribe(({ id }) => {
          void closeLocalNotifications({ messageId: id });
          if (!store.entityMap()[id]) {
            return;
          }
          patchState(
            store,
            removeEntity(id),
            updateEntities({
              predicate: (m) => m.replyTo?.id === id,
              changes: (m) => ({
                replyTo: m.replyTo
                  ? {
                      ...m.replyTo,
                      isDeleted: true,
                      content: null,
                      senderId: null,
                      senderUsername: null,
                    }
                  : null,
              }),
            }),
          );
        });

      fromEvent<TChatMessagesRead>(emitter, EChatEvent.MESSAGES_READ)
        .pipe(takeUntilDestroyed())
        .subscribe((payload) => {
          const currentTarget = store.target();
          if (!currentTarget) {
            return;
          }
          if (currentTarget.kind === 'room') {
            if (payload.roomId !== currentTarget.id) {
              return;
            }
          } else {
            const meId = currentUser()?.id;
            const peerId = currentTarget.id;
            const isMatch =
              (payload.readerId === peerId && payload.recipientId === meId) ||
              (payload.readerId === meId && payload.recipientId === peerId);
            if (!isMatch) {
              return;
            }
          }

          const me = currentUser();
          if (!me) {
            return;
          }

          const isReaderMe = payload.readerId === me.id;
          const readIdsSet = payload.messageIds?.length
            ? new Set(payload.messageIds)
            : null;
          const maxId = payload.maxMessageId;

          patchState(
            store,
            updateEntities({
              predicate: (m) => {
                if (m.isRead) {
                  return false;
                }
                const isTargetSenderMatch = isReaderMe
                  ? m.senderId !== me.id
                  : m.senderId === me.id;
                if (!isTargetSenderMatch) {
                  return false;
                }
                if (readIdsSet && readIdsSet.has(m.id)) {
                  return true;
                }
                if (maxId && m.id <= maxId) {
                  return true;
                }
                return false;
              },
              changes: { isRead: true },
            }),
          );
        });
    },
    onDestroy(store) {
      store.leave();
    },
  }),
);

import { computed, effect, inject, Signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { socketReconnected$ } from '@shared/functions/socket-reconnected.function';
import { TextRoomSocketToken } from '@core/tokens/text-room-socket.token';
import { selectCurrentUser } from '@core/auth/auth.selectors';
import {
  ETextRoomEvent,
  IPinnedMessageListRequest,
  ITextRoomMessage,
  MESSAGE_PAGE_SIZE,
  TTextRoomMessagePinned,
  TTextRoomMessageUnpinned,
  TTextRoomMessagesUnpinnedAll,
  TTextRoomReactionUpdated,
} from '@konvoez/shared';
import {
  patchState,
  signalStore,
  withComputed,
  withHooks,
  withMethods,
  withState,
  WritableStateSource,
} from '@ngrx/signals';
import {
  addEntities,
  EntityMap,
  EntityState,
  removeEntity,
  setAllEntities,
  updateEntity,
  upsertEntity,
  withEntities,
} from '@ngrx/signals/entities';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { Store } from '@ngrx/store';
import { ErrorNotificationService } from '@core/services/error-notification.service';
import {
  catchError,
  concatMap,
  debounceTime,
  distinctUntilChanged,
  EMPTY,
  exhaustMap,
  filter,
  finalize,
  fromEvent,
  merge,
  pipe,
  share,
  Subject,
  switchMap,
  takeUntil,
  tap,
  timer,
} from 'rxjs';
import { ChatApiService } from '@core/api/chat-api.service';
import {
  ChatStore,
  EDGE_PAGE_RETRY_MS,
  IMessageEntity,
  toMessageEntity,
} from './chat.store';
import {
  ChatTarget,
  chatTargetToApiIds,
  chatTargetsEqual,
  messageBelongsToChat,
} from './chat-target';

type PinnedChatState = {
  hasMoreBefore: boolean;
  hasMoreAfter: boolean;
  loadingOlder: boolean;
  loadingNewer: boolean;
  /**
   * Bumped when the cooldown after a failed older or newer page ends, so the
   * list can retry that edge if the viewport is still there.
   */
  edgeRetryToken: number;
  total: number;
  searchQuery: string | null;
  activeId: string | null;
  activeIndex: number;
  activeMessage: IMessageEntity | null;
  isViewOpen: boolean;
  loading: boolean;
  /** Pin ids already added to `total` in this chat. */
  appliedPinIds: ReadonlySet<string>;
  /** Pin ids already removed from `total`, so a repeat event does not move it again. */
  settledUnpinIds: ReadonlySet<string>;
  /** Oldest and newest messages currently inside the chat viewport. */
  viewportTopId: string | null;
  viewportBottomId: string | null;
};

const BANNER_SYNC_DEBOUNCE_MS = 100;

function freshPinState(): PinnedChatState {
  return {
    hasMoreBefore: false,
    hasMoreAfter: false,
    loadingOlder: false,
    loadingNewer: false,
    edgeRetryToken: 0,
    total: 0,
    searchQuery: null,
    activeId: null,
    activeIndex: -1,
    activeMessage: null,
    isViewOpen: false,
    loading: false,
    appliedPinIds: new Set<string>(),
    settledUnpinIds: new Set<string>(),
    viewportTopId: null,
    viewportBottomId: null,
  };
}

/**
 * The pin sits under the visible area: every visible message is older than it.
 * In the inverted list that is history the user has already scrolled past.
 */
function isPinBelowViewport(
  pin: IMessageEntity,
  bottomId: string | null,
  messages: EntityMap<IMessageEntity>,
): boolean {
  const bottom = bottomId ? messages[bottomId] : undefined;
  if (!bottom || bottom.id === pin.id) {
    return false;
  }
  return isMessageOlder(bottom, pin);
}

function clearPinEntities() {
  return setAllEntities<IMessageEntity>([]);
}

function pinBelongsInWindow(
  messages: readonly IMessageEntity[],
  hasMoreAfter: boolean,
  search: string | null,
  message: IMessageEntity,
): boolean {
  if (search?.trim() || messages.length === 0) {
    return false;
  }
  const time = message.createdAt.valueOf();
  const oldest = messages[0].createdAt.valueOf();
  const newest = messages[messages.length - 1].createdAt.valueOf();
  if (time >= oldest && time <= newest) {
    return true;
  }
  return !hasMoreAfter && time > newest;
}

function isMessageOlder(
  message: IMessageEntity,
  than: IMessageEntity,
): boolean {
  const delta = message.createdAt.valueOf() - than.createdAt.valueOf();
  if (delta !== 0) {
    return delta < 0;
  }
  return message.id < than.id;
}

/**
 * Chronological index of the banner cursor after a pin is added (`+1`) or
 * removed (`-1`). A change older than the cursor shifts it.
 */
function nextPinnedIndex(
  index: number,
  total: number,
  active: IMessageEntity | null,
  changed: IMessageEntity,
  direction: 1 | -1,
): number {
  if (total <= 0) {
    return -1;
  }
  if (!active) {
    return total - 1;
  }
  if (changed.id === active.id) {
    return Math.min(total - 1, Math.max(0, index));
  }
  const older = changed.createdAt.valueOf() < active.createdAt.valueOf();
  const shifted = older ? index + direction : index;
  return Math.min(total - 1, Math.max(0, shifted));
}

type PinWritable = WritableStateSource<
  PinnedChatState & EntityState<IMessageEntity>
> & {
  messages: Signal<IMessageEntity[]>;
  entityMap: Signal<EntityMap<IMessageEntity>>;
  hasMoreAfter: Signal<boolean>;
  searchQuery: Signal<string | null>;
  total: Signal<number>;
  activeId: Signal<string | null>;
  activeIndex: Signal<number>;
  activeMessage: Signal<IMessageEntity | null>;
  isViewOpen: Signal<boolean>;
  appliedPinIds: Signal<ReadonlySet<string>>;
  settledUnpinIds: Signal<ReadonlySet<string>>;
};

type ChatPinHost = {
  target: Signal<ChatTarget | null>;
  entityMap: Signal<EntityMap<IMessageEntity>>;
  entities: Signal<IMessageEntity[]>;
  hasMoreBefore: Signal<boolean>;
  hasMoreAfter: Signal<boolean>;
  searchQuery: Signal<string | null>;
  setMessagePin(
    id: string,
    pinnedAt: Date | null,
    pinnedById: number | null,
  ): void;
  clearMessagePins(): void;
  upsertServerMessage(message: ITextRoomMessage): void;
  jumpToMessage(messageId: string): void;
};

function applyMessagePinned(
  store: PinWritable,
  chat: ChatPinHost,
  currentUserId: number | undefined,
  message: ITextRoomMessage,
  serviceMessage: ITextRoomMessage | null,
): void {
  if (!messageBelongsToChat(message, chat.target(), currentUserId)) {
    return;
  }
  const pinnedEntity = toMessageEntity(message);
  const searching = Boolean(store.searchQuery()?.trim());
  const already =
    store.appliedPinIds().has(message.id) ||
    store.activeId() === message.id ||
    store.activeMessage()?.id === message.id ||
    Boolean(store.entityMap()[message.id]) ||
    Boolean(chat.entityMap()[message.id]?.pinnedAt);
  chat.setMessagePin(
    message.id,
    pinnedEntity.pinnedAt,
    pinnedEntity.pinnedById,
  );
  const total = searching || already ? store.total() : store.total() + 1;
  const active = store.activeMessage();
  const appliedPinIds = new Set(store.appliedPinIds());
  appliedPinIds.add(message.id);
  const settledUnpinIds = new Set(store.settledUnpinIds());
  settledUnpinIds.delete(message.id);
  const inWindow = pinBelongsInWindow(
    store.messages(),
    store.hasMoreAfter(),
    store.searchQuery(),
    pinnedEntity,
  );
  const nextState = {
    total,
    appliedPinIds,
    settledUnpinIds,
    activeIndex:
      searching || already
        ? store.activeIndex()
        : nextPinnedIndex(store.activeIndex(), total, active, pinnedEntity, 1),
    ...(!active && !searching
      ? { activeMessage: pinnedEntity, activeId: pinnedEntity.id }
      : {}),
  };
  if (inWindow) {
    patchState(store, upsertEntity(pinnedEntity), nextState);
  } else {
    patchState(store, nextState);
  }

  if (
    serviceMessage &&
    messageBelongsToChat(serviceMessage, chat.target(), currentUserId)
  ) {
    chat.upsertServerMessage(serviceMessage);
  }
}

/** Returns true when the banner cursor was removed and a neighbor should load. */
function applyMessageUnpinned(
  store: PinWritable,
  chat: ChatPinHost,
  messageId: string,
  chatEvent = false,
): boolean {
  if (store.settledUnpinIds().has(messageId)) {
    return false;
  }
  const removed = store.entityMap()[messageId] ?? null;
  const active = store.activeMessage();
  const removedActive =
    active?.id === messageId || store.activeId() === messageId;
  const wasPinned =
    removed !== null ||
    removedActive ||
    store.appliedPinIds().has(messageId) ||
    Boolean(chat.entityMap()[messageId]?.pinnedAt);
  const searching = Boolean(store.searchQuery()?.trim());
  if (!wasPinned && (!chatEvent || searching)) {
    return false;
  }
  chat.setMessagePin(messageId, null, null);
  const total = searching ? store.total() : Math.max(0, store.total() - 1);
  const appliedPinIds = new Set(store.appliedPinIds());
  appliedPinIds.delete(messageId);
  const settledUnpinIds = new Set(store.settledUnpinIds());
  settledUnpinIds.add(messageId);
  let index = store.activeIndex();
  if (!searching && !removedActive && removed && active) {
    index = nextPinnedIndex(index, total, active, removed, -1);
  }
  if (total === 0) {
    index = -1;
  } else {
    index = Math.min(index, total - 1);
  }
  const nextState = {
    total,
    appliedPinIds: total === 0 ? new Set<string>() : appliedPinIds,
    settledUnpinIds,
    activeIndex: index,
    ...(removedActive || total === 0
      ? { activeMessage: null, activeId: null }
      : {}),
    ...(total === 0 ? { isViewOpen: false } : {}),
  };
  if (removed) {
    patchState(store, removeEntity(messageId), nextState);
  } else {
    patchState(store, nextState);
  }
  return removedActive && total > 0;
}

function applyAllMessagesUnpinned(store: PinWritable, chat: ChatPinHost): void {
  chat.clearMessagePins();
  patchState(store, clearPinEntities(), freshPinState());
}

function unpinEventMatchesChat(
  store: PinWritable,
  chat: ChatPinHost,
  payload: TTextRoomMessageUnpinned,
  currentUserId: number | undefined,
): boolean {
  const target = chat.target();
  if (!target) {
    return false;
  }
  if (target.kind === 'room') {
    return payload.roomId === target.id;
  }
  if (payload.roomId !== null) {
    return false;
  }
  if (payload.senderId != null) {
    return messageBelongsToChat(
      {
        roomId: null,
        recipientId: payload.recipientId,
        senderId: payload.senderId,
      },
      target,
      currentUserId,
    );
  }
  return (
    Boolean(store.entityMap()[payload.messageId]) ||
    store.activeId() === payload.messageId
  );
}

/**
 * Pinned messages for the open chat. Reads `ChatStore` and never the other way.
 * Provide next to `ChatStore` on `ChatComponent`.
 */
export const PinnedChatStore = signalStore(
  withState<PinnedChatState>(freshPinState()),
  withEntities<IMessageEntity>(),
  withComputed(({ entities, total }) => ({
    messages: computed(() =>
      [...entities()].sort(
        (a, b) => a.createdAt.valueOf() - b.createdAt.valueOf(),
      ),
    ),
    count: computed(() => total()),
  })),
  withMethods(
    (
      store,
      chatStore = inject(ChatStore),
      chatApiService = inject(ChatApiService),
      socket = inject(TextRoomSocketToken),
      ngrxStore = inject(Store),
      errorNotificationService = inject(ErrorNotificationService),
    ) => {
      const currentUser = ngrxStore.selectSignal(selectCurrentUser);
      const chatSwitch$ = new Subject<void>();
      const showError = (error: unknown): void => {
        errorNotificationService.showRequestError(error);
      };

      const pinnedListBody = (
        extra: Partial<IPinnedMessageListRequest>,
      ): IPinnedMessageListRequest | null => {
        const { roomId, recipientId } = chatTargetToApiIds(chatStore.target());
        if (roomId === null && recipientId === null) {
          return null;
        }
        return {
          roomId,
          recipientId,
          beforeId: null,
          afterId: null,
          limit: MESSAGE_PAGE_SIZE,
          search: store.searchQuery()?.trim() || undefined,
          ...extra,
        };
      };

      const loadPinnedBanner = rxMethod<{ replaceCursor: boolean }>(
        pipe(
          switchMap(({ replaceCursor }) => {
            const body = pinnedListBody({
              latest: true,
              limit: 1,
              search: undefined,
            });
            if (!body) {
              return EMPTY;
            }
            return chatApiService.listPinned(body).pipe(
              takeUntil(chatSwitch$),
              switchMap((res) => {
                const total = res.total ?? 0;
                const newest = [...res.items]
                  .sort(
                    (a, b) =>
                      new Date(a.createdAt).valueOf() -
                      new Date(b.createdAt).valueOf(),
                  )
                  .at(-1);
                const newestEntity =
                  total > 0 && newest ? toMessageEntity(newest) : null;
                const activeId = store.activeId();
                if (replaceCursor || total === 0) {
                  patchState(store, {
                    total: total,
                    activeMessage: newestEntity,
                    activeId: newestEntity?.id ?? null,
                    activeIndex: newestEntity ? (res.index ?? total - 1) : -1,
                    ...(total === 0
                      ? {
                          appliedPinIds: new Set<string>(),
                          settledUnpinIds: new Set<string>(),
                        }
                      : {}),
                  });
                  return EMPTY;
                }
                if (!activeId || activeId === newestEntity?.id) {
                  patchState(store, {
                    total: total,
                    activeIndex: Math.min(store.activeIndex(), total - 1),
                    ...(activeId === newestEntity?.id && newestEntity
                      ? { activeMessage: newestEntity }
                      : {}),
                  });
                  return EMPTY;
                }
                const check = pinnedListBody({
                  aroundId: activeId,
                  limit: 1,
                  search: undefined,
                });
                if (!check) {
                  return EMPTY;
                }
                return chatApiService.listPinned(check).pipe(
                  takeUntil(chatSwitch$),
                  tap((checkRes) => {
                    const current = checkRes.items.find(
                      (item) => item.id === activeId,
                    );
                    if (current) {
                      patchState(store, {
                        total: total,
                        activeMessage: toMessageEntity(current),
                        activeIndex: Math.min(store.activeIndex(), total - 1),
                      });
                      return;
                    }
                    patchState(store, {
                      total: total,
                      activeMessage: newestEntity,
                      activeId: newestEntity?.id ?? null,
                      activeIndex: newestEntity ? total - 1 : -1,
                    });
                  }),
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

      let replaceInFlight = false;
      const fetchPinnedPage = (mode: 'replace' | 'older' | 'newer') => {
        if (mode === 'older' && !store.hasMoreBefore()) {
          return EMPTY;
        }
        if (mode === 'newer' && !store.hasMoreAfter()) {
          return EMPTY;
        }
        const oldest = store.messages().at(0)?.id ?? null;
        const newest = store.messages().at(-1)?.id ?? null;
        if (mode === 'older' && !oldest) {
          return EMPTY;
        }
        if (mode === 'newer' && !newest) {
          return EMPTY;
        }
        const body = pinnedListBody({
          latest: mode === 'replace' ? true : undefined,
          beforeId: mode === 'older' ? oldest : null,
          afterId: mode === 'newer' ? newest : null,
        });
        if (!body) {
          return EMPTY;
        }
        patchState(store, {
          ...(mode === 'replace' ? { loading: true } : {}),
          ...(mode === 'older' ? { loadingOlder: true } : {}),
          ...(mode === 'newer' ? { loadingNewer: true } : {}),
        });
        return chatApiService.listPinned(body).pipe(
          takeUntil(chatSwitch$),
          tap((res) => {
            const incoming = res.items.map((item) => toMessageEntity(item));
            patchState(
              store,
              mode === 'replace'
                ? setAllEntities(incoming)
                : addEntities(incoming),
              {
                hasMoreBefore:
                  mode === 'newer' ? store.hasMoreBefore() : res.hasMoreBefore,
                hasMoreAfter:
                  mode === 'older' ? store.hasMoreAfter() : res.hasMoreAfter,
                ...(res.total != null ? { total: res.total } : {}),
              },
            );
          }),
          catchError((error) => {
            showError(error);
            if (mode === 'replace') {
              return EMPTY;
            }
            patchState(store, {
              ...(mode === 'older' ? { loadingOlder: false } : {}),
              ...(mode === 'newer' ? { loadingNewer: false } : {}),
            });
            // `loadPinnedPage` cancels this pause when a search replaces the page.
            return timer(EDGE_PAGE_RETRY_MS).pipe(
              takeUntil(chatSwitch$),
              tap(() =>
                patchState(store, {
                  edgeRetryToken: store.edgeRetryToken() + 1,
                }),
              ),
              switchMap(() => EMPTY),
            );
          }),
          finalize(() => {
            if (mode !== 'replace' && replaceInFlight) {
              patchState(store, { loadingOlder: false, loadingNewer: false });
              return;
            }
            patchState(store, {
              loading: false,
              loadingOlder: false,
              loadingNewer: false,
            });
          }),
        );
      };

      /**
       * A new search replaces whatever page is in flight, including the pause
       * after a failed older or newer page. Those pages stay single-flight.
       */
      const loadPinnedPage = rxMethod<'replace' | 'older' | 'newer'>(
        (mode$) => {
          const modes = mode$.pipe(share());
          const replace = modes.pipe(filter((mode) => mode === 'replace'));
          return merge(
            replace.pipe(
              switchMap((mode) => {
                replaceInFlight = true;
                return fetchPinnedPage(mode).pipe(
                  finalize(() => {
                    replaceInFlight = false;
                  }),
                );
              }),
            ),
            modes.pipe(
              filter((mode) => mode !== 'replace'),
              exhaustMap((mode) => {
                if (replaceInFlight) {
                  return EMPTY;
                }
                return fetchPinnedPage(mode).pipe(takeUntil(replace));
              }),
            ),
          );
        },
      );

      /** Moves the banner to the pin before `messageId`, wrapping to the latest. */
      const loadPinnedNeighborMethod = rxMethod<string>(
        pipe(
          switchMap((messageId) => {
            const body = pinnedListBody({
              beforeId: messageId,
              limit: 1,
              search: undefined,
            });
            if (!body) {
              return EMPTY;
            }
            return chatApiService.listPinned(body).pipe(
              takeUntil(chatSwitch$),
              switchMap((res) => {
                const older = res.items[0];
                if (older) {
                  const entity = toMessageEntity(older);
                  const total = res.total ?? store.total();
                  patchState(store, {
                    total: total,
                    activeMessage: entity,
                    activeId: entity.id,
                    activeIndex:
                      res.index ?? Math.max(0, store.activeIndex() - 1),
                  });
                  return EMPTY;
                }
                const latest = pinnedListBody({
                  latest: true,
                  limit: 1,
                  search: undefined,
                });
                if (!latest) {
                  return EMPTY;
                }
                return chatApiService.listPinned(latest).pipe(
                  takeUntil(chatSwitch$),
                  tap((latestRes) => {
                    const total = latestRes.total ?? 0;
                    const entity = latestRes.items[0]
                      ? toMessageEntity(latestRes.items[0])
                      : null;
                    patchState(store, {
                      total: total,
                      activeMessage: entity,
                      activeId: entity?.id ?? null,
                      activeIndex: entity ? (latestRes.index ?? total - 1) : -1,
                    });
                  }),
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

      const loadedPins = (): IMessageEntity[] =>
        chatStore.entities().filter((message) => message.pinnedAt != null);

      const nearestOlderPin = (anchorId: string): IMessageEntity | null => {
        const anchor = chatStore.entityMap()[anchorId];
        if (!anchor) {
          return null;
        }
        let best: IMessageEntity | null = null;
        for (const message of loadedPins()) {
          if (!isMessageOlder(message, anchor)) {
            continue;
          }
          if (!best || isMessageOlder(best, message)) {
            best = message;
          }
        }
        return best;
      };

      const oldestLoadedPin = (): IMessageEntity | null => {
        let best: IMessageEntity | null = null;
        for (const message of loadedPins()) {
          if (!best || isMessageOlder(message, best)) {
            best = message;
          }
        }
        return best;
      };

      const olderLoadedPinCount = (pin: IMessageEntity): number =>
        loadedPins().filter((message) => isMessageOlder(message, pin)).length;

      /**
       * One pinned row older than `anchorId`. An empty page asks for the
       * oldest pin: the viewport is already above every pin.
       */
      const fetchPinnedBanner = (anchorId: string) => {
        const body = pinnedListBody({
          beforeId: anchorId,
          limit: 1,
          search: undefined,
        });
        if (!body) {
          return EMPTY;
        }
        return chatApiService.listPinned(body).pipe(
          takeUntil(chatSwitch$),
          switchMap((res) => {
            const older = res.items[0];
            if (older) {
              const entity = toMessageEntity(older);
              const total = res.total ?? store.total();
              patchState(store, {
                total: total,
                activeMessage: entity,
                activeId: entity.id,
                activeIndex: res.index ?? store.activeIndex(),
              });
              return EMPTY;
            }
            const oldest = pinnedListBody({
              oldest: true,
              limit: 1,
              search: undefined,
            });
            if (!oldest) {
              return EMPTY;
            }
            return chatApiService.listPinned(oldest).pipe(
              takeUntil(chatSwitch$),
              tap((oldestRes) => {
                const total = oldestRes.total ?? 0;
                const entity = oldestRes.items[0]
                  ? toMessageEntity(oldestRes.items[0])
                  : null;
                patchState(store, {
                  total: total,
                  activeMessage: entity,
                  activeId: entity?.id ?? null,
                  activeIndex: entity ? (oldestRes.index ?? 0) : -1,
                });
              }),
            );
          }),
          catchError((error) => {
            showError(error);
            return EMPTY;
          }),
        );
      };

      const syncPinnedBannerMethod = rxMethod<{
        anchorId: string;
        target: ChatTarget;
      }>(
        pipe(
          debounceTime(BANNER_SYNC_DEBOUNCE_MS),
          distinctUntilChanged(
            (left, right) =>
              left.anchorId === right.anchorId &&
              chatTargetsEqual(left.target, right.target),
          ),
          switchMap(({ anchorId, target }) => {
            if (
              !chatTargetsEqual(chatStore.target(), target) ||
              store.isViewOpen()
            ) {
              return EMPTY;
            }
            const anchor = chatStore.entityMap()[anchorId];
            // Older pins outside a partial window still count toward the rank.
            if (!anchor || chatStore.hasMoreBefore()) {
              return fetchPinnedBanner(anchorId);
            }
            const pin = nearestOlderPin(anchorId) ?? oldestLoadedPin();
            if (!pin) {
              return fetchPinnedBanner(anchorId);
            }
            patchState(store, {
              total: Math.max(store.total(), loadedPins().length),
              activeMessage: pin,
              activeId: pin.id,
              activeIndex: olderLoadedPinCount(pin),
            });
            return EMPTY;
          }),
        ),
      );

      /**
       * The banner is already on the oldest pin. Open the newest one, then
       * move the banner to the pin before it.
       */
      const jumpToNewestPin = rxMethod<void>(
        pipe(
          switchMap(() => {
            const body = pinnedListBody({
              latest: true,
              limit: 1,
              search: undefined,
            });
            if (!body) {
              return EMPTY;
            }
            return chatApiService.listPinned(body).pipe(
              takeUntil(chatSwitch$),
              tap((res) => {
                const newest = res.items[0];
                if (!newest) {
                  return;
                }
                const total = res.total ?? store.total();
                const entity = toMessageEntity(newest);
                patchState(store, {
                  total: total,
                  activeMessage: entity,
                  activeId: entity.id,
                  activeIndex: res.index ?? Math.max(0, total - 1),
                });
                chatStore.jumpToMessage(newest.id);
                loadPinnedNeighborMethod(newest.id);
              }),
              catchError((error) => {
                showError(error);
                return EMPTY;
              }),
            );
          }),
        ),
      );

      const reloadAfterReconnect = (): void => {
        if (!chatStore.target()) {
          return;
        }
        loadPinnedBanner({ replaceCursor: false });
        if (store.isViewOpen()) {
          loadPinnedPage('replace');
        }
      };

      effect(() => {
        const target = chatStore.target();
        untracked(() => {
          chatSwitch$.next();
          patchState(store, clearPinEntities(), freshPinState());
          if (target) {
            loadPinnedBanner({ replaceCursor: true });
          }
        });
      });

      return {
        openPinnedView(): void {
          patchState(store, { isViewOpen: true });
          loadPinnedPage('replace');
        },

        closePinnedView(): void {
          patchState(store, clearPinEntities(), {
            isViewOpen: false,
            searchQuery: null,
            hasMoreBefore: false,
            hasMoreAfter: false,
          });
          loadPinnedBanner({ replaceCursor: false });
        },

        setPinnedSearchQuery(query: string | null): void {
          patchState(store, {
            searchQuery: query?.trim() ? query : null,
          });
          if (store.isViewOpen()) {
            loadPinnedPage('replace');
          }
        },

        requestPinnedPrevPage(): void {
          loadPinnedPage('older');
        },

        requestPinnedNextPage(): void {
          loadPinnedPage('newer');
        },

        /**
         * Opens the pin the banner is showing, then moves the banner to the
         * previous pin. The oldest pin keeps the banner and opens itself
         * until the viewport has scrolled past it. Only then does the click
         * open the newest pin. A single pin opens itself.
         */
        cycleAndJumpToActivePin(): void {
          const current = store.activeMessage();
          if (!current) {
            return;
          }
          patchState(store, { isViewOpen: false });
          const onOldest = store.activeIndex() === 0;
          if (
            onOldest &&
            store.total() > 1 &&
            isPinBelowViewport(
              current,
              store.viewportBottomId(),
              chatStore.entityMap(),
            )
          ) {
            jumpToNewestPin();
            return;
          }
          chatStore.jumpToMessage(current.id);
          if (!onOldest) {
            loadPinnedNeighborMethod(current.id);
          }
        },

        /** Remembers the chat rows that intersect the viewport. */
        setViewportEdges(topId: string, bottomId: string): void {
          if (
            store.viewportTopId() === topId &&
            store.viewportBottomId() === bottomId
          ) {
            return;
          }
          patchState(store, {
            viewportTopId: topId,
            viewportBottomId: bottomId,
          });
        },

        /**
         * Points the banner at the first pin older than the message at the
         * top of the viewport. The oldest pin stays when none are older.
         */
        syncPinnedBanner(anchorId: string): void {
          const target = chatStore.target();
          if (!target || store.isViewOpen()) {
            return;
          }
          syncPinnedBannerMethod({ anchorId, target });
        },

        loadPinnedNeighbor(messageId: string): void {
          loadPinnedNeighborMethod(messageId);
        },

        jumpToPinnedMessage(messageId: string): void {
          const fromWindow = store.entityMap()[messageId];
          patchState(store, {
            activeId: messageId,
            ...(fromWindow ? { activeMessage: fromWindow } : {}),
            isViewOpen: false,
          });
          chatStore.jumpToMessage(messageId);
        },

        pinMessage: rxMethod<string>(
          pipe(
            concatMap((messageId) =>
              chatApiService.pin(messageId).pipe(
                takeUntil(chatSwitch$),
                tap(({ message, serviceMessage }) => {
                  applyMessagePinned(
                    store,
                    chatStore,
                    currentUser()?.id,
                    message,
                    serviceMessage,
                  );
                }),
                catchError((error) => {
                  showError(error);
                  return EMPTY;
                }),
              ),
            ),
          ),
        ),

        unpinMessage: rxMethod<string>(
          pipe(
            concatMap((messageId) =>
              chatApiService.unpin(messageId).pipe(
                takeUntil(chatSwitch$),
                tap(() => {
                  if (applyMessageUnpinned(store, chatStore, messageId, true)) {
                    loadPinnedNeighborMethod(messageId);
                  }
                }),
                catchError((error) => {
                  showError(error);
                  return EMPTY;
                }),
              ),
            ),
          ),
        ),

        unpinAllMessages: rxMethod<void>(
          pipe(
            exhaustMap(() => {
              const { roomId, recipientId } = chatTargetToApiIds(
                chatStore.target(),
              );
              if (roomId === null && recipientId === null) {
                return EMPTY;
              }
              return chatApiService.unpinAll({ roomId, recipientId }).pipe(
                takeUntil(chatSwitch$),
                tap(() => {
                  applyAllMessagesUnpinned(store, chatStore);
                }),
                catchError((error) => {
                  showError(error);
                  return EMPTY;
                }),
              );
            }),
          ),
        ),

        bindSocket(): void {
          const emitter = socket as never;
          const userId = (): number | undefined => currentUser()?.id;

          fromEvent<{ id: string }>(emitter, ETextRoomEvent.MESSAGE_DELETED)
            .pipe(takeUntilDestroyed())
            .subscribe(({ id }) => {
              if (applyMessageUnpinned(store, chatStore, id)) {
                loadPinnedNeighborMethod(id);
              }
            });

          fromEvent<TTextRoomMessagePinned>(
            emitter,
            ETextRoomEvent.MESSAGE_PINNED,
          )
            .pipe(takeUntilDestroyed())
            .subscribe(({ message, serviceMessage }) => {
              applyMessagePinned(
                store,
                chatStore,
                userId(),
                message,
                serviceMessage,
              );
            });

          fromEvent<TTextRoomMessageUnpinned>(
            emitter,
            ETextRoomEvent.MESSAGE_UNPINNED,
          )
            .pipe(takeUntilDestroyed())
            .subscribe((payload) => {
              if (!unpinEventMatchesChat(store, chatStore, payload, userId())) {
                return;
              }
              if (
                applyMessageUnpinned(store, chatStore, payload.messageId, true)
              ) {
                loadPinnedNeighborMethod(payload.messageId);
              }
            });

          fromEvent<TTextRoomMessagesUnpinnedAll>(
            emitter,
            ETextRoomEvent.MESSAGES_UNPINNED_ALL,
          )
            .pipe(takeUntilDestroyed())
            .subscribe((payload) => {
              if (
                !messageBelongsToChat(
                  {
                    roomId: payload.roomId,
                    recipientId: payload.recipientId,
                    senderId: payload.actorId,
                  },
                  chatStore.target(),
                  userId(),
                )
              ) {
                return;
              }
              applyAllMessagesUnpinned(store, chatStore);
            });

          fromEvent<ITextRoomMessage>(emitter, ETextRoomEvent.MESSAGE_EDITED)
            .pipe(takeUntilDestroyed())
            .subscribe((message) => {
              if (
                !messageBelongsToChat(message, chatStore.target(), userId())
              ) {
                return;
              }
              const updatedEntity = toMessageEntity(message);
              if (store.activeMessage()?.id === message.id) {
                patchState(store, { activeMessage: updatedEntity });
              }
              if (store.entityMap()[message.id]) {
                patchState(store, upsertEntity(updatedEntity));
              }
            });

          fromEvent<TTextRoomReactionUpdated>(
            emitter,
            ETextRoomEvent.MESSAGE_REACTION_UPDATED,
          )
            .pipe(takeUntilDestroyed())
            .subscribe(({ messageId, reactions }) => {
              if (store.activeMessage()?.id === messageId) {
                const active = store.activeMessage();
                if (active) {
                  patchState(store, {
                    activeMessage: { ...active, reactions },
                  });
                }
              }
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

          socketReconnected$(socket)
            .pipe(takeUntilDestroyed())
            .subscribe(() => {
              reloadAfterReconnect();
            });
        },
      };
    },
  ),
  withHooks({
    onInit(store) {
      store.bindSocket();
    },
  }),
);

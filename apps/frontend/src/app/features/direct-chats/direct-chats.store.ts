import { socketReconnected$ } from '@shared/functions/socket-reconnected.function';
import { DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ChatSocketToken } from '@core/tokens/chat-socket.token';
import { selectCurrentUser } from '@core/auth/auth.selectors';
import {
  EChatEvent,
  IChatMessage,
  IUserSafe,
  pinnedChatsChangedSchema,
} from '@konvoez/shared';
import {
  patchState,
  signalStore,
  withHooks,
  withMethods,
  withState,
} from '@ngrx/signals';
import {
  removeAllEntities,
  setAllEntities,
  setEntity,
  withEntities,
} from '@ngrx/signals/entities';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { Store } from '@ngrx/store';
import { ErrorNotificationService } from '@core/services/error-notification.service';
import {
  catchError,
  concatMap,
  EMPTY,
  fromEvent,
  Observable,
  pipe,
  Subject,
  switchMap,
  takeUntil,
  tap,
} from 'rxjs';
import { ChatApiService } from '@core/api/chat-api.service';

type DirectChatsState = {
  loading: boolean;
  loaded: boolean;
  pinnedLoaded: boolean;
  pinnedUserIds: number[];
  persistedChatIds: number[];
};

export const DirectChatsStore = signalStore(
  { providedIn: 'root' },
  withState<DirectChatsState>({
    loading: false,
    loaded: false,
    pinnedLoaded: false,
    pinnedUserIds: [],
    persistedChatIds: [],
  }),
  withEntities<IUserSafe>(),
  withMethods(
    (
      store,
      chatApiService = inject(ChatApiService),
      errorNotificationService = inject(ErrorNotificationService),
      destroyRef = inject(DestroyRef),
    ) => {
      const showError = (error: unknown): void => {
        errorNotificationService.showRequestError(error);
      };

      const applyPinnedUserIds = (pinnedUserIds: number[]): void => {
        patchState(store, {
          pinnedUserIds,
          pinnedLoaded: true,
        });
      };

      const applyPinnedChats = (chats: IUserSafe[]): void => {
        applyPinnedUserIds(chats.map((chat) => chat.id));
      };

      const markPersistedChat = (chatUserId: number): void => {
        const persistedChatIds = store.persistedChatIds();
        if (persistedChatIds.includes(chatUserId)) {
          return;
        }
        patchState(store, {
          persistedChatIds: [...persistedChatIds, chatUserId],
        });
      };

      let session = 0;
      const mutations$ = new Subject<() => Observable<unknown>>();
      const resetMutations$ = new Subject<void>();

      const fetchPinnedChats = (): Observable<IUserSafe[]> => {
        const startedIn = session;
        return chatApiService.pinnedChats().pipe(
          tap((chats) => {
            if (startedIn !== session) {
              return;
            }
            applyPinnedChats(chats);
          }),
          catchError((error) => {
            if (startedIn === session) {
              patchState(store, { pinnedLoaded: true });
              showError(error);
            }
            return EMPTY;
          }),
        );
      };

      const enqueueMutation = (
        request: () => Observable<IUserSafe[]>,
      ): void => {
        const startedIn = session;
        mutations$.next(() => {
          if (startedIn !== session) {
            return EMPTY;
          }
          return request().pipe(
            tap((chats) => {
              if (startedIn === session) {
                applyPinnedChats(chats);
              }
            }),
            catchError((error: unknown) => {
              if (startedIn === session) {
                showError(error);
                fetchPinnedChats()
                  .pipe(takeUntilDestroyed(destroyRef))
                  .subscribe();
              }
              return EMPTY;
            }),
            takeUntil(resetMutations$),
          );
        });
      };

      mutations$
        .pipe(
          concatMap((run) => run()),
          takeUntilDestroyed(destroyRef),
        )
        .subscribe();

      return {
        clear(): void {
          session += 1;
          resetMutations$.next();
          patchState(store, removeAllEntities(), {
            loading: false,
            loaded: false,
            pinnedLoaded: false,
            pinnedUserIds: [],
            persistedChatIds: [],
          });
        },

        addOrUpdateChat(user: IUserSafe): void {
          patchState(store, setEntity(user));
        },

        markPersistedChat,

        applyPinnedChatIds(chatUserIds: number[]): void {
          applyPinnedUserIds(chatUserIds);
        },

        loadDirectChats: rxMethod<void>(
          pipe(
            tap(() => patchState(store, { loading: true })),
            switchMap(() => {
              const startedIn = session;
              return chatApiService.direct().pipe(
                tap((chats) => {
                  if (startedIn !== session) {
                    return;
                  }
                  const persistedChatIds = new Set(store.persistedChatIds());
                  const serverIds = new Set(chats.map((chat) => chat.id));
                  const localOnly = store
                    .entities()
                    .filter(
                      (chat) =>
                        !persistedChatIds.has(chat.id) &&
                        !serverIds.has(chat.id),
                    );
                  patchState(store, setAllEntities([...chats, ...localOnly]), {
                    loading: false,
                    loaded: true,
                    persistedChatIds: chats.map((chat) => chat.id),
                  });
                }),
                catchError((error) => {
                  if (startedIn === session) {
                    patchState(store, { loading: false });
                    showError(error);
                  }
                  return EMPTY;
                }),
              );
            }),
          ),
        ),

        loadPinnedChats: rxMethod<void>(
          pipe(switchMap(() => fetchPinnedChats())),
        ),

        pinChat(user: IUserSafe): void {
          const previous = store.pinnedUserIds();
          if (
            previous.includes(user.id) ||
            !store.persistedChatIds().includes(user.id)
          ) {
            return;
          }
          patchState(store, { pinnedUserIds: [...previous, user.id] });
          enqueueMutation(() => chatApiService.pinChat(user.id));
        },

        unpinChat(user: IUserSafe): void {
          const previous = store.pinnedUserIds();
          if (!previous.includes(user.id)) {
            return;
          }
          patchState(store, {
            pinnedUserIds: previous.filter((id) => id !== user.id),
          });
          enqueueMutation(() => chatApiService.unpinChat(user.id));
        },

        reorderPinnedChats(chatUserIds: number[]): void {
          patchState(store, { pinnedUserIds: chatUserIds });
          enqueueMutation(() => chatApiService.reorderPinnedChats(chatUserIds));
        },
      };
    },
  ),
  withHooks({
    onInit(store) {
      const socket = inject(ChatSocketToken);
      const ngrxStore = inject(Store);
      const currentUser = ngrxStore.selectSignal(selectCurrentUser);
      const emitter = socket as never;

      socketReconnected$(socket)
        .pipe(takeUntilDestroyed())
        .subscribe(() => {
          store.loadDirectChats();
          store.loadPinnedChats();
        });

      fromEvent<IChatMessage>(emitter, EChatEvent.MESSAGE_CREATED)
        .pipe(takeUntilDestroyed())
        .subscribe((message) => {
          if (message.recipientId) {
            const me = currentUser();
            const interlocutorId =
              message.senderId === me?.id
                ? message.recipientId
                : message.senderId;

            if (interlocutorId) {
              store.markPersistedChat(interlocutorId);
              if (!store.entityMap()[interlocutorId]) {
                store.loadDirectChats();
              }
            }
          }
        });

      fromEvent<{ id: string }>(emitter, EChatEvent.MESSAGE_DELETED)
        .pipe(takeUntilDestroyed())
        .subscribe(() => {
          store.loadDirectChats();
        });

      fromEvent<unknown>(emitter, EChatEvent.PINNED_CHATS_CHANGED)
        .pipe(takeUntilDestroyed())
        .subscribe((payload) => {
          const parsed = pinnedChatsChangedSchema.safeParse(payload);
          if (!parsed.success) {
            return;
          }
          store.applyPinnedChatIds(parsed.data);
        });
    },
  }),
);

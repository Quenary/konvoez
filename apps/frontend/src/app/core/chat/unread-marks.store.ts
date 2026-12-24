import { socketReconnected$ } from '@shared/functions/socket-reconnected.function';
import { DestroyRef, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ChatSocketToken } from '@core/tokens/chat-socket.token';
import {
  selectCurrentUser,
  selectIsAuthorized,
} from '@core/auth/auth.selectors';
import {
  EChatEvent,
  EMessageKind,
  IChatMessage,
  IUnreadChatMark,
  IUnreadChatMarkList,
  unreadChatMarksChangedSchema,
} from '@konvoez/shared';
import {
  patchState,
  signalStore,
  withComputed,
  withHooks,
  withMethods,
  withState,
} from '@ngrx/signals';
import { ChatApiService } from '@core/api/chat-api.service';
import { UnreadCountsStore } from '@core/chat/unread-counts.store';
import { Store } from '@ngrx/store';
import {
  catchError,
  concatMap,
  EMPTY,
  fromEvent,
  Observable,
  Subject,
  takeUntil,
  tap,
} from 'rxjs';

type UnreadMarksState = {
  marks: IUnreadChatMark[];
};

function sameTarget(left: IUnreadChatMark, right: IUnreadChatMark): boolean {
  return (
    (left.roomId ?? null) === (right.roomId ?? null) &&
    (left.recipientId ?? null) === (right.recipientId ?? null)
  );
}

function normalizeMark(mark: IUnreadChatMark): IUnreadChatMark {
  return {
    roomId: mark.roomId ?? null,
    recipientId: mark.recipientId ?? null,
  };
}

export const UnreadMarksStore = signalStore(
  { providedIn: 'root' },
  withState<UnreadMarksState>({
    marks: [],
  }),
  withComputed(({ marks }) => ({
    markedRoomIds: computed(
      () =>
        new Set(
          marks()
            .map((mark) => mark.roomId)
            .filter((roomId): roomId is number => roomId != null),
        ),
    ),
    markedDirectIds: computed(
      () =>
        new Set(
          marks()
            .map((mark) => mark.recipientId)
            .filter(
              (recipientId): recipientId is number => recipientId != null,
            ),
        ),
    ),
  })),
  withMethods(
    (
      store,
      chatApiService = inject(ChatApiService),
      destroyRef = inject(DestroyRef),
    ) => {
      let session = 0;
      const requests$ = new Subject<() => Observable<unknown>>();
      const resetRequests$ = new Subject<void>();

      const applyMarks = (marks: IUnreadChatMarkList): void => {
        patchState(store, { marks: marks.map(normalizeMark) });
      };

      const isMarked = (target: IUnreadChatMark): boolean =>
        store.marks().some((mark) => sameTarget(mark, target));

      const enqueue = (request: () => Observable<unknown>): void => {
        const startedIn = session;
        requests$.next(() => {
          if (startedIn !== session) {
            return EMPTY;
          }
          return request().pipe(takeUntil(resetRequests$));
        });
      };

      const load = (): void => {
        const startedIn = session;
        enqueue(() =>
          chatApiService.getUnreadMarks().pipe(
            tap((marks) => {
              if (startedIn === session) {
                applyMarks(marks);
              }
            }),
            catchError(() => EMPTY),
          ),
        );
      };

      const runMutation = (
        request: () => Observable<IUnreadChatMarkList>,
      ): void => {
        const startedIn = session;
        enqueue(() =>
          request().pipe(
            tap((marks) => {
              if (startedIn === session) {
                applyMarks(marks);
              }
            }),
            catchError(() => {
              if (startedIn === session) {
                load();
              }
              return EMPTY;
            }),
          ),
        );
      };

      requests$
        .pipe(
          concatMap((run) => run()),
          takeUntilDestroyed(destroyRef),
        )
        .subscribe();

      return {
        applyMarks,

        isRoomMarked(roomId: number): boolean {
          return store.markedRoomIds().has(roomId);
        },

        isDirectMarked(recipientId: number): boolean {
          return store.markedDirectIds().has(recipientId);
        },

        isMarked,

        load,

        mark(target: IUnreadChatMark): void {
          const normalized = normalizeMark(target);
          if (!isMarked(normalized)) {
            patchState(store, { marks: [...store.marks(), normalized] });
          }
          runMutation(() => chatApiService.markUnread(normalized));
        },

        unmark(target: IUnreadChatMark): void {
          const normalized = normalizeMark(target);
          patchState(store, {
            marks: store
              .marks()
              .filter((mark) => !sameTarget(mark, normalized)),
          });
          runMutation(() => chatApiService.unmarkUnread(normalized));
        },

        clear(): void {
          session += 1;
          resetRequests$.next();
          patchState(store, { marks: [] });
        },

        clearForNewMessage(message: IChatMessage, currentUserId: number): void {
          if ((message.kind ?? EMessageKind.DEFAULT) !== EMessageKind.DEFAULT) {
            return;
          }
          if (message.roomId != null) {
            patchState(store, {
              marks: store
                .marks()
                .filter((mark) => mark.roomId !== message.roomId),
            });
            return;
          }
          const peerId =
            message.senderId === currentUserId
              ? message.recipientId
              : message.senderId;
          if (peerId == null) {
            return;
          }
          patchState(store, {
            marks: store.marks().filter((mark) => mark.recipientId !== peerId),
          });
        },
      };
    },
  ),
  withHooks({
    onInit(store) {
      const ngrxStore = inject(Store);
      const socket = inject(ChatSocketToken);
      const unreadCountsStore = inject(UnreadCountsStore);
      const currentUser = ngrxStore.selectSignal(selectCurrentUser);
      const emitter = socket as never;

      ngrxStore
        .select(selectIsAuthorized)
        .pipe(takeUntilDestroyed())
        .subscribe((isAuthorized) => {
          if (isAuthorized) {
            store.load();
          } else {
            store.clear();
          }
        });

      const isAuthorized = ngrxStore.selectSignal(selectIsAuthorized);
      socketReconnected$(socket)
        .pipe(takeUntilDestroyed())
        .subscribe(() => {
          if (isAuthorized()) {
            store.load();
          }
        });

      fromEvent<IChatMessage>(emitter, EChatEvent.MESSAGE_CREATED)
        .pipe(takeUntilDestroyed())
        .subscribe((message) => {
          const me = currentUser();
          if (!me) {
            return;
          }
          store.clearForNewMessage(message, me.id);
        });

      fromEvent<unknown>(emitter, EChatEvent.UNREAD_MARKS_CHANGED)
        .pipe(takeUntilDestroyed())
        .subscribe((payload) => {
          const parsed = unreadChatMarksChangedSchema.safeParse(payload);
          if (!parsed.success) {
            return;
          }
          store.applyMarks(parsed.data);
          unreadCountsStore.load();
        });
    },
  }),
);

import { inject } from '@angular/core';
import { IUserSafe } from '@konvoez/shared';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import {
  removeAllEntities,
  removeEntity,
  setAllEntities,
  setEntity,
  updateEntity,
  withEntities,
} from '@ngrx/signals/entities';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { ErrorNotificationService } from '@core/services/error-notification.service';
import { catchError, EMPTY, exhaustMap, filter, pipe, tap } from 'rxjs';
import { UsersApiService } from '@core/api/users-api.service';

type UsersStoreState = {
  loading: boolean;
  loaded: boolean;
  onlineMap: Record<number, boolean>;
};

export const UsersStore = signalStore(
  { providedIn: 'root' },
  withState<UsersStoreState>({
    loading: false,
    loaded: false,
    onlineMap: {},
  }),
  withEntities<IUserSafe>(),
  withMethods(
    (
      store,
      usersApiService = inject(UsersApiService),
      errorNotificationService = inject(ErrorNotificationService),
    ) => {
      const fetchAll = () =>
        usersApiService.list().pipe(
          tap((users) => {
            patchState(store, setAllEntities(users), {
              loading: false,
              loaded: true,
            });
          }),
          catchError((error) => {
            patchState(store, { loading: false });
            errorNotificationService.showRequestError(error);
            return EMPTY;
          }),
        );

      return {
        clear(): void {
          patchState(store, removeAllEntities(), {
            loading: false,
            loaded: false,
            onlineMap: {},
          });
        },

        setOnlineUsers(userIds: number[]): void {
          if (
            userIds.length === 0 &&
            Object.keys(store.onlineMap()).length === 0
          ) {
            return;
          }
          const onlineMap: Record<number, boolean> = {};
          for (const id of userIds) {
            onlineMap[id] = true;
          }
          patchState(store, { onlineMap });
        },

        setUserPresence(
          userId: number,
          isOnline: boolean,
          lastSeenAt?: Date | null,
        ): void {
          const currentOnline = Boolean(store.onlineMap()[userId]);
          const hasEntity = Boolean(store.entityMap()[userId]);
          const shouldUpdateLastSeen = lastSeenAt !== undefined && hasEntity;

          if (currentOnline === isOnline && !shouldUpdateLastSeen) {
            return;
          }

          const onlineMap = { ...store.onlineMap() };
          if (isOnline) {
            onlineMap[userId] = true;
          } else {
            delete onlineMap[userId];
          }

          if (shouldUpdateLastSeen) {
            patchState(
              store,
              updateEntity({ id: userId, changes: { lastSeenAt } }),
              { onlineMap },
            );
          } else {
            patchState(store, { onlineMap });
          }
        },

        upsertOne(user: IUserSafe): void {
          patchState(store, setEntity(user));
        },

        removeOne(id: number): void {
          patchState(store, removeEntity(id));
        },

        loadAll: rxMethod<void>(
          pipe(
            filter(() => !store.loaded()),
            tap(() => patchState(store, { loading: true })),
            exhaustMap(fetchAll),
          ),
        ),

        reload: rxMethod<void>(
          pipe(
            tap(() => patchState(store, { loading: true })),
            exhaustMap(fetchAll),
          ),
        ),
      };
    },
  ),
);

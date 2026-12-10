import { DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ApiErrorCode,
  apiErrorResponseSchema,
  ETextRoomEvent,
  IMessageDraft,
  isEmptyMessageHtml,
  messageDraftSchema,
} from '@konvoez/shared';
import { ChatApiService } from '@core/api/chat-api.service';
import { AppResumeService } from '@core/services/app-resume.service';
import { ErrorNotificationService } from '@core/services/error-notification.service';
import { TextRoomSocketToken } from '@core/tokens/text-room-socket.token';
import { patchState, signalStore, withHooks, withMethods } from '@ngrx/signals';
import {
  removeEntity,
  setAllEntities,
  setEntity,
  withEntities,
} from '@ngrx/signals/entities';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import {
  catchError,
  EMPTY,
  finalize,
  pipe,
  switchMap,
  tap,
  throwError,
} from 'rxjs';
import { fromChatKey, TChatKey, toChatKey } from './composer-drafts';

export interface IComposerDraft {
  readonly content: string;
  readonly updatedAt: Date;
}

interface IDraftEntity {
  readonly id: TChatKey;
  readonly content: string;
  readonly updatedAt: Date;
}

export class DraftConflictError extends Error {
  constructor(readonly draft: IMessageDraft) {
    super('DRAFT_CONFLICT');
  }
}

export const MessageDraftsStore = signalStore(
  { providedIn: 'root' },
  withEntities<IDraftEntity>(),
  withMethods(
    (
      store,
      chatApiService = inject(ChatApiService),
      errorNotificationService = inject(ErrorNotificationService),
    ) => {
      let reloadGuard: Map<TChatKey, IDraftEntity | null> | null = null;

      const remember = (key: TChatKey, entity: IDraftEntity | null): void => {
        reloadGuard?.set(key, entity);
      };

      const commit = (draft: IMessageDraft, fromSocket: boolean): void => {
        const key = toChatKey(draft.roomId ?? null, draft.recipientId ?? null);
        if (!key) {
          return;
        }
        const stored = toDraftEntity(draft);
        if (!stored) {
          patchState(store, removeEntity(key));
          remember(key, null);
          return;
        }
        if (fromSocket) {
          const local = store.entityMap()[key];
          if (local && stored.updatedAt.getTime() < local.updatedAt.getTime()) {
            return;
          }
        }
        patchState(store, setEntity(stored));
        remember(key, stored);
      };

      const replaceAll = (
        drafts: readonly IMessageDraft[],
        guard: Map<TChatKey, IDraftEntity | null>,
      ): void => {
        const next: IDraftEntity[] = [];
        for (const draft of drafts) {
          const stored = toDraftEntity(draft);
          if (!stored || guard.has(stored.id)) {
            continue;
          }
          next.push(stored);
        }
        for (const entity of guard.values()) {
          if (entity) {
            next.push(entity);
          }
        }
        patchState(store, setAllEntities(next));
      };

      const reload = rxMethod<void>(
        pipe(
          switchMap(() => {
            const guard = new Map<TChatKey, IDraftEntity | null>();
            reloadGuard = guard;
            return chatApiService.drafts().pipe(
              tap((drafts) => replaceAll(drafts, guard)),
              catchError((error: unknown) => {
                errorNotificationService.showRequestError(error);
                return EMPTY;
              }),
              finalize(() => {
                if (reloadGuard === guard) {
                  reloadGuard = null;
                }
              }),
            );
          }),
        ),
      );

      return {
        draft(key: TChatKey): IComposerDraft | null {
          const entity = store.entityMap()[key];
          if (!entity) {
            return null;
          }
          return { content: entity.content, updatedAt: entity.updatedAt };
        },

        save(key: TChatKey, content: string, baseUpdatedAt: Date | null) {
          const target = fromChatKey(key);
          return chatApiService
            .putDraft({
              ...target,
              content: isEmptyMessageHtml(content) ? '' : content,
              baseUpdatedAt,
            })
            .pipe(
              tap((draft) => commit(draft, false)),
              catchError((error: unknown) => {
                const conflict = conflictDraft(error, target);
                if (conflict === undefined) {
                  errorNotificationService.showRequestError(error);
                  return throwError(() => error);
                }
                commit(conflict, false);
                return throwError(() => new DraftConflictError(conflict));
              }),
            );
        },

        applyOne(draft: IMessageDraft): void {
          commit(draft, true);
        },

        reload,
      };
    },
  ),
  withHooks({
    onInit(store) {
      const appResumeService = inject(AppResumeService);
      const socket = inject(TextRoomSocketToken);
      const destroyRef = inject(DestroyRef);

      const onConnect = (): void => {
        store.reload();
      };
      const onDraftUpdated = (draft: IMessageDraft): void => {
        const parsed = messageDraftSchema.safeParse(draft);
        if (parsed.success) {
          store.applyOne(parsed.data);
        }
      };
      socket.on('connect', onConnect);
      socket.on(ETextRoomEvent.DRAFT_UPDATED, onDraftUpdated);
      destroyRef.onDestroy(() => {
        socket.off('connect', onConnect);
        socket.off(ETextRoomEvent.DRAFT_UPDATED, onDraftUpdated);
      });

      appResumeService.resume$
        .pipe(takeUntilDestroyed())
        .subscribe(() => store.reload());

      if (socket.connected) {
        store.reload();
      }
    },
  }),
);

function toDraftEntity(draft: IMessageDraft): IDraftEntity | null {
  const id = toChatKey(draft.roomId ?? null, draft.recipientId ?? null);
  if (!id || draft.content == null || draft.updatedAt == null) {
    return null;
  }
  if (isEmptyMessageHtml(draft.content)) {
    return null;
  }
  return { id, content: draft.content, updatedAt: draft.updatedAt };
}

function conflictDraft(
  error: unknown,
  target: { roomId: number | null; recipientId: number | null },
): IMessageDraft | undefined {
  if (!(error instanceof HttpErrorResponse) || error.status !== 409) {
    return undefined;
  }
  const parsed = apiErrorResponseSchema.safeParse(error.error);
  if (!parsed.success || parsed.data.code !== ApiErrorCode.DRAFT_CONFLICT) {
    return undefined;
  }
  return (
    parsed.data.draft ?? {
      roomId: target.roomId,
      recipientId: target.recipientId,
      content: null,
      updatedAt: null,
    }
  );
}

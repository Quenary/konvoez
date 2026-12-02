import { inject, Injectable } from '@angular/core';
import { Actions, createEffect, ofType } from '@ngrx/effects';
import { AuthActions } from './auth.actions';
import { isServerUnreachable } from './is-server-unreachable';
import {
  catchError,
  filter,
  from,
  map,
  of,
  switchMap,
  tap,
  timeout,
  type Observable,
} from 'rxjs';
import { AuthApiService } from '@core/api/auth-api.service';
import { ProfileApiService } from '@core/api/profile-api.service';
import { UsersStore } from '@core/stores/users.store';
import { OutgoingMessagesStore } from '@core/chat/outgoing/outgoing-messages.store';
import { RoomsStore } from '@core/stores/rooms.store';
import { DirectChatsStore } from '../../features/direct-chats/direct-chats.store';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { ApiErrorService } from '@core/services/api-error.service';
import { PushNotificationService } from '@core/services/push-notification.service';
import { VoiceLeaveService } from '@core/services/voice-leave.service';
import { SettingsStore } from '@core/stores/settings.store';
import { TuiNotificationService } from '@taiga-ui/core';
import { IUserFull } from '@konvoez/shared';

@Injectable()
export class AuthEffects {
  private readonly actions$ = inject(Actions);
  private readonly authApiService = inject(AuthApiService);
  private readonly profileApiService = inject(ProfileApiService);
  private readonly usersStore = inject(UsersStore);
  private readonly outgoingMessagesStore = inject(OutgoingMessagesStore);
  private readonly roomsStore = inject(RoomsStore);
  private readonly directChatsStore = inject(DirectChatsStore);
  private readonly router = inject(Router);
  private readonly translateService = inject(TranslateService);
  private readonly apiErrorService = inject(ApiErrorService);
  private readonly tuiNotificationsService = inject(TuiNotificationService);
  private readonly pushNotificationService = inject(PushNotificationService);
  private readonly voiceLeaveService = inject(VoiceLeaveService);
  private readonly settingsStore = inject(SettingsStore);

  readonly init$ = createEffect(() =>
    this.actions$.pipe(
      ofType(AuthActions.initStart),
      switchMap(() =>
        this.authApiService.me().pipe(
          map((user) => AuthActions.initEnd({ user })),
          catchError((error: unknown) =>
            of(
              isServerUnreachable(error)
                ? AuthActions.serverUnreachable()
                : AuthActions.initEnd({ user: null }),
            ),
          ),
        ),
      ),
    ),
  );

  readonly requestLogin$ = createEffect(() =>
    this.actions$.pipe(
      ofType(AuthActions.requestLogin),
      switchMap((action) =>
        this.authApiService.login(action.body).pipe(
          map((result) =>
            'twoFactorRequired' in result
              ? AuthActions.requestLoginTwoFactorRequired()
              : AuthActions.requestLoginSuccess({ user: result }),
          ),
          catchError((error) => of(AuthActions.requestLoginError({ error }))),
        ),
      ),
    ),
  );

  readonly requestLoginTwoFactor$ = createEffect(() =>
    this.actions$.pipe(
      ofType(AuthActions.requestLoginTwoFactor),
      switchMap((action) =>
        this.authApiService.loginTwoFactor(action.body).pipe(
          map((user) => AuthActions.requestLoginTwoFactorSuccess({ user })),
          catchError((error) =>
            of(AuthActions.requestLoginTwoFactorError({ error })),
          ),
        ),
      ),
    ),
  );

  readonly syncPushSubscription$ = createEffect(
    () =>
      this.actions$.pipe(
        ofType(
          AuthActions.initEnd,
          AuthActions.requestLoginSuccess,
          AuthActions.requestLoginTwoFactorSuccess,
        ),
        map((action) => action.user),
        filter((user): user is IUserFull => user != null),
        switchMap(() =>
          this.pushNotificationService.syncExistingSubscription(),
        ),
      ),
    { dispatch: false },
  );

  readonly syncUserLanguage$ = createEffect(
    () =>
      this.actions$.pipe(
        ofType(
          AuthActions.initEnd,
          AuthActions.requestLoginSuccess,
          AuthActions.requestLoginTwoFactorSuccess,
          AuthActions.requestPatchUserSuccess,
        ),
        map((action) => action.user),
        filter((user): user is IUserFull => user != null),
        tap((user) => {
          const userLanguage = user.language ?? null;
          if (userLanguage !== this.settingsStore.language()) {
            this.settingsStore.setLanguage(userLanguage);
          }
        }),
      ),
    { dispatch: false },
  );

  readonly requestLoginSuccess$ = createEffect(
    () =>
      this.actions$.pipe(
        ofType(
          AuthActions.requestLoginSuccess,
          AuthActions.requestLoginTwoFactorSuccess,
        ),
        tap(() => {
          this.router.navigate(['/']);
        }),
      ),
    { dispatch: false },
  );

  readonly requestLogout$ = createEffect(() =>
    this.actions$.pipe(
      ofType(AuthActions.requestLogout),
      // Leave while the socket is still up. Clearing the user disconnects it
      // before logoutEnd$ runs, and a buffered LEAVE_ROOM ack never settles.
      switchMap(() =>
        from(this.voiceLeaveService.leaveActiveVoice()).pipe(
          catchError((error: unknown) => {
            console.error('Failed to leave voice on logout', error);
            return of(undefined);
          }),
          switchMap(() =>
            this.authApiService.logout().pipe(
              map(() => AuthActions.requestLogoutSuccess()),
              catchError((error) =>
                of(AuthActions.requestLogoutError({ error })),
              ),
            ),
          ),
        ),
      ),
    ),
  );

  readonly logoutEnd$ = createEffect(
    () =>
      this.actions$.pipe(
        ofType(
          AuthActions.requestLogoutSuccess,
          AuthActions.requestLogoutError,
          AuthActions.sessionExpired,
        ),
        switchMap(() =>
          from(this.voiceLeaveService.leaveActiveVoice()).pipe(
            timeout(3000),
            catchError((error: unknown) => {
              console.error('Failed to leave voice on logout', error);
              return of(undefined);
            }),
            tap(() => {
              this.outgoingMessagesStore.cancelAll();
              this.usersStore.clear();
              this.roomsStore.clear();
              this.directChatsStore.clear();
              this.router.navigate(['/auth']);
            }),
          ),
        ),
      ),
    { dispatch: false },
  );

  readonly requestRegister$ = createEffect(() =>
    this.actions$.pipe(
      ofType(AuthActions.requestRegister),
      switchMap((action) =>
        this.authApiService.register(action.body).pipe(
          map(() => AuthActions.requestRegisterSuccess()),
          catchError((error) =>
            of(AuthActions.requestRegisterError({ error })),
          ),
        ),
      ),
    ),
  );

  readonly requestRegisterSuccess = createEffect(
    () =>
      this.actions$.pipe(
        ofType(AuthActions.requestRegisterSuccess),
        tap(() => {
          this.tuiNotificationsService
            .open(this.translateService.instant('AUTH.REGISTER_SUCCESS'), {
              appearance: 'positive',
              autoClose: 5000,
            })
            .subscribe();
          this.router.navigate(['/auth']);
        }),
      ),
    { dispatch: false },
  );

  readonly requestPatchUser$ = createEffect(() =>
    this.actions$.pipe(
      ofType(AuthActions.requestPatchUser),
      switchMap(({ body }) =>
        this.profileApiService.patch(body).pipe(
          map((user) => AuthActions.requestPatchUserSuccess({ user })),
          catchError((error) =>
            of(AuthActions.requestPatchUserError({ error })),
          ),
        ),
      ),
    ),
  );

  readonly requestDeleteSelf$ = createEffect(() =>
    this.actions$.pipe(
      ofType(AuthActions.requestDeleteSelf),
      switchMap(({ fullDeletion }) => {
        const request$: Observable<unknown> = fullDeletion
          ? this.profileApiService.remove()
          : this.profileApiService.anonymize();
        return request$.pipe(
          map(() => AuthActions.requestDeleteSelfSuccess()),
          catchError((error) =>
            of(AuthActions.requestDeleteSelfError({ error })),
          ),
        );
      }),
    ),
  );

  readonly requestDeleteSelfSuccess$ = createEffect(() =>
    this.actions$.pipe(
      ofType(AuthActions.requestDeleteSelfSuccess),
      map(() => AuthActions.requestLogout()),
    ),
  );

  readonly showError$ = createEffect(
    () =>
      this.actions$.pipe(
        ofType(
          AuthActions.requestLoginError,
          AuthActions.requestLoginTwoFactorError,
          AuthActions.requestLogoutError,
          AuthActions.requestRegisterError,
          AuthActions.requestPatchUserError,
          AuthActions.requestDeleteSelfError,
        ),
        tap(({ error }) => {
          this.tuiNotificationsService
            .open(this.apiErrorService.translate(error, 'GENERAL.REQ_ERR'), {
              appearance: 'negative',
              autoClose: 5000,
              closable: true,
              label: this.translateService.instant('GENERAL.REQ_ERR'),
            })
            .subscribe();
        }),
      ),
    { dispatch: false },
  );
}

import { HttpErrorResponse } from '@angular/common/http';
import { type Signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { AuthApiService } from '@core/api/auth-api.service';
import { AuthActions } from '@core/auth/auth.actions';
import { authReducer, type IAuthState } from '@core/auth/auth.reducer';
import { selectAuth } from '@core/auth/auth.selectors';
import { IAppState } from '../../app.state';
import { IUserFull } from '@konvoez/shared';
import { provideStore, Store } from '@ngrx/store';
import { provideTranslateService } from '@ngx-translate/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Observable, of, throwError } from 'rxjs';
import {
  RECONNECT_POLL_MS,
  ReconnectingComponent,
} from './reconnecting.component';

const user = { id: 1, username: 'ada' } as IUserFull;

describe('ReconnectingComponent', () => {
  let fixture: ComponentFixture<ReconnectingComponent> | undefined;
  let store: Store<IAppState>;
  let auth: Signal<IAuthState>;
  let authApi: { me: ReturnType<typeof vi.fn> };
  let router: {
    navigate: ReturnType<typeof vi.fn>;
    navigateByUrl: ReturnType<typeof vi.fn>;
  };

  const setup = async (
    returnUrl: string | null,
    me: () => Observable<IUserFull> = () => of(user),
  ) => {
    authApi = { me: vi.fn(me) };
    router = {
      navigate: vi.fn().mockResolvedValue(true),
      navigateByUrl: vi.fn().mockResolvedValue(true),
    };

    await TestBed.configureTestingModule({
      imports: [ReconnectingComponent],
      providers: [
        provideTranslateService(),
        provideStore({ auth: authReducer }),
        { provide: AuthApiService, useValue: authApi },
        { provide: Router, useValue: router },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              queryParamMap: convertToParamMap(
                returnUrl == null ? {} : { returnUrl },
              ),
            },
          },
        },
      ],
    }).compileComponents();

    store = TestBed.inject(Store) as unknown as Store<IAppState>;
    auth = TestBed.runInInjectionContext(() => store.selectSignal(selectAuth));
  };

  const create = (): void => {
    fixture = TestBed.createComponent(ReconnectingComponent);
    fixture.detectChanges();
  };

  afterEach(() => {
    fixture?.destroy();
    vi.useRealTimers();
  });

  const poll = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(RECONNECT_POLL_MS);
  };

  it('stores the user and returns to the requested route when me succeeds', async () => {
    await setup('/text-room/5');
    vi.useFakeTimers();
    create();

    expect(authApi.me).not.toHaveBeenCalled();
    await poll();

    expect(auth().user).toEqual(user);
    expect(auth().unreachable).toBe(false);
    expect(router.navigateByUrl).toHaveBeenCalledWith('/text-room/5', {
      replaceUrl: true,
    });
    expect(
      fixture?.nativeElement.querySelector('progress')?.hasAttribute('value'),
    ).toBe(false);
  });

  it('opens auth when the server rejects the session', async () => {
    await setup('/text-room/5', () =>
      throwError(() => new HttpErrorResponse({ status: 401 })),
    );
    store.dispatch(AuthActions.serverUnreachable());
    vi.useFakeTimers();
    create();

    expect(authApi.me).not.toHaveBeenCalled();
    await poll();

    expect(auth().user).toBeNull();
    expect(auth().unreachable).toBe(false);
    expect(router.navigate).toHaveBeenCalledWith(['/auth']);
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('stays on the screen and polls again while the server is unreachable', async () => {
    await setup('/text-room/5', () =>
      throwError(() => new HttpErrorResponse({ status: 0 })),
    );
    vi.useFakeTimers();
    create();

    expect(authApi.me).not.toHaveBeenCalled();
    await poll();
    expect(authApi.me).toHaveBeenCalledTimes(1);
    await poll();
    expect(authApi.me).toHaveBeenCalledTimes(2);
    expect(router.navigate).not.toHaveBeenCalled();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('falls back to direct chats for an external return url', async () => {
    await setup('https://evil.test');
    vi.useFakeTimers();
    create();
    await poll();

    expect(router.navigateByUrl).toHaveBeenCalledWith('/direct', {
      replaceUrl: true,
    });
  });

  it('leaves immediately when a session is already restored', async () => {
    await setup('/voice-room/3', () =>
      throwError(() => new HttpErrorResponse({ status: 0 })),
    );
    store.dispatch(AuthActions.initEnd({ user }));
    create();

    expect(authApi.me).not.toHaveBeenCalled();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/voice-room/3', {
      replaceUrl: true,
    });
  });
});

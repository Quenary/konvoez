import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  provideRouter,
  Router,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { selectAuth } from '@core/auth/auth.selectors';
import { authGuard } from './auth.guard';
import { firstValueFrom, Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IUserFull } from '@konvoez/shared';

describe('authGuard', () => {
  let store: MockStore;
  let router: Router;

  const executeGuard = (url = '/text-room/5') => {
    return TestBed.runInInjectionContext(() =>
      authGuard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot),
    ) as Observable<boolean | UrlTree>;
  };

  const mockUser: IUserFull = {
    id: 1,
    username: 'testuser',
    email: 'test@example.com',
    fullname: 'Test User',
    isOwner: false,
    roles: [],
    permissions: [],
    avatar: null,
    avatarUrl: null,
    createdAt: new Date(),
    updatedAt: null,
    twoFactorEnabled: false,
    emailVerified: true,
    pendingEmail: null,
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideMockStore({
          selectors: [
            {
              selector: selectAuth,
              value: { init: false, user: null, loading: false },
            },
          ],
        }),
      ],
    });

    store = TestBed.inject(MockStore);
    router = TestBed.inject(Router);
  });

  afterEach(() => {
    store.resetSelectors();
    TestBed.resetTestingModule();
  });

  it('should return true when user is authenticated and init is true', async () => {
    store.overrideSelector(selectAuth, {
      init: true,
      user: mockUser,
      loading: false,
      twoFactorPending: false,
      unreachable: false,
    });
    store.refreshState();

    const result = await firstValueFrom(executeGuard());
    expect(result).toBe(true);
  });

  it('should return UrlTree to /auth when user is not authenticated and init is true', async () => {
    store.overrideSelector(selectAuth, {
      init: true,
      user: null,
      loading: false,
      twoFactorPending: false,
      unreachable: false,
    });
    store.refreshState();

    const result = await firstValueFrom(executeGuard());
    expect(result).toEqual(router.createUrlTree(['/auth']));
  });

  it('should return UrlTree to /reconnecting when the server is unreachable', async () => {
    store.overrideSelector(selectAuth, {
      init: true,
      user: null,
      loading: false,
      twoFactorPending: false,
      unreachable: true,
    });
    store.refreshState();

    const result = await firstValueFrom(executeGuard('/text-room/5'));
    expect(result).toEqual(
      router.createUrlTree(['/reconnecting'], {
        queryParams: { returnUrl: '/text-room/5' },
      }),
    );
  });

  it('should wait until init is true before emitting', () => {
    let emitted = false;

    executeGuard().subscribe(() => {
      emitted = true;
    });

    expect(emitted).toBe(false);

    store.overrideSelector(selectAuth, {
      init: true,
      user: mockUser,
      loading: false,
      twoFactorPending: false,
      unreachable: false,
    });
    store.refreshState();

    expect(emitted).toBe(true);
  });
});

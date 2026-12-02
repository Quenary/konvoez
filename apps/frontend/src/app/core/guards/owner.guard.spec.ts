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
import { ownerGuard } from './owner.guard';
import { firstValueFrom, Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IUserFull } from '@konvoez/shared';

describe('ownerGuard', () => {
  let store: MockStore;
  let router: Router;

  const executeGuard = () => {
    return TestBed.runInInjectionContext(() =>
      ownerGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    ) as Observable<boolean | UrlTree>;
  };

  const createMockUser = (isOwner: boolean): IUserFull => ({
    id: 1,
    username: 'testuser',
    email: 'test@example.com',
    fullname: 'Test User',
    isOwner,
    roles: [],
    permissions: [],
    avatar: null,
    avatarUrl: null,
    createdAt: new Date(),
    updatedAt: null,
    twoFactorEnabled: false,
    emailVerified: true,
    pendingEmail: null,
  });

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

  it('should allow access when user is OWNER', async () => {
    store.overrideSelector(selectAuth, {
      init: true,
      user: createMockUser(true),
      loading: false,
      twoFactorPending: false,
      unreachable: false,
    });
    store.refreshState();

    const result = await firstValueFrom(executeGuard());
    expect(result).toBe(true);
  });

  it('should redirect to / when user is not OWNER', async () => {
    store.overrideSelector(selectAuth, {
      init: true,
      user: createMockUser(false),
      loading: false,
      twoFactorPending: false,
      unreachable: false,
    });
    store.refreshState();

    const result = await firstValueFrom(executeGuard());
    expect(result).toEqual(router.createUrlTree(['/']));
  });
});

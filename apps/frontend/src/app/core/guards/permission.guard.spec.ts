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
import { permissionGuard } from './permission.guard';
import { firstValueFrom, Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EPermission, IUserFull } from '@konvoez/shared';

describe('permissionGuard', () => {
  let store: MockStore;
  let router: Router;

  const executeGuard = (perm: EPermission) => {
    return TestBed.runInInjectionContext(() =>
      permissionGuard(perm)(
        {} as ActivatedRouteSnapshot,
        {} as RouterStateSnapshot,
      ),
    ) as Observable<boolean | UrlTree>;
  };

  const createMockUser = (overrides: Partial<IUserFull> = {}): IUserFull => ({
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
    ...overrides,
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

  it('should allow access when user has the required permission', async () => {
    store.overrideSelector(selectAuth, {
      init: true,
      user: createMockUser({ permissions: [EPermission.MANAGE_ROLES] }),
      loading: false,
      twoFactorPending: false,
      unreachable: false,
    });
    store.refreshState();

    const result = await firstValueFrom(executeGuard(EPermission.MANAGE_ROLES));
    expect(result).toBe(true);
  });

  it('should allow access when user is owner regardless of permissions array', async () => {
    store.overrideSelector(selectAuth, {
      init: true,
      user: createMockUser({ isOwner: true, permissions: [] }),
      loading: false,
      twoFactorPending: false,
      unreachable: false,
    });
    store.refreshState();

    const result = await firstValueFrom(executeGuard(EPermission.MANAGE_ROLES));
    expect(result).toBe(true);
  });

  it('should redirect to / when user lacks the required permission', async () => {
    store.overrideSelector(selectAuth, {
      init: true,
      user: createMockUser({ permissions: [EPermission.SEND_MESSAGES] }),
      loading: false,
      twoFactorPending: false,
      unreachable: false,
    });
    store.refreshState();

    const result = await firstValueFrom(executeGuard(EPermission.MANAGE_ROLES));
    expect(result).toEqual(router.createUrlTree(['/']));
  });
});

import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { selectAuth } from '@core/auth/auth.selectors';
import { first, map } from 'rxjs';

export const authGuard: CanActivateFn = (_route, state) => {
  const store = inject(Store);
  const router = inject(Router);
  return store.select(selectAuth).pipe(
    first((auth) => auth.init),
    map((auth) => {
      if (auth.user) {
        return true;
      }
      if (auth.unreachable) {
        return router.createUrlTree(['/reconnecting'], {
          queryParams: { returnUrl: state.url },
        });
      }
      return router.createUrlTree(['/auth']);
    }),
  );
};

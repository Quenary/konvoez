import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthApiService } from '@core/api/auth-api.service';
import { AuthActions } from '@core/auth/auth.actions';
import { isServerUnreachable } from '@core/auth/is-server-unreachable';
import { selectIsAuthorized } from '@core/auth/auth.selectors';
import { IUserFull } from '@konvoez/shared';
import { Store } from '@ngrx/store';
import { TranslatePipe } from '@ngx-translate/core';
import { TuiTitle } from '@taiga-ui/core';
import { TuiProgressBar } from '@taiga-ui/kit';
import { TuiCardLarge } from '@taiga-ui/layout';
import { catchError, filter, interval, map, of, switchMap, take } from 'rxjs';

export const RECONNECT_POLL_MS = 5_000;

const DEFAULT_RETURN_URL = '/direct';

type TReconnectResult =
  { kind: 'ready'; user: IUserFull } | { kind: 'wait' } | { kind: 'signedOut' };

@Component({
  selector: 'app-reconnecting',
  imports: [TranslatePipe, TuiCardLarge, TuiProgressBar, TuiTitle],
  templateUrl: './reconnecting.component.html',
  styleUrl: './reconnecting.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReconnectingComponent {
  private readonly authApiService = inject(AuthApiService);
  private readonly store = inject(Store);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    const returnUrl = this.safeReturnUrl(
      this.route.snapshot.queryParamMap.get('returnUrl'),
    );
    if (this.store.selectSignal(selectIsAuthorized)()) {
      void this.router.navigateByUrl(returnUrl, { replaceUrl: true });
      return;
    }

    interval(RECONNECT_POLL_MS)
      .pipe(
        switchMap(() =>
          this.authApiService.me().pipe(
            map((user): TReconnectResult => ({ kind: 'ready', user })),
            catchError((error: unknown) =>
              of<TReconnectResult>(
                isServerUnreachable(error)
                  ? { kind: 'wait' }
                  : { kind: 'signedOut' },
              ),
            ),
          ),
        ),
        filter(
          (result): result is Exclude<TReconnectResult, { kind: 'wait' }> =>
            result.kind !== 'wait',
        ),
        take(1),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => {
        if (result.kind === 'ready') {
          this.store.dispatch(AuthActions.initEnd({ user: result.user }));
          void this.router.navigateByUrl(returnUrl, { replaceUrl: true });
          return;
        }
        this.store.dispatch(AuthActions.initEnd({ user: null }));
        void this.router.navigate(['/auth']);
      });
  }

  private safeReturnUrl(value: string | null): string {
    if (value == null || !value.startsWith('/') || value.startsWith('//')) {
      return DEFAULT_RETURN_URL;
    }
    const path = value.split(/[?#]/, 1)[0];
    if (
      path === '/auth' ||
      path.startsWith('/auth/') ||
      path === '/reconnecting' ||
      path.startsWith('/reconnecting/')
    ) {
      return DEFAULT_RETURN_URL;
    }
    return value;
  }
}

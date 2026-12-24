import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  Injector,
  OnInit,
  signal,
} from '@angular/core';
import { CdkDrag, CdkDragDrop, CdkDropList } from '@angular/cdk/drag-drop';
import { WA_IS_TOUCH } from '@ng-web-apis/platform';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  NavigationEnd,
  Router,
  RouterOutlet,
} from '@angular/router';
import { filter } from 'rxjs/operators';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { PolymorpheusComponent } from '@taiga-ui/polymorpheus';
import {
  TuiButton,
  TuiDropdown,
  TuiHint,
  TuiIcon,
  TuiTitle,
} from '@taiga-ui/core';
import { TuiFade } from '@taiga-ui/kit';
import { TuiHeader } from '@taiga-ui/layout';
import { DirectChatsStore } from './direct-chats.store';
import { DirectChatItemComponent } from './direct-chat-item/direct-chat-item.component';
import { DirectChatContextMenuComponent } from './direct-chat-context-menu/direct-chat-context-menu.component';
import { createLongtapClickGuard } from '@shared/functions/longtap-click-guard.function';
import { UsersStore } from '@core/stores/users.store';
import { IUserSafe } from '@konvoez/shared';
import { TuiResponsiveDialogService } from '@taiga-ui/addon-mobile';
import { LayoutService } from '@core/services/layout.service';
import { RoutePageComponent } from '@shared/components/route-page/route-page.component';
import { icons } from '@constants';

@Component({
  selector: 'app-direct-chats',
  imports: [
    RouterOutlet,
    TranslatePipe,
    TuiButton,
    TuiFade,
    TuiIcon,
    TuiHeader,
    TuiTitle,
    TuiDropdown,
    CdkDrag,
    CdkDropList,
    DirectChatItemComponent,
    DirectChatContextMenuComponent,
    RoutePageComponent,
    TuiHint,
  ],
  templateUrl: './direct-chats.component.html',
  styleUrl: './direct-chats.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DirectChatsComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  private readonly tuiRespectiveDialogService = inject(
    TuiResponsiveDialogService,
  );
  private readonly translateService = inject(TranslateService);
  private readonly usersStore = inject(UsersStore);
  protected readonly directChatsStore = inject(DirectChatsStore);
  private readonly layoutService = inject(LayoutService);
  private readonly isTouch = inject(WA_IS_TOUCH);
  private readonly destroyRef = inject(DestroyRef);

  private readonly navigationEnd = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
    ),
  );

  protected readonly hasChildRoute = computed(() => {
    this.navigationEnd();
    return Boolean(this.activatedRoute.firstChild);
  });

  protected readonly icons = icons;
  protected readonly isNarrow = this.layoutService.isNarrow;
  private readonly longtapClickGuard = createLongtapClickGuard(() =>
    this.isTouch(),
  );
  protected readonly contextMenuUser = signal<IUserSafe | null>(null);
  private readonly pinnedDragActive = signal(false);
  // Match room lists: drag can start before Taiga longtap, which is ignored once a drag is active.
  protected readonly dragStartDelay = { touch: 300, mouse: 0 };

  protected readonly menuChatIds = computed(() => {
    const ids: Record<number, true> = {};
    for (const id of this.directChatsStore.pinnedUserIds()) {
      ids[id] = true;
    }
    for (const id of this.directChatsStore.persistedChatIds()) {
      ids[id] = true;
    }
    return ids;
  });

  protected readonly listReady = computed(() => {
    const loading = this.directChatsStore.loading();
    const pinnedLoaded = this.directChatsStore.pinnedLoaded();
    return !loading && pinnedLoaded;
  });

  protected readonly pinnedChats = computed(() => {
    const chats = this.chats();
    const byId = new Map<number, IUserSafe>(
      chats.map((chat) => [chat.id, chat]),
    );
    return this.directChatsStore
      .pinnedUserIds()
      .map((id) => byId.get(id))
      .filter((user): user is IUserSafe => user != null);
  });

  protected readonly regularChats = computed(() => {
    const pinnedSet = new Set(this.directChatsStore.pinnedUserIds());
    return this.chats().filter((chat) => !pinnedSet.has(chat.id));
  });

  // DirectChatsStore keeps the chat list snapshot from GET /chat/direct,
  // while EntitySyncService applies live USER_UPDATED socket events to UsersStore.
  // Overlaying UsersStore.entityMap() keeps usernames, fullnames and avatars in /direct reactive.
  protected readonly chats = computed(() => {
    const directChats = this.directChatsStore.entities();
    const usersById = this.usersStore.entityMap();
    return directChats.map((chat) => usersById[chat.id] ?? chat);
  });

  ngOnInit(): void {
    this.directChatsStore.loadDirectChats();
    this.directChatsStore.loadPinnedChats();
    this.usersStore.loadAll();
    this.destroyRef.onDestroy(() => {
      this.longtapClickGuard.destroy();
    });
  }

  protected async openNewChatDialog(): Promise<void> {
    const { DirectChatDialogComponent } =
      await import('./direct-chat-dialog/direct-chat-dialog.component');

    this.tuiRespectiveDialogService
      .open<IUserSafe | null>(
        new PolymorpheusComponent(DirectChatDialogComponent, this.injector),
        {
          closable: true,
          label: this.translateService.instant('DIRECT.NEW_CHAT'),
        },
      )
      .subscribe((user) => {
        if (!user) return;
        this.directChatsStore.addOrUpdateChat(user);
        this.router.navigate(['/direct', user.id]);
      });
  }

  protected openChat(user: IUserSafe): void {
    this.router.navigate(['/direct', user.id]);
  }

  protected onDirectChatLongtap(user: IUserSafe): void {
    if (this.pinnedDragActive() || !this.menuChatIds()[user.id]) {
      return;
    }
    this.contextMenuUser.set(user);
    this.longtapClickGuard.arm();
  }

  protected onPinnedDragStarted(): void {
    this.pinnedDragActive.set(true);
    this.contextMenuUser.set(null);
  }

  protected onPinnedDragEnded(): void {
    this.pinnedDragActive.set(false);
  }

  protected onDirectChatClick(user: IUserSafe): void {
    if (this.longtapClickGuard.consume()) {
      return;
    }
    this.openChat(user);
  }

  protected onPinnedDropped(event: CdkDragDrop<IUserSafe[]>): void {
    if (event.previousContainer !== event.container) return;
    if (event.previousIndex === event.currentIndex) return;
    const pinnedIds = [...this.directChatsStore.pinnedUserIds()];
    if (pinnedIds.length !== this.pinnedChats().length) {
      this.directChatsStore.loadPinnedChats();
      return;
    }
    const [moved] = pinnedIds.splice(event.previousIndex, 1);
    if (moved == null) return;
    pinnedIds.splice(event.currentIndex, 0, moved);
    this.directChatsStore.reorderPinnedChats(pinnedIds);
  }
}

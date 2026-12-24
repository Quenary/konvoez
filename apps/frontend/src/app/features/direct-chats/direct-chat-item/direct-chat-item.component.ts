import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { Store } from '@ngrx/store';
import { selectCurrentUser } from '@core/auth/auth.selectors';
import { TranslatePipe } from '@ngx-translate/core';
import { TuiIcon } from '@taiga-ui/core';
import {
  TuiAutoColorPipe,
  TuiAvatar,
  TuiBadgedContent,
  TuiBadgeNotification,
  TuiFade,
} from '@taiga-ui/kit';
import { UnreadCountsStore } from '@core/chat/unread-counts.store';
import { UnreadMarksStore } from '@core/chat/unread-marks.store';
import { UsersStore } from '@core/stores/users.store';
import { IUserSafe } from '@konvoez/shared';
import { ListItemComponent } from '@shared/components/list-item/list-item.component';
import { MessageDraftSlotComponent } from '@shared/components/message-draft-slot/message-draft-slot.component';
import { UserAvatarComponent } from '@shared/components/user-avatar/user-avatar.component';

import { icons } from '@constants';

@Component({
  selector: 'app-direct-chat-item',
  imports: [
    ListItemComponent,
    MessageDraftSlotComponent,
    TuiAvatar,
    TuiIcon,
    TranslatePipe,
    UserAvatarComponent,
    TuiAutoColorPipe,
    TuiBadgedContent,
    TuiBadgeNotification,
    TuiFade,
  ],
  templateUrl: './direct-chat-item.component.html',
  styleUrl: './direct-chat-item.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DirectChatItemComponent {
  private readonly ngrxStore = inject(Store);
  protected readonly unreadCountsStore = inject(UnreadCountsStore);
  protected readonly unreadMarksStore = inject(UnreadMarksStore);
  protected readonly usersStore = inject(UsersStore);

  protected readonly icons = icons;
  readonly user = input.required<IUserSafe>();
  readonly pinned = input(false);
  readonly selected = output<IUserSafe>();

  protected readonly isSelf = computed(() => {
    const current = this.currentUser();
    const user = this.user();
    return current?.id === user.id;
  });
  protected readonly unreadCount = computed(() => {
    const user = this.user();
    const isSelf = this.isSelf();
    const count = this.unreadCountsStore.directUnreadCount(user.id);
    if (isSelf) {
      return 0;
    }
    return count;
  });
  protected readonly showUnreadMark = computed(() => {
    const user = this.user();
    const count = this.unreadCount();
    const marked = this.unreadMarksStore.isDirectMarked(user.id);
    return marked && count === 0;
  });
  protected readonly isOnline = computed(() => {
    const isSelf = this.isSelf();
    const user = this.user();
    const onlineMap = this.usersStore.onlineMap();
    if (isSelf) {
      return false;
    }
    return Boolean(onlineMap[user.id]);
  });

  private readonly currentUser = this.ngrxStore.selectSignal(selectCurrentUser);
}

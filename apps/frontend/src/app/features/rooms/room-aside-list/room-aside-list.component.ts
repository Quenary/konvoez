import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslatePipe } from '@ngx-translate/core';
import {
  CdkDrag,
  CdkDragDrop,
  CdkDragHandle,
  CdkDropList,
  CdkDropListGroup,
} from '@angular/cdk/drag-drop';
import { TuiButton, TuiDropdown, TuiHint, TuiIcon } from '@taiga-ui/core';
import {
  TuiAutoColorPipe,
  TuiBadgedContent,
  TuiBadgeNotification,
  TuiFade,
} from '@taiga-ui/kit';
import { TuiNavigation } from '@taiga-ui/layout';
import { WA_IS_TOUCH } from '@ng-web-apis/platform';
import {
  EPermission,
  ERoomType,
  IUserSafe,
  TVoiceRoomPeerUser,
} from '@konvoez/shared';
import { selectCurrentUser } from '@core/auth/auth.selectors';
import { UnreadCountsStore } from '@core/chat/unread-counts.store';
import { UnreadMarksStore } from '@core/chat/unread-marks.store';
import { markedNavExtra } from '@core/chat/unread-nav-extra';
import { DirectCallService } from '@core/services/direct-call.service';
import { VoiceSessionService } from '@core/services/voice-session.service';
import { ErrorNotificationService } from '@core/services/error-notification.service';
import { UsersStore } from '@core/stores/users.store';
import { PulseIndicatorComponent } from '@shared/components/pulse-indicator/pulse-indicator.component';
import { RoomAvatarComponent } from '@shared/components/room-avatar/room-avatar.component';
import { UserAvatarComponent } from '@shared/components/user-avatar/user-avatar.component';
import { UserContextMenuComponent } from '@shared/components/user-context-menu/user-context-menu.component';
import { createLongtapClickGuard } from '@shared/functions/longtap-click-guard.function';
import { UserDialogService } from '@shared/user-dialog/user-dialog.service';
import { MessageDraftSlotComponent } from '@shared/components/message-draft-slot/message-draft-slot.component';
import { icons } from '@constants';
import { RoomContextMenuComponent } from '../room-context-menu/room-context-menu.component';
import { RoomManageService } from '../room-manage.service';
import { RoomPeerComponent } from '../room-peer/room-peer.component';
import { IVoiceRoomRow, RoomViewService } from '../room-view.service';

export interface IRoomPeerWithCanMove extends TVoiceRoomPeerUser {
  canMove: boolean;
}

export interface IRoomWithPeers extends IVoiceRoomRow {
  peers: IRoomPeerWithCanMove[];
}

@Component({
  selector: 'app-room-aside-list',
  host: {
    '[class.collapsed]': 'collapsed()',
  },
  imports: [
    NgTemplateOutlet,
    RouterLink,
    RouterLinkActive,
    TranslatePipe,
    CdkDrag,
    CdkDragHandle,
    CdkDropList,
    CdkDropListGroup,
    TuiAutoColorPipe,
    TuiBadgedContent,
    TuiBadgeNotification,
    TuiButton,
    TuiFade,
    TuiHint,
    TuiIcon,
    TuiNavigation,
    TuiDropdown,
    PulseIndicatorComponent,
    RoomAvatarComponent,
    UserAvatarComponent,
    RoomPeerComponent,
    RoomContextMenuComponent,
    UserContextMenuComponent,
    MessageDraftSlotComponent,
  ],
  providers: [RoomViewService],
  templateUrl: './room-aside-list.component.html',
  styleUrl: './room-aside-list.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RoomAsideListComponent {
  protected readonly roomView = inject(RoomViewService);
  protected readonly unreadCountsStore = inject(UnreadCountsStore);
  protected readonly unreadMarksStore = inject(UnreadMarksStore);
  private readonly usersStore = inject(UsersStore);
  private readonly directCallService = inject(DirectCallService);
  private readonly router = inject(Router);
  private readonly roomManageService = inject(RoomManageService);
  private readonly store = inject(Store);
  private readonly voiceSessionService = inject(VoiceSessionService);
  private readonly userDialogService = inject(UserDialogService);
  private readonly errorNotificationService = inject(ErrorNotificationService);
  private readonly isTouch = inject(WA_IS_TOUCH);
  private readonly destroyRef = inject(DestroyRef);

  public readonly collapsed = input.required<boolean>();

  protected readonly icons = icons;
  protected readonly ERoomType = ERoomType;
  protected readonly dragStartDelay = { touch: 300, mouse: 0 };
  protected readonly selectedPeerForMenu = signal<{
    peer: IRoomPeerWithCanMove;
    roomId: number;
  } | null>(null);
  protected readonly dropTargetRoomId = signal<number | null>(null);

  protected readonly directNavTotal = computed(() => {
    return (
      this.unreadCountsStore.directTotal() +
      markedNavExtra(
        this.unreadMarksStore.markedDirectIds(),
        this.unreadCountsStore.direct(),
      )
    );
  });

  protected readonly hangingCallPeer = computed(() => {
    const userId = this.directCallService.hangingCallUserId();
    const users = this.usersStore.entityMap();
    const interlocutor = this.directCallService.interlocutor();
    if (userId === null) {
      return null;
    }
    return users[userId] ?? (interlocutor?.id === userId ? interlocutor : null);
  });

  protected readonly canMoveMembers = computed<boolean>(() => {
    const user = this.currentUser();
    return Boolean(
      user?.isOwner || user?.permissions?.includes(EPermission.MOVE_MEMBERS),
    );
  });

  protected readonly voiceRooms = computed<IRoomWithPeers[]>(() => {
    const rooms = this.roomView.voiceRows();
    const currentUser = this.currentUser();
    const canMove = this.canMoveMembers();
    const isActorOwner = Boolean(currentUser?.isOwner);
    return rooms.map((room) => ({
      ...room,
      peers: room.peers.map((peer) => ({
        ...peer,
        canMove: canMove && (!peer.isOwner || isActorOwner),
      })),
    }));
  });

  protected readonly isChatRoomDrag = (drag: CdkDrag): boolean => {
    const data = drag.data as { type?: ERoomType; canMove?: boolean } | null;
    return Boolean(
      data && data.type === ERoomType.TEXT && !('canMove' in data),
    );
  };

  protected readonly isRoomDrag = (drag: CdkDrag): boolean => {
    const data = drag.data as { type?: ERoomType; canMove?: boolean } | null;
    return Boolean(
      data && data.type === ERoomType.VOICE && !('canMove' in data),
    );
  };

  protected readonly isPeerDrag = (drag: CdkDrag): boolean => {
    const data = drag.data as { canMove?: boolean } | null;
    return Boolean(data && 'canMove' in data);
  };

  private readonly currentUser = this.store.selectSignal(selectCurrentUser);
  private readonly peerClickGuard = createLongtapClickGuard(() =>
    this.isTouch(),
  );

  constructor() {
    this.usersStore.loadAll();
    this.destroyRef.onDestroy(() => {
      this.peerClickGuard.destroy();
    });
  }

  protected addRoom(type: ERoomType): Promise<void> {
    return this.roomManageService.createRoom(type);
  }

  protected openHangingCall(peer: IUserSafe): void {
    void this.router.navigate(['/direct', peer.id]);
  }

  protected onPeerLongtap(
    peer: IRoomPeerWithCanMove,
    room: IRoomWithPeers,
  ): void {
    this.selectedPeerForMenu.set({ peer, roomId: room.id });
    this.peerClickGuard.arm();
  }

  protected onPeerClick(peer: TVoiceRoomPeerUser): void {
    if (this.peerClickGuard.consume()) {
      return;
    }
    this.openPeerDialog(peer);
  }

  protected onChatRoomDropped(event: CdkDragDrop<unknown>): void {
    if (event.previousContainer !== event.container) return;
    if (event.previousIndex === event.currentIndex) return;
    this.roomManageService.reorderRooms(
      ERoomType.TEXT,
      event.previousIndex,
      event.currentIndex,
    );
  }

  protected onVoiceRoomDropped(event: CdkDragDrop<unknown>): void {
    if (event.previousContainer !== event.container) return;
    if (event.previousIndex === event.currentIndex) return;
    this.roomManageService.reorderRooms(
      ERoomType.VOICE,
      event.previousIndex,
      event.currentIndex,
    );
  }

  protected openPeerDialog(peer: TVoiceRoomPeerUser): void {
    void this.userDialogService.open(peer, {
      withFiles: false,
      withInput: true,
    });
  }

  protected onMemberDragEntered(room: IRoomWithPeers): void {
    this.dropTargetRoomId.set(room.id);
  }

  protected onMemberDragExited(room: IRoomWithPeers): void {
    if (this.dropTargetRoomId() === room.id) {
      this.dropTargetRoomId.set(null);
    }
  }

  protected onMemberDragEnded(): void {
    this.dropTargetRoomId.set(null);
  }

  protected onMemberDropped(
    event: CdkDragDrop<IRoomWithPeers, IRoomWithPeers, IRoomPeerWithCanMove>,
    targetRoom: IRoomWithPeers,
  ): void {
    const peer = event.item.data;
    const sourceRoom = event.previousContainer.data;
    if (!peer || !targetRoom || !sourceRoom) {
      return;
    }
    if (sourceRoom.id === targetRoom.id) {
      return;
    }
    if (!peer.canMove) {
      return;
    }
    void this.moveMember(peer, targetRoom);
  }

  protected async moveMember(
    peer: TVoiceRoomPeerUser,
    targetRoom: { id: number },
  ): Promise<void> {
    try {
      await this.voiceSessionService.moveMember(peer.id, targetRoom.id);
    } catch (error: unknown) {
      this.errorNotificationService.show('GENERAL.UNKNOWN_ERROR', error);
    }
  }
}

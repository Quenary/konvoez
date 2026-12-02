import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { TuiButton, TuiHint } from '@taiga-ui/core';
import { TuiAutoColorPipe, TuiFade } from '@taiga-ui/kit';
import { EAttachmentKind } from '@konvoez/shared';
import { RolesStore } from '@core/stores/roles.store';
import { UsersStore } from '@core/stores/users.store';
import { TextContentPipe } from '@shared/pipes/text-content.pipe';
import { icons } from '@constants';
import { IMessageEntity } from '../chat.store';

interface IPinnedSegment {
  readonly index: number;
  readonly active: boolean;
}

const MAX_VISIBLE_SEGMENTS = 4;

@Component({
  selector: 'app-chat-pinned-banner',
  imports: [
    TranslatePipe,
    TextContentPipe,
    TuiAutoColorPipe,
    TuiButton,
    TuiFade,
    TuiHint,
  ],
  templateUrl: './chat-pinned-banner.component.html',
  styleUrl: './chat-pinned-banner.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChatPinnedBannerComponent {
  protected readonly rolesStore = inject(RolesStore);
  private readonly usersStore = inject(UsersStore);

  public readonly total = input.required<number>();
  public readonly activeIndex = input.required<number>();
  public readonly activeMessage = input.required<IMessageEntity | null>();
  public readonly isRoom = input<boolean>(false);

  public readonly jumpClick = output<void>();
  public readonly expandClick = output<void>();

  protected readonly icons = icons;
  protected readonly usersById = computed(() => this.usersStore.entityMap());

  protected readonly authorName = computed(() => {
    const msg = this.activeMessage();
    const users = this.usersStore.entityMap();
    if (!msg) {
      return null;
    }
    return users[msg.senderId]?.username ?? msg.senderUsername;
  });

  protected readonly thumbnailUrl = computed(() => {
    const msg = this.activeMessage();
    if (!msg) {
      return null;
    }
    const media = msg.attachments.find(
      (att) =>
        att.kind === EAttachmentKind.IMAGE ||
        att.kind === EAttachmentKind.VIDEO,
    );
    if (!media) {
      return null;
    }
    return (
      media.thumbnailUrl ??
      (media.kind === EAttachmentKind.IMAGE ? media.url : null)
    );
  });

  protected readonly attachmentLabel = computed(() => {
    const msg = this.activeMessage();
    if (!msg || msg.attachments.length === 0) {
      return null;
    }
    return msg.attachments.map((att) => att.name).join(', ');
  });

  protected readonly segments = computed<readonly IPinnedSegment[]>(() => {
    const total = this.total();
    const active = this.activeIndex();
    if (total <= 1) {
      return [{ index: 0, active: true }];
    }
    if (total <= MAX_VISIBLE_SEGMENTS) {
      return Array.from({ length: total }, (_, index) => ({
        index,
        active: index === active,
      }));
    }
    const half = Math.floor(MAX_VISIBLE_SEGMENTS / 2);
    const start = Math.max(
      0,
      Math.min(active - half, total - MAX_VISIBLE_SEGMENTS),
    );
    return Array.from({ length: MAX_VISIBLE_SEGMENTS }, (_, offset) => {
      const index = start + offset;
      return { index, active: index === active };
    });
  });
}

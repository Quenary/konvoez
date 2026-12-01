import { Injectable, OnDestroy } from '@angular/core';
import {
  ILocalFile,
  revokeLocalFiles,
} from '@core/chat/outgoing/outgoing.types';

/**
 * Keeps the composer and the list scroll position while the main chat is
 * unmounted for the pinned view. Destroying the chat revokes parked files.
 */
@Injectable()
export class ChatSuspendState implements OnDestroy {
  private text: string | null = null;
  private files: readonly ILocalFile[] | null = null;
  private scrollOffset: number | null = null;

  parkComposer(text: string, files: readonly ILocalFile[]): void {
    this.text = text;
    this.files = files;
  }

  takeComposer(): { text: string; files: readonly ILocalFile[] } | null {
    if (this.text === null || this.files === null) {
      return null;
    }
    const snapshot = { text: this.text, files: this.files };
    this.text = null;
    this.files = null;
    return snapshot;
  }

  parkScroll(offset: number): void {
    this.scrollOffset = offset;
  }

  takeScroll(): number | null {
    const offset = this.scrollOffset;
    this.scrollOffset = null;
    return offset;
  }

  ngOnDestroy(): void {
    if (this.files) {
      revokeLocalFiles(this.files);
      this.files = null;
    }
  }
}

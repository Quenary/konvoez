import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EAttachmentKind } from '@konvoez/shared';
import { ILocalFile } from '@core/chat/outgoing/outgoing.types';
import { ChatSuspendState } from './chat-suspend-state';

function localFile(previewUrl: string): ILocalFile {
  return {
    localId: previewUrl,
    file: new File(['a'], 'a.png', { type: 'image/png' }),
    kind: EAttachmentKind.IMAGE,
    previewUrl,
    posterStatus: 'ready',
    posterFile: null,
    posterUrl: null,
    videoWidth: null,
    videoHeight: null,
    videoDuration: null,
  };
}

describe('ChatSuspendState', () => {
  beforeEach(() => {
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    TestBed.configureTestingModule({ providers: [ChatSuspendState] });
  });

  it('returns a parked composer without revoking its files', () => {
    const state = TestBed.inject(ChatSuspendState);
    const files = [localFile('blob:a')];

    state.parkComposer('hello', files);

    expect(state.takeComposer()).toEqual({ text: 'hello', files });
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    expect(state.takeComposer()).toBeNull();
  });

  it('returns a parked scroll offset once', () => {
    const state = TestBed.inject(ChatSuspendState);

    state.parkScroll(240);

    expect(state.takeScroll()).toBe(240);
    expect(state.takeScroll()).toBeNull();
  });

  it('revokes parked files when the chat is destroyed', () => {
    const state = TestBed.inject(ChatSuspendState);
    state.parkComposer('hello', [localFile('blob:a')]);

    state.ngOnDestroy();

    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:a');
    expect(state.takeComposer()).toBeNull();
  });
});

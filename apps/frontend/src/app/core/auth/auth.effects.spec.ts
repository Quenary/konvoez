import { HttpErrorResponse } from '@angular/common/http';
import { signal, type Signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, UrlTree } from '@angular/router';
import { provideEffects } from '@ngrx/effects';
import { provideStore, Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { TuiNotificationService } from '@taiga-ui/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filter, firstValueFrom, of, throwError } from 'rxjs';
import {
  EVoiceSessionType,
  type IUserFull,
  type TLanguage,
} from '@konvoez/shared';
import { AudioService } from '@core/services/audio.service';
import { DirectCallService } from '@core/services/direct-call.service';
import { MediasoupSessionService } from '@core/services/mediasoup-session.service';
import { MicrophoneService } from '@core/services/microphone.service';
import { PeerPlaybackService } from '@core/services/peer-playback.service';
import { PushNotificationService } from '@core/services/push-notification.service';
import { ScreenWakeLockService } from '@core/services/screen-wake-lock.service';
import { SpeakerService } from '@core/services/speaker.service';
import { VoiceLeaveService } from '@core/services/voice-leave.service';
import { VoiceSessionService } from '@core/services/voice-session.service';
import { VoiceRoomSocketToken } from '@core/tokens/voice-room-socket.token';
import { VoiceAudioPreferencesStore } from '@core/voice/voice-audio-preferences.store';
import { VoiceSessionStore } from '@core/voice/voice-session.store';
import { OutgoingMessagesStore } from '@core/chat/outgoing/outgoing-messages.store';
import { UsersStore } from '@core/stores/users.store';
import { RoomsStore } from '@core/stores/rooms.store';
import { SettingsStore } from '@core/stores/settings.store';
import { DirectChatsStore } from '../../features/direct-chats/direct-chats.store';
import { AuthApiService } from '@core/api/auth-api.service';
import { IAppState } from '../../app.state';
import { AuthEffects } from './auth.effects';
import { authReducer } from './auth.reducer';
import { AuthActions } from './auth.actions';
import { selectAuth } from './auth.selectors';
import { ProfileApiService } from '@core/api/profile-api.service';

describe('AuthEffects logout', () => {
  let store: Store<IAppState>;
  let router: {
    navigate: ReturnType<typeof vi.fn>;
    parseUrl: ReturnType<typeof vi.fn>;
  };
  let microphoneService: {
    release: ReturnType<typeof vi.fn>;
    processedStream: ReturnType<typeof signal<MediaStream | null>>;
    analyserNode: Signal<AnalyserNode | null>;
  };
  let socket: {
    on: ReturnType<typeof vi.fn>;
    off: ReturnType<typeof vi.fn>;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    emitWithAck: ReturnType<typeof vi.fn>;
    timeout: ReturnType<typeof vi.fn>;
    connected: boolean;
  };
  let setActiveSession: (session: unknown) => void;
  let roomsStore: { clear: ReturnType<typeof vi.fn> };
  let directChatsStore: { clear: ReturnType<typeof vi.fn> };
  let settingsStore: {
    language: ReturnType<typeof signal<TLanguage | null>>;
    setLanguage: ReturnType<typeof vi.fn>;
  };
  let authApi: {
    logout: ReturnType<typeof vi.fn>;
    me: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    roomsStore = { clear: vi.fn() };
    directChatsStore = { clear: vi.fn() };
    settingsStore = {
      language: signal<TLanguage | null>(null),
      setLanguage: vi.fn(),
    };
    const hanging = () => new Promise(() => undefined);
    socket = {
      on: vi.fn(),
      off: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
      emitWithAck: vi.fn(hanging),
      timeout: vi.fn(),
      connected: false,
    };
    socket.timeout.mockReturnValue({
      emitWithAck: vi.fn(hanging),
    });

    const activeSession = signal<unknown>(null);
    setActiveSession = (session: unknown) => {
      activeSession.set(session);
    };

    router = {
      navigate: vi.fn().mockResolvedValue(true),
      parseUrl: vi.fn(() => new UrlTree()),
    };
    microphoneService = {
      release: vi.fn().mockResolvedValue(undefined),
      processedStream: signal<MediaStream | null>(null),
      analyserNode: signal<AnalyserNode | null>(null).asReadonly(),
    };
    authApi = {
      logout: vi.fn(() => of(undefined)),
      me: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        provideStore({ auth: authReducer }),
        provideEffects(AuthEffects),
        VoiceLeaveService,
        VoiceSessionService,
        { provide: VoiceRoomSocketToken, useValue: socket },
        { provide: Router, useValue: router },
        { provide: AuthApiService, useValue: authApi },
        { provide: ProfileApiService, useValue: {} },
        { provide: UsersStore, useValue: { clear: vi.fn() } },
        { provide: SettingsStore, useValue: settingsStore },
        {
          provide: OutgoingMessagesStore,
          useValue: { cancelAll: vi.fn() },
        },
        { provide: RoomsStore, useValue: roomsStore },
        { provide: DirectChatsStore, useValue: directChatsStore },
        {
          provide: TranslateService,
          useValue: { instant: (key: string) => key },
        },
        {
          provide: TuiNotificationService,
          useValue: { open: vi.fn().mockReturnValue(of(null)) },
        },
        {
          provide: PushNotificationService,
          useValue: { syncExistingSubscription: () => of(undefined) },
        },
        {
          provide: DirectCallService,
          useValue: {
            isCallActive: () => false,
            leaveCall: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: VoiceSessionStore,
          useValue: {
            activeSession,
            setActiveSession,
            clearSessionPeers: vi.fn(),
            peersDict: signal({}),
          },
        },
        {
          provide: VoiceAudioPreferencesStore,
          useValue: {
            microphoneMuted: signal(false),
            speakerMuted: signal(false),
            peerGainLevels: signal({}),
            peerScreenGainLevels: signal({}),
          },
        },
        { provide: MicrophoneService, useValue: microphoneService },
        { provide: SpeakerService, useValue: {} },
        {
          provide: AudioService,
          useValue: {
            playPeerJoinAudio: vi.fn(),
            playPeerLeaveAudio: vi.fn(),
          },
        },
        {
          provide: MediasoupSessionService,
          useValue: {
            cleanup: vi.fn(),
            clearPendingConsumes: vi.fn(),
            replaceMicrophoneTrack: vi.fn(),
          },
        },
        {
          provide: PeerPlaybackService,
          useValue: {
            detach: vi.fn(),
            detachAll: vi.fn(),
            removeConsumer: vi.fn(),
          },
        },
        {
          provide: ScreenWakeLockService,
          useValue: { acquire: vi.fn(), release: vi.fn() },
        },
      ],
    });

    store = TestBed.inject(Store) as unknown as Store<IAppState>;
  });

  it('navigates to /auth and releases the mic when logout leaves a disconnected session', async () => {
    setActiveSession({
      type: EVoiceSessionType.GROUP_ROOM,
      roomId: 1,
    });

    store.dispatch(AuthActions.requestLogout());

    await vi.waitFor(() => {
      expect(router.navigate).toHaveBeenCalledWith(['/auth']);
    });
    expect(microphoneService.release).toHaveBeenCalled();
    expect(roomsStore.clear).toHaveBeenCalled();
    expect(directChatsStore.clear).toHaveBeenCalled();
  });

  it('clears roomsStore and directChatsStore on logout success', async () => {
    store.dispatch(AuthActions.requestLogoutSuccess());

    await vi.waitFor(() => {
      expect(roomsStore.clear).toHaveBeenCalled();
      expect(directChatsStore.clear).toHaveBeenCalled();
    });
  });

  it('clears stores and navigates to /auth on sessionExpired', async () => {
    store.dispatch(AuthActions.sessionExpired());

    await vi.waitFor(() => {
      expect(router.navigate).toHaveBeenCalledWith(['/auth']);
      expect(roomsStore.clear).toHaveBeenCalled();
      expect(directChatsStore.clear).toHaveBeenCalled();
    });
  });

  it('syncs user language to SettingsStore on initEnd when different', async () => {
    const mockUser = {
      id: 1,
      email: 'test@example.com',
      username: 'test',
      language: 'ru',
      lastDetectedLocale: 'en',
    } as IUserFull;

    store.dispatch(AuthActions.initEnd({ user: mockUser }));

    await vi.waitFor(() => {
      expect(settingsStore.setLanguage).toHaveBeenCalledWith('ru');
    });
  });

  it('does not call setLanguage when user language matches settingsStore', async () => {
    settingsStore.language.set('ru');
    const mockUser = {
      id: 1,
      email: 'test@example.com',
      username: 'test',
      language: 'ru',
      lastDetectedLocale: 'en',
    } as IUserFull;

    store.dispatch(AuthActions.initEnd({ user: mockUser }));

    await vi.waitFor(() => {
      expect(settingsStore.setLanguage).not.toHaveBeenCalled();
    });
  });

  it('syncs user language to SettingsStore on requestPatchUserSuccess when different', async () => {
    const mockUser = {
      id: 1,
      email: 'test@example.com',
      username: 'test',
      language: 'en',
      lastDetectedLocale: 'en',
    } as IUserFull;

    store.dispatch(AuthActions.requestPatchUserSuccess({ user: mockUser }));

    await vi.waitFor(() => {
      expect(settingsStore.setLanguage).toHaveBeenCalledWith('en');
    });
  });

  it.each([0, 503])(
    'marks the server unreachable when me fails with status %s',
    async (status) => {
      authApi.me.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status })),
      );

      store.dispatch(AuthActions.initStart());

      const auth = await firstValueFrom(
        store.select(selectAuth).pipe(filter((state) => state.init)),
      );
      expect(auth.user).toBeNull();
      expect(auth.unreachable).toBe(true);
    },
  );

  it('clears the session when me rejects the user', async () => {
    authApi.me.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 401 })),
    );

    store.dispatch(AuthActions.initStart());

    const auth = await firstValueFrom(
      store.select(selectAuth).pipe(filter((state) => state.init)),
    );
    expect(auth.user).toBeNull();
    expect(auth.unreachable).toBe(false);
  });

  it('stores the user when me succeeds', async () => {
    const user = {
      id: 1,
      username: 'test',
      language: 'en',
    } as IUserFull;
    authApi.me.mockReturnValue(of(user));

    store.dispatch(AuthActions.initStart());

    const auth = await firstValueFrom(
      store.select(selectAuth).pipe(filter((state) => state.user != null)),
    );
    expect(auth.user).toEqual(user);
    expect(auth.unreachable).toBe(false);
  });
});

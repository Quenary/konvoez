## 2.4.0 (2026-12-26)

### Features

- **server:** mark chats as unread ([#92](https://github.com/Quenary/konvoez/issues/92))
- **server:** pin direct chats ([4f516a4f](https://github.com/Quenary/konvoez/commit/4f516a4f))

## 2.3.0 (2026-12-10)

### Features

- **frontend:** message draft indication in lists ([0a93db48](https://github.com/Quenary/konvoez/commit/0a93db48))
- **server:** add message drafts ([#102](https://github.com/Quenary/konvoez/issues/102))

### Code Refactoring

- **backend:** module boundaries ([5210a820](https://github.com/Quenary/konvoez/commit/5210a820))
- **backend:** rm unused module exports ([b816d631](https://github.com/Quenary/konvoez/commit/b816d631))
- rename text-rooms to chat ([24fa6622](https://github.com/Quenary/konvoez/commit/24fa6622))
- **backend:** split TextRoomService into chat services ([a4a89170](https://github.com/Quenary/konvoez/commit/a4a89170))

## 2.2.0 (2026-12-02)

### Features

- **server:** pinned messages ([#93](https://github.com/Quenary/konvoez/issues/93))

### Bug Fixes

- **frontend:** pause chat history paging after a failed page ([7193913a](https://github.com/Quenary/konvoez/commit/7193913a))
- **frontend:** show one error toast while the same failure is already visible ([1a2629ff](https://github.com/Quenary/konvoez/commit/1a2629ff))
- **frontend:** keep the chat mounted under the pinned view ([bc284c26](https://github.com/Quenary/konvoez/commit/bc284c26))
- **frontend:** show a reconnecting screen when startup cannot reach the server ([b97874af](https://github.com/Quenary/konvoez/commit/b97874af))

### Styles

- **frontend:** system messages and pinned banner text overflow with tuiFade ([b46644b1](https://github.com/Quenary/konvoez/commit/b46644b1))

## 2.1.0 (2026-11-26)

### Features

- **server:** last seen and last login ([881205a9](https://github.com/Quenary/konvoez/commit/881205a9))

### Bug Fixes

- **server:** pin production image dependencies to the build lockfile ([16c89601](https://github.com/Quenary/konvoez/commit/16c89601))
- **server:** sync notifications with message state ([8e156488](https://github.com/Quenary/konvoez/commit/8e156488))

### Performance Improvements

- **server:** optimize avatar caching and loading ([d0017996](https://github.com/Quenary/konvoez/commit/d0017996))

# 2.0.0 (2026-11-17)

### Features

- ⚠️ **backend:** cross-dbm declarative migrations, squash migrations into the v2 baseline, my/pg support ([4c628339](https://github.com/Quenary/konvoez/commit/4c628339))

### ⚠️ Breaking Changes

- **backend:** cross-dbm declarative migrations, squash migrations into the v2 baseline, my/pg support ([4c628339](https://github.com/Quenary/konvoez/commit/4c628339))
  Instances older than v1.33 must upgrade to the latest v1 release before v2. Startup stamps that schema as the new baseline and does not replay the removed migrations. Fresh installs use declarative migrations on SQLite, PostgreSQL, and MySQL.

## 1.33.0 (2026-11-16)

### Features

- **server:** rooms re-ordering ([#91](https://github.com/Quenary/konvoez/issues/91))
- **server:** avatar removal (user,room) ([3ac0a36a](https://github.com/Quenary/konvoez/commit/3ac0a36a))
- **frontend:** appearance in initial setup, compact notification and devices initial setup ([532c5896](https://github.com/Quenary/konvoez/commit/532c5896))
- **server:** language selection ([#94](https://github.com/Quenary/konvoez/issues/94))
- **frontend:** theme selection ([#95](https://github.com/Quenary/konvoez/issues/95))

## 1.32.1 (2026-11-12)

### Bug Fixes

- **frontend:** consistant user/room avatar initials and title coloring ([d810ad1d](https://github.com/Quenary/konvoez/commit/d810ad1d))
- **security:** prevent absolute path traversal and verify recovery migration ([bc58ae50](https://github.com/Quenary/konvoez/commit/bc58ae50))
- **security:** prevent toctou race condition in single-use invite consumption ([860b0c30](https://github.com/Quenary/konvoez/commit/860b0c30))
- **security:** add attempt tracking and lockout for password recovery ([1594926e](https://github.com/Quenary/konvoez/commit/1594926e))
- **security:** enforce room access check on message readers and reactions ([db1212e3](https://github.com/Quenary/konvoez/commit/db1212e3))
- **security:** prevent path traversal and bucket isolation bypass in avatar storage ([840e9942](https://github.com/Quenary/konvoez/commit/840e9942))

### Code Refactoring

- **frontend:** mv shared room/user context menus logic to components insel ([3591be1a](https://github.com/Quenary/konvoez/commit/3591be1a))
- **frontend:** user context menu nested dropdowns for volume and move ([155d0a9d](https://github.com/Quenary/konvoez/commit/155d0a9d))

## 1.32.0 (2026-11-12)

### Features

- **server:** attachment retention policy with configurable keep days ([3bee348b](https://github.com/Quenary/konvoez/commit/3bee348b))
- **frontend:** open the member menu from voice tiles ([aec1c2b6](https://github.com/Quenary/konvoez/commit/aec1c2b6))
- **frontend:** mobile ui ([#86](https://github.com/Quenary/konvoez/issues/86))

### Bug Fixes

- **frontend:** voice room peer context menu size on edge ([bc0ddd03](https://github.com/Quenary/konvoez/commit/bc0ddd03))
- **frontend:** keep voice tile actions clear of the name on short tiles ([6c860d2b](https://github.com/Quenary/konvoez/commit/6c860d2b))
- **invites:** return the sign-up link only while the invite is active ([99726c23](https://github.com/Quenary/konvoez/commit/99726c23))

### Code Refactoring

- **frontend:** voice room tile with open user dialog button ([53e5cc92](https://github.com/Quenary/konvoez/commit/53e5cc92))

### Styles

- **frontend:** call controls state icon for dead state ([25d448be](https://github.com/Quenary/konvoez/commit/25d448be))
- **frontend:** change direct chats icon ([7348e4c9](https://github.com/Quenary/konvoez/commit/7348e4c9))

## 1.31.0 (2026-11-09)

### Features

- media gallery for rooms and direct chats ([#67](https://github.com/Quenary/konvoez/issues/67))
- disconnect members from voice rooms ([#81](https://github.com/Quenary/konvoez/issues/81))
- move members between voice rooms ([#80](https://github.com/Quenary/konvoez/issues/80))

## 1.30.0 (2026-11-08)

### Features

- **server:** send invites by email ([#57](https://github.com/Quenary/konvoez/issues/57))
- **frontend:** pull to refresh (mobile) ([4fa8d97](https://github.com/Quenary/konvoez/commit/4fa8d97))
- **frontend:** camera selection with preview ([#79](https://github.com/Quenary/konvoez/issues/79))

### Code Refactoring

- **frontend:** stream start dialog layout and mark default options ([35e7577](https://github.com/Quenary/konvoez/commit/35e7577))

## 1.29.0 (2026-11-06)

### Features

- hardware-aware stream codecs ([2cfa29a](https://github.com/Quenary/konvoez/commit/2cfa29a))
- implement scalable video coding (SVC) support for video streams ([bf4b500](https://github.com/Quenary/konvoez/commit/bf4b500))
- update video codec parameters and bitrate settings ([6eccce7](https://github.com/Quenary/konvoez/commit/6eccce7))
- stream codec selection, av1 and h264 support ([#78](https://github.com/Quenary/konvoez/issues/78))
- native per-app audio capture and non-blocking hotkeys ([#65](https://github.com/Quenary/konvoez/issues/65), [#66](https://github.com/Quenary/konvoez/issues/66))

### Bug Fixes

- **frontend:** place the theatre strip from the real video frame size ([72ee5ff](https://github.com/Quenary/konvoez/commit/72ee5ff))

## 1.28.0 (2026-11-02)

### Features

- **backend:** file secrets support ([89a7d73](https://github.com/Quenary/konvoez/commit/89a7d73))
- **backend:** rotate MASTER_KEY without invalidating stored data ([#60](https://github.com/Quenary/konvoez/issues/60))
- **server:** email verification, email security events ([#61](https://github.com/Quenary/konvoez/issues/61), [#62](https://github.com/Quenary/konvoez/issues/62))

### Bug Fixes

- **backend:** avoid a join per trigram in message search ([3e77508](https://github.com/Quenary/konvoez/commit/3e77508))

### Code Refactoring

- **backend:** replace PasswordService with HashService, add tests for HashService and EncryptionService ([056860e](https://github.com/Quenary/konvoez/commit/056860e))
- **server:** lock env settings in the admin UI ([7bdda1d](https://github.com/Quenary/konvoez/commit/7bdda1d))
- rm unused EUserRole ([25867ec](https://github.com/Quenary/konvoez/commit/25867ec))

## 1.27.0 (2026-10-30)

### Features

- **voice:** simulcast streams with viewer quality selection ([#52](https://github.com/Quenary/konvoez/issues/52), [#53](https://github.com/Quenary/konvoez/issues/53), [#54](https://github.com/Quenary/konvoez/issues/54))

### Bug Fixes

- **frontend:** improve disposal handling in DeepFilterNet worklet ([603419d](https://github.com/Quenary/konvoez/commit/603419d))
- **frontend:** voice leave handling from side panel ([5fa67db](https://github.com/Quenary/konvoez/commit/5fa67db))

### Code Refactoring

- **frontend:** chat appearance ([1644bb1](https://github.com/Quenary/konvoez/commit/1644bb1))
- **frontend:** chat message menu as dialog on narrow screens ([1d121a7](https://github.com/Quenary/konvoez/commit/1d121a7))

## 1.26.0 (2026-10-28)

### Features

- **frontend:** auto focus on reply/edit ([219e8fc](https://github.com/Quenary/konvoez/commit/219e8fc))
- **frontend:** swipe/dblclick to reply ([645aa75](https://github.com/Quenary/konvoez/commit/645aa75))
- dispose notifications on certain events ([18a2d5c](https://github.com/Quenary/konvoez/commit/18a2d5c))
- **frontend:** display user role on management table ([f8a309a](https://github.com/Quenary/konvoez/commit/f8a309a))
- voice connection health ([9dd3e97](https://github.com/Quenary/konvoez/commit/9dd3e97))
- **server:** user notification settings ([51acfa2](https://github.com/Quenary/konvoez/commit/51acfa2))

### Bug Fixes

- **backend:** handle uninitialized collections in room access checks ([4e8a518](https://github.com/Quenary/konvoez/commit/4e8a518))

### Code Refactoring

- **backend:** text/voice/user domain events in modules ([5172363](https://github.com/Quenary/konvoez/commit/5172363))

## 1.25.0 (2026-10-26)

### Features

- 2FA via TOTP ([4cc6cbd](https://github.com/Quenary/konvoez/commit/4cc6cbd))
- **backend:** auth session version and jwt exp ([#48](https://github.com/Quenary/konvoez/pull/48))
- adaptive audio (variable bitrate, connection score) ([5178c47](https://github.com/Quenary/konvoez/commit/5178c47))
- **frontend:** open grid view on theatre stage click (mirror behavior) ([3d9b0e7](https://github.com/Quenary/konvoez/commit/3d9b0e7))
- pii brief user schema without email ([9d48307](https://github.com/Quenary/konvoez/commit/9d48307))

### Code Refactoring

- **frontend:** update audio service tones ([6971256](https://github.com/Quenary/konvoez/commit/6971256))

## 1.24.1 (2026-10-23)

### Bug Fixes

- **frontend:** mention-chip textColo typo, tests ([d796c8a](https://github.com/Quenary/konvoez/commit/d796c8a))
- disable mic agc (dont change system gain) ([0fc9504](https://github.com/Quenary/konvoez/commit/0fc9504))

### Code Refactoring

- **frontend:** device settings layout ([f54d11a](https://github.com/Quenary/konvoez/commit/f54d11a))
- **frontend:** admin settings fieldsets ([9cbf420](https://github.com/Quenary/konvoez/commit/9cbf420))
- **frontend:** all icon names from constants ([70e7d0d](https://github.com/Quenary/konvoez/commit/70e7d0d))
- **frontend:** settings profile buttons on smaller screens ([e7bf738](https://github.com/Quenary/konvoez/commit/e7bf738))
- **frontend:** consistant settings styles ([bdfa6e1](https://github.com/Quenary/konvoez/commit/bdfa6e1))

### Styles

- **frontend:** password recovery icon ([fed8d6a](https://github.com/Quenary/konvoez/commit/fed8d6a))
- **frontend:** scrollable settings components ([d3dab80](https://github.com/Quenary/konvoez/commit/d3dab80))
- **frontend:** scrollable form mixin, use it in direct-chats and settings-admin ([e023c28](https://github.com/Quenary/konvoez/commit/e023c28))
- **frontend:** voice room overlay wrap on smaller screens ([207b765](https://github.com/Quenary/konvoez/commit/207b765))
- **frontend:** mention chip text color ([25c1452](https://github.com/Quenary/konvoez/commit/25c1452))

## 1.24.0 (2026-10-22)

### Features

- implement app resume functionality with socket reconnection handling and liveness pings ([5373f32](https://github.com/Quenary/konvoez/commit/5373f32))
- **frontend:** chat virtual scroll ([a889635](https://github.com/Quenary/konvoez/commit/a889635))
- **frontend:** implement loading state for microphone capture process and update controls bar for visual feedback ([2d4f6e1](https://github.com/Quenary/konvoez/commit/2d4f6e1))
- **frontend:** collapse menu on narrow screens after navigation ([bd25ae8](https://github.com/Quenary/konvoez/commit/bd25ae8))
- automatic device switch on devicechange event ([003de05](https://github.com/Quenary/konvoez/commit/003de05))

### Bug Fixes

- **frontend:** update viewport meta tag for better scaling on mobile devices ([2b1cb17](https://github.com/Quenary/konvoez/commit/2b1cb17))

### Code Refactoring

- **frontend:** replace TuiDialogService with TuiResponsiveDialogService across multiple components and services for improved mobile compatibility ([30f85b1](https://github.com/Quenary/konvoez/commit/30f85b1))

### Styles

- **frontend:** direct chats layout ([cb14cc3](https://github.com/Quenary/konvoez/commit/cb14cc3))
- **frontend:** hide voice room overlay only on theatre layout ([97da718](https://github.com/Quenary/konvoez/commit/97da718))
- **frontend:** auth components on smaller screens ([fa72076](https://github.com/Quenary/konvoez/commit/fa72076))
- **frontend:** better chat message overflow and text handling ([0f9d27a](https://github.com/Quenary/konvoez/commit/0f9d27a))

## 1.23.0 (2026-10-20)

### Features

- admin settings env lock, VALID_EMAIL setting in ui without default value ([4fe2d78](https://github.com/Quenary/konvoez/commit/4fe2d78))
- chat unread anchor ([#42](https://github.com/Quenary/konvoez/pull/42))
- add chat mentions with notifications and unread badge ([#40](https://github.com/Quenary/konvoez/pull/40))
- roles, permissions, private rooms ([#38](https://github.com/Quenary/konvoez/pull/38))
- **server:** is online status ([cb05e40](https://github.com/Quenary/konvoez/commit/cb05e40))

### Bug Fixes

- **frontend:** login/email validation error ([f5b37dc](https://github.com/Quenary/konvoez/commit/f5b37dc))
- **backend:** use fork em in notifications ([ed751a2](https://github.com/Quenary/konvoez/commit/ed751a2))

### Code Refactoring

- **frontend:** enhance chat message loading and scrolling behavior ([#43](https://github.com/Quenary/konvoez/pull/43))
- **backend:** mv domain events to feature modules ([#39](https://github.com/Quenary/konvoez/pull/39))
- **shared:** replace interfaces to zod schemas ([d6b1e2b](https://github.com/Quenary/konvoez/commit/d6b1e2b))

## 1.22.0 (2026-10-16)

### Features

- **frontend:** add PWA update notification component and improve update handling ([c209240](https://github.com/Quenary/konvoez/commit/c209240))
- **server:** api error codes with translation on frontend ([#36](https://github.com/Quenary/konvoez/pull/36))

## 1.21.0 (2026-10-15)

### Features

- **server:** saved messages (self messages) ([#34](https://github.com/Quenary/konvoez/pull/34))

### Code Refactoring

- **frontend:** update audio control labels and add device settings button on voice panel ([2d90470](https://github.com/Quenary/konvoez/commit/2d90470))

### Styles

- **frontend:** message border radius, padding for scroll ([08f71e6](https://github.com/Quenary/konvoez/commit/08f71e6))

## 1.20.0 (2026-10-14)

### Features

- **frontend:** add quick message feature and volume control in user dialog ([bcfed09](https://github.com/Quenary/konvoez/commit/bcfed09))
- **frontend:** quick message in user dialog ([5b34db5](https://github.com/Quenary/konvoez/commit/5b34db5))
- **frontend:** shared user dialog ([5d7a845](https://github.com/Quenary/konvoez/commit/5d7a845))
- **frontend:** add deepfilternet3 noise suppression, mic test and audio settings ([#32](https://github.com/Quenary/konvoez/pull/32))

### Bug Fixes

- **backend:** throw 400 on self message ([a351960](https://github.com/Quenary/konvoez/commit/a351960))

### Code Refactoring

- **frontend:** shared volume control comp ([b23f7c9](https://github.com/Quenary/konvoez/commit/b23f7c9))

## 1.19.0 (2026-10-13)

### Features

- notifications click navigation ([f67f2ec](https://github.com/Quenary/konvoez/commit/f67f2ec))
- **frontend:** play audio cues on peer join leave and stream events ([02b9cd1](https://github.com/Quenary/konvoez/commit/02b9cd1))
- **frontend:** add 4-sound audio cues for mute and deafen ([55aa039](https://github.com/Quenary/konvoez/commit/55aa039))
- interlocutors mute indication ([#28](https://github.com/Quenary/konvoez/pull/28))

### Code Refactoring

- **frontend:** refine audio feedback throttling and edge-case tests ([9fc3fc0](https://github.com/Quenary/konvoez/commit/9fc3fc0))

## 1.18.0 (2026-10-12)

### Features

- **frontend:** add connection state notification ([c6e96ac](https://github.com/Quenary/konvoez/commit/c6e96ac))
- **frontend:** implement file sharing dialog for iOS standalone PWA ([8f9b38b](https://github.com/Quenary/konvoez/commit/8f9b38b))

### Bug Fixes

- **frontend:** wrap room name in tuiFade span for improved styling ([fae5ded](https://github.com/Quenary/konvoez/commit/fae5ded))

### Styles

- **frontend:** chat message menu and reactions styles for smaller screens ([18ba98b](https://github.com/Quenary/konvoez/commit/18ba98b))

## 1.17.0 (2026-10-12)

### Features

- **server:** implement ringing call handling and add pending call dialog for incoming and outgoing calls ([01ada5d](https://github.com/Quenary/konvoez/commit/01ada5d))
- **frontend:** add TokenRefreshService, sessionExpired, and AuthSocketManager ([e028ba8](https://github.com/Quenary/konvoez/commit/e028ba8))

### Bug Fixes

- **frontend:** nest pending-call room hint under tuiTitle subtitle ([4956050](https://github.com/Quenary/konvoez/commit/4956050))
- **backend:** grace period before canceling call on caller disconnect ([74ce87d](https://github.com/Quenary/konvoez/commit/74ce87d))
- **frontend:** improve reconnection logic and backoff strategy in AuthSocketManager tests ([de4bb67](https://github.com/Quenary/konvoez/commit/de4bb67))
- **frontend:** dont re-open desktop stream dialog after cancel ([6aa94fb](https://github.com/Quenary/konvoez/commit/6aa94fb))
- desktop screen share ([d34d836](https://github.com/Quenary/konvoez/commit/d34d836))

### Styles

- **frontend:** chat message readers list layout ([3eeafa7](https://github.com/Quenary/konvoez/commit/3eeafa7))
- **frontend:** new direct chat dialog on smaller screens ([a7d6caa](https://github.com/Quenary/konvoez/commit/a7d6caa))

## 1.16.0 (2026-10-11)

### Features

- **frontend:** external link handler ([7080653](https://github.com/Quenary/konvoez/commit/7080653))

### Bug Fixes

- **frontend:** link paste ([84fb2af](https://github.com/Quenary/konvoez/commit/84fb2af))

## 1.15.0 (2026-10-10)

### Features

- add desktop client ([#23](https://github.com/Quenary/konvoez/pull/23))

## 1.14.0 (2026-10-09)

### Features

- message reactions ([4cb64a2](https://github.com/Quenary/konvoez/commit/4cb64a2))
- **frontend:** stream start/stop audio notification ([1c83c50](https://github.com/Quenary/konvoez/commit/1c83c50))

### Bug Fixes

- **backend:** normalize message id for reaction lookup and drop user populate ([c950bec](https://github.com/Quenary/konvoez/commit/c950bec))
- **chat:** prevent concurrent reaction race condition on double click ([392ce05](https://github.com/Quenary/konvoez/commit/392ce05))
- **ci:** update release workflow to use environment variable for specifier ([cfea23f](https://github.com/Quenary/konvoez/commit/cfea23f))
- **frontend:** make reaction tooltips reactive to language changes ([032f4e9](https://github.com/Quenary/konvoez/commit/032f4e9))
- **shared:** validate emoji with extended pictographic regex ([a854fe7](https://github.com/Quenary/konvoez/commit/a854fe7))
- **voice:** suppress stream stop sound when peer leaves room ([3e48a8e](https://github.com/Quenary/konvoez/commit/3e48a8e))

### ❤️ Thank You

- Quenary

# [1.13.0](https://github.com/Quenary/konvoez/compare/v1.12.0...v1.13.0) (2026-10-08)

### Bug Fixes

- **backend:** remove closed consumer from peer consumers in closeConsumer (KON-63) ([71c2bc6](https://github.com/Quenary/konvoez/commit/71c2bc6ecb99a127dde45acf35487adf9bcfe941))
- **backend:** serialize room produce with mutex to enforce video limit and replace by tag (KON-48) ([4d43a2a](https://github.com/Quenary/konvoez/commit/4d43a2adeb38cab710947c8517267cd47cb4c2cd))
- **backend:** throw WsException for session races and client validation (KON-62) ([6c81123](https://github.com/Quenary/konvoez/commit/6c811238c788ada3725a2c09252fbee37e7cc2ed))
- **frontend:** add expander lookahead to preserve word onsets (KON-40) ([c748fb1](https://github.com/Quenary/konvoez/commit/c748fb1e5b2756d5e1df417ccb4da4620709e1ea))
- **frontend:** aside items attrs for improved styling ([3f1aed3](https://github.com/Quenary/konvoez/commit/3f1aed383d39dd359d827a1fa80474ac37df7599))
- **frontend:** avoid re-creating shell when voice room loads (KON-21) ([c610b65](https://github.com/Quenary/konvoez/commit/c610b65a182034d7b0401a6d7f36d3a5e4a5f68c))
- **frontend:** avoid repeated limiter waits and retries in SpeakerService (KON-24) ([e043208](https://github.com/Quenary/konvoez/commit/e04320851f58164d3e9b6a3ac9f737064c3b3316))
- **frontend:** cache yaml translations in service worker (KON-50) ([237be7b](https://github.com/Quenary/konvoez/commit/237be7b2ef085542ab5d52dde6beb70c29fcd391))
- **frontend:** check staleness after awaits in PeerScreenAudioService (KON-46) ([c4a9cf5](https://github.com/Quenary/konvoez/commit/c4a9cf51d4e80fa7ee0320848bfe4cafccafe6b8))
- **frontend:** clarify Russian translation for exiting fullscreen (KON-30) ([cbd988a](https://github.com/Quenary/konvoez/commit/cbd988ae4aa87a13deef5a716c2a4a6a602bf534))
- **frontend:** clean up VoiceRoomPanel styles, hints and translations (KON-20) ([ff05e2b](https://github.com/Quenary/konvoez/commit/ff05e2be6f6b825d61ec16f429b1ba871991c3bb))
- **frontend:** clear RoomsStore and DirectChatsStore on logout (KON-38) ([7c2f5e8](https://github.com/Quenary/konvoez/commit/7c2f5e886f42e650dd89110107074ce98520765d))
- **frontend:** compute previewPaused in buildVoiceRoomTiles (KON-26) ([3571ac3](https://github.com/Quenary/konvoez/commit/3571ac3f5dee3c3539b3991ce558f0defa23136b))
- **frontend:** deduplicate mute logic and persist gains via effects (KON-18) ([c033943](https://github.com/Quenary/konvoez/commit/c033943393058c86dd92fcbaa72749bfdecad9ef))
- **frontend:** deduplicate route parsing and preferChat resets (KON-17) ([3b3e71d](https://github.com/Quenary/konvoez/commit/3b3e71d31363356436d646a3e9579007e7e9fa68))
- **frontend:** do not revoke external blob URLs on download (KON-33) ([bb4b5d3](https://github.com/Quenary/konvoez/commit/bb4b5d37fa21807ae2e95b678344e54f78bd77ff))
- **frontend:** enforce strict brickwall ceiling clamp in limiter (KON-42) ([6b05ddc](https://github.com/Quenary/konvoez/commit/6b05ddc5fed84ac6ec9fb8bf15dc162322743b4b))
- **frontend:** exit lobby resync without delay on failure (KON-23) ([9b6005a](https://github.com/Quenary/konvoez/commit/9b6005a6f2201935204941a8cfafa08c63570bff))
- **frontend:** fall back to interlocutor in hangingCallPeer (KON-19) ([d9367f7](https://github.com/Quenary/konvoez/commit/d9367f77808140774eccaa22f7d974ca1ce9f0a1))
- **frontend:** handle acceptCall timeout with recovery and rejection (KON-59) ([7c2b5f6](https://github.com/Quenary/konvoez/commit/7c2b5f60cf224475a17aec0444d7e5e29ac7b13e))
- **frontend:** increase transport/produce ack timeouts and retry produce (KON-64) ([c81c500](https://github.com/Quenary/konvoez/commit/c81c500fc249f609184614efdce047f53c603aea))
- **frontend:** make channel configuration explicit across dynamics nodes (KON-43) ([183150f](https://github.com/Quenary/konvoez/commit/183150f41bbe2b6f88028a26485525fb54e44ada))
- **frontend:** map clicked media to filtered preview index (KON-32) ([9af3db1](https://github.com/Quenary/konvoez/commit/9af3db147b192fd51ea480b9ea5e801048977ccd))
- **frontend:** merge duplicate shared imports in RoomsComponent (KON-39) ([4dcbb5a](https://github.com/Quenary/konvoez/commit/4dcbb5a80e7dd30c54477df3bc25a3da80acbd58))
- **frontend:** merge visibilitychange subscriptions in EntitySyncService (KON-67) ([ff713cb](https://github.com/Quenary/konvoez/commit/ff713cb146d15273e3b7f3ab9943daa616aa79d3))
- **frontend:** navigate home when viewed room is deleted (KON-61) ([db7613c](https://github.com/Quenary/konvoez/commit/db7613cfcbaa6c5fdf8ae2abab2b7de75d10b20e))
- **frontend:** notify user on initiateCall failure (KON-60) ([7cf9f0b](https://github.com/Quenary/konvoez/commit/7cf9f0bb05cc09cfd70f02a5f677d59e560e03dd))
- **frontend:** only create and chain makeup node when dynamics are available (KON-47) ([f4d5535](https://github.com/Quenary/konvoez/commit/f4d553586d306e06d689c1196c75f3978c1ade07))
- **frontend:** precompute controls bar hints and disabled states (KON-71) ([511e734](https://github.com/Quenary/konvoez/commit/511e7343e4d695e9e5d7ec425387325ee934c514))
- **frontend:** remove duplicate caller logging before notifyError (KON-68) ([427f070](https://github.com/Quenary/konvoez/commit/427f07076bda2a0c8f198adf970c9768ce3987a4))
- **frontend:** remove undefined overflow-ellipsis class in direct chat item (KON-34) ([fd04610](https://github.com/Quenary/konvoez/commit/fd046108790ab6c594dadcd385d19d98e7e0e2d9))
- **frontend:** remove unreachable pending-join check in joinSessionLocked (KON-70) ([379266a](https://github.com/Quenary/konvoez/commit/379266a6110b9e9fc30aa7902995f2c225b22348))
- **frontend:** remove write-only selectedRoomId from RoomsStore (KON-36) ([989a5c2](https://github.com/Quenary/konvoez/commit/989a5c221475119140aad6a2229bd4962d02614d))
- **frontend:** simplify overlay title/avatar bindings without assertion (KON-69) ([6cf0be9](https://github.com/Quenary/konvoez/commit/6cf0be9b65ec0d6ee42d0264fa4fa6c9a9f67e98))
- **frontend:** small tile overflow preview paused, use hint on the button ([34a7407](https://github.com/Quenary/konvoez/commit/34a7407bdfceb3904dac337db6dbeafcb3c96127))
- **frontend:** smooth noise floor input in voice dynamics worklet (KON-41) ([16cba3c](https://github.com/Quenary/konvoez/commit/16cba3cd13f806d4c02f5243668115a9917ec3f9))
- **frontend:** split CALL.MUTE into action and status keys (KON-29) ([9b94ce5](https://github.com/Quenary/konvoez/commit/9b94ce5f5867b90bd51f7bf688675fefd5576ada))
- **frontend:** untrack effect side effects and simplify preferChat (KON-17) ([9ee85f8](https://github.com/Quenary/konvoez/commit/9ee85f821d0679d69f719262a74374175c621880))
- **frontend:** update voice room tile button icon for improved clarity ([6b5af13](https://github.com/Quenary/konvoez/commit/6b5af137b7042efe74637124db7e1fc01d741d6f))
- **frontend:** update zod import syntax and adjust budget limits (KON-76) ([c135792](https://github.com/Quenary/konvoez/commit/c135792f3e0b22f759b248ec3dfc88cd3b23f31d))
- **frontend:** use mergeMap for RoomsStore mutations (KON-37) ([d0580ca](https://github.com/Quenary/konvoez/commit/d0580cafbbe2662a6c54ebbf22558b276c329746))
- **frontend:** use Taiga token for mini tile video background (KON-28) ([0813ea7](https://github.com/Quenary/konvoez/commit/0813ea70a65ab9bf50a00e81d1f8d3d0416c0c5b))
- **shared:** add EVoiceRoomErrorCode for video producer limit (KON-65) ([f9c5185](https://github.com/Quenary/konvoez/commit/f9c5185e28b4f012231a0229f566652d1a274287))
- **voice:** scope acceptCall reject to timeout and restrict server reject (KON-78) ([eb54e48](https://github.com/Quenary/konvoez/commit/eb54e484a47c390a912666486aa6470f02bd009d))

### Features

- **frontend:** add local screen preview pause button ([6d0bf92](https://github.com/Quenary/konvoez/commit/6d0bf926d970a2b739d5337801742d1d8e9f95b7))

# [1.12.0](https://github.com/Quenary/konvoez/compare/v1.11.0...v1.12.0) (2026-10-08)

### Bug Fixes

- **frontend:** attachment preview download ([2dba5a8](https://github.com/Quenary/konvoez/commit/2dba5a8fccbb8f1aea248455d19c234cf5cd7b4a))
- **frontend:** cheapen the voice limiter and avoid extra mic prompts ([4c92d52](https://github.com/Quenary/konvoez/commit/4c92d529564ddbf42e78484e303f0d684c7f023c))
- **frontend:** voice dynamics limiter leak ([d066f4f](https://github.com/Quenary/konvoez/commit/d066f4f05e5a2671ae348e6e0bb883660fcdba6d))
- KON-01–KON-16 high/medium issues ([#20](https://github.com/Quenary/konvoez/issues/20)) ([bccfa47](https://github.com/Quenary/konvoez/commit/bccfa475305db2b2ee3f60839e085ef5714bec73))

### Features

- **frontend:** add versioning for assets and implement cache-busting for noise suppression worklets ([0612ad3](https://github.com/Quenary/konvoez/commit/0612ad397a4f11bd476a55a45edb5d534f58155a))
- **frontend:** direct chat items with fade for smaller screens ([4cd8eab](https://github.com/Quenary/konvoez/commit/4cd8eabbb90fdf5cf9e6ba4439d0be68ec216700))
- **frontend:** enable dropdown side alignment in text and voice room menus ([894e88f](https://github.com/Quenary/konvoez/commit/894e88f032796e5af802257bf8213dbd7e54af9f))
- **frontend:** implement voice dynamics worklet for noise suppression and dynamics processing ([34af452](https://github.com/Quenary/konvoez/commit/34af452c16808052284ebaaaa8a9ac561db72bdf))
- **frontend:** update volume slider step for finer control ([d900198](https://github.com/Quenary/konvoez/commit/d9001985bbc47de058f2276f0edc4f9ac9e7c3b0))
- **voice:** lobby with reactive state ([0857a2f](https://github.com/Quenary/konvoez/commit/0857a2fd38dcdf13aee215d875b15a31e1f64ad2))

# [1.11.0](https://github.com/Quenary/konvoez/compare/v1.10.0...v1.11.0) (2026-10-06)

### Features

- camera and screen sharing ([9cf75a1](https://github.com/Quenary/konvoez/commit/9cf75a1ed7ba3a8ed77bb825da2d040b96a54bf5))

# [1.10.0](https://github.com/Quenary/konvoez/compare/v1.9.1...v1.10.0) (2026-10-05)

### Features

- **backend:** announced list, mediasoup port ranges, listenInfos ([f62e052](https://github.com/Quenary/konvoez/commit/f62e0528dd3f3276fb48fb88b3f3f74c1fc8cee3))

## [1.9.1](https://github.com/Quenary/konvoez/compare/v1.9.0...v1.9.1) (2026-10-04)

### Bug Fixes

- **backend:** map malformed multipart uploads to 400 ([7f4bf89](https://github.com/Quenary/konvoez/commit/7f4bf8989480a6b6300bf2e2bcb15e16c2eb5c29))
- **backend:** reject an empty attachment upload body with 400 ([407d79b](https://github.com/Quenary/konvoez/commit/407d79b7ff2abf3dbfd1fb680e3d10d6b9eb7137))
- **backend:** remove partial temp files after a failed upload ([ab37f79](https://github.com/Quenary/konvoez/commit/ab37f7989b5d08e510949052d92ac04f34c295f7))
- **frontend:** bypass the service worker for uploads ([f29f921](https://github.com/Quenary/konvoez/commit/f29f921af5f5fbecfcbebeee794847b5a10cb407))
- **frontend:** explain empty or malformed upload failures ([c11574b](https://github.com/Quenary/konvoez/commit/c11574bae276d1024cb025b34c00dbd5f1d6c9d2))
- **frontend:** upload a slice of picked files for webkit ([5db38d0](https://github.com/Quenary/konvoez/commit/5db38d0d261438ce1b5b8717aac320900800332a))
- **frontend:** upload a slice of the poster too ([a0f12f3](https://github.com/Quenary/konvoez/commit/a0f12f3092489e4da29323e07f8b84aa2d28d6a6))

# [1.9.0](https://github.com/Quenary/konvoez/compare/v1.8.0...v1.9.0) (2026-10-04)

### Bug Fixes

- **attachments:** api docs ([20876a4](https://github.com/Quenary/konvoez/commit/20876a4a596aae032a1abf14151ffbc01d82c6ad))
- **attachments:** enhance error handling in AttachmentUploadInterceptor ([d3fc7da](https://github.com/Quenary/konvoez/commit/d3fc7da01a764d09721dff3547a4e587c02aa822))
- **attachments:** improve attachment upload handling and error management ([0ee5cfc](https://github.com/Quenary/konvoez/commit/0ee5cfc1b44cd5ccb247125595f18c697cee17b1))
- **attachments:** update video processing for poster generation ([d53a058](https://github.com/Quenary/konvoez/commit/d53a058c4e6c6eaf123df6da24013237e26bc7ac))
- **attachments:** uploading, ui in settings form ([53b06eb](https://github.com/Quenary/konvoez/commit/53b06eb7f7de0a92b23c21ab77261d110208d8c1))
- avatar size validation ([9d267da](https://github.com/Quenary/konvoez/commit/9d267da0eee266fe955ec4092fd4d8d0af95c05d))
- **backend:** handle zero-second client duration hint in attachments service ([f09c8b4](https://github.com/Quenary/konvoez/commit/f09c8b41b79b123bc0c97be1c1fe510e6f4fda7f))
- **backend:** ignore multiline ffmpeg metadata as ENOSPC ([26c0afc](https://github.com/Quenary/konvoez/commit/26c0afc1cf2c0275f3ded63119213c98229266d8))
- **frontend:** attach button style ([ef97820](https://github.com/Quenary/konvoez/commit/ef9782089e467fab66d7f7f8a3d1f1a065fd94e1))
- **frontend:** audio activity on mobile ([d01722d](https://github.com/Quenary/konvoez/commit/d01722db403d70d49211bd58178a2749f5c0a51b))
- **frontend:** dbl downloadable file name ([7c53903](https://github.com/Quenary/konvoez/commit/7c539030fc9e48c2db22dfe5801133b94205185b))
- **frontend:** drop peer playback if the peer leaves during attach ([beb1bdb](https://github.com/Quenary/konvoez/commit/beb1bdb22d7e9e27d85f2fa92f0dbf153ffbbd8d))
- **frontend:** ensure proper closure of producer tracks on end event ([2064d24](https://github.com/Quenary/konvoez/commit/2064d24e8cee42b35d128fe8e130ffc84c2c5da4))
- **frontend:** fix the screen wake lock acquire race ([23f984f](https://github.com/Quenary/konvoez/commit/23f984fb7adc3daaf098e3eabfbfea92aea40494))
- **frontend:** handle microphone release and socket timeout on voice session leave ([63270b6](https://github.com/Quenary/konvoez/commit/63270b6d01fb896cd0599267524db4f0716a41e8))
- **frontend:** hydrate voice mute from storage, unregister on logout ([228630e](https://github.com/Quenary/konvoez/commit/228630ed3d677ac070dc641bf29b63e23860c1bf))
- **frontend:** join-time mute overwritten by stale param ([51cee74](https://github.com/Quenary/konvoez/commit/51cee745dc56c2a9902c19c667a73cb6a014b9e3))
- **frontend:** leave voice before navigating away on logout ([71b31cd](https://github.com/Quenary/konvoez/commit/71b31cde72d644e08f66a285feb13e39ed633cd3))
- **frontend:** mic/produce race on devicechange (ios, permission) ([21c85db](https://github.com/Quenary/konvoez/commit/21c85db8c93e35e08f73aa65e25f9ddc593276ae))
- **frontend:** notify when joining a voice room fails ([263c34d](https://github.com/Quenary/konvoez/commit/263c34dc5d30fa9da5128764f6ee0eb3b3fd2e59))
- **frontend:** paint a video poster only when a frame is ready ([3fc3224](https://github.com/Quenary/konvoez/commit/3fc3224c41e32d0430b9fc5d02282f73558237a3))
- **frontend:** play button contrast ([4dcba1d](https://github.com/Quenary/konvoez/commit/4dcba1d1f8e023214e8278b6d8af8a05619e2e2d))
- **frontend:** safari/ios webp encoding fallback ([0ba277c](https://github.com/Quenary/konvoez/commit/0ba277cfe01cdc1867ed19141a4472b06c0056e9))
- **frontend:** scroll to bottom button appearance ([07258c6](https://github.com/Quenary/konvoez/commit/07258c61f64a5326a34f4f2e324e8c6fa7f32b26))
- **frontend:** serialize mic produce, replace track, report join failure ([9ed6fd8](https://github.com/Quenary/konvoez/commit/9ed6fd80c5946ad86731a5f98b54ce7cae43f3d3))
- **frontend:** text room input height ([60557f1](https://github.com/Quenary/konvoez/commit/60557f124ce6b88975de8034c0fbbdbaaff741bc))
- message deletion behavior ([9286680](https://github.com/Quenary/konvoez/commit/9286680a3ca471e31acb92833b4052652b9613f6))

### Features

- **attachments:** add video processing service and poster generation ([8071619](https://github.com/Quenary/konvoez/commit/807161978194c0d8ec434e53bc9f187c1ec8ac97))
- **attachments:** composer, upload pipeline on frontend ([fb415f3](https://github.com/Quenary/konvoez/commit/fb415f3a03e5cbe65140dc8d40e87a0753db1130))
- **attachments:** enhance attachment cleanup and file stat functionality ([cb4ef93](https://github.com/Quenary/konvoez/commit/cb4ef933b5907a43bd6141d37696073ba97a8772))
- **attachments:** entity, upload/download api, infra, display ([41e37ee](https://github.com/Quenary/konvoez/commit/41e37eef56be40d65ee9b9fbc4a6802bdc4df0f3))
- **attachments:** improve video poster generation and processing limits ([e7e0374](https://github.com/Quenary/konvoez/commit/e7e037417f67d75fdb0776ebf90b24edfb725028))
- **attachments:** shared, settings, storage layer ([8029e4b](https://github.com/Quenary/konvoez/commit/8029e4b8fd4cf418ea48315b5d217c90b5e219cd))
- **attachments:** text input assets scroll indication ([e2f3513](https://github.com/Quenary/konvoez/commit/e2f351389aecf1e2a34c4e42ce90b4ba5c14b47b))
- client posters, optional ffmpeg ([ffd8224](https://github.com/Quenary/konvoez/commit/ffd82240a4734c138c14db9e1fd539a169076c91))
- **frontend:** message balloon match prime media width ([78bbd33](https://github.com/Quenary/konvoez/commit/78bbd33bf75343e9349197c10d8fa5e550511b92))
- **frontend:** screen wake lock on active voice room ([b55a596](https://github.com/Quenary/konvoez/commit/b55a596a9c1566933c06ad3bfebf9bb2851a265a))
- **frontend:** scroll on new message if already on the bottom ([a96fbf3](https://github.com/Quenary/konvoez/commit/a96fbf3c14b47784b925eefc414f0b6f74dfc7a2))
- **frontend:** shortened dt for today's messages ([786b485](https://github.com/Quenary/konvoez/commit/786b48501ebfbfd63d44b30ebb0b1ddbc0f5af93))

# [1.8.0](https://github.com/Quenary/konvoez/compare/v1.7.0...v1.8.0) (2026-10-01)

### Features

- **frontend:** add PWA update dialog ([cd072ce](https://github.com/Quenary/konvoez/commit/cd072ceabe7b1fecfcf431e475bffec1b2cb2019))
- **rooms:** rooms context menu as component, reuse in rooms headers, side menu opens menu on rightclick/longtap ([1251c80](https://github.com/Quenary/konvoez/commit/1251c8020c9c066c4e03daaddfa6d00d1ff343cb))

# [1.7.0](https://github.com/Quenary/konvoez/compare/v1.6.0...v1.7.0) (2026-09-30)

### Bug Fixes

- **frontend:** background color ([1d848f0](https://github.com/Quenary/konvoez/commit/1d848f078767b9892a0764acb1a9e439f26c711c))
- **frontend:** message appearance, resend ([9732c33](https://github.com/Quenary/konvoez/commit/9732c33b2b0e3a2512499cc4738408506b42e011))
- **frontend:** user-management display deletedAt ([00d93b2](https://github.com/Quenary/konvoez/commit/00d93b2050e84ab5a7c3bb1b6277bac927974e90))
- **profile:** profile form button change detection ([42bfa86](https://github.com/Quenary/konvoez/commit/42bfa8600721c9247974dcda22e2fe52f6cdae14))
- **rooms:** room management access control ([e06734f](https://github.com/Quenary/konvoez/commit/e06734f82bd57278a623c20cee991357110f47c0))

### Features

- **entity-sync:** implement real-time user and room synchronization with event emitters ([a9b8d80](https://github.com/Quenary/konvoez/commit/a9b8d805736d565961e2c942a2a0816f38c6f25c))
- **frontend:** initial setup dialog ([7b1c64c](https://github.com/Quenary/konvoez/commit/7b1c64ca87c55a8de5290f8508a7f82d479e25b7))
- **frontend:** room dialog display detailed info ([b39a640](https://github.com/Quenary/konvoez/commit/b39a64046e7d21dbf728f0151a261da0b473e714))
- **profile:** add self-anonymize and delete functionality ([36db56e](https://github.com/Quenary/konvoez/commit/36db56e2f9f0e1c094124105032e72ac0d48dfeb))
- smtp, password recovery ([216e039](https://github.com/Quenary/konvoez/commit/216e039d4df11fa6964c2951568b43bb8c3123dc))
- user management ([1beee38](https://github.com/Quenary/konvoez/commit/1beee389567c2b7fb9ecd674994e6da688c7a58e))

# [1.6.0](https://github.com/Quenary/konvoez/compare/v1.5.1...v1.6.0) (2026-09-28)

### Bug Fixes

- **frontend:** get active voice peers on initial load ([9404ba8](https://github.com/Quenary/konvoez/commit/9404ba8dc855ba27945b5415eb25d5e72e5b9784))
- **frontend:** side menu align ([5cb88eb](https://github.com/Quenary/konvoez/commit/5cb88ebf53fbfb032a44faf442734b210adc8169))
- **voice:** edge-case race conditions ([d3b6785](https://github.com/Quenary/konvoez/commit/d3b67854f0dcb3de659607ee6e0d0b35ff944c03))

### Features

- add versioning endpoint and GitHub release check ([4edf74d](https://github.com/Quenary/konvoez/commit/4edf74dcaa2099c8e5dbb79470f8679e38a9b157))
- **backend:** implement orphan file cleanup ([8478cd5](https://github.com/Quenary/konvoez/commit/8478cd512e06ed1d053a5e409849a3ad81036bd3))
- direct calls ([fba9b0b](https://github.com/Quenary/konvoez/commit/fba9b0b68e700ad137f9890df1ef16d5602212bd))
- **frontend:** pulse indication on active voice room ([d59f2f2](https://github.com/Quenary/konvoez/commit/d59f2f2f04d0fff9abc6b90eabd9735b728fa4ad))

## [1.5.1](https://github.com/Quenary/konvoez/compare/v1.5.0...v1.5.1) (2026-09-24)

### Bug Fixes

- **frontend:** load of mediasoup library ([f7eb0b2](https://github.com/Quenary/konvoez/commit/f7eb0b243405ccfcb01323c63d10acf15a7ca873))
- **frontend:** side menu styles ([7a3b237](https://github.com/Quenary/konvoez/commit/7a3b237b97f8ee5f8a60934f6cd71758b691e40b))

# [1.5.0](https://github.com/Quenary/konvoez/compare/v1.4.0...v1.5.0) (2026-09-23)

### Bug Fixes

- **backend:** throw 409 on room constraint error ([1af9a4d](https://github.com/Quenary/konvoez/commit/1af9a4d471db4f1a3df032a786443d1d5a6f1330))
- **frontend:** direct messages handling while in common room ([012d8e1](https://github.com/Quenary/konvoez/commit/012d8e184650fc6bd3c995371b9ff88e877244ee))
- **frontend:** release audio streams ([640512a](https://github.com/Quenary/konvoez/commit/640512a60f2482429f7d0fa1bc02bf8d8d860abb))
- **frontend:** text input validation ([d5d74f0](https://github.com/Quenary/konvoez/commit/d5d74f0b6d41e0792957fed1f1d168ca9ade2c55))

### Features

- notifications ([526b95a](https://github.com/Quenary/konvoez/commit/526b95aa0a181bd5cfea8b6e3b054f090db8bc7b))
- **pwa:** update deps, add sw, icons, fix types ([8dfec47](https://github.com/Quenary/konvoez/commit/8dfec4770ef505b1099f567b586771a13c6ef518))

# [1.4.0](https://github.com/Quenary/konvoez/compare/v1.3.0...v1.4.0) (2026-09-22)

### Features

- direct chats ([6af1668](https://github.com/Quenary/konvoez/commit/6af1668a9fd4f55732751cec2bee87ee02d3ceef))
- message read stats, badges ([0b74445](https://github.com/Quenary/konvoez/commit/0b744454229f5183eccaf5cdb1bae22cc7ee809a))
- message styles (direct, self, others) ([9e8a80c](https://github.com/Quenary/konvoez/commit/9e8a80c499259f5810b5abd4fcd0a87d6bc0a62a))

# [1.3.0](https://github.com/Quenary/konvoez/compare/v1.2.0...v1.3.0) (2026-09-17)

### Bug Fixes

- **frontend:** preserve auth ([2e64c3a](https://github.com/Quenary/konvoez/commit/2e64c3a8af0e8d480b36b9e9ba2f7c3498af0aac))

### Features

- message search ([bba3459](https://github.com/Quenary/konvoez/commit/bba3459927a8f85c590b1875be46b246d92cc416))
- process avatars before save, use sharp, save compressed webp ([c96a56b](https://github.com/Quenary/konvoez/commit/c96a56b9d5957c72e62a9698f000e85af9644ed5))

# [1.2.0](https://github.com/Quenary/konvoez/compare/v1.1.0...v1.2.0) (2026-09-17)

### Bug Fixes

- **backend:** validate unique email (409) ([2b50d7b](https://github.com/Quenary/konvoez/commit/2b50d7bae869d4baf8e10cca48af4b3aecd59abb))
- frontend initial load in insecure context ([b71db09](https://github.com/Quenary/konvoez/commit/b71db0933e360d9b9a2130d0f4c1a4f649321820))
- **frontend:** optimize bundle size ([4ef0b8c](https://github.com/Quenary/konvoez/commit/4ef0b8cce05caa3324f3f25a2b6764ec7f33a8f7))
- **frontend:** reset message input on send ([425d1dd](https://github.com/Quenary/konvoez/commit/425d1dd51834c5bbadf93b8e0f82b488f8cfc9a4))
- **frontend:** SETTINGS.ADMIN.SAVED_SUCCESS translation ([e542a74](https://github.com/Quenary/konvoez/commit/e542a747e45aee10d85691a09dc5ec6269578e05))
- settings update ([ac78596](https://github.com/Quenary/konvoez/commit/ac7859638a96669600fa32ccba03532c216479e0))

### Features

- favicon ([822e01e](https://github.com/Quenary/konvoez/commit/822e01efa80cf7f19fc9c9d9562fbb5ba5616ebb))

# [1.1.0](https://github.com/Quenary/konvoez/compare/v1.0.0...v1.1.0) (2026-09-16)

### Bug Fixes

- **i18n:** en translation, typos ([faeb36b](https://github.com/Quenary/konvoez/commit/faeb36be95df83692d1f2ea1595f4590233b6e83))
- **profile:** ngSrc priority error ([c477860](https://github.com/Quenary/konvoez/commit/c477860559e7fd603391654ffc399abbeefe8016))

### Features

- apply ice servers from settings, refactor settings ([ce2fccb](https://github.com/Quenary/konvoez/commit/ce2fccbb3809625dcb21f3ff95d978246895c282))
- **frontend:** settings-admin ice servers placeholder ([3c99c6a](https://github.com/Quenary/konvoez/commit/3c99c6a34468c5cba32fe2d2e5e04391ba4af25a))
- initial reg of `owner` requires token ([fe71eec](https://github.com/Quenary/konvoez/commit/fe71eec7a51d9dd055317a841d007d50eb4c9b66))
- invite only sign-up ([157bb13](https://github.com/Quenary/konvoez/commit/157bb13e73a773493fe1df5856d7e14421c6dde0))
- sqlite with wal ([e29d079](https://github.com/Quenary/konvoez/commit/e29d0790c32560d96bca3ab3086c7bb3cdc72aaa))

# 1.0.0 (2026-09-15)

### Bug Fixes

- analyser level when muted ([b7219fc](https://github.com/Quenary/konvoez/commit/b7219fc2cfe733d23a4336486fddb912a6387b29))
- auth/settings styles ([9e9b835](https://github.com/Quenary/konvoez/commit/9e9b835555dfd12b5a2c2b2af4f751fc0628e903))
- **backend:** run migrations on startup ([3dcbfc0](https://github.com/Quenary/konvoez/commit/3dcbfc0dc060fc8b2fd4e7999d9b5bf17ed6f1dc))
- chat messages loading on scroll ([a1ea2fc](https://github.com/Quenary/konvoez/commit/a1ea2fcc6d777e3726ae7abd6d69bd9ae34db1c8))
- frontend prettier cfg (use root cfg) ([578c708](https://github.com/Quenary/konvoez/commit/578c7089bfd8efaa5c474ce97c21438f0a2a936d))
- **frontend:** do not leave room on select same room ([ddcff04](https://github.com/Quenary/konvoez/commit/ddcff043a31fa1c57a5960033246dcede28b2695))
- **frontend:** img ngSrc priority ([7731f89](https://github.com/Quenary/konvoez/commit/7731f89170b49ecfc3a7e4698965260266cc2f44))
- **frontend:** mic produce error, lint errors ([6d1afa8](https://github.com/Quenary/konvoez/commit/6d1afa8f78fbf9a9cad1784dd2f50dd21a8dfc44))
- **frontend:** mute audio, related mute for mic/speakers ([00cecd1](https://github.com/Quenary/konvoez/commit/00cecd1247a056fb34c8fb5dcc6ac38306f676d9))
- **frontend:** rerequest avatar url on peers update ([17f6aea](https://github.com/Quenary/konvoez/commit/17f6aea1e6446d2f3a7f04f673f67d8298ae489c))
- **frontend:** talking indication ([ef87913](https://github.com/Quenary/konvoez/commit/ef87913cd20e7b0b60f4ed9239fd8495cd027c80))
- **frontend:** voice peers, styles ([84d3450](https://github.com/Quenary/konvoez/commit/84d345050943224a70a1ebe5f3aa2de45ca26d51))
- highlight CLICK_TO_SELECT ([3a2e3b3](https://github.com/Quenary/konvoez/commit/3a2e3b3b1ef45ad00250353a740ae5f896a2367f))
- logout ([4ecb75d](https://github.com/Quenary/konvoez/commit/4ecb75df8b842e45e0eb6105cfe4514fab6da4ae))
- messages styles ([c790222](https://github.com/Quenary/konvoez/commit/c790222c1ca416fa03b9b11ee4a20d7c3ea576a7))
- navigate to / if authorized ([f56cf83](https://github.com/Quenary/konvoez/commit/f56cf83ca7c6bb91ac8ea24e0e1a3832dfd49460))
- refresh token req ([cb7c2ed](https://github.com/Quenary/konvoez/commit/cb7c2edbd36f998ac76d41075bfdf95985740bcd))
- replace UserEntity with GetUserDto from @Author decorator ([594085e](https://github.com/Quenary/konvoez/commit/594085e3cfa4da0c51e96ddb742370424efdcffe))
- ws crush by http exception ([c8dc366](https://github.com/Quenary/konvoez/commit/c8dc366ed2617b6d02c5d38eaae54a71f94e8d6b))

### Features

- add file service supporting local and S3 object storage with avatar management features ([c901752](https://github.com/Quenary/konvoez/commit/c901752cc5779c211ab9d447ea814f3e8b0a5f45))
- avatars ([ae68fd3](https://github.com/Quenary/konvoez/commit/ae68fd393d98a7237ee3e885398b1e55edf17042))
- **backend:** app editable settings ([3354e5c](https://github.com/Quenary/konvoez/commit/3354e5c0cd0fc65143aa42fc9e9ed3ee520dd4d5))
- components, auth form, api guards, api docs, base entity, ([d803d7c](https://github.com/Quenary/konvoez/commit/d803d7c267f7f9ec70f6d47c9ae91c68643b1a7a))
- cursor based message chunks ([5b1e657](https://github.com/Quenary/konvoez/commit/5b1e65761e67294c33438dbf84a1ef0da1fa6792))
- dev s3 via s3rver ([8df3552](https://github.com/Quenary/konvoez/commit/8df355254d36e62606b13c3cd4c53b3ca5399a9a))
- device selection, storageJson, ([c5ebf5a](https://github.com/Quenary/konvoez/commit/c5ebf5ae5a57e6a882d6c606b28dbaf3437448f8))
- docker deployment ([599ed03](https://github.com/Quenary/konvoez/commit/599ed030adba3ab117c396d7814b53f834cd1e21))
- edit/delete room, mixins ([5cd9846](https://github.com/Quenary/konvoez/commit/5cd9846f2ca21c5012bd29e581e6631674a842df))
- **frontend:** send on enter ([ddbe214](https://github.com/Quenary/konvoez/commit/ddbe2144d2fd3e28bab314dc6e801455eb782228))
- **frontend:** users store ([2b09858](https://github.com/Quenary/konvoez/commit/2b09858ec2ad5200b5b3348ad3ae78e24ce59867))
- mediasoup ([6e078ea](https://github.com/Quenary/konvoez/commit/6e078eab494b5b4d63e32360ad0ec8c9d6cb2ac6))
- mediasoup ([1bde6ff](https://github.com/Quenary/konvoez/commit/1bde6ffd7a903823ab0eefad2c176f8d924faa4c))
- message edit, delete ([6c724c0](https://github.com/Quenary/konvoez/commit/6c724c0efe5f29d97ae3b78083baff63fc584f97))
- message encryption ([0875f24](https://github.com/Quenary/konvoez/commit/0875f249d654466ddc37e128f54ecfbbbd973e4d))
- messages with tiptap editor ([f4e116a](https://github.com/Quenary/konvoez/commit/f4e116a0e261788cc2a5b908ec1329872a66ff8f))
- microphone/speaker service, active speaker visualization, noise suppression, ([ed206d1](https://github.com/Quenary/konvoez/commit/ed206d1a8596db3d7bd6c126ef48471d7343134d))
- preserve mute state ([24a7545](https://github.com/Quenary/konvoez/commit/24a75453855c289cd90dd98792673bc79a4b0b3b))
- register, common code, cookie-parser ([c4a0294](https://github.com/Quenary/konvoez/commit/c4a02948378ce812632488c29cf3653db22b82d2))
- reply to ([06369c9](https://github.com/Quenary/konvoez/commit/06369c9b541e923088250edaa3de9a5b9d968241))
- rooms avatars ([1c413d3](https://github.com/Quenary/konvoez/commit/1c413d330a64fddcdb56d3f7e694a93a4ca1134a))
- rooms, add room dialog ([e89d04b](https://github.com/Quenary/konvoez/commit/e89d04b59f83cde1e0b274125f1bf6659f450987))
- sfx ([7c7d9f3](https://github.com/Quenary/konvoez/commit/7c7d9f320a59dbe053bb1e9166b8bf5e1e575443))
- text room ([093669c](https://github.com/Quenary/konvoez/commit/093669c0c05bdc04d433524afdb79fe8921da85f))
- user auto color ([fbe4418](https://github.com/Quenary/konvoez/commit/fbe44181184c6c241385b6c3104c4ade8976019e))
- users, rooms, auth (partial) ([88ad9e7](https://github.com/Quenary/konvoez/commit/88ad9e7e37d260fe2965befe3481fec3483d8e2f))
- voice-room.service, audiocontext ([1669230](https://github.com/Quenary/konvoez/commit/16692305325ac3d5ac0f5434a433d90ad69d7491))
- ws auth, common ns for ws, menu, logout, ([c857571](https://github.com/Quenary/konvoez/commit/c85757171831e9d8cb68aee906b8b30bb99e63bd))
- zod shared schemas ([cb909ee](https://github.com/Quenary/konvoez/commit/cb909ee2fd95e8788b0e2483daa4742fc670b2a4))

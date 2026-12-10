# Security policy

Konvoez is a **self-hosted, single-server** voice and text chat platform: the deployed instance is the server itself. It is meant for private communities, teams or individuals on self-managed infrastructure, not for multi-tenant SaaS. Reports are judged against the threat model below. Read it before opening a security advisory.

## Threat model

### Roles and permissions

- **`OWNER`**: the instance creator, stored as an `isOwner` flag. It is assigned only to the first registered user, always holds every permission (current and future) and sees all private rooms. The owner account cannot be transferred, modified or deleted through user management.
- **Roles**: all other capabilities come from configurable roles with granular permissions (`EPermission`): `MANAGE_SETTINGS`, `MANAGE_USERS`, `MANAGE_ROLES`, `MANAGE_INVITES`, `MANAGE_ROOMS`, `SEND_MESSAGES`, `CONNECT_VOICE`, `USE_ATTACHMENTS`, `MODERATE_MESSAGES`, `MENTION_EVERYONE`, `MOVE_MEMBERS`, `PIN_MESSAGES`.
- **Seeded roles**: `Admin` (all permissions), `Moderator` (`MANAGE_ROOMS`, `MODERATE_MESSAGES`, `MENTION_EVERYONE`, `MOVE_MEMBERS`, `PIN_MESSAGES`) and `User` (messaging, pinning and voice). Default roles apply to every authenticated user. Existing installations keep stored role permissions across upgrades, except where a migration explicitly backfills a new default permission (such as `PIN_MESSAGES`).
- **Private rooms** are limited to allowed roles and users; the `OWNER` always has access. In direct chats a user deletes only their own messages and either participant can pin or unpin messages. In text rooms, `MODERATE_MESSAGES` or `OWNER` can delete any message, and `PIN_MESSAGES` or `OWNER` can pin or unpin messages.

### Instance bootstrap and registration

On a fresh install (no users in the database) the server prints a single-use `owner_setup_token` to stdout: 16 random bytes with a 5-minute TTL. The first registration must supply it to become the `OWNER`. This prevents hijacking a new instance exposed to a public network. An expired token requires a restart to issue a new one.

```mermaid
flowchart TD
  R[Registration request] --> Q{Any users exist?}
  Q -- no --> T{Valid setup token?}
  T -- yes --> O[Create OWNER]
  T -- no --> X[Reject]
  Q -- yes --> I{INVITE_ONLY_SIGN_UP}
  I -- off --> U[Create user]
  I -- on --> C{Valid invite code?}
  C -- yes --> U
  C -- no --> X
```

`INVITE_ONLY_SIGN_UP` defaults to `true`. It can be set through the environment or toggled in the admin settings by users with `MANAGE_SETTINGS` (or the `OWNER`). Invites are created with `MANAGE_INVITES`, are single-use, expire after a configurable TTL and can be bound to an email address.

Invite rules:

- The server allows one active invite per email address; the check and the insert run in one transaction.
- The server returns the invite code and sign-up link only while the invite is active. Used, revoked and expired invites omit both.
- An invite bound to an email can be sent by email only when SMTP is configured and `APP_URL` is set. The link in the message is built from `APP_URL` only, never from request headers, so a forged `Host` or `Origin` cannot redirect invite codes.
- If sending fails on creation, the invite is kept and the response carries a warning so the link can be shared manually.
- Resending is limited by a cooldown. The server claims the send slot atomically before sending and restores it when sending fails.

### Data protection

- **Messages at rest**: text is stored as an AES-256-GCM secret box. Search tokens are HMAC-SHA256 trigrams. Both keys are derived from `MASTER_KEY` with HKDF-SHA256. Plaintext chat bodies are never stored. This protects database backups and disk dumps that are obtained without the server environment.
- **Drafts at rest**: composer text is a separate secret box (`chat-draft`). It is not indexed for search. Plaintext drafts are never stored.
- **Two-factor**: the TOTP secret is a secret box. The recovery-code HMAC key is wrapped with `MASTER_KEY`; rotating the master key leaves the code hashes in place.
- **Stored files**: attachments, avatars and other uploads are not encrypted by the app. Encryption is the operator's job at the storage layer (for example LUKS or S3 server-side encryption).
- **Voice and video**: WebRTC through the Mediasoup SFU, encrypted in transit with DTLS-SRTP.
- **Web Push**: optional, for direct messages. Payloads are encrypted for the browser subscription, so push services cannot read them. The payload carries a plaintext preview so the OS can render the notification; the server and the recipient device can see it. VAPID keys live on disk next to SQLite and are protected by `MASTER_KEY`. Operators may mount their own `vapid.json`.
- **Key rotation**: see [Key rotation](backend/KEY_ROTATION.md).
- **File secrets**: `MASTER_KEY`, `JWT_SECRET`, `SMTP_PASS`, `S3_ACCESS_KEY_ID` and `S3_ACCESS_KEY` may be supplied as `NAME_FILE` paths. The process reads the file at startup. It rejects an empty file and a name that is set both as a value and as a file.
- **User email**: treated as PII. General HTTP, WebSocket and entity-sync user payloads use `userSafeSchema` / `GetUserSafeDto` (PII omitted). Self auth/profile and admin `user-management` responses use `userFullSchema` / `GetUserFullDto` (includes email).

### Authentication

- Sessions are JWTs delivered in secure HTTP cookies. Tokens expire on the server together with their cookies; refresh is sliding.
- A per-user session version lets password changes, 2FA changes, anonymize and delete end all sessions and live connections at once.
- Passwords are stored as Argon2 hashes. Password recovery uses emailed one-time codes. See [Password recovery](PASSWORD_RECOVERY.md).
- Email verification uses hashed one-time codes for registration and email updates when SMTP is configured. Security notifications go only to a verified address. An unverified address does not restrict access. See [Email verification](EMAIL_VERIFICATION.md).
- Two-factor authentication (TOTP RFC 6238) protects accounts with authenticator apps and hashed recovery codes. See [Two-factor authentication](TWO_FACTOR.md).
- An account with `deletedAt` set cannot log in, refresh a session, open a socket or recover its password. See [User management](USER_MANAGEMENT.md).
- The first deploy with session versions signs out all active sessions once.

```mermaid
flowchart TD
  R[Request / socket connect / refresh] --> V{Valid signature and unexpired?}
  V -- no --> X[Reject: 401]
  V -- yes --> U[Load user row]
  U --> D{Deleted, or session version mismatch?}
  D -- yes --> X
  D -- no --> OK[Allow]
```

## In scope

- Unauthenticated access to private rooms, message streams or user details.
- Authentication or authorization bypass, such as impersonation, forged JWT cookies, or using an expired or revoked token.
- Bypassing the `OWNER` bootstrap token, or claiming `OWNER` after the initial setup.
- Bypassing invite-only registration: missing, reused, expired or revoked codes, or ignoring email binding.
- Creating, revoking or listing invites without `MANAGE_INVITES`.
- Privilege escalation: assigning roles without `MANAGE_ROLES`, or modifying or claiming the `OWNER` account.
- Cross-user manipulation: editing another user's message, deleting messages without `OWNER` or `MODERATE_MESSAGES`, deleting another user's direct message with any role.
- Reading a private room without being an allowed user, having an allowed role or being the `OWNER`.
- Cryptographic flaws in message encryption or key derivation, such as IV reuse or ciphertext manipulation that passes GCM checks.
- Path traversal or arbitrary file read/write in avatar upload and streaming (local or S3 storage).
- Unsafe attachment serving: the sniffed MIME type, inline allowlist, `nosniff`, restrictive CSP, same-origin resource policy and `404` for every access denial must hold. Client video posters are untrusted images with size, type and pixel limits; a bad poster must not fail the upload.
- Remote code execution and SQL injection.
- Application-level DoS through resource exhaustion or asymmetric workloads, such as image bombs or leaks triggered by malformed payloads.

## Out of scope

These are not accepted as High or Critical:

- Attacks that require physical, root or shell access to the host or container.
- Intercepting the `OWNER` setup token from the console or container logs (host access already means full compromise).
- Data access gained by obtaining host environment variables (`MASTER_KEY`, `JWT_SECRET`, database credentials).
- Actions that a permission intentionally allows, such as deleting a room (`MANAGE_ROOMS`), moderating text room messages (`MODERATE_MESSAGES`), managing users, invites or settings.
- Missing TLS when the operator did not configure a reverse proxy. Production deployments are expected to use HTTPS.
- Weak operator-chosen secrets, such as a trivial `MASTER_KEY` or `JWT_SECRET`.
- DoS from network saturation or ordinary media bandwidth limits, without a software vulnerability.
- Unencrypted stored assets (see Data protection).
- Image metadata (EXIF/GPS) is kept unless an admin enables stripping, which applies only to new uploads.
- `ffmpeg` is not shipped in the runtime image. A mounted binary, its updates and its license are the operator's responsibility, and a client-supplied poster is not evidence of the video contents.

## Severity

CVSS is scored in the context of this threat model.

- **Critical / High**: unauthenticated remote access, authentication bypass, bypassing the `OWNER` setup token, registration bypass under invite-only mode, remote code execution, decrypting messages without the key, or escalating from a regular user to `Admin` / `OWNER`.
- **Medium / Low**: minor permission anomalies within the same privilege level, or issues that need already compromised administrative credentials.

## Reporting

Report vulnerabilities privately through **GitHub Security Advisories** on the repository, not through public issues. Include reproduction steps, the assumed attacker level (unauthenticated, or the user role), and a proof of concept that shows an impact beyond the intended user capabilities.

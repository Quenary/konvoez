export enum EPermission {
  MANAGE_SETTINGS = 'MANAGE_SETTINGS',
  MANAGE_INVITES = 'MANAGE_INVITES',
  MANAGE_USERS = 'MANAGE_USERS',
  MANAGE_ROLES = 'MANAGE_ROLES',
  MANAGE_ROOMS = 'MANAGE_ROOMS',
  SEND_MESSAGES = 'SEND_MESSAGES',
  MODERATE_MESSAGES = 'MODERATE_MESSAGES',
  USE_ATTACHMENTS = 'USE_ATTACHMENTS',
  CONNECT_VOICE = 'CONNECT_VOICE',
  MENTION_EVERYONE = 'MENTION_EVERYONE',
  MOVE_MEMBERS = 'MOVE_MEMBERS',
  PIN_MESSAGES = 'PIN_MESSAGES',
}

export const DEFAULT_USER_PERMISSIONS: readonly EPermission[] = [
  EPermission.SEND_MESSAGES,
  EPermission.CONNECT_VOICE,
  EPermission.USE_ATTACHMENTS,
  EPermission.PIN_MESSAGES,
] as const;

export const DEFAULT_MODERATOR_PERMISSIONS: readonly EPermission[] = [
  EPermission.SEND_MESSAGES,
  EPermission.CONNECT_VOICE,
  EPermission.USE_ATTACHMENTS,
  EPermission.MODERATE_MESSAGES,
  EPermission.MANAGE_ROOMS,
  EPermission.MENTION_EVERYONE,
  EPermission.MOVE_MEMBERS,
  EPermission.PIN_MESSAGES,
] as const;

export const ALL_PERMISSIONS: readonly EPermission[] = Object.values(
  EPermission,
) as EPermission[];

export enum ERoomType {
  TEXT = 'TEXT',
  VOICE = 'VOICE',
}

export enum EVoiceSessionType {
  GROUP_ROOM = 'GROUP_ROOM',
  DIRECT_CALL = 'DIRECT_CALL',
}

export enum ESettingKey {
  ICE_SERVERS = 'ICE_SERVERS',
  INVITE_ONLY_SIGN_UP = 'INVITE_ONLY_SIGN_UP',
  PASSWORD_RECOVERY_CODE_TTL = 'PASSWORD_RECOVERY_CODE_TTL',
  VAPID_EMAIL = 'VAPID_EMAIL',
  ATTACHMENTS_ENABLED = 'ATTACHMENTS_ENABLED',
  ATTACHMENTS_MAX_FILE_SIZE = 'ATTACHMENTS_MAX_FILE_SIZE',
  ATTACHMENTS_MAX_FILES_PER_MESSAGE = 'ATTACHMENTS_MAX_FILES_PER_MESSAGE',
  ATTACHMENTS_STRIP_IMAGE_METADATA = 'ATTACHMENTS_STRIP_IMAGE_METADATA',
  ATTACHMENTS_KEEP_DAYS = 'ATTACHMENTS_KEEP_DAYS',
  VOICE_MAX_BITRATE_KBPS = 'VOICE_MAX_BITRATE_KBPS',
  STREAM_MAX_BITRATE_KBPS = 'STREAM_MAX_BITRATE_KBPS',
  APP_URL = 'APP_URL',
  MAX_PINNED_MESSAGES = 'MAX_PINNED_MESSAGES',
}

export enum EAttachmentStatus {
  PENDING = 'PENDING',
  ATTACHED = 'ATTACHED',
  DELETED = 'DELETED',
}

export enum EAttachmentKind {
  IMAGE = 'IMAGE',
  VIDEO = 'VIDEO',
  AUDIO = 'AUDIO',
  FILE = 'FILE',
}

export enum EMessageKind {
  DEFAULT = 'DEFAULT',
  MESSAGE_PINNED = 'MESSAGE_PINNED',
}

export enum EChatEvent {
  JOIN = 'join',
  LEAVE = 'leave',
  MESSAGE_CREATED = 'message-created',
  MESSAGE_EDITED = 'message-edited',
  MESSAGE_DELETED = 'message-deleted',
  MESSAGE_REACTION_UPDATED = 'message-reaction-updated',
  MESSAGE_PINNED = 'message-pinned',
  MESSAGE_UNPINNED = 'message-unpinned',
  MESSAGES_UNPINNED_ALL = 'messages-unpinned-all',
  USER_TYPING = 'user-typing',
  UNREAD_COUNTS_CHANGED = 'unread-counts-changed',
  MESSAGES_READ = 'messages-read',
  DRAFT_UPDATED = 'draft-updated',
  PINNED_CHATS_CHANGED = 'pinned-chats-changed',
  UNREAD_MARKS_CHANGED = 'unread-marks-changed',
  ERROR = 'error',
}

export enum EVoiceRoomEvent {
  JOIN_ROOM = 'join-room',
  LEAVE_ROOM = 'leave-room',
  PEER_JOINED = 'peer-joined',
  PEER_LEFT = 'peer-left',
  /** Server ended the session (e.g. group room deleted). */
  ROOM_CLOSED = 'room-closed',
  /**
   * Get existing peers of all rooms to sync frontend state
   */
  GET_ALL_PEERS = 'get-all-peers',
  /**
   * Existing peers in current room.
   * Emits room's users to joined user and triggers initial signaling.
   */
  PEERS_ON_JOIN = 'peers-on-join',
  GET_RTP_CAPABILITIES = 'get-rtp-capabilities',
  CREATE_TRANSPORT = 'create-transport',
  CONNECT_TRANSPORT = 'connect-transport',
  PRODUCE = 'produce',
  PRODUCER_CREATED = 'producer-created',
  PRODUCER_CLOSED = 'producer-closed',
  /** Producer uplink score (0-10) emitted to the producing socket. */
  PRODUCER_SCORE = 'producer-score',
  CLOSE_PRODUCER = 'close-producer',
  CONSUME = 'consume',
  CLOSE_CONSUMER = 'close-consumer',
  PAUSE_CONSUMER = 'pause-consumer',
  RESUME_CONSUMER = 'resume-consumer',
  SET_CONSUMER_LAYERS = 'set-consumer-layers',
  CONSUMER_CLOSED = 'consumer-closed',
  SET_MUTE_STATE = 'set-mute-state',
  PEER_MUTE_CHANGED = 'peer-mute-changed',
  /** Asks whether this socket is still a participant of its voice session. */
  SESSION_CHECK = 'session-check',
  /** Restarts ICE on a transport after network loss; returns new ICE parameters. */
  RESTART_ICE = 'restart-ice',
  MOVE_MEMBER = 'voice:move-member',
  MOVED = 'voice:moved',
  DISCONNECT_MEMBER = 'voice:disconnect-member',
  DISCONNECTED = 'voice:disconnected',
  ERROR = 'error',
}

/** Events every socket gateway handles. */
export enum ESocketEvent {
  /** Liveness probe acknowledged by the server, used after app resume. */
  PING = 'app:ping',
}

export enum EDirectCallEvent {
  CALL_INITIATE = 'call:initiate',
  CALL_INCOMING = 'call:incoming',
  CALL_ACCEPT = 'call:accept',
  CALL_ACCEPTED = 'call:accepted',
  CALL_REJECT = 'call:reject',
  CALL_REJECTED = 'call:rejected',
  CALL_HANGUP = 'call:hangup',
  CALL_ENDED = 'call:ended',
  CALL_ANSWERED_ELSEWHERE = 'call:answered-elsewhere',
  CALL_GET_ACTIVE = 'call:get-active',
}

export enum EEntitySyncEvent {
  USER_CREATED = 'user-created',
  USER_UPDATED = 'user-updated',
  USER_DELETED = 'user-deleted',
  ROOM_CREATED = 'room-created',
  ROOM_UPDATED = 'room-updated',
  ROOM_DELETED = 'room-deleted',
  VOICE_ROOM_PEER_JOINED = 'voice-room-peer-joined',
  VOICE_ROOM_PEER_LEFT = 'voice-room-peer-left',
  VOICE_ROOM_PEER_MUTED = 'voice-room-peer-muted',
  USER_PRESENCE_CHANGED = 'user-presence-changed',
  USER_PRESENCE_SNAPSHOT = 'user-presence-snapshot',
  ROLES_CHANGED = 'roles-changed',
  ERROR = 'error',
}

export enum ENotificationsEvent {
  NOTIFICATION = 'notification',
  NOTIFICATION_DISMISS = 'notification.dismiss',
  NOTIFICATION_UPDATE = 'notification.update',
}

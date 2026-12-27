export type VideoSource =
  | 'youtube'
  | 'tiktok'
  | 'instagram'
  | 'twitter'
  | 'vk'
  | 'rutube'
  | 'vimeo'
  | 'twitch'
  | 'dailymotion'
  | 'direct'
  | 'generic';

export type VideoKind = 'embed' | 'direct' | 'iframe';
export type PlayerName = 'youtube' | 'vimeo' | 'twitch' | 'dailymotion';

export interface VideoInfo {
  /** Unique playback id. Changes when the host switches the video or playlist item. */
  id: string;
  /** Original normalized link pasted by the host. */
  webpageUrl: string;
  source: VideoSource;
  kind: VideoKind;
  title: string;
  author: string | null;
  thumbnail: string | null;
  duration: number | null;
  /** Player URL for react-player (kind === 'embed'). */
  player?: PlayerName;
  playerUrl?: string;
  /** Same-origin proxy URL (kind === 'direct'). */
  streamUrl?: string;
  mimeType?: string;
  isHls?: boolean;
  /** Embed URL for the best-effort iframe fallback (kind === 'iframe'). */
  embedUrl?: string;
  /** false for third-party iframes we cannot control (sync only on load/reload). */
  controllable: boolean;
  isLive?: boolean;
  /** Playlist items, each one is a complete playable VideoInfo (without nested playlist). */
  playlist?: VideoInfo[];
  playlistIndex?: number;
  playlistTitle?: string;
}

export interface PlaybackState {
  playing: boolean;
  /** Position in seconds at `updatedAt`. */
  position: number;
  /** Server timestamp (ms) when this state was produced. */
  updatedAt: number;
  rate: number;
  /** Increments on every playback state change. */
  revision: number;
  /** Whether subtitles/captions are shown. */
  subtitles?: boolean;
}

export interface PublicUser {
  id: string;
  name: string;
  color: string;
  joinedAt: number;
}

export interface ChatReplyRef {
  id: string;
  name: string;
  text: string;
}

export interface ChatMessage {
  id: string;
  kind: 'user' | 'system';
  userId?: string;
  name?: string;
  color?: string;
  text: string;
  at: number;
  /** Quoted message the author replied to. */
  replyTo?: ChatReplyRef;
  /** Name of the author when the message was forwarded. */
  forwardedFrom?: string;
  /** Emoji → ids of members who reacted. */
  reactions?: Record<string, string[]>;
  /** Uploaded image URL (served by /api/uploads). */
  imageUrl?: string;
}

export interface RoomState {
  code: string;
  hostId: string | null;
  users: PublicUser[];
  video: VideoInfo | null;
  playback: PlaybackState;
  messages: ChatMessage[];
  serverTime: number;
}

export type Failure = { ok: false; error: string; code?: string };
export type JoinAck =
  | { ok: true; code: string; selfId: string; token: string; state: RoomState }
  | Failure;
export type ActionAck = { ok: true } | Failure;

export interface ServerToClientEvents {
  'room:users': (payload: { users: PublicUser[]; hostId: string | null }) => void;
  'room:video': (payload: { video: VideoInfo; playback: PlaybackState; serverTime: number }) => void;
  'room:playback': (payload: { playback: PlaybackState; serverTime: number }) => void;
  'room:chat': (message: ChatMessage) => void;
  'room:chat:update': (message: ChatMessage) => void;
  'room:chat:typing': (payload: { userId: string; name: string; typing: boolean }) => void;
  'room:voice': (payload: { users: string[] }) => void;
  'voice:offer': (payload: { from: string; sdp: any }) => void;
  'voice:answer': (payload: { from: string; sdp: any }) => void;
  'voice:ice': (payload: { from: string; candidate: any }) => void;
  'room:error': (payload: { message: string; code?: string }) => void;
  'player:reaction': (payload: { emoji: string; userId: string; name: string; at: number }) => void;
}

export interface ClientToServerEvents {
  'room:create': (payload: { name?: string }, ack: (res: JoinAck) => void) => void;
  'room:join': (payload: { code: string; name?: string }, ack: (res: JoinAck) => void) => void;
  'room:rejoin': (payload: { code: string; token: string }, ack: (res: JoinAck) => void) => void;
  'room:leave': (payload: Record<string, never> | undefined, ack?: (res: ActionAck) => void) => void;
  'video:load': (payload: { url: string }, ack: (res: ActionAck) => void) => void;
  'playlist:go': (payload: { index: number }, ack: (res: ActionAck) => void) => void;
  'player:play': (payload: { position: number }, ack?: (res: ActionAck) => void) => void;
  'player:pause': (payload: { position: number }, ack?: (res: ActionAck) => void) => void;
  'player:seek': (payload: { position: number }, ack?: (res: ActionAck) => void) => void;
  'player:ended': (payload: Record<string, never> | undefined, ack?: (res: ActionAck) => void) => void;
  'player:reload': (payload: Record<string, never> | undefined, ack?: (res: ActionAck) => void) => void;
  'chat:send': (
    payload: { text: string; replyToId?: string; forwardId?: string; imageUrl?: string },
    ack: (res: ActionAck) => void,
  ) => void;
  'chat:react': (payload: { messageId: string; emoji: string }, ack?: (res: ActionAck) => void) => void;
  'chat:typing': (payload: { typing: boolean }, ack?: (res: ActionAck) => void) => void;
  'player:reaction': (payload: { emoji: string }, ack?: (res: ActionAck) => void) => void;
  'player:subtitles': (payload: { enabled: boolean }, ack?: (res: ActionAck) => void) => void;
  'voice:join': (payload: Record<string, never> | undefined, ack?: (res: ActionAck) => void) => void;
  'voice:leave': (payload: Record<string, never> | undefined, ack?: (res: ActionAck) => void) => void;
  'voice:offer': (payload: { to: string; sdp: any }, ack?: (res: ActionAck) => void) => void;
  'voice:answer': (payload: { to: string; sdp: any }, ack?: (res: ActionAck) => void) => void;
  'voice:ice': (payload: { to: string; candidate: any }, ack?: (res: ActionAck) => void) => void;
}

export interface SocketData {
  roomCode?: string;
  userId?: string;
}

/** Extract endpoint response. */
export type ExtractResponse = { ok: true; video: VideoInfo } | Failure;

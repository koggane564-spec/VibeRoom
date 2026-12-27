import crypto from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { ExtractError, extractVideo } from './extract';
import { checkRateLimit } from './rate-limit';
import { humanizeYtdlpError, YtdlpError } from './ytdlp';
import type {
  ActionAck,
  ChatMessage,
  ClientToServerEvents,
  JoinAck,
  PlaybackState,
  PublicUser,
  RoomState,
  ServerToClientEvents,
  SocketData,
  VideoInfo,
} from '../types';

type IO = Server<ClientToServerEvents, ServerToClientEvents, any, SocketData>;
type Sock = Socket<ClientToServerEvents, ServerToClientEvents, any, SocketData>;

interface Member {
  id: string;
  name: string;
  color: string;
  joinedAt: number;
  token: string;
  socketId: string | null;
  connected: boolean;
}

interface Room {
  code: string;
  hostId: string | null;
  members: Map<string, Member>;
  video: VideoInfo | null;
  playback: PlaybackState;
  messages: ChatMessage[];
  createdAt: number;
  lastActivity: number;
  hostGraceTimer: ReturnType<typeof setTimeout> | null;
  cleanupTimer: ReturnType<typeof setTimeout> | null;
  removalTimers: Map<string, ReturnType<typeof setTimeout>>;
  voiceMembers: Set<string>;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_USERS = 20;
const MAX_ROOMS = 2000;
const HOST_GRACE_MS = 12_000;
const MEMBER_RESERVED_MS = 10 * 60 * 1000;
const ROOM_EMPTY_TTL_MS = 10 * 60 * 1000;
const MAX_MESSAGES = 120;
const REACTION_EMOJI = ['❤️', '😂', '😮', '😢', '🔥', '👏', '👍', '🤔', '💀', '🎉'];
const COLORS = ['#f472b6', '#a78bfa', '#38bdf8', '#34d399', '#fbbf24', '#fb7185', '#22d3ee', '#c084fc', '#4ade80', '#fb923c'];

const rooms = new Map<string, Room>();
let ioRef: IO | null = null;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function cleanName(raw: unknown): string {
  const name = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
  return name || `Гость ${crypto.randomInt(100, 999)}`;
}

function generateCode(): string {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    let code = '';
    for (let i = 0; i < 6; i += 1) code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  throw new Error('Не удалось создать уникальный код комнаты');
}

function freshPlayback(): PlaybackState {
  return { playing: false, position: 0, updatedAt: Date.now(), rate: 1, revision: 0 };
}

function fail(ack: ((res: any) => void) | undefined, error: string, code: string): void {
  if (typeof ack === 'function') ack({ ok: false, error, code });
}

function publicUsers(room: Room): PublicUser[] {
  return [...room.members.values()]
    .filter((m) => m.connected)
    .sort((a, b) => a.joinedAt - b.joinedAt)
    .map(({ id, name, color, joinedAt }) => ({ id, name, color, joinedAt }));
}

function roomState(room: Room): RoomState {
  return {
    code: room.code,
    hostId: room.hostId,
    users: publicUsers(room),
    video: room.video,
    playback: room.playback,
    messages: room.messages,
    serverTime: Date.now(),
  };
}

function broadcastUsers(room: Room) {
  ioRef?.to(room.code).emit('room:users', { users: publicUsers(room), hostId: room.hostId });
}

function pushMessage(room: Room, message: ChatMessage) {
  room.messages.push(message);
  if (room.messages.length > MAX_MESSAGES) room.messages.splice(0, room.messages.length - MAX_MESSAGES);
}

function pushSystem(room: Room, text: string): ChatMessage {
  const message: ChatMessage = {
    id: crypto.randomUUID(),
    kind: 'system',
    text,
    at: Date.now(),
  };
  pushMessage(room, message);
  return message;
}

function systemAll(room: Room, text: string) {
  const message = pushSystem(room, text);
  ioRef?.to(room.code).emit('room:chat', message);
}

/** Atomically update playback state and return the payload to broadcast. */
function commitPlayback(
  room: Room,
  patch: Partial<Pick<PlaybackState, 'playing' | 'position' | 'rate' | 'subtitles'>>,
): { playback: PlaybackState; serverTime: number } {
  const now = Date.now();
  const playback: PlaybackState = {
    ...room.playback,
    ...patch,
    updatedAt: now,
    revision: room.playback.revision + 1,
  };
  room.playback = playback;
  room.lastActivity = now;
  return { playback, serverTime: now };
}

function broadcastPlayback(room: Room, payload: { playback: PlaybackState; serverTime: number }) {
  ioRef?.to(room.code).emit('room:playback', payload);
}

function shortTitle(title: string): string {
  return title.length > 70 ? `${title.slice(0, 67)}…` : title;
}

function hostMember(room: Room): Member | null {
  return room.hostId ? room.members.get(room.hostId) || null : null;
}

function nextHostCandidate(room: Room, excludeId?: string): Member | null {
  return (
    [...room.members.values()]
      .filter((m) => m.connected && m.id !== excludeId)
      .sort((a, b) => a.joinedAt - b.joinedAt)[0] || null
  );
}

function scheduleCleanup(room: Room, delay = ROOM_EMPTY_TTL_MS) {
  if (room.cleanupTimer) return;
  room.cleanupTimer = setTimeout(() => {
    room.cleanupTimer = null;
    if (publicUsers(room).length === 0) {
      rooms.delete(room.code);
    } else {
      // Someone came back; nothing to clean.
    }
  }, delay);
  room.cleanupTimer.unref?.();
}

function ensureHost(room: Room): Member | null {
  if (room.hostId && room.members.has(room.hostId)) return room.members.get(room.hostId)!;
  const next = nextHostCandidate(room);
  room.hostId = next?.id ?? null;
  return next;
}

interface Ctx {
  room: Room;
  member: Member;
}

function getCtx(socket: Sock): Ctx | null {
  const code = socket.data.roomCode;
  const userId = socket.data.userId;
  if (!code || !userId) return null;
  const room = rooms.get(code);
  if (!room) return null;
  const member = room.members.get(userId);
  if (!member || member.socketId !== socket.id || !member.connected) return null;
  return { room, member };
}

function attachSocket(socket: Sock, room: Room, member: Member) {
  socket.join(room.code);
  socket.data.roomCode = room.code;
  socket.data.userId = member.id;
  member.socketId = socket.id;
  member.connected = true;
  if (room.cleanupTimer) {
    clearTimeout(room.cleanupTimer);
    room.cleanupTimer = null;
  }
  const pendingRemoval = room.removalTimers.get(member.id);
  if (pendingRemoval) {
    clearTimeout(pendingRemoval);
    room.removalTimers.delete(member.id);
    room.lastActivity = Date.now();
  }
}

function createMember(room: Room, name: unknown, socketId: string): Member {
  const member: Member = {
    id: crypto.randomUUID(),
    name: cleanName(name),
    color: COLORS[room.members.size % COLORS.length],
    joinedAt: Date.now(),
    token: crypto.randomBytes(24).toString('base64url'),
    socketId,
    connected: true,
  };
  room.members.set(member.id, member);
  return member;
}

/** Remove a member and transfer host duties if needed. Used for explicit leave. */
function removeMember(room: Room, member: Member, announce = true) {
  if (room.hostId === member.id && room.hostGraceTimer) {
    clearTimeout(room.hostGraceTimer);
    room.hostGraceTimer = null;
  }
  const pending = room.removalTimers.get(member.id);
  if (pending) {
    clearTimeout(pending);
    room.removalTimers.delete(member.id);
  }
  if (member.socketId) {
    const s = ioRef?.sockets.sockets.get(member.socketId);
    if (s) {
      s.leave(room.code);
      s.data = {};
    }
  }
  room.members.delete(member.id);

  if (room.hostId === member.id) {
    const next = nextHostCandidate(room);
    room.hostId = next?.id ?? null;
    if (next) {
      systemAll(room, `${member.name} покинул комнату. Новый хост — ${next.name}.`);
    } else if (announce) {
      systemAll(room, `${member.name} покинул комнату.`);
    }
  } else if (announce) {
    systemAll(room, `${member.name} покинул комнату.`);
  }

  broadcastUsers(room);
  if (publicUsers(room).length === 0) scheduleCleanup(room);
}

function releaseSocketRoom(socket: Sock, announce: boolean) {
  const ctx = getCtx(socket);
  if (!ctx) {
    socket.data = {};
    return;
  }
  if (announce) removeMember(ctx.room, ctx.member, true);
  socket.leave(ctx.room.code);
  socket.data = {};
}

function handleDisconnect(socket: Sock) {
  const ctx = getCtx(socket);
  if (!ctx) return;
  const { room, member } = ctx;
  member.connected = false;
  member.socketId = null;
  room.lastActivity = Date.now();
  broadcastUsers(room);

  if (room.hostId === member.id) {
    if (room.hostGraceTimer) clearTimeout(room.hostGraceTimer);
    room.hostGraceTimer = setTimeout(() => {
      room.hostGraceTimer = null;
      const currentHost = hostMember(room);
      if (currentHost && currentHost.connected) return;
      const next = nextHostCandidate(room, member.id);
      if (next) {
        room.hostId = next.id;
        systemAll(room, `Хост переподключился не был. Новый хост — ${next.name}.`);
      } else {
        room.hostId = null;
      }
      broadcastUsers(room);
    }, HOST_GRACE_MS);
    room.hostGraceTimer.unref?.();
  }

  const existing = room.removalTimers.get(member.id);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    room.removalTimers.delete(member.id);
    if (member.connected) return;
    if (room.members.get(member.id) === member) room.members.delete(member.id);
    if (room.hostId === member.id) {
      const next = nextHostCandidate(room);
      room.hostId = next?.id ?? null;
      broadcastUsers(room);
    }
  }, MEMBER_RESERVED_MS);
  timer.unref?.();
  room.removalTimers.set(member.id, timer);

  if (publicUsers(room).length === 0) scheduleCleanup(room);
}

function sanitizePosition(room: Room, raw: unknown): number {
  let position = Number(raw);
  if (!Number.isFinite(position) || position < 0) position = 0;
  const duration = room.video?.duration;
  if (duration && Number.isFinite(duration)) position = Math.min(position, duration);
  return Math.round(position * 1000) / 1000;
}

function toUserError(error: unknown): { message: string; code: string } {
  if (error instanceof ExtractError) return { message: error.message, code: error.code };
  if (error instanceof YtdlpError) return { message: humanizeYtdlpError(error), code: 'EXTRACT_FAILED' };
  console.error('[socket] unexpected extraction error', error);
  return { message: 'Не удалось обработать ссылку. Попробуйте ещё раз.', code: 'INTERNAL_ERROR' };
}

function playlistItemPlayable(item: VideoInfo | undefined): boolean {
  return Boolean(item && item.kind && (item.playerUrl || item.streamUrl || item.embedUrl));
}

/**
 * Switch the room to playlist[index]. YouTube playlists arrive fully resolved
 * (no extra yt-dlp runs); unknown items get resolved lazily.
 */
async function activatePlaylistIndex(
  room: Room,
  index: number,
  options: { expectedVideoId?: string } = {},
): Promise<{ ok: true } | { ok: false; error: string; code: string }> {
  const current = room.video;
  if (!current?.playlist?.length) return { ok: false, error: 'В текущем видео нет плейлиста.', code: 'NO_PLAYLIST' };
  if (!Number.isInteger(index) || index < 0 || index >= current.playlist.length) {
    return { ok: false, error: 'Не удалось найти этот пункт плейлиста.', code: 'BAD_INDEX' };
  }
  const playlist = current.playlist;
  const playlistTitle = current.playlistTitle;
  const item = playlist[index];
  const expectedId = options.expectedVideoId ?? current.id;

  let base: VideoInfo;
  if (playlistItemPlayable(item)) {
    base = item;
  } else {
    try {
      base = await extractVideo(item.webpageUrl, { noPlaylist: true });
    } catch (error) {
      const info = toUserError(error);
      return { ok: false, error: info.message, code: info.code };
    }
  }
  // The host could have switched the video while we were extracting.
  if (!rooms.has(room.code) || room.video?.id !== expectedId) {
    return { ok: false, error: 'Видео уже сменили.', code: 'STALE' };
  }
  const video: VideoInfo = {
    ...base,
    id: base.id && base.id !== current.id ? base.id : crypto.randomBytes(8).toString('hex'),
    playlist,
    playlistIndex: index,
    playlistTitle,
    webpageUrl: current.webpageUrl,
  };
  room.video = video;
  const payload = commitPlayback(room, { playing: true, position: 0, rate: 1 });
  ioRef?.to(room.code).emit('room:video', { video, ...payload });
  systemAll(room, `Включено: «${shortTitle(video.title)}» (${index + 1}/${playlist.length})`);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Socket.IO wiring
// ---------------------------------------------------------------------------

export function attachSocketServer(httpServer: HttpServer): IO {
  const io: IO = new Server<ClientToServerEvents, ServerToClientEvents, any, SocketData>(httpServer, {
    path: '/socket.io',
    serveClient: false,
    pingInterval: 20_000,
    pingTimeout: 25_000,
    maxHttpBufferSize: 1_000_000,
  });
  ioRef = io;

  io.on('connection', (socket: Sock) => {
    // ---- Create a room ----------------------------------------------------
    socket.on('room:create', (payload, ack) => {
      const done = typeof ack === 'function' ? ack : () => undefined;
      try {
        releaseSocketRoom(socket, true);
        if (rooms.size >= MAX_ROOMS) {
          done({ ok: false, error: 'Сервер перегружен. Попробуйте позже.', code: 'SERVER_BUSY' });
          return;
        }
        const code = generateCode();
        const now = Date.now();
        const room: Room = {
          code,
          hostId: null,
          members: new Map(),
          video: null,
          playback: freshPlayback(),
          messages: [],
          createdAt: now,
          lastActivity: now,
          hostGraceTimer: null,
          cleanupTimer: null,
          removalTimers: new Map(),
          voiceMembers: new Set(),
        };
        const member = createMember(room, payload?.name, socket.id);
        room.hostId = member.id;
        rooms.set(code, room);
        attachSocket(socket, room, member);
        pushSystem(room, 'Комната создана. Пригласите друзей и вставьте первую ссылку.');
        done({ ok: true, code, selfId: member.id, token: member.token, state: roomState(room) });
      } catch (error) {
        console.error('[room:create]', error);
        done({ ok: false, error: 'Не удалось создать комнату. Попробуйте ещё раз.', code: 'CREATE_FAILED' });
      }
    });

    // ---- Join by code -----------------------------------------------------
    socket.on('room:join', (payload, ack) => {
      const done = typeof ack === 'function' ? ack : () => undefined;
      const code = String(payload?.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        done({ ok: false, error: 'Комната не найдена. Проверьте код или попросите новую ссылку.', code: 'ROOM_NOT_FOUND' });
        return;
      }
      if (publicUsers(room).length >= MAX_USERS) {
        done({ ok: false, error: `В комнате уже максимум участников (${MAX_USERS}).`, code: 'ROOM_FULL' });
        return;
      }
      try {
        releaseSocketRoom(socket, true);
        const member = createMember(room, payload?.name, socket.id);
        attachSocket(socket, room, member);
        const host = ensureHost(room);
        if (!host) {
          room.hostId = member.id;
        }
        const joinMessage = pushSystem(room, `${member.name} присоединился к комнате.`);
        room.lastActivity = Date.now();
        done({ ok: true, code: room.code, selfId: member.id, token: member.token, state: roomState(room) });
        socket.to(room.code).emit('room:chat', joinMessage);
        broadcastUsers(room);
      } catch (error) {
        console.error('[room:join]', error);
        done({ ok: false, error: 'Не удалось войти в комнату. Попробуйте ещё раз.', code: 'JOIN_FAILED' });
      }
    });

    // ---- Reconnect after refresh / network drop ---------------------------
    socket.on('room:rejoin', (payload, ack) => {
      const done = typeof ack === 'function' ? ack : () => undefined;
      const code = String(payload?.code || '').trim().toUpperCase();
      const token = String(payload?.token || '');
      const room = rooms.get(code);
      if (!room) {
        done({ ok: false, error: 'Комната больше не существует. Создайте новую.', code: 'ROOM_NOT_FOUND' });
        return;
      }
      const member = [...room.members.values()].find((m) => m.token === token);
      if (!member) {
        done({ ok: false, error: 'Сессия комнаты устарела. Войдите заново.', code: 'INVALID_TOKEN' });
        return;
      }
      try {
        releaseSocketRoomExcept(socket, room.code);
        // If the same token is open in another tab, detach that tab from the room.
        if (member.socketId && member.socketId !== socket.id) {
          const oldSocket = io.sockets.sockets.get(member.socketId);
          if (oldSocket) {
            oldSocket.leave(room.code);
            oldSocket.data = {};
            oldSocket.emit('room:error', {
              message: 'Комната открыта в другой вкладке или на другом устройстве.',
              code: 'DUPLICATE_TAB',
            });
          }
        }
        attachSocket(socket, room, member);
        if (room.hostGraceTimer && room.hostId === member.id) {
          clearTimeout(room.hostGraceTimer);
          room.hostGraceTimer = null;
        }
        if (!room.hostId || !room.members.has(room.hostId)) {
          room.hostId = member.id;
          systemAll(room, `${member.name} теперь хост комнаты.`);
        }
        room.lastActivity = Date.now();
        done({ ok: true, code: room.code, selfId: member.id, token: member.token, state: roomState(room) });
        broadcastUsers(room);
      } catch (error) {
        console.error('[room:rejoin]', error);
        done({ ok: false, error: 'Не удалось восстановить сессию комнаты.', code: 'REJOIN_FAILED' });
      }
    });

    // ---- Explicit leave ---------------------------------------------------
    socket.on('room:leave', (_payload, ack) => {
      const ctx = getCtx(socket);
      if (ctx) removeMember(ctx.room, ctx.member, true);
      else releaseSocketRoom(socket, false);
      if (typeof ack === 'function') ack({ ok: true });
    });

    // ---- Change the video (host only) -------------------------------------
    socket.on('video:load', async (payload, ack) => {
      const done = typeof ack === 'function' ? ack : () => undefined;
      const ctx = getCtx(socket);
      if (!ctx) {
        done({ ok: false, error: 'Вы не в комнате.', code: 'NOT_IN_ROOM' });
        return;
      }
      const { room, member } = ctx;
      if (room.hostId !== member.id) {
        done({ ok: false, error: 'Менять видео может только хост комнаты.', code: 'NOT_HOST' });
        return;
      }
      if (!checkRateLimit(`video:${member.id}`, 12, 60_000)) {
        done({ ok: false, error: 'Слишком часто меняете видео. Подождите минуту.', code: 'RATE_LIMITED' });
        return;
      }
      const rawUrl = typeof payload?.url === 'string' ? payload.url : '';
      if (!rawUrl.trim()) {
        done({ ok: false, error: 'Вставьте ссылку на видео.', code: 'EMPTY_URL' });
        return;
      }
      try {
        const video = await extractVideo(rawUrl);
        if (!rooms.has(room.code)) {
          done({ ok: false, error: 'Комната больше не существует.', code: 'ROOM_NOT_FOUND' });
          return;
        }
        if (room.hostId !== member.id) {
          done({ ok: false, error: 'Роль хоста изменилась. Попробуйте снова.', code: 'NOT_HOST' });
          return;
        }
        room.video = video;
        // Start paused: the host presses Play when ready (and autoplay never gets blocked).
        const playback = commitPlayback(room, { playing: false, position: 0, rate: 1 });
        io.to(room.code).emit('room:video', { video, ...playback });
        systemAll(room, `${member.name} включил${video.playlist?.length ? ' плейлист' : ''}: «${shortTitle(video.title)}»`);
        done({ ok: true });
      } catch (error) {
        const info = toUserError(error);
        done({ ok: false, error: info.message, code: info.code });
      }
    });

    // ---- Playlist navigation (host only) ----------------------------------
    socket.on('playlist:go', async (payload, ack) => {
      const done = typeof ack === 'function' ? ack : () => undefined;
      const ctx = getCtx(socket);
      if (!ctx) {
        done({ ok: false, error: 'Вы не в комнате.', code: 'NOT_IN_ROOM' });
        return;
      }
      const { room, member } = ctx;
      if (room.hostId !== member.id) {
        done({ ok: false, error: 'Переключать видео может только хост комнаты.', code: 'NOT_HOST' });
        return;
      }
      const index = Number(payload?.index);
      const result = await activatePlaylistIndex(room, index);
      done(result.ok ? { ok: true } : { ok: false, error: result.error, code: result.code });
    });

    // ---- Playback controls (host only) ------------------------------------
    const playbackAction = (
      action: 'play' | 'pause' | 'seek',
    ): ((payload: { position: number }, ack?: (res: ActionAck) => void) => void) => {
      return (payload, ack) => {
        const ctx = getCtx(socket);
        if (!ctx) {
          fail(ack, 'Вы не в комнате.', 'NOT_IN_ROOM');
          return;
        }
        const { room, member } = ctx;
        if (room.hostId !== member.id) {
          fail(ack, 'Управлять воспроизведением может только хост комнаты.', 'NOT_HOST');
          return;
        }
        if (!room.video) {
          fail(ack, 'Сейчас нет видео.', 'NO_VIDEO');
          return;
        }
        let position = sanitizePosition(room, payload?.position);
        if (action === 'play') {
          // If playback reached the end, start from the beginning.
          if (room.video.duration && position >= room.video.duration - 0.25) position = 0;
          const result = commitPlayback(room, { playing: true, position });
          broadcastPlayback(room, result);
        } else if (action === 'pause') {
          const result = commitPlayback(room, { playing: false, position });
          broadcastPlayback(room, result);
        } else {
          const result = commitPlayback(room, { position });
          broadcastPlayback(room, result);
        }
        if (typeof ack === 'function') ack({ ok: true });
      };
    };

    socket.on('player:play', playbackAction('play'));
    socket.on('player:pause', playbackAction('pause'));
    socket.on('player:seek', playbackAction('seek'));

    // ---- Natural end of the video (host player) ---------------------------
    socket.on('player:ended', (_payload, ack) => {
      const ctx = getCtx(socket);
      if (!ctx) {
        fail(ack, 'Вы не в комнате.', 'NOT_IN_ROOM');
        return;
      }
      const { room, member } = ctx;
      if (room.hostId !== member.id) {
        fail(ack, 'Только хост может завершить воспроизведение.', 'NOT_HOST');
        return;
      }
      const video = room.video;
      if (!video) {
        fail(ack, 'Сейчас нет видео.', 'NO_VIDEO');
        return;
      }
      if (typeof ack === 'function') ack({ ok: true });

      const playlist = video.playlist;
      const currentIndex = video.playlistIndex ?? 0;
      if (playlist && currentIndex + 1 < playlist.length) {
        void activatePlaylistIndex(room, currentIndex + 1, { expectedVideoId: video.id }).then((result) => {
          if (!result.ok && result.code !== 'STALE') {
            systemAll(room, `Не удалось включить следующий ролик: ${result.error}`);
            const ended = commitPlayback(room, { playing: false, position: video.duration ?? room.playback.position });
            broadcastPlayback(room, ended);
          }
        });
        return;
      }
      const ended = commitPlayback(room, {
        playing: false,
        position: sanitizePosition(room, video.duration ?? room.playback.position),
      });
      broadcastPlayback(room, ended);
    });

    // ---- Force reload for third-party iframe fallbacks --------------------
    socket.on('player:reload', (_payload, ack) => {
      const ctx = getCtx(socket);
      if (!ctx) {
        fail(ack, 'Вы не в комнате.', 'NOT_IN_ROOM');
        return;
      }
      if (ctx.room.hostId !== ctx.member.id) {
        fail(ack, 'Перезагрузить плеер может только хост комнаты.', 'NOT_HOST');
        return;
      }
      if (!ctx.room.video) {
        fail(ack, 'Сейчас нет видео.', 'NO_VIDEO');
        return;
      }
      const now = Date.now();
      const playback: PlaybackState = { ...ctx.room.playback, updatedAt: now, revision: ctx.room.playback.revision + 1 };
      ctx.room.playback = playback;
      ctx.room.lastActivity = now;
      ioRef?.to(ctx.room.code).emit('room:playback', { playback, serverTime: now });
      if (typeof ack === 'function') ack({ ok: true });
    });

    // ---- Chat -------------------------------------------------------------
    socket.on('chat:send', (payload, ack) => {
      const done = typeof ack === 'function' ? ack : () => undefined;
      const ctx = getCtx(socket);
      if (!ctx) {
        done({ ok: false, error: 'Вы не в комнате.', code: 'NOT_IN_ROOM' });
        return;
      }
      const { room, member } = ctx;
      if (!checkRateLimit(`chat:${member.id}`, 15, 5000)) {
        done({ ok: false, error: 'Слишком много сообщений. Немного помолчите.', code: 'RATE_LIMITED' });
        return;
      }
      const findUserMessage = (id: unknown): ChatMessage | undefined => {
        if (typeof id !== 'string' || !id) return undefined;
        return room.messages.find((item) => item.id === id && item.kind === 'user');
      };
      const forwardSource = findUserMessage(payload?.forwardId);
      let text = String(payload?.text ?? '')
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
        .replace(/\r/g, '')
        .trim()
        .slice(0, 400);
      // A forwarded message repeats the source text; no new text is required.
      const imageUrl = typeof payload?.imageUrl === 'string' && payload.imageUrl.startsWith('/api/uploads/') ? payload.imageUrl : undefined;
      if (forwardSource) text = forwardSource.text;
      if (!text && !imageUrl) {
        done({ ok: false, error: 'Сообщение пустое.', code: 'EMPTY_MESSAGE' });
        return;
      }
      const message: ChatMessage = {
        id: crypto.randomUUID(),
        kind: 'user',
        userId: member.id,
        name: member.name,
        color: member.color,
        text,
        at: Date.now(),
        imageUrl,
      };
      if (forwardSource) {
        message.forwardedFrom = forwardSource.name || 'Гость';
      } else {
        const replySource = findUserMessage(payload?.replyToId);
        if (replySource) {
          message.replyTo = {
            id: replySource.id,
            name: replySource.name || 'Гость',
            text: replySource.text.slice(0, 140),
          };
        }
      }
      pushMessage(room, message);
      room.lastActivity = Date.now();
      io.to(room.code).emit('room:chat', message);
      done({ ok: true });
    });

    // ---- Chat reactions ---------------------------------------------------
    socket.on('chat:react', (payload, ack) => {
      const ctx = getCtx(socket);
      if (!ctx) {
        fail(ack, 'Вы не в комнате.', 'NOT_IN_ROOM');
        return;
      }
      const { room, member } = ctx;
      if (!checkRateLimit(`react:${member.id}`, 40, 5000)) {
        fail(ack, 'Слишком много реакций. Немного подождите.', 'RATE_LIMITED');
        return;
      }
      const emoji = String(payload?.emoji ?? '');
      if (!REACTION_EMOJI.includes(emoji)) {
        fail(ack, 'Такую реакцию поставить нельзя.', 'BAD_EMOJI');
        return;
      }
      const message = room.messages.find((item) => item.id === payload?.messageId && item.kind === 'user');
      if (!message) {
        fail(ack, 'Сообщение не найдено.', 'NOT_FOUND');
        return;
      }
      const reactions: Record<string, string[]> = { ...(message.reactions || {}) };
      const holders = new Set(reactions[emoji] || []);
      if (holders.has(member.id)) holders.delete(member.id);
      else holders.add(member.id);
      if (holders.size > 0) reactions[emoji] = [...holders];
      else delete reactions[emoji];
      message.reactions = reactions;
      room.lastActivity = Date.now();
      io.to(room.code).emit('room:chat:update', message);
      if (typeof ack === 'function') ack({ ok: true });
    });

    // ---- Typing indicator -------------------------------------------------
    socket.on('chat:typing', (payload, ack) => {
      const ctx = getCtx(socket);
      if (!ctx) return;
      const typing = Boolean(payload?.typing);
      io.to(ctx.room.code).emit('room:chat:typing', {
        userId: ctx.member.id,
        name: ctx.member.name,
        typing,
      });
      if (typeof ack === 'function') ack({ ok: true });
    });

    // ---- Video reactions (floating emoji) ---------------------------------
    socket.on('player:reaction', (payload, ack) => {
      const ctx = getCtx(socket);
      if (!ctx) {
        fail(ack, 'Вы не в комнате.', 'NOT_IN_ROOM');
        return;
      }
      const emoji = String(payload?.emoji ?? '').slice(0, 8);
      if (!emoji) {
        fail(ack, 'Пустая реакция.', 'EMPTY');
        return;
      }
      if (!checkRateLimit(`vreact:${ctx.member.id}`, 20, 5000)) {
        fail(ack, 'Слишком много реакций.', 'RATE_LIMITED');
        return;
      }
      io.to(ctx.room.code).emit('player:reaction', {
        emoji,
        userId: ctx.member.id,
        name: ctx.member.name,
        at: Date.now(),
      });
      if (typeof ack === 'function') ack({ ok: true });
    });

    // ---- Subtitles toggle (host only) -------------------------------------
    socket.on('player:subtitles', (payload, ack) => {
      const ctx = getCtx(socket);
      if (!ctx) {
        fail(ack, 'Вы не в комнате.', 'NOT_IN_ROOM');
        return;
      }
      if (ctx.room.hostId !== ctx.member.id) {
        fail(ack, 'Только хост может менять субтитры.', 'NOT_HOST');
        return;
      }
      const enabled = Boolean(payload?.enabled);
      const result = commitPlayback(ctx.room, { subtitles: enabled });
      broadcastPlayback(ctx.room, result);
      if (typeof ack === 'function') ack({ ok: true });
    });

    // ---- Voice chat signalling (relay) ------------------------------------
    socket.on('voice:join', (_payload, ack) => {
      const ctx = getCtx(socket);
      if (!ctx) {
        fail(ack, 'Вы не в комнате.', 'NOT_IN_ROOM');
        return;
      }
      ctx.room.voiceMembers.add(ctx.member.id);
      io.to(ctx.room.code).emit('room:voice', { users: [...ctx.room.voiceMembers] });
      if (typeof ack === 'function') ack({ ok: true });
    });
    socket.on('voice:leave', (_payload, ack) => {
      const ctx = getCtx(socket);
      if (!ctx) {
        if (typeof ack === 'function') ack({ ok: true });
        return;
      }
      ctx.room.voiceMembers.delete(ctx.member.id);
      io.to(ctx.room.code).emit('room:voice', { users: [...ctx.room.voiceMembers] });
      if (typeof ack === 'function') ack({ ok: true });
    });
    const relay = (event: 'voice:offer' | 'voice:answer' | 'voice:ice') => (payload: any) => {
      const ctx = getCtx(socket);
      if (!ctx) return;
      const targetId = String(payload?.to || '');
      const target = ctx.room.members.get(targetId);
      if (!target || !target.socketId || !target.connected) return;
      io.to(target.socketId).emit(event as any, {
        from: ctx.member.id,
        sdp: payload?.sdp,
        candidate: payload?.candidate,
      });
    };
    socket.on('voice:offer', relay('voice:offer'));
    socket.on('voice:answer', relay('voice:answer'));
    socket.on('voice:ice', relay('voice:ice'));

    socket.on('disconnect', () => {
      const ctx = getCtx(socket);
      if (ctx) {
        ctx.room.voiceMembers.delete(ctx.member.id);
        io.to(ctx.room.code).emit('room:voice', { users: [...ctx.room.voiceMembers] });
      }
      handleDisconnect(socket);
    });
  });

  // Periodically drop stale, empty rooms that were left behind.
  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms) {
      if (publicUsers(room).length === 0 && now - room.lastActivity > 30 * 60 * 1000) {
        if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
        if (room.hostGraceTimer) clearTimeout(room.hostGraceTimer);
        for (const timer of room.removalTimers.values()) clearTimeout(timer);
        rooms.delete(code);
      }
    }
  }, 5 * 60 * 1000);
  sweeper.unref?.();

  return io;
}

/** Leave the previous room without removing the current membership target. */
function releaseSocketRoomExcept(socket: Sock, keepCode: string) {
  const code = socket.data.roomCode;
  const userId = socket.data.userId;
  if (!code || code === keepCode) return;
  const room = rooms.get(code);
  const member = userId ? room?.members.get(userId) : undefined;
  if (room && member) {
    // Detach silently: the membership stays reserved for its token.
    if (room.hostId === member.id && room.hostGraceTimer) {
      clearTimeout(room.hostGraceTimer);
      room.hostGraceTimer = null;
    }
    member.connected = false;
    member.socketId = null;
    socket.leave(code);
    socket.data = {};
    broadcastUsers(room);
    if (room.hostId === member.id) {
      const next = nextHostCandidate(room, member.id);
      if (next) {
        room.hostId = next.id;
        systemAll(room, `Новый хост — ${next.name}.`);
        broadcastUsers(room);
      }
    }
    if (publicUsers(room).length === 0) scheduleCleanup(room);
  } else {
    socket.leave(code);
    socket.data = {};
  }
}

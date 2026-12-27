'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Clapperboard,
  Copy,
  Crown,
  Link2,
  ListVideo,
  Loader2,
  LogOut,
  MessageCircle,
  Plus,
  RefreshCw,
  Trophy,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { Logo } from '@/components/logo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ChatPanel } from '@/components/room/chat-panel';
import { PlayerStage } from '@/components/room/player-stage';
import { PlaylistPanel } from '@/components/room/playlist-panel';
import { VideoLoader } from '@/components/room/video-loader';
import { SOURCE_STYLE, sourceLabel } from '@/lib/platforms';
import { connectSocket, getSocket, type AppSocket } from '@/lib/socket-client';
import { useVoiceChat } from '@/lib/use-voice-chat';
import { useAchievements } from '@/lib/use-achievements';
import { cn, copyText, loadNickname, saveNickname } from '@/lib/utils';
import type { ActionAck, ChatMessage, JoinAck, RoomState } from '@/lib/types';

type Status = 'loading' | 'offline' | 'gate' | 'joining' | 'joined' | 'fatal';

type JoinSuccess = Extract<JoinAck, { ok: true }>;
type JoinFailure = Extract<JoinAck, { ok: false }>;

const CODE_RE = /^[A-Z0-9]{6}$/;
const MAX_MESSAGES = 120;

function RoomBackdrop() {
  return (
    <div className="pointer-events-none absolute inset-0 -z-0 overflow-hidden">
      <div className="absolute inset-0 bg-grid opacity-70 [mask-image:radial-gradient(ellipse_70%_55%_at_50%_0%,black,transparent)]" />
      <div className="absolute -top-48 left-[10%] h-[440px] w-[440px] rounded-full bg-violet-600/20 blur-[130px]" />
      <div className="absolute -top-24 right-[4%] h-[380px] w-[380px] rounded-full bg-fuchsia-600/15 blur-[130px]" />
      <div className="absolute bottom-0 left-[35%] h-[360px] w-[520px] rounded-full bg-indigo-600/10 blur-[140px]" />
    </div>
  );
}

export function RoomClient({ initialCode }: { initialCode: string }) {
  const router = useRouter();
  const code = initialCode.trim().toUpperCase();
  const validFormat = CODE_RE.test(code);
  const sessionKey = `viberoom_session_${code}`;

  const socketRef = useRef<AppSocket | null>(null);
  const joinedRef = useRef(false);
  const tokenRef = useRef<string | null>(null);
  const selfIdRef = useRef<string | null>(null);
  const initializedRef = useRef(false);
  const clockOffsetRef = useRef(0);
  const leavingRef = useRef(false);

  const [status, setStatus] = useState<Status>(validFormat ? 'loading' : 'fatal');
  const statusRef = useRef(status);
  statusRef.current = status;

  const [fatal, setFatal] = useState<{ message: string; code?: string } | null>(
    validFormat ? null : { message: 'Проверьте ссылку-приглашение или попросите у хоста новый код.', code: 'BAD_CODE' },
  );
  const [offlineError, setOfflineError] = useState('');
  const [gateName, setGateName] = useState('');
  const [gateError, setGateError] = useState('');
  const [room, setRoom] = useState<RoomState | null>(null);
  const [selfId, setSelfId] = useState<string | null>(null);
  const [clockOffset, setClockOffset] = useState(0);
  const [connected, setConnected] = useState(false);
  const [inviteUrl, setInviteUrl] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [addOpen, setAddOpen] = useState(false);
  const [syncSignal, setSyncSignal] = useState(0);
  const [voiceUsers, setVoiceUsers] = useState<string[]>([]);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);
  const [floatingReactions, setFloatingReactions] = useState<{ id: string; emoji: string }[]>([]);
  const [achOpen, setAchOpen] = useState(false);
  const [chatPinned, setChatPinned] = useState(false);
  const achievements = useAchievements();

  const voice = useVoiceChat(socketRef.current, selfId, voiceUsers);
  const seenMessagesRef = useRef<number | null>(null);

  // ---------------------------------------------------------------------
  // Join helpers
  // ---------------------------------------------------------------------

  function setClock(serverTime: number) {
    const offset = serverTime - Date.now();
    clockOffsetRef.current = offset;
    setClockOffset(offset);
  }

  function applyJoin(result: JoinSuccess) {
    tokenRef.current = result.token;
    selfIdRef.current = result.selfId;
    joinedRef.current = true;
    initializedRef.current = true;
    try {
      window.sessionStorage.setItem(sessionKey, result.token);
    } catch {
      // sessionStorage may be unavailable in private mode; the session still works in memory.
    }
    setSelfId(result.selfId);
    setRoom(result.state);
    setClock(result.state.serverTime);
    setConnected(true);
    setGateError('');
    setOfflineError('');
    setFatal(null);
    setStatus('joined');
  }

  function handleFatal(res: JoinFailure) {
    joinedRef.current = false;
    setFatal({ message: res.error, code: res.code });
    setStatus('fatal');
  }

  function emitRejoin(token: string): Promise<JoinAck> {
    const s = socketRef.current;
    return new Promise((resolve, reject) => {
      if (!s || !s.connected) {
        reject(new Error('Нет соединения с сервером.'));
        return;
      }
      const timer = window.setTimeout(() => reject(new Error('Сервер не ответил. Попробуйте ещё раз.')), 12_000);
      s.emit('room:rejoin', { code, token }, (ack) => {
        window.clearTimeout(timer);
        resolve(ack);
      });
    });
  }

  // `silent` keeps the room on screen: used when the connection comes back and the
  // old session has expired, so the video keeps playing instead of restarting.
  async function joinWithName(rawName: string, silent = false) {
    const name = rawName.trim().slice(0, 20);
    if (!name) {
      setGateError('Введите имя — его увидят другие участники.');
      if (!silent) setStatus('gate');
      return;
    }
    saveNickname(name);
    setGateError('');
    if (!silent) setStatus('joining');
    initializedRef.current = true;
    try {
      const s = await connectSocket(10_000);
      socketRef.current = s;
      const res = await new Promise<JoinAck>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('Сервер не ответил. Попробуйте ещё раз.')), 12_000);
        s.emit('room:join', { code, name }, (ack) => {
          window.clearTimeout(timer);
          resolve(ack);
        });
      });
      if (res.ok) {
        applyJoin(res);
      } else if (res.code === 'ROOM_NOT_FOUND' || res.code === 'ROOM_FULL') {
        handleFatal(res);
      } else {
        setGateError(res.error);
        if (!silent) setStatus('gate');
      }
    } catch (error) {
      if (silent) {
        // Keep the room view; the next "connect" event will try again.
        setConnected(false);
        return;
      }
      initializedRef.current = false;
      setOfflineError(error instanceof Error ? error.message : 'Не удалось подключиться к серверу.');
      setStatus('offline');
    }
  }

  async function bootstrap() {
    if (!socketRef.current) return;
    initializedRef.current = true;
    setOfflineError('');

    let savedToken: string | null = null;
    try {
      savedToken = window.sessionStorage.getItem(sessionKey);
    } catch {
      savedToken = null;
    }

    if (savedToken) {
      try {
        const res = await emitRejoin(savedToken);
        if (res.ok) {
          applyJoin(res);
          return;
        }
        if (res.code === 'INVALID_TOKEN') {
          tokenRef.current = null;
          try {
            window.sessionStorage.removeItem(sessionKey);
          } catch {
            // ignore
          }
        } else {
          handleFatal(res);
          return;
        }
      } catch (error) {
        initializedRef.current = false;
        setOfflineError(error instanceof Error ? error.message : 'Не удалось подключиться к серверу.');
        setStatus((prev) => (prev === 'joined' ? prev : 'offline'));
        return;
      }
    }

    const savedName = loadNickname();
    if (savedName) {
      await joinWithName(savedName);
      return;
    }
    setStatus('gate');
  }

  async function rejoinCurrent() {
    const token = tokenRef.current;
    if (!token) return;
    try {
      const res = await emitRejoin(token);
      if (res.ok) {
        applyJoin(res);
        // Ask the player to re-check its position against the shared timeline once.
        setSyncSignal((value) => value + 1);
        return;
      }
      if (res.code === 'INVALID_TOKEN') {
        // The old session expired while we were offline. Join again with the same name
        // but keep the room and the player mounted so playback continues.
        tokenRef.current = null;
        try {
          window.sessionStorage.removeItem(sessionKey);
        } catch {
          // ignore
        }
        const savedName = loadNickname();
        if (savedName) {
          await joinWithName(savedName, true);
        } else {
          joinedRef.current = false;
          setRoom(null);
          initializedRef.current = false;
          await bootstrap();
        }
        return;
      }
      if (res.code === 'ROOM_NOT_FOUND') {
        joinedRef.current = false;
        setRoom(null);
        handleFatal(res);
        return;
      }
      toast.error(res.error);
    } catch {
      // Socket.IO will keep reconnecting; the next "connect" event retries.
    }
  }

  function retryConnection() {
    setOfflineError('');
    initializedRef.current = false;
    setStatus('loading');
    const s = socketRef.current || getSocket();
    socketRef.current = s;
    if (s.connected) {
      void bootstrap();
    } else {
      s.connect();
    }
  }

  // ---------------------------------------------------------------------
  // Socket lifecycle
  // ---------------------------------------------------------------------

  useEffect(() => {
    if (!validFormat) return;
    const s = getSocket();
    socketRef.current = s;

    const onConnect = () => {
      setConnected(true);
      if (joinedRef.current) {
        void rejoinCurrent();
      } else if (!initializedRef.current) {
        void bootstrap();
      }
    };
    const onDisconnect = () => setConnected(false);
    const onConnectError = () => {
      setConnected(false);
      if (statusRef.current === 'loading' || (statusRef.current === 'offline' && !joinedRef.current)) {
        setOfflineError('Не удалось подключиться к серверу. Проверьте интернет и попробуйте снова.');
        setStatus('offline');
      }
    };
    const onUsers = (payload: { users: RoomState['users']; hostId: string | null }) => {
      setRoom((prev) => (prev ? { ...prev, users: payload.users, hostId: payload.hostId } : prev));
    };
    const onVideo = (payload: { video: NonNullable<RoomState['video']>; playback: RoomState['playback']; serverTime: number }) => {
      setRoom((prev) => (prev ? { ...prev, video: payload.video, playback: payload.playback } : prev));
      setClock(payload.serverTime);
    };
    const onPlayback = (payload: { playback: RoomState['playback']; serverTime: number }) => {
      setRoom((prev) => (prev ? { ...prev, playback: payload.playback } : prev));
      setClock(payload.serverTime);
    };
    const onTyping = (payload: { userId: string; name: string; typing: boolean }) => {
      setTypingUsers((prev) => {
        const without = prev.filter((name) => name !== payload.name);
        return payload.typing ? [...without, payload.name] : without;
      });
      // Clear typing indicator after a few seconds of silence.
      if (payload.typing) {
        window.setTimeout(() => {
          setTypingUsers((prev) => prev.filter((name) => name !== payload.name));
        }, 4000);
      }
    };
    const onPlayerReaction = (payload: { emoji: string; userId: string; name: string; at: number }) => {
      const burst = { id: `${payload.userId}-${payload.at}`, emoji: payload.emoji };
      setFloatingReactions((prev) => [...prev, burst]);
      window.setTimeout(() => {
        setFloatingReactions((prev) => prev.filter((item) => item.id !== burst.id));
      }, 2200);
    };
    const onVoice = (payload: { users: string[] }) => {
      setVoiceUsers(payload.users || []);
    };

    const onChat = (message: ChatMessage) => {
      setRoom((prev) => {
        if (!prev) return prev;
        if (prev.messages.some((item) => item.id === message.id)) return prev;
        const messages = [...prev.messages, message];
        if (messages.length > MAX_MESSAGES) messages.splice(0, messages.length - MAX_MESSAGES);
        return { ...prev, messages };
      });
    };
    const onChatUpdate = (message: ChatMessage) => {
      setRoom((prev) => {
        if (!prev) return prev;
        if (!prev.messages.some((item) => item.id === message.id)) return prev;
        return { ...prev, messages: prev.messages.map((item) => (item.id === message.id ? message : item)) };
      });
    };
    const onRoomError = (payload: { message: string; code?: string }) => {
      if (payload.code === 'DUPLICATE_TAB' || payload.message.toLowerCase().includes('другой вкладке')) {
        joinedRef.current = false;
        setRoom(null);
        setFatal({ message: payload.message, code: 'DUPLICATE_TAB' });
        setStatus('fatal');
      } else {
        toast.error(payload.message);
      }
    };

    s.on('connect', onConnect);
    s.on('disconnect', onDisconnect);
    s.on('connect_error', onConnectError);
    s.on('room:users', onUsers);
    s.on('room:video', onVideo);
    s.on('room:playback', onPlayback);
    s.on('room:chat', onChat);
    s.on('room:chat:update', onChatUpdate);
    s.on('room:chat:typing', onTyping);
    s.on('player:reaction', onPlayerReaction);
    s.on('room:voice', onVoice);
    s.on('room:error', onRoomError);

    setConnected(s.connected);
    if (s.connected) {
      void bootstrap();
    } else {
      s.connect();
    }

    return () => {
      s.off('connect', onConnect);
      s.off('disconnect', onDisconnect);
      s.off('connect_error', onConnectError);
      s.off('room:users', onUsers);
      s.off('room:video', onVideo);
      s.off('room:playback', onPlayback);
      s.off('room:chat', onChat);
      s.off('room:chat:update', onChatUpdate);
      s.off('room:chat:typing', onTyping);
      s.off('player:reaction', onPlayerReaction);
      s.off('room:voice', onVoice);
      s.off('room:error', onRoomError);
      try {
        s.disconnect();
      } catch {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, validFormat]);

  useEffect(() => {
    if (status === 'gate' && !gateName) {
      const saved = loadNickname();
      if (saved) setGateName(saved);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    if (!validFormat) return;
    setInviteUrl(`${window.location.origin}/room/${code}`);
    document.title = `Комната ${code} — VibeRoom`;
    // The chat floats over the page on phones; on big screens it sits beside the player.
    if (window.matchMedia('(min-width: 1024px)').matches) setChatOpen(true);
  }, [code, validFormat]);

  const messageCount = room?.messages.length ?? 0;
  useEffect(() => {
    if (seenMessagesRef.current == null) {
      seenMessagesRef.current = messageCount;
      return;
    }
    if (chatOpen) {
      seenMessagesRef.current = messageCount;
      if (unread !== 0) setUnread(0);
      return;
    }
    if (messageCount > seenMessagesRef.current) {
      setUnread((value) => value + (messageCount - (seenMessagesRef.current ?? 0)));
    }
    seenMessagesRef.current = messageCount;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageCount, chatOpen]);

  // ---------------------------------------------------------------------
  // Achievements
  // ---------------------------------------------------------------------

  const videosSeenRef = useRef(0);
  const minutesRef = useRef(0);

  useEffect(() => {
    if (status !== 'joined' || !room || !selfId) return;
    achievements.unlock('first_join');
    if (room.hostId === selfId) achievements.unlock('host');
    const hour = new Date().getHours();
    if (hour >= 22 || hour < 5) achievements.unlock('night_owl');
    try {
      if (window.localStorage.getItem('viberoom_visited')) {
        achievements.unlock('returning');
      } else {
        window.localStorage.setItem('viberoom_visited', '1');
      }
    } catch {
      // ignore
    }
    if (room.users.length >= 5) achievements.unlock('crowd');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, room?.hostId, selfId, room?.users.length]);

  useEffect(() => {
    if (!room || !selfId) return;
    const selfMessages = room.messages.filter((m) => m.userId === selfId);
    if (selfMessages.length >= 1) achievements.unlock('first_message');
    if (selfMessages.length >= 10) achievements.unlock('chatterbox');
    if (selfMessages.some((m) => m.imageUrl)) achievements.unlock('photographer');
    let selfReactions = 0;
    room.messages.forEach((m) => {
      Object.values(m.reactions || {}).forEach((users) => {
        if (users.includes(selfId)) selfReactions += 1;
      });
    });
    if (selfReactions >= 5) achievements.unlock('reactor');
    if (room.users.length >= 5) achievements.unlock('crowd');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.messages.length, selfId]);

  useEffect(() => {
    if (voice.enabled) achievements.unlock('voice_chat');
  }, [voice.enabled, achievements]);

  useEffect(() => {
    if (!room?.video) return;
    videosSeenRef.current += 1;
    if (videosSeenRef.current >= 3) achievements.unlock('binge');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.video?.id]);

  useEffect(() => {
    if (status !== 'joined') return;
    const timer = window.setInterval(() => {
      minutesRef.current += 1;
      if (minutesRef.current >= 30) achievements.unlock('marathon');
      if (achievements.unlocked.length + (achievements.isUnlocked('explorer') ? 0 : 0) >= 6) {
        achievements.unlock('explorer');
      }
    }, 60_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    if (achievements.unlocked.length >= 6) achievements.unlock('explorer');
  }, [achievements.unlocked.length, achievements]);

  // ---------------------------------------------------------------------
  // User actions
  // ---------------------------------------------------------------------

  async function loadVideo(url: string): Promise<ActionAck> {
    const s = socketRef.current;
    if (!s || !s.connected) return { ok: false, error: 'Нет соединения с сервером. Подождите немного и попробуйте снова.' };
    return new Promise((resolve) => {
      const timer = window.setTimeout(
        () => resolve({ ok: false, error: 'Сервер слишком долго ищет видео. Попробуйте ещё раз.' }),
        60_000,
      );
      s.emit('video:load', { url }, (res) => {
        window.clearTimeout(timer);
        resolve(res);
      });
    });
  }

  async function selectPlaylist(index: number): Promise<ActionAck> {
    const s = socketRef.current;
    if (!s || !s.connected) return { ok: false, error: 'Нет соединения с сервером.' };
    return new Promise((resolve) => {
      const timer = window.setTimeout(
        () => resolve({ ok: false, error: 'Сервер слишком долго переключает ролик. Попробуйте ещё раз.' }),
        45_000,
      );
      s.emit('playlist:go', { index }, (res) => {
        window.clearTimeout(timer);
        resolve(res);
      });
    });
  }

  async function sendChat(
    text: string,
    options?: { replyToId?: string; forwardId?: string; imageUrl?: string },
  ): Promise<ActionAck> {
    const s = socketRef.current;
    if (!s || !s.connected) return { ok: false, error: 'Нет соединения с сервером.' };
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => resolve({ ok: false, error: 'Сервер не ответил. Попробуйте ещё раз.' }), 8000);
      s.emit('chat:send', { text, ...options }, (res) => {
        window.clearTimeout(timer);
        resolve(res);
      });
    });
  }

  function sendTyping(typing: boolean) {
    const s = socketRef.current;
    if (!s || !s.connected) return;
    s.emit('chat:typing', { typing });
  }

  function reactToMessage(messageId: string, emoji: string) {
    const s = socketRef.current;
    if (!s || !s.connected) {
      toast.error('Нет соединения с сервером.');
      return;
    }
    s.emit('chat:react', { messageId, emoji });
  }

  async function handleCopyCode() {
    const ok = await copyText(code);
    if (ok) {
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
      toast.success('Код комнаты скопирован');
    } else {
      toast.error('Не удалось скопировать код.');
    }
  }

  async function handleCopyLink() {
    if (!inviteUrl) return;
    const ok = await copyText(inviteUrl);
    if (ok) {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
      toast.success('Ссылка-приглашение скопирована');
    } else {
      toast.error('Не удалось скопировать ссылку.');
    }
  }

  async function handleAddVideo(url: string): Promise<ActionAck> {
    const result = await loadVideo(url);
    if (result.ok) setAddOpen(false);
    return result;
  }

  function leaveRoom() {
    if (leavingRef.current) return;
    leavingRef.current = true;
    setLeaving(true);
    const s = socketRef.current;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      joinedRef.current = false;
      try {
        s?.disconnect();
      } catch {
        // ignore
      }
      router.push('/');
    };
    if (s?.connected) {
      const timer = window.setTimeout(finish, 450);
      s.emit('room:leave', undefined, () => {
        window.clearTimeout(timer);
        finish();
      });
    } else {
      finish();
    }
  }

  function handleGateSubmit(event: FormEvent) {
    event.preventDefault();
    const name = gateName.trim();
    if (!name) {
      setGateError('Введите имя — его увидят другие участники.');
      return;
    }
    void joinWithName(name);
  }

  // Wake Lock: keep the screen on while a video is playing.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let lock: any = null;
    async function acquire() {
      if (!room?.playback.playing) return;
      try {
        lock = await (navigator as any).wakeLock.request('screen');
      } catch {
        lock = null;
      }
    }
    if (room?.playback.playing) void acquire();
    return () => {
      try {
        lock?.release?.();
      } catch {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.playback.playing]);

  // ---------------------------------------------------------------------
  // Non-room screens
  // ---------------------------------------------------------------------

  if (status === 'loading' || status === 'joining') {
    return (
      <div className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-[#07070c] px-4 text-white">
        <RoomBackdrop />
        <div className="relative z-10 flex flex-col items-center text-center">
          <Logo className="scale-110" />
          <Loader2 className="mt-8 h-7 w-7 animate-spin text-violet-300" />
          <p className="mt-4 text-sm font-medium text-white/75">
            {status === 'joining' ? 'Входим в комнату…' : 'Подключаемся к комнате…'}
          </p>
          <p className="mt-1.5 font-mono text-xs uppercase tracking-[0.28em] text-white/30">{validFormat ? code : '······'}</p>
        </div>
      </div>
    );
  }

  if (status === 'offline') {
    return (
      <div className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-[#07070c] px-4 text-white">
        <RoomBackdrop />
        <div className="relative z-10 w-full max-w-md text-center">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-amber-400/20 bg-amber-500/10 text-amber-300">
            <WifiOff className="h-6 w-6" />
          </span>
          <h1 className="mt-5 text-2xl font-bold tracking-tight">Нет связи с сервером</h1>
          <p className="mt-2.5 text-sm leading-relaxed text-white/50">
            {offlineError || 'Не удалось подключиться. Проверьте интернет и попробуйте снова.'}
          </p>
          <div className="mt-7 flex flex-col justify-center gap-2.5 sm:flex-row">
            <Button variant="brand" size="lg" onClick={retryConnection}>
              <RefreshCw className="h-4 w-4" />
              Попробовать снова
            </Button>
            <Button variant="outline" size="lg" asChild>
              <Link href="/">
                <ArrowLeft className="h-4 w-4" />
                На главную
              </Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'fatal') {
    const title =
      fatal?.code === 'ROOM_NOT_FOUND'
        ? 'Комната не найдена'
        : fatal?.code === 'ROOM_FULL'
          ? 'В комнате нет свободных мест'
          : fatal?.code === 'DUPLICATE_TAB'
            ? 'Комната открыта в другой вкладке'
            : fatal?.code === 'BAD_CODE'
              ? 'Неверный код комнаты'
              : 'Не удалось войти';
    return (
      <div className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-[#07070c] px-4 text-white">
        <RoomBackdrop />
        <div className="relative z-10 w-full max-w-md text-center">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-rose-400/20 bg-rose-500/10 text-rose-300">
            <AlertCircle className="h-6 w-6" />
          </span>
          <h1 className="mt-5 text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-2.5 text-sm leading-relaxed text-white/50">
            {fatal?.message || 'Попробуйте вернуться на главную и создать новую комнату.'}
          </p>
          <div className="mt-7 flex justify-center">
            <Button variant="brand" size="lg" asChild>
              <Link href="/">
                <ArrowLeft className="h-4 w-4" />
                На главную
              </Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'gate') {
    return (
      <div className="relative flex min-h-dvh flex-col overflow-hidden bg-[#07070c] text-white">
        <RoomBackdrop />
        <header className="relative z-10 container flex h-[72px] items-center justify-between">
          <Logo />
          <Link href="/" className="text-xs text-white/45 transition-colors hover:text-white">
            Создать свою комнату
          </Link>
        </header>
        <main className="relative z-10 flex flex-1 items-center justify-center px-4 pb-20">
          <div className="w-full max-w-md">
            <div className="rounded-3xl border border-white/[0.09] bg-[#0d0d16]/85 p-6 text-center shadow-glow backdrop-blur-xl sm:p-8">
              <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-violet-500/25 to-fuchsia-500/20 text-violet-200">
                <Clapperboard className="h-6 w-6" />
              </span>
              <p className="mt-5 text-xs font-medium uppercase tracking-[0.2em] text-white/35">Вас пригласили в комнату</p>
              <p className="mt-1.5 font-mono text-3xl font-bold tracking-[0.3em] text-white">{code}</p>
              <h1 className="mt-4 text-xl font-bold tracking-tight">Присоединяйтесь к просмотру</h1>
              <p className="mt-1.5 text-sm text-white/45">Введите имя — его увидят остальные участники.</p>

              <form onSubmit={handleGateSubmit} className="mt-6 space-y-2.5 text-left">
                <Input
                  value={gateName}
                  onChange={(event) => {
                    setGateName(event.target.value);
                    if (gateError) setGateError('');
                  }}
                  placeholder="Ваше имя"
                  maxLength={20}
                  autoFocus
                  autoComplete="nickname"
                  aria-label="Ваше имя"
                  className={cn('h-12 text-[15px]', gateError && 'border-rose-400/50')}
                />
                <Button type="submit" variant="brand" size="lg" className="h-12 w-full">
                  Войти в комнату
                </Button>
                {gateError && <p className="text-center text-xs text-rose-300">{gateError}</p>}
              </form>
            </div>
            <p className="mt-5 text-center text-xs text-white/30">
              Хотите открыть свою комнату?{' '}
              <Link href="/" className="text-violet-300 hover:text-violet-200">
                Это бесплатно
              </Link>
            </p>
          </div>
        </main>
      </div>
    );
  }

  // ---------------------------------------------------------------------
  // Joined room
  // ---------------------------------------------------------------------

  if (!room) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#07070c] text-white">
        <Loader2 className="h-6 w-6 animate-spin text-violet-300" />
      </div>
    );
  }

  const isHost = Boolean(selfId && room.hostId === selfId);
  const hostUser = room.hostId ? room.users.find((user) => user.id === room.hostId) || null : null;
  const hostOnline = Boolean(hostUser);
  const video = room.video;

  return (
    <div className="relative min-h-dvh overflow-x-hidden bg-[#07070c] text-white">
      <RoomBackdrop />

      {!connected && (
        <div className="fixed inset-x-0 top-0 z-[70] flex items-center justify-center gap-2 bg-amber-400 px-4 py-1.5 text-xs font-semibold text-amber-950 shadow-lg">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Связь потеряна. Переподключаемся…
        </div>
      )}

      <header className="sticky top-0 z-50 border-b border-white/[0.06] bg-[#07070c]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1500px] items-center gap-2.5 px-3 sm:gap-3 sm:px-5">
          <Logo compact className="sm:hidden" />
          <Logo className="hidden sm:inline-flex" />
          <span className="hidden h-6 w-px bg-white/10 sm:block" />

          <button
            type="button"
            onClick={handleCopyCode}
            title="Скопировать код комнаты"
            className="inline-flex h-9 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 text-xs text-white/55 transition-colors hover:border-white/20 hover:bg-white/[0.08] hover:text-white sm:px-3"
          >
            <span className="hidden text-white/35 sm:inline">Комната</span>
            <span className="font-mono text-[13px] font-bold tracking-[0.2em] text-white">{code}</span>
            {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={handleCopyLink}
            title="Скопировать ссылку-приглашение"
            aria-label="Скопировать ссылку-приглашение"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/[0.04] text-white/55 transition-colors hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
          >
            {copiedLink ? <Check className="h-4 w-4 text-emerald-400" /> : <Link2 className="h-4 w-4" />}
          </button>

          {isHost && video && (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              title="Добавить видео"
              aria-label="Добавить видео"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white shadow-[0_10px_28px_-10px_rgba(217,70,239,0.9)] transition-transform hover:scale-105 active:scale-95"
            >
              <Plus className="h-4 w-4" />
            </button>
          )}

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={() => void voice.toggle()}
              disabled={voice.loading}
              title={voice.enabled ? 'Выключить микрофон' : 'Включить голосовой чат'}
              aria-label={voice.enabled ? 'Выключить микрофон' : 'Включить голосовой чат'}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors',
                voice.enabled
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-white/10 bg-white/[0.04] text-white/65 hover:bg-white/[0.08]',
                voice.loading && 'opacity-60',
              )}
            >
              {voice.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : voice.enabled ? '🎙️' : '🎤'}
              {voiceUsers.length > 0 && <span className="tabular-nums">{voiceUsers.length}</span>}
            </button>
            {voice.error && <span className="hidden text-[10px] text-rose-300 sm:inline">{voice.error}</span>}
            <button
              type="button"
              onClick={() => setAchOpen(true)}
              title="Достижения"
              aria-label="Открыть достижения"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 text-xs text-white/65 transition-colors hover:bg-white/[0.08]"
            >
              <Trophy className="h-3.5 w-3.5" />
              <span className="tabular-nums">{achievements.unlocked.length}/{achievements.achievements.length}</span>
            </button>
            <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 text-xs text-white/65">
              <Users className="h-3.5 w-3.5" />
              {room.users.length}
            </span>
            <span
              className={cn(
                'hidden h-8 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium md:inline-flex',
                isHost
                  ? 'border-amber-400/25 bg-amber-500/10 text-amber-200'
                  : 'border-white/10 bg-white/[0.04] text-white/55',
              )}
            >
              {isHost ? <Crown className="h-3.5 w-3.5" /> : null}
              {isHost ? 'Вы хост' : 'Режим зрителя'}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={leaveRoom}
              disabled={leaving}
              className="h-8 gap-1.5 px-2.5 text-white/60 hover:bg-rose-500/10 hover:text-rose-200"
            >
              {leaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">Выйти</span>
            </Button>
          </div>
        </div>
      </header>

      <main
        className={cn(
          'relative z-10 mx-auto grid w-full gap-4 px-3 pb-24 pt-4 sm:px-5',
          chatOpen
            ? 'max-w-[1360px] lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_380px] xl:gap-5'
            : 'max-w-[1100px]',
        )}
      >
        {/* Player + video controls */}
        <section className="min-w-0 space-y-4">
          {video ? (
            <PlayerStage
              key={video.id}
              video={video}
              playback={room.playback}
              clockOffset={clockOffset}
              isHost={isHost}
              hostOnline={hostOnline}
              syncSignal={syncSignal}
              floatingReactions={floatingReactions}
              chatMessages={room.messages}
              chatSelfId={selfId}
              chatConnected={connected}
              chatTypingUsers={typingUsers}
              onChatSend={sendChat}
              onChatReact={reactToMessage}
              onChatTyping={sendTyping}
            />
          ) : (
            <div className="relative flex min-h-[340px] flex-col items-center justify-center overflow-hidden rounded-2xl border border-white/[0.08] bg-[radial-gradient(120%_120%_at_15%_0%,#1c1238_0%,#0d0a19_48%,#210d1d_100%)] p-5 text-center shadow-card sm:min-h-[420px] sm:p-8">
              <div className="pointer-events-none absolute -left-12 -top-12 h-56 w-56 rounded-full bg-violet-500/25 blur-3xl" />
              <div className="pointer-events-none absolute -bottom-20 right-0 h-64 w-64 rounded-full bg-fuchsia-500/20 blur-3xl" />
              <div className="pointer-events-none absolute inset-0 bg-grid opacity-40" />

              {isHost ? (
                <div className="relative z-10 w-full max-w-xl">
                  <span className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-white/10 bg-white/[0.07] text-violet-200 shadow-inner">
                    <Clapperboard className="h-6 w-6" />
                  </span>
                  <h2 className="text-xl font-bold tracking-tight text-white sm:text-2xl">Вставьте первую ссылку</h2>
                  <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-white/50">
                    Мы сами найдём видео, определим источник и включим его у всех участников комнаты.
                  </p>
                  <div className="mt-6">
                    <VideoLoader variant="hero" onSubmit={loadVideo} />
                  </div>
                </div>
              ) : (
                <div className="relative z-10 max-w-sm">
                  <span className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl border border-white/10 bg-white/[0.07] text-violet-200">
                    <Clapperboard className="h-6 w-6" />
                  </span>
                  <h2 className="text-xl font-bold tracking-tight text-white">Хост ещё выбирает видео</h2>
                  <p className="mt-2 text-sm leading-relaxed text-white/50">
                    Как только он вставит ссылку, видео появится здесь одновременно у всех. А пока можно поздороваться в
                    чате.
                  </p>
                </div>
              )}
            </div>
          )}

          {video && (
            <div className="px-1">
              <div className="mb-1.5 flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium',
                    SOURCE_STYLE[video.source] || SOURCE_STYLE.generic,
                  )}
                >
                  {sourceLabel(video.source)}
                </span>
                {video.playlist && video.playlist.length > 1 && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-400/20 bg-fuchsia-500/10 px-2.5 py-0.5 text-[11px] font-medium text-fuchsia-200">
                    <ListVideo className="h-3 w-3" />
                    {video.playlist.length} роликов
                  </span>
                )}
                {video.kind === 'iframe' && (
                  <span className="rounded-full border border-amber-400/20 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
                    Ограниченная синхронизация
                  </span>
                )}
              </div>
              <h1 className="line-clamp-2 text-balance text-lg font-bold leading-snug tracking-tight text-white sm:text-xl">
                {video.title}
              </h1>
              <p className="mt-1 text-xs text-white/40">
                {video.author ? `${video.author} · ` : ''}
                {isHost
                  ? 'Вы управляете просмотром для всех'
                  : hostUser
                    ? `Управляет хост · ${hostUser.name}`
                    : hostOnline
                      ? 'Управляет хост'
                      : 'Хост переподключается…'}
              </p>
            </div>
          )}

          {video?.playlist && video.playlist.length > 1 && (
            <PlaylistPanel video={video} isHost={isHost} onSelect={selectPlaylist} />
          )}
        </section>

        {/* Floating chat: a bottom sheet on phones, a side panel on big screens */}
        {chatOpen && !chatPinned && (
          <aside className="fixed inset-x-2 bottom-2 z-[60] h-[46dvh] min-w-0 sm:inset-x-auto sm:right-4 sm:w-[360px] sm:h-[68dvh] lg:sticky lg:z-auto lg:top-[80px] lg:h-[calc(100dvh-104px)] lg:w-full">
            <ChatPanel
              messages={room.messages}
              selfId={selfId}
              connected={connected}
              typingUsers={typingUsers}
              onSend={sendChat}
              onReact={reactToMessage}
              onTyping={sendTyping}
              onClose={() => setChatOpen(false)}
              onPin={() => setChatPinned(true)}
              className="h-full"
            />
          </aside>
        )}

        {/* Pinned chat: small floating window over the video */}
        {chatPinned && (
          <div className="fixed bottom-4 right-4 z-[70] h-[52dvh] w-[340px] max-w-[calc(100vw-2rem)]">
            <ChatPanel
              messages={room.messages}
              selfId={selfId}
              connected={connected}
              typingUsers={typingUsers}
              onSend={sendChat}
              onReact={reactToMessage}
              onTyping={sendTyping}
              onClose={() => setChatPinned(false)}
              pinned
              onUnpin={() => setChatPinned(false)}
              className="h-full"
            />
          </div>
        )}
      </main>

      {!chatOpen && (
        <button
          type="button"
          onClick={() => setChatOpen(true)}
          aria-label="Открыть чат"
          className="fixed bottom-4 right-4 z-[60] grid h-12 w-12 place-items-center rounded-full bg-gradient-to-br from-violet-500 to-fuchsia-500 text-white shadow-[0_14px_36px_-10px_rgba(217,70,239,0.9)] transition-transform hover:scale-105 active:scale-95"
        >
          <MessageCircle className="h-5 w-5" />
          {unread > 0 && (
            <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-white px-1 text-[10px] font-bold text-fuchsia-700">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      )}

      {/* Remote voice chat audio */}
      <div className="hidden" aria-hidden="true">
        {voice.remoteStreams.map((item) => (
          <audio key={item.id} autoPlay playsInline ref={(el) => {
            if (el) el.srcObject = item.stream;
          }} />
        ))}
      </div>

      {achOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setAchOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0d0d16] p-4 text-white shadow-card sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Достижения</h2>
              <button
                type="button"
                onClick={() => setAchOpen(false)}
                aria-label="Закрыть"
                className="grid h-8 w-8 place-items-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-3 text-xs text-white/45">
              Открыто {achievements.unlocked.length} из {achievements.achievements.length}
            </p>
            <div className="grid grid-cols-2 gap-2">
              {achievements.achievements.map((ach) => {
                const done = achievements.isUnlocked(ach.id);
                return (
                  <div
                    key={ach.id}
                    className={cn(
                      'rounded-xl border p-2.5',
                      done ? 'border-fuchsia-400/30 bg-fuchsia-500/10' : 'border-white/10 bg-white/[0.03] opacity-60',
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-xl">{ach.emoji}</span>
                      <span className="text-xs font-semibold">{ach.title}</span>
                    </div>
                    <p className="mt-1 text-[10px] leading-snug text-white/45">{ach.description}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {addOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm sm:items-center"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setAddOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#0d0d16] p-4 text-white shadow-card sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Новое видео для всех</h2>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                aria-label="Закрыть"
                className="grid h-8 w-8 place-items-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <VideoLoader variant="bar" onSubmit={handleAddVideo} />
          </div>
        </div>
      )}
    </div>
  );
}

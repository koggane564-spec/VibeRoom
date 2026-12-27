'use client';

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import dynamic from 'next/dynamic';
import {
  AlertCircle,
  Loader2,
  Lock,
  Maximize,
  Maximize2,
  Minimize,
  PictureInPicture2,
  Pause,
  Play,
  RefreshCw,
  SmilePlus,
  Subtitles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getSocket } from '@/lib/socket-client';
import { ChatPanel } from '@/components/room/chat-panel';
import { clamp, cn, formatTime, targetPosition } from '@/lib/utils';
import type { ActionAck, ChatMessage, PlaybackState, VideoInfo } from '@/lib/types';

// react-player v2 exposes an imperative API (seekTo/getCurrentTime) via ref.
// It is browser-only, so load it on the client.
const DynamicReactPlayer = dynamic(() => import('react-player'), { ssr: false }) as any;

interface PlayerStageProps {
  video: VideoInfo;
  playback: PlaybackState;
  clockOffset: number;
  isHost: boolean;
  hostOnline: boolean;
  /** Incremented by the room after a reconnect, so the player re-syncs once. */
  syncSignal?: number;
  /** Floating emoji reactions to render over the video. */
  floatingReactions?: { id: string; emoji: string }[];
  /** Optional chat data so the chat can be opened while the video is fullscreen. */
  chatMessages?: ChatMessage[];
  chatSelfId?: string | null;
  chatConnected?: boolean;
  chatTypingUsers?: string[];
  onChatSend?: (text: string, options?: { replyToId?: string; forwardId?: string; imageUrl?: string }) => Promise<ActionAck>;
  onChatReact?: (messageId: string, emoji: string) => void;
  onChatTyping?: (typing: boolean) => void;
}

function clampToDuration(value: number, duration: number | null | undefined): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  if (duration && Number.isFinite(duration) && duration > 0) {
    return Math.min(value, Math.max(0, duration - 0.05));
  }
  return value;
}

function resolveEmbedSrc(url: string | undefined, hostname: string): string {
  if (!url) return '';
  return url.replace(/__PARENT__/g, encodeURIComponent(hostname || 'localhost'));
}

export function PlayerStage({ video, playback, clockOffset, isHost, hostOnline, syncSignal = 0, floatingReactions = [], chatMessages, chatSelfId, chatConnected, chatTypingUsers, onChatSend, onChatReact, onChatTyping }: PlayerStageProps) {
  const socket = getSocket();
  const isLive = Boolean(video.isLive);
  const isDirect = video.kind === 'direct';
  const isEmbed = video.kind === 'embed';
  const isIframe = video.kind === 'iframe';
  const reloadable = isDirect || isEmbed;

  // PlayerStage is only mounted after the client has joined a room, so window is available here.
  const [hostname] = useState(() => (typeof window !== 'undefined' ? window.location.hostname || 'localhost' : 'localhost'));
  const [ready, setReady] = useState(false);
  const [playerPlaying, setPlayerPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [localTime, setLocalTime] = useState(0);
  const [duration, setDuration] = useState<number | null>(video.duration ?? null);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [needsGesture, setNeedsGesture] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [dragValue, setDragValue] = useState<number | null>(null);
  const [seeking, setSeeking] = useState(false);
  const [reactionOpen, setReactionOpen] = useState(false);
  const [fullscreenChatOpen, setFullscreenChatOpen] = useState(false);
  const [fsText, setFsText] = useState('');
  const [chatUnread, setChatUnread] = useState(0);
  const lastChatCountRef = useRef(chatMessages?.length ?? 0);
  const [controlsVisible, setControlsVisible] = useState(true);

  useEffect(() => {
    if (!isFullscreen) setFullscreenChatOpen(false);
  }, [isFullscreen]);

  useEffect(() => {
    const count = chatMessages?.length ?? 0;
    if (fullscreenChatOpen) {
      lastChatCountRef.current = count;
      setChatUnread(0);
    } else if (count > lastChatCountRef.current) {
      setChatUnread(count - lastChatCountRef.current);
    }
  }, [chatMessages?.length, fullscreenChatOpen]);
  const [, setTick] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const nativeVideoRef = useRef<HTMLVideoElement>(null);
  const playerRef = useRef<any>(null);
  const hlsRef = useRef<any>(null);
  const seekTrackRef = useRef<HTMLDivElement>(null);
  const applyingUntilRef = useRef(0);
  const dragValueRef = useRef<number | null>(null);
  const draggingSeekRef = useRef(false);
  const controlsTimerRef = useRef<number | null>(null);
  const playingRef = useRef(playback.playing);
  const lastHostSyncRef = useRef(0);

  // Latest values for callbacks and timers.
  const clockOffsetRef = useRef(clockOffset);
  clockOffsetRef.current = clockOffset;
  const playbackRef = useRef(playback);
  playbackRef.current = playback;
  const isHostRef = useRef(isHost);
  isHostRef.current = isHost;
  const videoRef = useRef(video);
  videoRef.current = video;
  const needsGestureRef = useRef(needsGesture);
  needsGestureRef.current = needsGesture;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const startedRef = useRef(started);
  startedRef.current = started;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const localTimeRef = useRef(localTime);
  localTimeRef.current = localTime;

  const totalDuration = (duration && duration > 0 ? duration : video.duration) || 0;

  // ---------------------------------------------------------------------
  // Basic helpers
  // ---------------------------------------------------------------------

  function markApplying(ms = 1200) {
    applyingUntilRef.current = Date.now() + ms;
  }

  function targetNow(): number {
    return targetPosition(playbackRef.current, Date.now() + clockOffsetRef.current, Boolean(videoRef.current.isLive));
  }

  function currentDuration(): number {
    return durationRef.current && durationRef.current > 0 ? durationRef.current : videoRef.current.duration || 0;
  }

  function clampHere(value: number): number {
    return clampToDuration(value, currentDuration());
  }

  function getLocalTime(): number {
    if (isDirect) return nativeVideoRef.current?.currentTime ?? 0;
    if (isEmbed) {
      try {
        const value = Number(playerRef.current?.getCurrentTime?.());
        if (Number.isFinite(value)) return value;
      } catch {
        // fall through
      }
      return localTimeRef.current;
    }
    return localTimeRef.current;
  }

  function applyNative() {
    const el = nativeVideoRef.current;
    if (!el) return;
    const state = playbackRef.current;
    const target = clampHere(targetNow());
    const local = el.currentTime || 0;
    if (Math.abs(local - target) > 0.35) {
      markApplying(900);
      try {
        el.currentTime = target;
      } catch {
        // ignore
      }
      setLocalTime(target);
    }
    if (state.playing) {
      if (el.paused) {
        markApplying(1600);
        const promise = el.play();
        if (promise) {
          promise.catch(() => {
            if (!needsGestureRef.current) setNeedsGesture(true);
          });
        }
      }
    } else if (!el.paused) {
      markApplying(600);
      el.pause();
    }
  }

  function applyEmbed() {
    const player = playerRef.current;
    if (!player) return;
    const state = playbackRef.current;
    const target = clampHere(targetNow());
    let local = localTimeRef.current;
    try {
      const value = Number(player.getCurrentTime?.());
      if (Number.isFinite(value)) local = value;
    } catch {
      // ignore
    }
    if (Math.abs(local - target) > 0.4) {
      markApplying(1200);
      try {
        player.seekTo(target, 'seconds');
      } catch {
        // ignore
      }
    }
    setPlayerPlaying(state.playing);
  }

  function handleReady() {
    if (needsGestureRef.current) {
      // keep the overlay; user interaction is still required
    }
    setReady(true);
    readyRef.current = true;
    setPlaybackError(null);
    window.setTimeout(() => {
      if (videoRef.current.kind === 'direct') {
        applyNative();
      } else if (videoRef.current.kind === 'embed') {
        setNeedsGesture(false);
        needsGestureRef.current = false;
        markApplying(1400);
        applyEmbed();
      }
    }, 0);
  }

  function forceSync() {
    const state = playbackRef.current;
    setNeedsGesture(false);
    needsGestureRef.current = false;
    markApplying(1600);
    const target = clampHere(targetNow());
    if (isDirect) {
      const el = nativeVideoRef.current;
      if (!el) return;
      try {
        el.currentTime = target;
      } catch {
        // ignore
      }
      setLocalTime(target);
      if (state.playing) {
        const promise = el.play();
        if (promise) promise.catch(() => setNeedsGesture(true));
      } else {
        el.pause();
      }
    } else if (isEmbed) {
      try {
        playerRef.current?.seekTo(target, 'seconds');
      } catch {
        // ignore
      }
      setPlayerPlaying(state.playing);
    }
  }

  function retryPlayer() {
    setPlaybackError(null);
    setReady(false);
    readyRef.current = false;
    setStarted(false);
    startedRef.current = false;
    setPlayerPlaying(false);
    setNeedsGesture(false);
    needsGestureRef.current = false;
    setLocalTime(0);
    setRetryKey((key) => key + 1);
  }

  // ---------------------------------------------------------------------
  // Setup effects
  // ---------------------------------------------------------------------

  // Native <video> + hls.js for direct files and m3u8 streams.
  useEffect(() => {
    if (!isDirect) return;
    const el = nativeVideoRef.current;
    if (!el) return;
    const src: string = video.streamUrl || '';
    if (!src) {
      setPlaybackError('Не удалось получить ссылку на видеопоток.');
      return;
    }
    let disposed = false;
    let hls: any = null;

    async function setup() {
      if (!el) return;
      if (video.isHls) {
        const nativeHls = el.canPlayType('application/vnd.apple.mpegurl');
        try {
          const mod = await import('hls.js');
          const Hls = mod.default;
          if (disposed) return;
          if (Hls.isSupported()) {
            hls = new Hls({
              enableWorker: true,
              backBufferLength: 90,
              maxBufferLength: 30,
              capLevelToPlayerSize: true,
            });
            hlsRef.current = hls;
            hls.on(Hls.Events.ERROR, (_event: unknown, data: any) => {
              if (!data?.fatal) return;
              if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
                try {
                  hls.startLoad();
                  return;
                } catch {
                  // fall through to the error message
                }
              }
              if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
                try {
                  hls.recoverMediaError();
                  return;
                } catch {
                  // fall through to the error message
                }
              }
              setPlaybackError((prev) => prev ?? 'Не удалось воспроизвести HLS-поток. Возможно, ссылка устарела.');
            });
            hls.loadSource(src);
            hls.attachMedia(el);
            return;
          }
        } catch {
          // try native HLS below
        }
        if (nativeHls) {
          el.src = src;
          return;
        }
        setPlaybackError('Этот браузер не поддерживает воспроизведение HLS.');
        return;
      }
      el.src = src;
    }

    void setup();

    return () => {
      disposed = true;
      try {
        hls?.destroy();
      } catch {
        // ignore
      }
      hlsRef.current = null;
      try {
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDirect, video.streamUrl, video.isHls, retryKey]);

  // Per-viewer volume (never synchronized between participants).
  useEffect(() => {
    const el = nativeVideoRef.current;
    if (el) {
      el.volume = volume;
      el.muted = muted;
    }
  }, [volume, muted, ready, isDirect]);

  // Subtitles (captions) follow the shared playback state for direct videos.
  useEffect(() => {
    if (!isDirect) return;
    const el = nativeVideoRef.current;
    if (!el || !el.textTracks) return;
    const mode = playback.subtitles ? 'showing' : 'hidden';
    for (let i = 0; i < el.textTracks.length; i += 1) {
      try {
        el.textTracks[i].mode = mode;
      } catch {
        // ignore
      }
    }
  }, [isDirect, playback.subtitles, ready]);

  // Apply every authoritative playback state change.
  useEffect(() => {
    if (!ready || isIframe) return;
    setNeedsGesture(false);
    needsGestureRef.current = false;
    if (isDirect) applyNative();
    else if (isEmbed) applyEmbed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playback.revision, ready, isDirect, isEmbed, isIframe]);

  // If the player did not actually start (autoplay blocked or the play() promise is
  // still pending because the guest opened an invite link without a click), show a
  // tap-to-watch overlay. This covers both native <video> and embedded players.
  useEffect(() => {
    if (isIframe || !ready || !playback.playing || started || playbackError) return;
    const timer = window.setTimeout(() => {
      if (!startedRef.current) setNeedsGesture(true);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [isIframe, ready, playback.playing, playback.revision, started, playbackError]);

  // Re-render while playing so guests' progress bar and timeline follow server time.
  useEffect(() => {
    if (!playback.playing || !ready) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 500);
    return () => window.clearInterval(timer);
  }, [playback.playing, ready]);

  // Drift correction: guests follow the server timeline, the host's player is the source of truth.
  useEffect(() => {
    if (!playback.playing || !ready || isIframe || needsGesture) return;
    const timer = window.setInterval(() => {
      if (Date.now() < applyingUntilRef.current) return;
      // Never fight the user while they are dragging the seek bar.
      if (draggingSeekRef.current) return;
      const target = targetNow();

      // Live streams stay at the live edge; there is no shared timeline to chase.
      if (videoRef.current.isLive) {
        if (!isHostRef.current && isDirect) {
          const el = nativeVideoRef.current;
          if (el?.paused && !needsGestureRef.current) {
            markApplying(1600);
            const promise = el.play();
            if (promise) promise.catch(() => setNeedsGesture(true));
          }
        }
        return;
      }

      if (isHostRef.current) {
        const local = getLocalTime();
        if (Number.isFinite(local)) {
          const drift = Math.abs(local - target);
          // Periodically re-anchor the shared timeline to the host's real position.
          const now = Date.now();
          if (drift > 1.0 || now - lastHostSyncRef.current > 5000) {
            lastHostSyncRef.current = now;
            markApplying(450);
            socket.emit('player:seek', { position: Math.max(0, local) });
          }
        }
        return;
      }

      if (isDirect) {
        const el = nativeVideoRef.current;
        if (!el) return;
        const local = el.currentTime || 0;
        if (Math.abs(local - target) > 0.45) {
          markApplying(650);
          try {
            el.currentTime = clampHere(target);
          } catch {
            // ignore
          }
        }
        if (el.paused && !needsGestureRef.current) {
          markApplying(1600);
          const promise = el.play();
          if (promise) promise.catch(() => setNeedsGesture(true));
        }
      } else if (isEmbed) {
        const player = playerRef.current;
        if (!player) return;
        const local = getLocalTime();
        if (Number.isFinite(local) && Math.abs(local - target) > 0.6) {
          markApplying(1300);
          try {
            player.seekTo(clampHere(target), 'seconds');
          } catch {
            // ignore
          }
        }
        if (!startedRef.current && !needsGestureRef.current) {
          // The autoplay-block timer will show the overlay if playback never starts.
        }
      }
    }, 350);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playback.playing, ready, isIframe, isDirect, isEmbed, needsGesture]);

  // Fullscreen state.
  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Show the controls when the player cannot auto-hide them, and auto-hide them
  // a few seconds after playback starts or after the last interaction.
  useEffect(() => {
    playingRef.current = playback.playing;
    const canHide = playback.playing && ready && !needsGesture && !playbackError && !isIframe;
    if (!canHide) {
      clearControlsTimer();
      setControlsVisible(true);
      return;
    }
    setControlsVisible(true);
    scheduleHideControls();
    return clearControlsTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playback.playing, ready, needsGesture, playbackError, isIframe]);

  useEffect(() => clearControlsTimer, []);

  // After a reconnect: the host pushes its real position to the shared timeline,
  // guests jump to the shared timeline once. The video is never reloaded here.
  useEffect(() => {
    if (!syncSignal || !ready || isIframe) return;
    if (isHostRef.current) {
      if (needsGestureRef.current) return;
      const position = Math.max(0, getLocalTime());
      if (playbackRef.current.playing) {
        socket.emit('player:play', { position });
      } else {
        socket.emit('player:pause', { position });
      }
    } else {
      forceSync();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncSignal, ready]);

  // ---------------------------------------------------------------------
  // Host actions
  // ---------------------------------------------------------------------

  function reportEvent(kind: 'play' | 'pause' | 'seek', position: number) {
    if (!isHostRef.current) return;
    if (Date.now() < applyingUntilRef.current) return;
    const state = playbackRef.current;
    if (kind === 'play') {
      if (state.playing && Math.abs(position - targetNow()) < 1.2) return;
      socket.emit('player:play', { position: Math.max(0, position) });
    } else if (kind === 'pause') {
      if (!state.playing) return;
      socket.emit('player:pause', { position: Math.max(0, position) });
    } else {
      if (Math.abs(position - targetNow()) <= 0.7) return;
      socket.emit('player:seek', { position: Math.max(0, position) });
    }
  }

  function hostPlayPause() {
    if (!isHost || !ready || isIframe) return;
    const state = playbackRef.current;
    if (isDirect) {
      const el = nativeVideoRef.current;
      if (!el) return;
      if (state.playing) {
        el.pause();
      } else {
        if (totalDuration > 0 && el.currentTime >= totalDuration - 0.25) {
          try {
            el.currentTime = 0;
          } catch {
            // ignore
          }
          setLocalTime(0);
        }
        const promise = el.play();
        if (promise) promise.catch(() => setNeedsGesture(true));
      }
      return;
    }
    if (state.playing) {
      socket.emit('player:pause', { position: clampHere(getLocalTime()) });
    } else {
      socket.emit('player:play', { position: clampHere(state.position) });
    }
  }

  function commitSeek(rawValue: number) {
    if (!isHost || !ready || isIframe) return;
    const value = clamp(rawValue, 0, totalDuration || rawValue);
    if (isDirect) {
      const el = nativeVideoRef.current;
      if (!el) return;
      markApplying(900);
      try {
        el.currentTime = value;
      } catch {
        // ignore
      }
      setLocalTime(value);
      if (Math.abs(value - targetNow()) > 0.15) {
        socket.emit('player:seek', { position: Math.max(0, value) });
      }
    } else if (isEmbed) {
      const player = playerRef.current;
      markApplying(1400);
      try {
        player?.seekTo(value, 'seconds');
      } catch {
        // ignore
      }
      setLocalTime(value);
      socket.emit('player:seek', { position: value });
    }
  }

  function seekRelative(delta: number) {
    if (!isHost || !ready || isIframe) return;
    const base = getLocalTime();
    const next = clamp(base + delta, 0, totalDuration || Math.max(0, base + delta));
    commitSeek(next);
  }

  // ---------------------------------------------------------------------
  // Seek bar: a custom slider driven by pointer events with pointer capture.
  // Native <input type="range"> loses the drag on touch screens (scroll steals it)
  // and seeks in noisy steps, so the timeline is a plain div here.
  // ---------------------------------------------------------------------

  function canSeekNow(): boolean {
    return isHostRef.current && readyRef.current && currentDuration() > 0 && !videoRef.current.isLive && !isIframe;
  }

  function seekValueFromClientX(clientX: number): number {
    const el = seekTrackRef.current;
    const duration = currentDuration();
    if (!el || duration <= 0) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    return clamp(ratio * duration, 0, Math.max(0, duration - 0.05));
  }

  function handleSeekPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!canSeekNow()) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // pointer capture is optional
    }
    draggingSeekRef.current = true;
    setSeeking(true);
    revealControls(false);
    const value = seekValueFromClientX(event.clientX);
    dragValueRef.current = value;
    setDragValue(value);
  }

  function handleSeekPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!draggingSeekRef.current) return;
    event.preventDefault();
    const value = seekValueFromClientX(event.clientX);
    dragValueRef.current = value;
    setDragValue(value);
  }

  function handleSeekPointerUp() {
    if (!draggingSeekRef.current) return;
    draggingSeekRef.current = false;
    setSeeking(false);
    const value = dragValueRef.current;
    dragValueRef.current = null;
    if (value != null) {
      setDragValue(null);
      commitSeek(value);
    } else {
      setDragValue(null);
    }
    revealControls(true);
  }

  // ---------------------------------------------------------------------
  // Controls overlay auto-hide while the video is playing
  // ---------------------------------------------------------------------

  function clearControlsTimer() {
    if (controlsTimerRef.current != null) {
      window.clearTimeout(controlsTimerRef.current);
      controlsTimerRef.current = null;
    }
  }

  function scheduleHideControls() {
    clearControlsTimer();
    controlsTimerRef.current = window.setTimeout(() => {
      controlsTimerRef.current = null;
      if (playingRef.current && !draggingSeekRef.current && !needsGestureRef.current) {
        setControlsVisible(false);
      }
    }, 2800);
  }

  function revealControls(autoHide = true) {
    setControlsVisible(true);
    if (autoHide) scheduleHideControls();
    else clearControlsTimer();
  }

  function handlePlayerActivity() {
    if (playbackRef.current.playing && !needsGestureRef.current) revealControls(true);
  }

  async function togglePictureInPicture() {
    const el = nativeVideoRef.current as any;
    if (!el) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (el.requestPictureInPicture) {
        await el.requestPictureInPicture();
      }
    } catch {
      // PiP may be blocked; ignore.
    }
  }

  function emitReaction(emoji: string) {
    setReactionOpen(false);
    socket.emit('player:reaction', { emoji });
  }

  async function toggleFullscreen() {
    const el = containerRef.current as any;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else if (nativeVideoRef.current && (nativeVideoRef.current as any).webkitEnterFullscreen) {
        (nativeVideoRef.current as any).webkitEnterFullscreen();
      }
    } catch {
      // Fullscreen may be blocked inside some WebViews; ignore silently.
    }
  }

  // Keyboard shortcuts for the host.
  useEffect(() => {
    if (!isHost || !ready || isIframe) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (event.code === 'Space') {
        event.preventDefault();
        hostPlayPause();
      } else if (event.code === 'ArrowLeft') {
        event.preventDefault();
        seekRelative(-5);
      } else if (event.code === 'ArrowRight') {
        event.preventDefault();
        seekRelative(5);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, ready, isIframe, playback.playing, playback.position, totalDuration]);

  // ---------------------------------------------------------------------
  // Native video events
  // ---------------------------------------------------------------------

  function handleNativePlay() {
    setStarted(true);
    startedRef.current = true;
    setNeedsGesture(false);
    needsGestureRef.current = false;
    reportEvent('play', nativeVideoRef.current?.currentTime ?? 0);
  }

  function handleNativePause() {
    reportEvent('pause', nativeVideoRef.current?.currentTime ?? 0);
  }

  function handleNativeSeeked() {
    const el = nativeVideoRef.current;
    if (!el) return;
    setLocalTime(el.currentTime);
    reportEvent('seek', el.currentTime);
  }

  // ---------------------------------------------------------------------
  // Embedded player events (react-player v2)
  // ---------------------------------------------------------------------

  function getEmbedTime(): number {
    try {
      const value = Number(playerRef.current?.getCurrentTime?.());
      if (Number.isFinite(value)) return value;
    } catch {
      // ignore
    }
    return localTimeRef.current;
  }

  function handleEmbedPlay() {
    setStarted(true);
    startedRef.current = true;
    setNeedsGesture(false);
    needsGestureRef.current = false;
    setPlayerPlaying(true);
    reportEvent('play', getEmbedTime());
  }

  function handleEmbedPause() {
    setPlayerPlaying(false);
    reportEvent('pause', getEmbedTime());
  }

  function handleEmbedEnded() {
    if (!isHostRef.current) return;
    socket.emit('player:ended', undefined);
  }

  function handleEmbedError() {
    setReady(false);
    readyRef.current = false;
    setPlaybackError((prev) => prev ?? 'Плеер не смог загрузить видео. Возможно, автор запретил встраивание или ролик удалён.');
  }

  // ---------------------------------------------------------------------
  // Derived display values
  // ---------------------------------------------------------------------

  const serverTarget = targetNow();
  const hostDisplayTime = isHost ? localTime : isLive ? clamp(localTime, 0, Math.max(totalDuration, localTime)) : clamp(serverTarget, 0, totalDuration || serverTarget);
  const displayedTime = dragValue ?? hostDisplayTime;
  const seekPercent = totalDuration > 0 ? clamp((displayedTime / totalDuration) * 100, 0, 100) : 0;
  const canSeek = isHost && ready && totalDuration > 0 && !isLive && !isIframe;
  const showPlayIcon = !(playback.playing && !needsGesture);
  const canAutoHide = playback.playing && ready && !needsGesture && !playbackError && !isIframe;
  const showControlsBar = !canAutoHide || controlsVisible || seeking;

  const playerConfig = {
    youtube: {
      playerVars: {
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
        iv_load_policy: 3,
        showinfo: 0,
        disablekb: 1,
        fs: 0,
        cc_load_policy: playback.subtitles ? 1 : 0,
        cc_lang_pref: 'ru',
      },
    },
    vimeo: { playerVars: { playsinline: 1 } },
    twitch: { options: { parent: [hostname] } },
  };

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePlayerActivity}
      onPointerDown={handlePlayerActivity}
      className="player-shell relative aspect-video w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-black shadow-card"
    >
      {/* ---------------- Media layer ---------------- */}
      {isDirect && (
        <video
          ref={nativeVideoRef}
          className="absolute inset-0 h-full w-full object-contain"
          playsInline
          preload="metadata"
          poster={video.thumbnail || undefined}
          onClick={() => {
            if (isHost && ready) hostPlayPause();
          }}
          onLoadedMetadata={(event) => {
            const d = event.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) {
              setDuration(d);
              durationRef.current = d;
            }
            handleReady();
          }}
          onCanPlay={() => {
            if (!readyRef.current) handleReady();
          }}
          onPlay={handleNativePlay}
          onPause={handleNativePause}
          onSeeked={handleNativeSeeked}
          onTimeUpdate={(event) => setLocalTime(event.currentTarget.currentTime)}
          onEnded={() => {
            if (isHostRef.current) socket.emit('player:ended', undefined);
          }}
          onError={() => {
            setPlaybackError((prev) => prev ?? 'Не удалось воспроизвести видео. Возможно, ссылка устарела или формат не поддерживается.');
          }}
        />
      )}

      {isEmbed && (
        <div className="absolute inset-0">
          <DynamicReactPlayer
            key={retryKey}
            ref={playerRef}
            url={video.playerUrl}
            width="100%"
            height="100%"
            playing={playerPlaying && !needsGesture}
            volume={volume}
            muted={muted}
            controls={false}
            progressInterval={500}
            config={playerConfig}
            onReady={handleReady}
            onPlay={handleEmbedPlay}
            onPause={handleEmbedPause}
            onEnded={handleEmbedEnded}
            onError={handleEmbedError}
            onDuration={(value: number) => {
              if (Number.isFinite(value) && value > 0) {
                setDuration(value);
                durationRef.current = value;
              }
            }}
            onProgress={(state: { playedSeconds: number }) => {
              if (Number.isFinite(state?.playedSeconds)) setLocalTime(state.playedSeconds);
            }}
          />
        </div>
      )}

      {isIframe && (
        <iframe
          key={`${video.id}:${playback.revision}:${retryKey}`}
          src={resolveEmbedSrc(video.embedUrl, hostname)}
          title={video.title}
          className="absolute inset-0 h-full w-full"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="no-referrer-when-downgrade"
          onLoad={() => {
            setReady(true);
            readyRef.current = true;
          }}
        />
      )}

      {/* Guests cannot control playback. The transparent layer blocks clicks on media. */}
      {!isHost && <div className="absolute inset-0 z-10" aria-hidden="true" />}

      {/* ---------------- Top badges ---------------- */}
      <div className="pointer-events-none absolute left-3 top-3 z-20 flex flex-wrap items-center gap-2">
        {isLive && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-red-400/30 bg-red-500/20 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-red-100 backdrop-blur">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" />
            Live
          </span>
        )}
        {video.playlist && video.playlist.length > 1 && (
          <span className="rounded-full border border-white/10 bg-black/45 px-2.5 py-1 text-[11px] font-medium text-white/85 backdrop-blur">
            Плейлист · {(video.playlistIndex ?? 0) + 1}/{video.playlist.length}
          </span>
        )}
        {isIframe && (
          <span className="rounded-full border border-amber-400/25 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-100 backdrop-blur">
            Внешний плеер
          </span>
        )}
      </div>

      <div className="pointer-events-none absolute right-3 top-3 z-20 flex items-center gap-2">
        {!hostOnline && (
          <span className="rounded-full border border-amber-400/25 bg-black/55 px-2.5 py-1 text-[11px] font-medium text-amber-200 backdrop-blur">
            Хост переподключается…
          </span>
        )}
        {!isHost && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/45 px-2.5 py-1 text-[11px] font-medium text-white/75 backdrop-blur">
            <Lock className="h-3 w-3" />
            Только просмотр
          </span>
        )}
      </div>

      {/* ---------------- Loading ---------------- */}
      {!ready && !playbackError && !isIframe && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-black/55 px-3.5 py-2 text-xs text-white/70 backdrop-blur">
            <Loader2 className="h-4 w-4 animate-spin text-violet-300" />
            Загружаем плеер…
          </span>
        </div>
      )}

      {/* ---------------- Host center play button ---------------- */}
      {isHost && ready && !playback.playing && !needsGesture && !playbackError && !isIframe && (
        <button
          type="button"
          onClick={hostPlayPause}
          aria-label="Воспроизвести"
          className="absolute left-1/2 top-1/2 z-30 grid h-16 w-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-slate-950 shadow-[0_18px_50px_-12px_rgba(255,255,255,0.6)] transition-transform hover:scale-105 active:scale-95 sm:h-20 sm:w-20"
        >
          <Play className="ml-1 h-7 w-7 fill-current sm:h-8 sm:w-8" />
        </button>
      )}

      {/* ---------------- Tap to watch (autoplay was blocked) ---------------- */}
      {needsGesture && !playbackError && !isIframe && (
        <button
          type="button"
          onClick={forceSync}
          className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/65 px-6 text-center backdrop-blur-[2px]"
        >
          <span className="grid h-16 w-16 place-items-center rounded-full bg-gradient-to-br from-violet-500 via-fuchsia-500 to-rose-500 text-white shadow-[0_16px_40px_-12px_rgba(217,70,239,0.8)]">
            <Play className="ml-1 h-7 w-7 fill-current" />
          </span>
          <span className="text-sm font-semibold text-white sm:text-base">Нажмите, чтобы смотреть вместе со всеми</span>
          <span className="max-w-xs text-xs text-white/55">Браузер попросит разрешение на воспроизведение со звуком</span>
        </button>
      )}

      {/* ---------------- Error overlay ---------------- */}
      {playbackError && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/85 px-6 text-center backdrop-blur-sm">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-500/15 text-rose-300">
            <AlertCircle className="h-6 w-6" />
          </span>
          <p className="text-sm font-semibold text-white sm:text-base">Не удалось воспроизвести видео</p>
          <p className="max-w-md text-xs leading-relaxed text-white/55 sm:text-sm">{playbackError}</p>
          {isHost && reloadable ? (
            <button
              type="button"
              onClick={retryPlayer}
              className="mt-1 inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-white/[0.12]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Попробовать снова
            </button>
          ) : (
            <p className="text-[11px] text-white/35">Попросите хоста выбрать другое видео или перезагрузить плеер.</p>
          )}
        </div>
      )}

      {/* ---------------- Floating reactions ---------------- */}
      <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
        {floatingReactions.map((burst) => (
          <span
            key={burst.id}
            className="absolute bottom-16 left-1/2 -translate-x-1/2 animate-[floatUp_2.2s_ease-out_forwards] text-4xl drop-shadow-lg"
            style={{ left: `${30 + Math.random() * 40}%` }}
          >
            {burst.emoji}
          </span>
        ))}
      </div>

      {/* ---------------- Fullscreen chat overlay (compact, transparent) ---------------- */}
      {isFullscreen && fullscreenChatOpen && onChatSend && chatMessages && (
        <div className="absolute bottom-16 right-4 z-50 flex w-60 max-h-[42%] flex-col gap-1 rounded-xl bg-black/35 p-2 text-xs text-white shadow-lg backdrop-blur-sm">
          <div className="flex-1 space-y-1 overflow-y-auto pr-1">
            {chatMessages.slice(-10).map((message) => (
              <div key={message.id} className="leading-snug">
                {message.kind === 'system' ? (
                  <span className="text-white/50">{message.text}</span>
                ) : (
                  <>
                    <span style={{ color: message.color || '#c4b5fd' }} className="font-semibold">
                      {message.name}:
                    </span>{' '}
                    <span className="text-white/90">{message.text || (message.imageUrl ? '📷' : '')}</span>
                  </>
                )}
              </div>
            ))}
            {chatMessages.length === 0 && <span className="text-white/40">Пока тихо…</span>}
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const value = fsText.trim();
              if (!value) return;
              void onChatSend(value);
              setFsText('');
              onChatTyping?.(false);
            }}
            className="flex items-center gap-1"
          >
            <input
              value={fsText}
              onChange={(event) => {
                setFsText(event.target.value);
                onChatTyping?.(true);
              }}
              placeholder="Сообщение…"
              maxLength={400}
              className="h-7 min-w-0 flex-1 rounded-md border border-white/15 bg-black/40 px-2 text-[11px] text-white placeholder:text-white/40 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!fsText.trim()}
              className="grid h-7 w-7 place-items-center rounded-md bg-white/20 text-white transition-colors hover:bg-white/30 disabled:opacity-40"
            >
              ➤
            </button>
          </form>
        </div>
      )}

      {/* ---------------- Bottom controls ---------------- */}
      {isIframe ? (
        <div className="absolute inset-x-0 bottom-0 z-40 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-3 pb-2.5 pt-10 sm:px-4">
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 text-[11px] leading-snug text-white/60 sm:text-xs">
              Плеер платформы. Полная синхронизация недоступна — видео у всех загружается одновременно.
            </p>
            {isHost && (
              <button
                type="button"
                onClick={() => socket.emit('player:reload', undefined)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.08] px-2.5 text-[11px] font-medium text-white transition-colors hover:bg-white/[0.16]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Перезагрузить у всех</span>
                <span className="sm:hidden">Обновить</span>
              </button>
            )}
            {isFullscreen && onChatSend && (
              <button
                type="button"
                onClick={() => setFullscreenChatOpen((value) => !value)}
                aria-label="Открыть чат"
                title="Чат"
                className="relative grid h-9 w-9 place-items-center rounded-lg text-white/80 transition-colors hover:bg-white/10 hover:text-white"
              >
                💬
                {chatUnread > 0 && !fullscreenChatOpen && (
                  <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
                    {chatUnread > 9 ? '9+' : chatUnread}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Выйти из полноэкранного режима' : 'На весь экран'}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            >
              {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
            </button>
          </div>
        </div>
      ) : (
        <div
          className={cn(
            'absolute inset-x-0 bottom-0 z-40 bg-gradient-to-t from-black/95 via-black/60 to-transparent px-3 pb-2 pt-12 transition-opacity duration-300 sm:px-4 sm:pb-2.5',
            !showControlsBar && 'pointer-events-none opacity-0',
          )}
        >
          {/* Timeline */}
          <div className="flex items-center gap-2.5">
            <span className="w-9 shrink-0 text-right text-[11px] font-medium tabular-nums text-white/75 sm:w-11 sm:text-xs">
              {isLive ? 'LIVE' : formatTime(displayedTime)}
            </span>
            <div
              ref={seekTrackRef}
              role="slider"
              aria-label="Перемотка видео"
              aria-valuemin={0}
              aria-valuemax={Math.round(totalDuration)}
              aria-valuenow={Math.round(displayedTime)}
              aria-disabled={!canSeek}
              onPointerDown={handleSeekPointerDown}
              onPointerMove={handleSeekPointerMove}
              onPointerUp={handleSeekPointerUp}
              onPointerCancel={handleSeekPointerUp}
              onLostPointerCapture={handleSeekPointerUp}
              className={cn(
                'relative flex h-8 min-w-0 flex-1 touch-none select-none items-center',
                canSeek ? 'cursor-pointer' : 'cursor-default',
              )}
            >
              <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/20 sm:h-1">
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-violet-400 to-fuchsia-400"
                  style={{ width: `${seekPercent}%` }}
                />
              </div>
              <span
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_2px_10px_rgba(0,0,0,0.55)]',
                  seeking || dragValue != null ? 'h-5 w-5' : 'h-4 w-4 sm:h-3.5 sm:w-3.5',
                )}
                style={{ left: `${seekPercent}%` }}
              />
            </div>
            <span className="w-9 shrink-0 text-[11px] font-medium tabular-nums text-white/55 sm:w-11 sm:text-xs">
              {isLive ? '' : totalDuration > 0 ? formatTime(totalDuration) : '--:--'}
            </span>
          </div>

          {/* Buttons */}
          <div className="mt-1 flex items-center gap-1.5 sm:gap-2">
            {isHost ? (
              <button
                type="button"
                onClick={hostPlayPause}
                disabled={!ready}
                aria-label={showPlayIcon ? 'Воспроизвести' : 'Пауза'}
                className="grid h-9 w-9 place-items-center rounded-full bg-white text-slate-950 transition-transform hover:scale-105 active:scale-95 disabled:opacity-40 sm:h-10 sm:w-10"
              >
                {showPlayIcon ? <Play className="ml-0.5 h-4 w-4 fill-current" /> : <Pause className="h-4 w-4 fill-current" />}
              </button>
            ) : (
              <span className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-3 text-[11px] font-medium text-white/70">
                <Lock className="h-3 w-3" />
                Управляет хост
              </span>
            )}

            {isLive && (
              <span className="hidden items-center gap-1.5 rounded-full bg-red-500/20 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-red-100 sm:inline-flex">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" />
                Прямой эфир
              </span>
            )}

            <div className="flex-1" />

            <button
              type="button"
              onClick={() => {
                if (muted) {
                  setMuted(false);
                  if (volume === 0) setVolume(0.8);
                } else {
                  setMuted(true);
                }
              }}
              aria-label={muted ? 'Включить звук' : 'Выключить звук'}
              className="grid h-9 w-9 place-items-center rounded-lg text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            >
              {muted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(event) => {
                const next = Number(event.target.value);
                setVolume(next);
                setMuted(next === 0);
              }}
              aria-label="Громкость"
              className="vr-range hidden w-20 sm:block"
              style={{ '--vr-progress': `${Math.round((muted ? 0 : volume) * 100)}%` } as CSSProperties}
            />

            {isHost && (
              <button
                type="button"
                onClick={() => socket.emit('player:subtitles', { enabled: !playback.subtitles })}
                aria-label={playback.subtitles ? 'Выключить субтитры' : 'Включить субтитры'}
                title={playback.subtitles ? 'Субтитры вкл' : 'Субтитры выкл'}
                className={cn(
                  'grid h-9 w-9 place-items-center rounded-lg transition-colors hover:bg-white/10',
                  playback.subtitles ? 'text-fuchsia-200' : 'text-white/80 hover:text-white',
                )}
              >
                <Subtitles className="h-4 w-4" />
              </button>
            )}

            {isDirect && (
              <button
                type="button"
                onClick={() => void togglePictureInPicture()}
                aria-label="Картинка в картинке"
                title="Картинка в картинке"
                className="grid h-9 w-9 place-items-center rounded-lg text-white/80 transition-colors hover:bg-white/10 hover:text-white"
              >
                <PictureInPicture2 className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setReactionOpen((value) => !value)}
              aria-label="Реакция на видео"
              title="Реакция"
              className="grid h-9 w-9 place-items-center rounded-lg text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            >
              <SmilePlus className="h-4 w-4" />
            </button>

            {isFullscreen && onChatSend && (
              <button
                type="button"
                onClick={() => setFullscreenChatOpen((value) => !value)}
                aria-label="Открыть чат"
                title="Чат"
                className="relative grid h-9 w-9 place-items-center rounded-lg text-white/80 transition-colors hover:bg-white/10 hover:text-white"
              >
                💬
                {chatUnread > 0 && !fullscreenChatOpen && (
                  <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
                    {chatUnread > 9 ? '9+' : chatUnread}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Выйти из полноэкранного режима' : 'На весь экран'}
              className="grid h-9 w-9 place-items-center rounded-lg text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            >
              {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
            </button>
          </div>

          {reactionOpen && (
            <div className="absolute bottom-14 right-3 z-50 flex flex-wrap gap-1 rounded-2xl border border-white/10 bg-[#15151f]/95 p-1.5 shadow-lg backdrop-blur sm:right-4">
              {['❤️', '😂', '😮', '🔥', '👏', '🎉', '😍', '🤔'].map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => emitReaction(emoji)}
                  className="grid h-8 w-8 place-items-center rounded-xl text-[18px] transition-transform hover:scale-110 hover:bg-white/10 active:scale-95"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

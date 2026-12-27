'use client';

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Forward, Loader2, MessageCircle, Reply, Send, Smile, SmilePlus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn, copyText } from '@/lib/utils';
import type { ActionAck, ChatMessage } from '@/lib/types';

interface ChatPanelProps {
  messages: ChatMessage[];
  selfId: string | null;
  connected: boolean;
  typingUsers?: string[];
  onSend: (text: string, options?: { replyToId?: string; forwardId?: string; imageUrl?: string }) => Promise<ActionAck>;
  onReact?: (messageId: string, emoji: string) => void;
  onTyping?: (typing: boolean) => void;
  onClose?: () => void;
  onPin?: () => void;
  onUnpin?: () => void;
  pinned?: boolean;
  className?: string;
}

const REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👏', '👍', '🤔', '💀', '🎉'];
const EMOJI_GROUPS: { title: string; items: string[] }[] = [
  {
    title: 'Смайлики',
    items: ['😀', '😁', '😂', '🤣', '😊', '😍', '😘', '😎', '🤩', '🥳', '😏', '😴', '😭', '😱', '😡', '🤯', '🥺', '🤗', '🤔', '😅'],
  },
  {
    title: 'Жесты',
    items: ['👍', '👎', '👏', '🙌', '🙏', '🤝', '💪', '✌️', '🤞', '👌', '🫡', '🫶', '👋', '🤙', '☝️', '✋'],
  },
  {
    title: 'Огонь и праздник',
    items: ['🔥', '❤️', '💔', '💯', '✨', '⭐', '🎉', '🎊', '🎁', '🏆', '💀', '👻', '🤖', '🍿', '🎬', '🚀'],
  },
  {
    title: 'Разное',
    items: ['🍕', '🍔', '🍿', '☕', '🍺', '🎮', '🎧', '🎵', '🐱', '🐶', '🦊', '🐸', '🌙', '☀️', '⚡', '💤'],
  },
];

interface ActionMenuState {
  id: string;
  mode: 'react' | 'actions';
}

function formatClock(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function emojiOnly(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 12) return false;
  try {
    return /^(\p{Extended_Pictographic}|\p{Emoji_Component}|\u200d|\ufe0f|\s){1,12}$/u.test(trimmed);
  } catch {
    return false;
  }
}

export function ChatPanel({ messages, selfId, connected, typingUsers = [], onSend, onReact, onTyping, onClose, onPin, onUnpin, pinned, className }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [menu, setMenu] = useState<ActionMenuState | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const [swipe, setSwipe] = useState<{ id: string; offset: number } | null>(null);
  const touchStartRef = useRef<{ id: string; x: number; y: number } | null>(null);
  const longPressRef = useRef<{ id: string; timer: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const typingTimerRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickRef.current = distance < 90;
    setShowScrollBtn(distance > 120);
  }

  function scrollToBottomSoon() {
    window.setTimeout(() => {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }, 30);
  }

  async function submit(textValue: string, options?: { replyToId?: string; forwardId?: string; imageUrl?: string }): Promise<boolean> {
    if (sending || !connected) return false;
    if (!textValue && !options?.imageUrl) return false;
    setSending(true);
    try {
      const result = await onSend(textValue, options);
      if (!result.ok) {
        toast.error(result.error || 'Не удалось отправить сообщение.');
        return false;
      }
      stickRef.current = true;
      scrollToBottomSoon();
      return true;
    } catch {
      toast.error('Не удалось отправить сообщение. Проверьте соединение.');
      return false;
    } finally {
      setSending(false);
    }
  }

  async function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    const value = text.trim();
    if (!value) return;
    onTyping?.(false);
    const ok = await submit(value, replyTo ? { replyToId: replyTo.id } : undefined);
    if (ok) {
      setText('');
      setReplyTo(null);
      setEmojiOpen(false);
    }
  }

  async function handleFilePick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/upload', { method: 'POST', body: form });
      const data = await res.json();
      if (!data?.ok || !data.url) {
        toast.error(data?.error || 'Не удалось загрузить файл.');
        return;
      }
      const ok = await submit('', { imageUrl: data.url, replyToId: replyTo?.id });
      if (ok) {
        setReplyTo(null);
      }
    } catch {
      toast.error('Не удалось загрузить файл.');
    } finally {
      setUploading(false);
    }
  }

  function handleTextChange(value: string) {
    setText(value);
    if (!onTyping) return;
    onTyping(true);
    if (typingTimerRef.current != null) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      onTyping?.(false);
    }, 2000);
  }

  async function handleForward(message: ChatMessage) {
    setMenu(null);
    if (!connected || sending) {
      toast.error('Нет соединения с сервером.');
      return;
    }
    const ok = await submit(message.text, { forwardId: message.id });
    if (ok) toast.success('Сообщение переслано');
  }

  function startReply(message: ChatMessage) {
    setMenu(null);
    setReplyTo(message);
    window.setTimeout(() => inputRef.current?.focus(), 30);
  }

  function handleReact(messageId: string, emoji: string) {
    setMenu(null);
    if (!connected) {
      toast.error('Нет соединения с сервером.');
      return;
    }
    onReact?.(messageId, emoji);
  }

  function insertEmoji(emoji: string) {
    setText((value) => {
      const next = `${value}${emoji}`;
      return next.length > 400 ? value : next;
    });
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }

  const replyPreview = replyTo ? messages.find((item) => item.id === replyTo.id) || replyTo : null;

  return (
    <section
      className={cn(
        'relative flex flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0b0b14]/95 text-white shadow-[0_24px_70px_-20px_rgba(0,0,0,0.9)] backdrop-blur-xl',
        className,
      )}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-3">
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <MessageCircle className="h-4 w-4 text-fuchsia-300" />
          Чат комнаты
        </h2>
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 text-[11px] text-white/35">
            <span className={cn('h-1.5 w-1.5 rounded-full', connected ? 'bg-emerald-400' : 'bg-amber-400')} />
            {connected ? 'на связи' : 'переподключение'}
          </span>
          {onPin && !pinned && (
            <button
              type="button"
              onClick={onPin}
              aria-label="Закрепить чат поверх видео"
              title="Закрепить поверх"
              className="grid h-8 w-8 place-items-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white"
            >
              📌
            </button>
          )}
          {pinned && onUnpin && (
            <button
              type="button"
              onClick={onUnpin}
              aria-label="Открепить чат"
              title="Открепить"
              className="grid h-8 w-8 place-items-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white"
            >
              📌
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Свернуть чат"
              className="grid h-8 w-8 place-items-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onClick={() => {
          if (menu) setMenu(null);
        }}
        className="chat-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3.5"
      >
        {messages.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-2 py-8 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-white/[0.04] text-white/30">
              <MessageCircle className="h-5 w-5" />
            </span>
            <p className="text-xs leading-relaxed text-white/35">
              Пока тихо. Напишите первым:
              <br />
              «Что смотрим?»
            </p>
          </div>
        )}

        {messages.map((message) => {
          if (message.kind === 'system') {
            return (
              <div key={message.id} className="flex justify-center py-0.5">
                <span className="max-w-[92%] rounded-full bg-white/[0.04] px-3 py-1 text-center text-[11px] leading-snug text-white/40">
                  {message.text}
                </span>
              </div>
            );
          }
          const own = Boolean(selfId && message.userId === selfId);
          const initial = (message.name?.trim()[0] || '?').toUpperCase();
          const reactions = Object.entries(message.reactions || {}).filter(([, users]) => users.length > 0);
          const big = emojiOnly(message.text);
          const menuOpen = menu?.id === message.id;

          const swipeOffset = swipe?.id === message.id ? swipe.offset : 0;
          const showSwipeReply = swipe?.id === message.id && swipe.offset > 24;
          return (
            <div
              key={message.id}
              data-message-id={message.id}
              className={cn('group relative flex gap-2', own && 'flex-row-reverse')}
              onPointerDown={(event) => {
                if (longPressRef.current) window.clearTimeout(longPressRef.current.timer);
                const timer = window.setTimeout(() => {
                  try { (navigator as any).vibrate?.(10); } catch {}
                  setMenu({ id: message.id, mode: 'actions' });
                }, 450);
                longPressRef.current = { id: message.id, timer };
              }}
              onPointerMove={() => {
                if (longPressRef.current?.id === message.id) {
                  window.clearTimeout(longPressRef.current.timer);
                  longPressRef.current = null;
                }
              }}
              onPointerUp={() => {
                if (longPressRef.current?.id === message.id) {
                  window.clearTimeout(longPressRef.current.timer);
                  longPressRef.current = null;
                }
              }}
              onPointerCancel={() => {
                if (longPressRef.current?.id === message.id) {
                  window.clearTimeout(longPressRef.current.timer);
                  longPressRef.current = null;
                }
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                setMenu({ id: message.id, mode: 'actions' });
              }}
              onTouchStart={(event) => {
                const t = event.touches[0];
                if (!t) return;
                touchStartRef.current = { id: message.id, x: t.clientX, y: t.clientY };
              }}
              onTouchMove={(event) => {
                const start = touchStartRef.current;
                if (!start || start.id !== message.id) return;
                const t = event.touches[0];
                if (!t) return;
                const dx = t.clientX - start.x;
                const dy = t.clientY - start.y;
                if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
                  touchStartRef.current = null;
                  setSwipe(null);
                  return;
                }
                if (dx > 0) {
                  setSwipe({ id: message.id, offset: Math.min(dx, 96) });
                }
              }}
              onTouchEnd={() => {
                if (swipe?.id === message.id && (swipe.offset || 0) > 60) {
                  try { (navigator as any).vibrate?.(10); } catch {}
                  startReply(message);
                }
                setSwipe(null);
                touchStartRef.current = null;
              }}
            >
              {showSwipeReply && (
                <span className="pointer-events-none absolute left-0 top-1/2 -translate-x-full -translate-y-1/2 pl-1 text-fuchsia-300">
                  ↩
                </span>
              )}
              {!own && (
                <span
                  className="mt-4 grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-bold text-white"
                  style={{ backgroundColor: message.color || '#7c3aed' }}
                >
                  {initial}
                </span>
              )}
              <div className={cn('min-w-0 max-w-[84%]', own && 'flex flex-col items-end')}>
                {!own && (
                  <div className="mb-0.5 flex items-baseline gap-1.5">
                    <span className="truncate text-[11px] font-semibold" style={{ color: message.color || '#c4b5fd' }}>
                      {message.name}
                    </span>
                    <span className="shrink-0 text-[10px] text-white/25">{formatClock(message.at)}</span>
                  </div>
                )}

                <div
                  style={{ transform: swipeOffset ? `translateX(${swipeOffset}px)` : undefined, transition: swipeOffset ? 'none' : 'transform 0.2s ease' }}
                  className={cn(
                    'inline-block max-w-full whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-left text-[13px] leading-relaxed',
                    big && 'px-2.5 py-1 text-[26px] leading-tight',
                    own
                      ? 'rounded-tr-md bg-gradient-to-br from-violet-600 to-fuchsia-600 text-white'
                      : 'rounded-tl-md bg-white/[0.07] text-white/85',
                  )}
                >
                  {message.forwardedFrom && (
                    <span
                      className={cn(
                        'mb-1 flex items-center gap-1 text-[10px] font-medium',
                        own ? 'text-white/70' : 'text-white/45',
                      )}
                    >
                      <Forward className="h-3 w-3" />
                      Переслано от {message.forwardedFrom}
                    </span>
                  )}
                  {message.replyTo && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = scrollRef.current?.querySelector(`[data-message-id="${message.replyTo?.id}"]`);
                        target?.scrollIntoView({ block: 'center', behavior: 'smooth' });
                      }}
                      className={cn(
                        'mb-1.5 block w-full min-w-[140px] rounded-lg border-l-2 px-2 py-1 text-left text-[11px] leading-snug',
                        own ? 'border-white/60 bg-black/15 text-white/80' : 'border-violet-400/70 bg-black/20 text-white/60',
                      )}
                    >
                      <span className="block truncate text-[10px] font-semibold opacity-80">{message.replyTo.name}</span>
                      <span className="line-clamp-2 block break-words text-[11px] opacity-80">{message.replyTo.text}</span>
                    </button>
                  )}
                  {message.imageUrl && (
                    <a href={message.imageUrl} target="_blank" rel="noreferrer" className="mt-1 block overflow-hidden rounded-xl">
                      <img src={message.imageUrl} alt="изображение" className="max-h-64 w-full object-cover" loading="lazy" />
                    </a>
                  )}
                  {message.text && <span className={cn(big && 'text-[26px] leading-tight')}>{message.text}</span>}
                </div>

                {/* Reactions on the message */}
                {reactions.length > 0 && (
                  <div className={cn('mt-1 flex flex-wrap gap-1', own && 'justify-end')}>
                    {reactions.map(([emoji, users]) => {
                      const mine = Boolean(selfId && users.includes(selfId));
                      return (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => handleReact(message.id, emoji)}
                          title={mine ? 'Убрать реакцию' : 'Поставить реакцию'}
                          className={cn(
                            'inline-flex h-6 items-center gap-1 rounded-full border px-1.5 text-[12px] transition-colors',
                            mine
                              ? 'border-fuchsia-400/60 bg-fuchsia-500/25 text-white'
                              : 'border-white/10 bg-white/[0.06] text-white/70 hover:bg-white/[0.12]',
                          )}
                        >
                          <span>{emoji}</span>
                          <span className="text-[10px] font-semibold tabular-nums">{users.length}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Message toolbar: reply / forward / react */}
                <div
                  className={cn(
                    'mt-0.5 flex items-center gap-0.5 transition-opacity',
                    menuOpen ? 'opacity-100' : 'opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-within:opacity-100',
                    own && 'flex-row-reverse',
                  )}
                >
                  {own && <span className="mr-1 text-[10px] text-white/25">{formatClock(message.at)}</span>}
                  <button
                    type="button"
                    onClick={() => setMenu(menuOpen && menu?.mode === 'react' ? null : { id: message.id, mode: 'react' })}
                    aria-label="Поставить реакцию"
                    title="Реакция"
                    className="grid h-6 w-6 place-items-center rounded-md text-white/40 transition-colors hover:bg-white/10 hover:text-fuchsia-200"
                  >
                    <SmilePlus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => startReply(message)}
                    aria-label="Ответить на сообщение"
                    title="Ответить"
                    className="grid h-6 w-6 place-items-center rounded-md text-white/40 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <Reply className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleForward(message)}
                    aria-label="Переслать сообщение"
                    title="Переслать"
                    className="grid h-6 w-6 place-items-center rounded-md text-white/40 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <Forward className="h-3.5 w-3.5" />
                  </button>
                </div>

                {menuOpen && menu?.mode === 'actions' && (
                  <div
                    className={cn(
                      'mt-1 flex flex-wrap gap-1 rounded-2xl border border-white/10 bg-[#15151f] p-1 shadow-lg',
                      own && 'justify-end',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => startReply(message)}
                      className="rounded-xl px-2.5 py-1 text-[11px] text-white/80 transition-colors hover:bg-white/10"
                    >
                      Ответить
                    </button>
                    <button
                      type="button"
                      onClick={() => setMenu({ id: message.id, mode: 'react' })}
                      className="rounded-xl px-2.5 py-1 text-[11px] text-white/80 transition-colors hover:bg-white/10"
                    >
                      Реакция
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleForward(message)}
                      className="rounded-xl px-2.5 py-1 text-[11px] text-white/80 transition-colors hover:bg-white/10"
                    >
                      Переслать
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyText(message.text || '');
                        if (ok) toast.success('Скопировано');
                        else toast.error('Не удалось скопировать');
                        setMenu(null);
                      }}
                      className="rounded-xl px-2.5 py-1 text-[11px] text-white/80 transition-colors hover:bg-white/10"
                    >
                      Копировать
                    </button>
                  </div>
                )}

                {menuOpen && menu?.mode === 'react' && (
                  <div
                    className={cn(
                      'mt-1 flex flex-wrap gap-0.5 rounded-2xl border border-white/10 bg-[#15151f] p-1 shadow-lg',
                      own && 'justify-end',
                    )}
                  >
                    {REACTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => handleReact(message.id, emoji)}
                        aria-label={`Реакция ${emoji}`}
                        className="grid h-8 w-8 place-items-center rounded-xl text-[18px] transition-transform hover:scale-110 hover:bg-white/10 active:scale-95"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        {/* Spacer so the last message's toolbar is not hidden under the input */}
        <div data-message-id="" className="h-1" />

        {typingUsers.length > 0 && (
          <div className="flex items-center gap-2 py-1 text-[11px] text-white/40">
            <span className="flex gap-0.5">
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-white/40 [animation-delay:-0.3s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-white/40 [animation-delay:-0.15s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-white/40" />
            </span>
            {typingUsers.join(', ')} печатает…
          </div>
        )}
      </div>

      {showScrollBtn && (
        <button
          type="button"
          onClick={() => {
            const el = scrollRef.current;
            if (el) {
              el.scrollTop = el.scrollHeight;
              stickRef.current = true;
              setShowScrollBtn(false);
            }
          }}
          aria-label="Вниз"
          className="absolute bottom-3 right-3 grid h-8 w-8 place-items-center rounded-full border border-white/10 bg-[#15151f]/95 text-white/70 shadow-lg backdrop-blur hover:text-white"
        >
          ↓
        </button>
      )}

      <form onSubmit={handleFormSubmit} className="relative shrink-0 border-t border-white/[0.06] p-3">
        {replyPreview && (
          <div className="mb-2 flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-white/60">
            <Reply className="h-3.5 w-3.5 shrink-0 text-fuchsia-300" />
            <div className="min-w-0 flex-1">
              <span className="block truncate text-[10px] font-semibold text-white/75">Ответ для {replyPreview.name || 'Гостя'}</span>
              <span className="block truncate text-[11px] text-white/45">{replyPreview.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setReplyTo(null)}
              aria-label="Убрать ответ"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-white/50 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {emojiOpen && (
          <div className="absolute bottom-full left-2 right-2 z-20 mb-1 max-h-[260px] overflow-y-auto rounded-2xl border border-white/10 bg-[#12121c]/98 p-2.5 shadow-[0_20px_50px_-12px_rgba(0,0,0,0.9)] backdrop-blur-xl">
            {EMOJI_GROUPS.map((group) => (
              <div key={group.title} className="mb-2 last:mb-0">
                <p className="mb-1 px-0.5 text-[10px] font-medium uppercase tracking-wider text-white/30">{group.title}</p>
                <div className="grid grid-cols-8 gap-0.5 sm:grid-cols-10">
                  {group.items.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => insertEmoji(emoji)}
                      aria-label={`Смайлик ${emoji}`}
                      className="grid h-8 place-items-center rounded-lg text-[19px] transition-transform hover:scale-110 hover:bg-white/10 active:scale-95"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={handleFilePick}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={!connected || uploading}
            aria-label="Отправить фото или картинку"
            title="Фото / картинка"
            className={cn(
              'grid h-10 w-9 shrink-0 place-items-center rounded-xl transition-colors',
              uploading ? 'text-fuchsia-200' : 'text-white/50 hover:bg-white/10 hover:text-white',
            )}
          >
            {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <span className="text-lg">📷</span>}
          </button>
          <button
            type="button"
            onClick={() => setEmojiOpen((value) => !value)}
            aria-label="Смайлики"
            title="Смайлики"
            className={cn(
              'grid h-10 w-9 shrink-0 place-items-center rounded-xl transition-colors',
              emojiOpen ? 'bg-fuchsia-500/20 text-fuchsia-200' : 'text-white/50 hover:bg-white/10 hover:text-white',
            )}
          >
            <Smile className="h-5 w-5" />
          </button>
          <Input
            ref={inputRef}
            value={text}
            onChange={(event) => handleTextChange(event.target.value)}
            placeholder={connected ? (replyTo ? 'Ваш ответ…' : 'Сообщение…') : 'Нет соединения…'}
            maxLength={400}
            disabled={!connected}
            autoComplete="off"
            enterKeyHint="send"
            aria-label="Сообщение в чат"
            className="h-10 min-w-0 flex-1 border-white/[0.08] bg-white/[0.04] text-[13px]"
          />
          <Button
            type="submit"
            variant="brand"
            size="icon"
            disabled={!connected || sending || uploading || !text.trim()}
            aria-label="Отправить сообщение"
            className="h-10 w-10 shrink-0 rounded-xl"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </div>
      </form>
    </section>
  );
}

'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Loader2, MessageCircle, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { ActionAck, ChatMessage } from '@/lib/types';

interface ChatPanelProps {
  messages: ChatMessage[];
  selfId: string | null;
  connected: boolean;
  onSend: (text: string) => Promise<ActionAck>;
  onClose?: () => void;
  className?: string;
}

function formatClock(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function ChatPanel({ messages, selfId, connected, onSend, onClose, className }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const value = text.trim();
    if (!value || sending || !connected) return;
    setSending(true);
    try {
      const result = await onSend(value);
      if (result.ok) {
        setText('');
        stickRef.current = true;
        window.setTimeout(() => {
          const el = scrollRef.current;
          if (el) el.scrollTop = el.scrollHeight;
        }, 30);
      } else {
        toast.error(result.error || 'Не удалось отправить сообщение.');
      }
    } catch {
      toast.error('Не удалось отправить сообщение. Проверьте соединение.');
    } finally {
      setSending(false);
    }
  }

  return (
    <section
      className={cn(
        'flex flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0b0b14]/95 text-white shadow-[0_24px_70px_-20px_rgba(0,0,0,0.9)] backdrop-blur-xl',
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

      <div ref={scrollRef} onScroll={handleScroll} className="chat-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3.5">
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
          return (
            <div key={message.id} className={cn('flex gap-2', own && 'flex-row-reverse')}>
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
                  className={cn(
                    'inline-block whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-left text-[13px] leading-relaxed',
                    own
                      ? 'rounded-tr-md bg-gradient-to-br from-violet-600 to-fuchsia-600 text-white'
                      : 'rounded-tl-md bg-white/[0.07] text-white/85',
                  )}
                >
                  {message.text}
                </div>
                {own && <span className="mt-0.5 text-[10px] text-white/25">{formatClock(message.at)}</span>}
              </div>
            </div>
          );
        })}
      </div>

      <form onSubmit={handleSubmit} className="flex shrink-0 items-center gap-2 border-t border-white/[0.06] p-3">
        <Input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={connected ? 'Сообщение…' : 'Нет соединения…'}
          maxLength={400}
          disabled={!connected}
          autoComplete="off"
          enterKeyHint="send"
          aria-label="Сообщение в чат"
          className="h-10 border-white/[0.08] bg-white/[0.04] text-[13px]"
        />
        <Button
          type="submit"
          variant="brand"
          size="icon"
          disabled={!connected || sending || !text.trim()}
          aria-label="Отправить сообщение"
          className="h-10 w-10 shrink-0 rounded-xl"
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </Button>
      </form>
    </section>
  );
}

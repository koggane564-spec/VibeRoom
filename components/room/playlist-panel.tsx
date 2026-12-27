'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ListVideo, Loader2, Play } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn, formatTime } from '@/lib/utils';
import type { ActionAck, VideoInfo } from '@/lib/types';

interface PlaylistPanelProps {
  video: VideoInfo;
  isHost: boolean;
  onSelect: (index: number) => Promise<ActionAck>;
}

function Thumb({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className="grid h-full w-full place-items-center bg-gradient-to-br from-violet-500/25 to-fuchsia-500/15 text-white/40">
        <Play className="h-4 w-4 fill-current" />
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover"
    />
  );
}

export function PlaylistPanel({ video, isHost, onSelect }: PlaylistPanelProps) {
  const playlist = video.playlist || [];
  const currentIndex = video.playlistIndex ?? 0;
  const [pending, setPending] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    const active = el?.querySelector<HTMLElement>('[data-active="true"]');
    if (el && active) {
      const top = active.offsetTop - el.clientHeight / 2 + active.clientHeight / 2;
      el.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  }, [currentIndex, video.id]);

  async function choose(index: number) {
    if (!isHost || pending !== null) return;
    setPending(index);
    try {
      const result = await onSelect(index);
      if (!result.ok) toast.error(result.error || 'Не удалось включить этот ролик.');
    } catch {
      toast.error('Не удалось переключить ролик. Проверьте соединение.');
    } finally {
      setPending(null);
    }
  }

  if (!playlist.length) return null;

  return (
    <section className="rounded-2xl border border-white/[0.08] bg-[#0d0d16]/80 p-4 text-white shadow-card backdrop-blur-xl">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
            <ListVideo className="h-4 w-4 text-fuchsia-300" />
            Плейлист
            <span className="hidden truncate text-xs font-normal text-white/35 sm:inline">
              · {video.playlistTitle || 'YouTube'}
            </span>
          </h2>
        </div>
        <Badge variant="violet">
          {currentIndex + 1} / {playlist.length}
        </Badge>
      </div>

      <div ref={listRef} className="chat-scroll max-h-[276px] space-y-1 overflow-y-auto pr-1">
        {playlist.map((item, index) => {
          const active = index === currentIndex;
          const busy = pending === index;
          return (
            <button
              key={item.id || `${item.webpageUrl}-${index}`}
              type="button"
              data-active={active}
              disabled={!isHost || pending !== null}
              onClick={() => choose(index)}
              title={isHost ? (active ? 'Перезапустить ролик' : 'Включить для всех') : 'Переключает только хост'}
              className={cn(
                'flex w-full items-center gap-3 rounded-xl border px-2 py-1.5 text-left transition-colors',
                active
                  ? 'border-violet-400/30 bg-violet-500/[0.12]'
                  : 'border-transparent hover:border-white/[0.06] hover:bg-white/[0.035]',
                isHost ? 'cursor-pointer' : 'cursor-default',
                pending !== null && !busy && 'opacity-50',
              )}
            >
              <span
                className={cn(
                  'w-6 shrink-0 text-center text-[11px] font-medium tabular-nums',
                  active ? 'text-violet-200' : 'text-white/30',
                )}
              >
                {busy ? <Loader2 className="mx-auto h-3.5 w-3.5 animate-spin text-violet-300" /> : index + 1}
              </span>
              <span className="relative block h-[46px] w-[82px] shrink-0 overflow-hidden rounded-lg bg-black/50">
                <Thumb src={item.thumbnail} alt={item.title} />
                {active && (
                  <span className="absolute inset-0 grid place-items-center bg-black/35">
                    <span className="grid h-6 w-6 place-items-center rounded-full bg-white/95 text-slate-950">
                      <Play className="ml-0.5 h-3 w-3 fill-current" />
                    </span>
                  </span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn('line-clamp-2 text-[12.5px] font-medium leading-snug', active ? 'text-white' : 'text-white/75')}>
                  {item.title}
                </span>
                <span className="mt-0.5 block text-[10.5px] text-white/35">
                  {item.duration ? formatTime(item.duration) : 'Видео'}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {!isHost && (
        <p className="mt-3 text-[11px] text-white/30">Ролики переключает хост. Следующий включится автоматически.</p>
      )}
    </section>
  );
}

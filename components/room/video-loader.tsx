'use client';

import { useState, type FormEvent } from 'react';
import { ArrowRight, Link2, Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { ActionAck } from '@/lib/types';

interface VideoLoaderProps {
  variant: 'hero' | 'bar';
  onSubmit: (url: string) => Promise<ActionAck>;
}

export function VideoLoader({ variant, onSubmit }: VideoLoaderProps) {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (loading) return;
    setError('');
    const value = url.trim();
    if (!value) {
      setError('Вставьте ссылку на видео.');
      return;
    }
    setLoading(true);
    try {
      const result = await onSubmit(value);
      if (result.ok) {
        setUrl('');
      } else {
        setError(result.error || 'Не удалось включить это видео.');
      }
    } catch {
      setError('Не удалось отправить ссылку. Проверьте соединение.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="w-full">
      {variant === 'bar' && (
        <div className="mb-2 flex items-center justify-between gap-2">
          <label htmlFor="video-url-bar" className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/75">
            <Sparkles className="h-3.5 w-3.5 text-violet-300" />
            Сменить видео для всех
          </label>
          <span className="hidden text-[11px] text-white/35 sm:inline">YouTube · TikTok · VK · Rutube · Twitch · MP4 / HLS</span>
        </div>
      )}

      <div className={cn('flex flex-col gap-2', variant === 'hero' ? 'sm:flex-row' : 'sm:flex-row')}>
        <div className="relative min-w-0 flex-1">
          <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/30" />
          <Input
            id={variant === 'bar' ? 'video-url-bar' : 'video-url-hero'}
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              if (error) setError('');
            }}
            placeholder="Вставьте ссылку: YouTube, TikTok, VK, Rutube, Twitch, .mp4…"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            disabled={loading}
            aria-label="Ссылка на видео"
            className={cn(
              'h-12 border-white/10 bg-white/[0.05] pl-10 pr-3 text-[15px] placeholder:text-white/30',
              error && 'border-rose-400/50 focus-visible:border-rose-400/70',
            )}
          />
        </div>
        <Button
          type="submit"
          variant="brand"
          size="lg"
          disabled={loading}
          className={cn('h-12 shrink-0 px-5', variant === 'hero' && 'sm:px-6')}
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Ищем видео…
            </>
          ) : (
            <>
              Включить
              <ArrowRight className="h-4 w-4" />
            </>
          )}
        </Button>
      </div>

      {variant === 'hero' && (
        <p className="mt-3 text-center text-[11px] leading-relaxed text-white/35 sm:text-xs">
          YouTube (видео, Shorts, плейлисты), TikTok, Instagram, X, VK Видео, Rutube, Vimeo, Twitch, Dailymotion,
          прямые ссылки .mp4 / .webm / .m3u8 и другие сайты.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2.5 flex items-start gap-1.5 rounded-xl border border-rose-400/20 bg-rose-500/10 px-3 py-2 text-left text-xs leading-relaxed text-rose-200">
          <span className="mt-0.5 shrink-0">•</span>
          {error}
        </p>
      )}
    </form>
  );
}

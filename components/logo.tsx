import Link from 'next/link';
import { Play } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Logo({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <Link href="/" className={cn('group inline-flex items-center gap-2.5', className)} aria-label="VibeRoom — на главную">
      <span className="relative grid h-9 w-9 place-items-center overflow-hidden rounded-[11px] bg-gradient-to-br from-violet-500 via-fuchsia-500 to-rose-500 shadow-[0_8px_24px_-8px_rgba(217,70,239,0.8)] transition-transform group-hover:scale-105">
        <span className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.4),transparent_55%)]" />
        <Play className="relative h-4 w-4 translate-x-[1px] fill-white text-white" strokeWidth={2.5} />
      </span>
      {!compact && (
        <span className="text-[19px] font-bold tracking-tight text-white">
          Vibe<span className="text-white/50">Room</span>
        </span>
      )}
    </Link>
  );
}

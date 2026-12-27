import type { VideoSource } from './types';

export const SOURCE_LABEL: Record<VideoSource, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  instagram: 'Instagram',
  twitter: 'X (Twitter)',
  vk: 'VK Видео',
  rutube: 'Rutube',
  vimeo: 'Vimeo',
  twitch: 'Twitch',
  dailymotion: 'Dailymotion',
  direct: 'Видеофайл',
  generic: 'Видео',
};

/** Tailwind classes for the source pill. */
export const SOURCE_STYLE: Record<VideoSource, string> = {
  youtube: 'border-red-400/25 bg-red-500/10 text-red-200',
  tiktok: 'border-cyan-400/25 bg-cyan-500/10 text-cyan-200',
  instagram: 'border-pink-400/25 bg-pink-500/10 text-pink-200',
  twitter: 'border-sky-400/25 bg-sky-500/10 text-sky-200',
  vk: 'border-blue-400/25 bg-blue-500/10 text-blue-200',
  rutube: 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200',
  vimeo: 'border-teal-400/25 bg-teal-500/10 text-teal-200',
  twitch: 'border-violet-400/25 bg-violet-500/10 text-violet-200',
  dailymotion: 'border-indigo-400/25 bg-indigo-500/10 text-indigo-200',
  direct: 'border-amber-400/25 bg-amber-500/10 text-amber-200',
  generic: 'border-white/15 bg-white/5 text-white/75',
};

export function sourceLabel(source: VideoSource): string {
  return SOURCE_LABEL[source] || 'Видео';
}

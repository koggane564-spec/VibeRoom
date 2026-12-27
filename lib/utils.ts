import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatTime(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Target position (seconds) for the shared timeline at a given server time. */
export function targetPosition(
  playback: { playing: boolean; position: number; updatedAt: number; rate: number },
  serverNow: number,
  isLive = false,
): number {
  if (!playback.playing || isLive) return Math.max(0, playback.position);
  const elapsed = Math.max(0, (serverNow - playback.updatedAt) / 1000);
  return Math.max(0, playback.position + elapsed * (playback.rate || 1));
}

export function parseRoomCode(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  const fromLink = raw.match(/\/room\/([A-Za-z0-9]{6})(?:[/?#]|$)/);
  const candidate = (fromLink ? fromLink[1] : raw).toUpperCase();
  return /^[A-Z0-9]{6}$/.test(candidate) ? candidate : null;
}

export function getOrCreateNickname(): string {
  const names = ['Лис', 'Кот', 'Сова', 'Енот', 'Пингвин', 'Дельфин', 'Тигр', 'Ёж', 'Кит', 'Барс'];
  return `${names[Math.floor(Math.random() * names.length)]} ${Math.floor(100 + Math.random() * 900)}`;
}

export function loadNickname(): string {
  if (typeof window === 'undefined') return '';
  return window.localStorage.getItem('viberoom_name') || '';
}

export function saveNickname(name: string) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem('viberoom_name', name.trim().slice(0, 20));
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below.
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

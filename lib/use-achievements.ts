'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

export interface Achievement {
  id: string;
  title: string;
  emoji: string;
  description: string;
}

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'first_join', title: 'Первый шаг', emoji: '🎬', description: 'Вошли в комнату' },
  { id: 'host', title: 'Режиссёр', emoji: '👑', description: 'Создали комнату и управляли просмотром' },
  { id: 'first_message', title: 'Первое слово', emoji: '💬', description: 'Отправили первое сообщение' },
  { id: 'chatterbox', title: 'Болтун', emoji: '🗣️', description: 'Отправили 10 сообщений' },
  { id: 'reactor', title: 'Эмоциональный', emoji: '😂', description: 'Поставили 5 реакций' },
  { id: 'photographer', title: 'Фотограф', emoji: '📸', description: 'Отправили картинку в чат' },
  { id: 'voice_chat', title: 'Голос', emoji: '🎤', description: 'Включили голосовой чат' },
  { id: 'crowd', title: 'Компания', emoji: '👥', description: 'В комнате 5 и больше человек' },
  { id: 'night_owl', title: 'Ночная сова', emoji: '🦉', description: 'Смотрели после 22:00' },
  { id: 'returning', title: 'Возвращенец', emoji: '🔄', description: 'Заходили в VibeRoom снова' },
  { id: 'binge', title: 'Сериаломан', emoji: '📺', description: 'Посмотрели 3 видео подряд' },
  { id: 'marathon', title: 'Марафонец', emoji: '🏃', description: 'Смотрели 30 минут подряд' },
  { id: 'explorer', title: 'Исследователь', emoji: '🧭', description: 'Разблокировали 6 достижений' },
];

const STORAGE_KEY = 'viberoom_achievements';
const VISITED_KEY = 'viberoom_visited';

export function useAchievements() {
  const [unlocked, setUnlocked] = useState<string[]>([]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) setUnlocked(JSON.parse(raw));
    } catch {
      // ignore
    }
  }, []);

  const unlock = useCallback((id: string) => {
    setUnlocked((prev) => {
      if (prev.includes(id)) return prev;
      const ach = ACHIEVEMENTS.find((item) => item.id === id);
      const next = [...prev, id];
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      if (ach) toast.success(`${ach.emoji} Достижение: ${ach.title}`);
      return next;
    });
  }, []);

  const isUnlocked = useCallback((id: string) => unlocked.includes(id), [unlocked]);

  return { achievements: ACHIEVEMENTS, unlocked, unlock, isUnlocked };
}
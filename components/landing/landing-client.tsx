'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  ArrowRight,
  Check,
  Clapperboard,
  Copy,
  Download,
  Film,
  Globe,
  Link2,
  ListVideo,
  Loader2,
  MessageCircle,
  MonitorPlay,
  Music2,
  Play,
  RefreshCw,
  Sparkles,
  Tv,
  Users,
  Video,
  Zap,
} from 'lucide-react';
import { Logo } from '@/components/logo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { connectSocket } from '@/lib/socket-client';
import { getOrCreateNickname, loadNickname, parseRoomCode, saveNickname } from '@/lib/utils';
import type { JoinAck } from '@/lib/types';

const PLATFORMS = [
  { label: 'YouTube', icon: MonitorPlay, className: 'text-red-200 border-red-400/20 bg-red-500/10' },
  { label: 'TikTok', icon: Music2, className: 'text-cyan-200 border-cyan-400/20 bg-cyan-500/10' },
  { label: 'Instagram', icon: Sparkles, className: 'text-pink-200 border-pink-400/20 bg-pink-500/10' },
  { label: 'VK Видео', icon: Video, className: 'text-blue-200 border-blue-400/20 bg-blue-500/10' },
  { label: 'Rutube', icon: Play, className: 'text-emerald-200 border-emerald-400/20 bg-emerald-500/10' },
  { label: 'X / Twitter', icon: MessageCircle, className: 'text-sky-200 border-sky-400/20 bg-sky-500/10' },
  { label: 'Vimeo', icon: Clapperboard, className: 'text-teal-200 border-teal-400/20 bg-teal-500/10' },
  { label: 'Twitch', icon: Tv, className: 'text-violet-200 border-violet-400/20 bg-violet-500/10' },
  { label: 'Dailymotion', icon: Film, className: 'text-indigo-200 border-indigo-400/20 bg-indigo-500/10' },
  { label: 'MP4 / WebM / HLS', icon: Link2, className: 'text-amber-200 border-amber-400/20 bg-amber-500/10' },
  { label: 'Плейлисты YouTube', icon: ListVideo, className: 'text-fuchsia-200 border-fuchsia-400/20 bg-fuchsia-500/10' },
  { label: 'и ещё 1000+ сайтов', icon: Globe, className: 'text-white/70 border-white/15 bg-white/5' },
];

const STEPS = [
  {
    n: '01',
    title: 'Создайте комнату',
    text: 'Получите короткий код и ссылку-приглашение. Отправьте её друзьям в любой мессенджер.',
    icon: Users,
  },
  {
    n: '02',
    title: 'Вставьте любую ссылку',
    text: 'YouTube, TikTok, VK, Rutube, Twitch или прямой .mp4. Сервер сам найдёт видео и включит его у всех.',
    icon: Link2,
  },
  {
    n: '03',
    title: 'Смотрите синхронно',
    text: 'Пауза, перемотка и смена ролика мгновенно повторяются у каждого. Общайтесь в чате рядом.',
    icon: RefreshCw,
  },
];

export function LandingClient() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [joinInput, setJoinInput] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [joinError, setJoinError] = useState('');
  const [showJoin, setShowJoin] = useState(false);

  useEffect(() => {
    const saved = loadNickname();
    if (saved) {
      setName(saved);
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const invitedCode = parseRoomCode(params.get('room') || params.get('code') || '');
    if (invitedCode) {
      setJoinInput(invitedCode);
      setShowJoin(true);
    }
  }, []);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (creating) return;
    setCreateError('');
    setCreating(true);
    const cleanName = name.trim().slice(0, 20) || getOrCreateNickname();
    try {
      const socket = await connectSocket();
      const result = await new Promise<JoinAck>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Сервер не ответил. Попробуйте ещё раз.')), 12_000);
        socket.emit('room:create', { name: cleanName }, (ack) => {
          clearTimeout(timer);
          resolve(ack);
        });
      });
      if (!result.ok) {
        setCreateError(result.error);
        return;
      }
      saveNickname(cleanName);
      window.sessionStorage.setItem(`viberoom_session_${result.code}`, result.token);
      router.push(`/room/${result.code}`);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Не удалось создать комнату. Попробуйте ещё раз.');
    } finally {
      setCreating(false);
    }
  }

  function handleJoin(event: FormEvent) {
    event.preventDefault();
    setJoinError('');
    const code = parseRoomCode(joinInput);
    if (!code) {
      setJoinError('Введите код из 6 символов или вставьте ссылку-приглашение.');
      return;
    }
    const cleanName = name.trim().slice(0, 20) || loadNickname() || getOrCreateNickname();
    saveNickname(cleanName);
    router.push(`/room/${code}`);
  }

  function handlePasteFromClipboard() {
    if (!navigator.clipboard?.readText) {
      toast.info('Вставьте ссылку вручную: Ctrl+V');
      return;
    }
    navigator.clipboard
      .readText()
      .then((text) => setJoinInput(text.trim()))
      .catch(() => toast.info('Браузер не дал доступ к буферу. Вставьте ссылку вручную.'));
  }

  async function pasteName() {
    const generated = getOrCreateNickname();
    setName(generated);
  }

  return (
    <div className="relative min-h-dvh overflow-hidden bg-[#07070c]">
      {/* Ambient background */}
      <div className="pointer-events-none absolute inset-0 -z-0">
        <div className="absolute inset-0 bg-grid [mask-image:radial-gradient(ellipse_75%_55%_at_50%_0%,black,transparent)]" />
        <div className="absolute -top-40 left-[8%] h-[460px] w-[460px] rounded-full bg-violet-600/25 blur-[130px]" />
        <div className="absolute -top-24 right-[4%] h-[420px] w-[420px] rounded-full bg-fuchsia-600/20 blur-[130px]" />
        <div className="absolute top-[42%] right-[20%] h-[340px] w-[340px] rounded-full bg-rose-500/10 blur-[120px]" />
        <div className="absolute bottom-0 left-[30%] h-[380px] w-[520px] rounded-full bg-indigo-600/10 blur-[140px]" />
      </div>

      <div className="relative z-10 flex min-h-dvh flex-col">
        <header className="container flex h-[72px] items-center justify-between">
          <Logo />
          <nav className="flex items-center gap-2">
            <Button variant="ghost" size="sm" className="hidden sm:inline-flex" asChild>
              <a href="#how">Как это работает</a>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <a href="/VibeRoom.apk" download>
                <Download className="h-4 w-4" />
                <span className="hidden sm:inline">Android APK</span>
                <span className="sm:hidden">APK</span>
              </a>
            </Button>
          </nav>
        </header>

        <main className="flex-1">
          {/* Hero */}
          <section className="container grid items-center gap-14 pb-16 pt-10 lg:grid-cols-[1.05fr_0.95fr] lg:pb-24 lg:pt-16">
            <div className="animate-fade-up">
              <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs text-white/70 backdrop-blur">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                </span>
                Совместный просмотр без границ
              </div>

              <h1 className="text-balance text-[40px] font-extrabold leading-[1.05] tracking-[-0.03em] text-white sm:text-5xl xl:text-[60px]">
                Смотрите видео вместе.
                <span className="block text-gradient">С любой ссылкой.</span>
              </h1>

              <p className="mt-6 max-w-xl text-base leading-relaxed text-white/55 sm:text-lg">
                Вставьте ссылку на YouTube, TikTok, VK, Rutube, Twitch или прямой файл — VibeRoom сам найдёт видео,
                включит его в общем плеере и синхронизирует для всех участников комнаты.
              </p>

              <div className="mt-8 max-w-xl rounded-3xl border border-white/[0.09] bg-[#0c0c16]/80 p-2.5 shadow-card backdrop-blur-xl">
                <form onSubmit={handleCreate} className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <Input
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="Ваше имя (необязательно)"
                      maxLength={20}
                      autoComplete="nickname"
                      className="h-12 border-transparent bg-white/[0.045] pl-4 pr-20 text-[15px] focus-visible:border-violet-400/50"
                      aria-label="Ваше имя"
                    />
                    <button
                      type="button"
                      onClick={pasteName}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-white/45 transition-colors hover:bg-white/10 hover:text-white"
                    >
                      Случайное
                    </button>
                  </div>
                  <Button type="submit" variant="brand" size="lg" disabled={creating} className="h-12 shrink-0 px-6">
                    {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
                    {creating ? 'Создаём…' : 'Создать комнату'}
                  </Button>
                </form>
                {createError && <p className="px-3 pb-1 pt-2 text-sm text-rose-300">{createError}</p>}

                <div className="mt-2 flex flex-col gap-2 border-t border-white/[0.06] px-3 pb-1 pt-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-white/40">Уже есть код или ссылка от друга?</p>
                  <button
                    type="button"
                    onClick={() => setShowJoin((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-left text-xs font-medium text-violet-300 transition-colors hover:text-violet-200"
                  >
                    Войти по коду
                    <ArrowRight className={`h-3.5 w-3.5 transition-transform ${showJoin ? 'rotate-90' : ''}`} />
                  </button>
                </div>

                {showJoin && (
                  <form onSubmit={handleJoin} className="mt-2 flex flex-col gap-2 border-t border-white/[0.06] px-1 pb-1 pt-3 sm:flex-row">
                    <div className="relative flex-1">
                      <Input
                        value={joinInput}
                        onChange={(event) => setJoinInput(event.target.value)}
                        placeholder="Код комнаты или ссылка-приглашение"
                        className="h-11 pr-20 font-mono uppercase tracking-wider placeholder:font-sans placeholder:normal-case placeholder:tracking-normal"
                        aria-label="Код комнаты или ссылка"
                      />
                      <button
                        type="button"
                        onClick={handlePasteFromClipboard}
                        className="absolute right-2 top-1/2 inline-flex -translate-y-1/2 items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium text-white/45 transition-colors hover:bg-white/10 hover:text-white"
                      >
                        <Copy className="h-3 w-3" />
                        Вставить
                      </button>
                    </div>
                    <Button type="submit" variant="default" className="h-11 shrink-0 bg-white/90 px-5">
                      Войти
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                    {joinError && <p className="text-sm text-rose-300 sm:absolute sm:mt-12">{joinError}</p>}
                  </form>
                )}
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-white/40">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-emerald-400" /> Без регистрации
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-emerald-400" /> Работает в браузере и Android
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-emerald-400" /> До 20 человек в комнате
                </span>
              </div>
            </div>

            {/* Hero mock player */}
            <div className="relative mx-auto w-full max-w-[560px] animate-fade-up [animation-delay:120ms]">
              <div className="absolute -inset-6 -z-10 rounded-[40px] bg-gradient-to-br from-violet-600/25 via-fuchsia-600/15 to-rose-500/20 blur-3xl" />

              <div className="absolute -left-5 top-16 z-20 hidden rotate-[-5deg] items-center gap-2 rounded-2xl border border-white/10 bg-[#12121f]/95 px-3.5 py-2.5 text-xs font-medium text-white shadow-2xl backdrop-blur sm:flex">
                <span className="grid h-7 w-7 place-items-center rounded-lg bg-cyan-500/15 text-cyan-300">
                  <Music2 className="h-3.5 w-3.5" />
                </span>
                TikTok — готово
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              </div>
              <div className="absolute -right-4 top-40 z-20 hidden rotate-[4deg] items-center gap-2 rounded-2xl border border-white/10 bg-[#12121f]/95 px-3.5 py-2.5 text-xs font-medium text-white shadow-2xl backdrop-blur sm:flex">
                <span className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-500/15 text-emerald-300">
                  <Play className="h-3.5 w-3.5 fill-current" />
                </span>
                Rutube — готово
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              </div>
              <div className="glass rounded-[28px] p-3 shadow-glow">
                <div className="relative aspect-video overflow-hidden rounded-[20px] border border-white/[0.06] bg-[linear-gradient(140deg,#1b1035_0%,#0e0b1b_48%,#250d21_100%)]">
                  <div className="absolute -left-10 -top-10 h-48 w-48 rounded-full bg-violet-500/30 blur-3xl" />
                  <div className="absolute -bottom-16 right-0 h-56 w-56 rounded-full bg-fuchsia-500/25 blur-3xl" />
                  <div className="absolute inset-0 bg-grid opacity-40" />

                  <div className="absolute left-4 top-4 flex items-center gap-2">
                    <span className="rounded-full border border-white/10 bg-black/35 px-2.5 py-1 text-[11px] font-medium text-white/80 backdrop-blur">
                      YouTube
                    </span>
                    <span className="rounded-full border border-emerald-400/20 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-200 backdrop-blur">
                      Синхронизировано
                    </span>
                  </div>
                  <div className="absolute right-4 top-4 flex items-center gap-1.5 rounded-full border border-white/10 bg-black/35 px-2.5 py-1 text-[11px] text-white/75 backdrop-blur">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    4 онлайн
                  </div>

                  <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
                    <div className="grid h-20 w-20 place-items-center rounded-full bg-white text-slate-950 shadow-[0_20px_50px_-12px_rgba(255,255,255,0.55)]">
                      <Play className="ml-1 h-8 w-8 fill-current" />
                    </div>
                  </div>

                  <div className="absolute inset-x-4 bottom-4">
                    <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-white/15">
                      <div className="relative h-full w-[42%] rounded-full bg-gradient-to-r from-violet-400 to-fuchsia-400">
                        <span className="absolute -right-1 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full bg-white shadow" />
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-medium text-white/55">
                      <span>12:48</span>
                      <span>30:12</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 px-2 pb-1 pt-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-white">Вставляйте ссылку — остальное сделаем мы</p>
                    <p className="mt-0.5 text-xs text-white/40">Плеер сам подстроится под источник</p>
                  </div>
                  <div className="flex -space-x-2">
                    {['#f472b6', '#a78bfa', '#38bdf8', '#34d399'].map((color) => (
                      <span
                        key={color}
                        className="grid h-7 w-7 place-items-center rounded-full border-2 border-[#0d0d16] text-[10px] font-bold text-white"
                        style={{ backgroundColor: color }}
                      >
                        {['А', 'М', 'К', 'Т'][['#f472b6', '#a78bfa', '#38bdf8', '#34d399'].indexOf(color)]}
                      </span>
                    ))}
                    <span className="grid h-7 w-7 place-items-center rounded-full border-2 border-[#0d0d16] bg-white/10 text-[10px] font-bold text-white/70">
                      +2
                    </span>
                  </div>
                </div>
              </div>

              <div className="glass mt-4 hidden items-start gap-3 rounded-2xl p-3.5 sm:flex">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-sky-400 to-violet-500 text-[11px] font-bold text-white">
                  М
                </span>
                <div>
                  <p className="text-xs font-semibold text-white/85">Маша <span className="ml-1 font-normal text-white/35">только что</span></p>
                  <p className="mt-0.5 text-[13px] text-white/60">Ставь на паузу, я за чаем 🙂</p>
                </div>
                <span className="ml-auto mt-1 flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300">
                  <Zap className="h-3 w-3" /> 0.2 с
                </span>
              </div>
            </div>
          </section>

          {/* Platforms */}
          <section className="border-y border-white/[0.06] bg-white/[0.015] py-10">
            <div className="container">
              <p className="mb-5 text-center text-xs font-medium uppercase tracking-[0.22em] text-white/35">
                Одна ссылка — любой источник
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {PLATFORMS.map((platform) => {
                  const Icon = platform.icon;
                  return (
                    <span
                      key={platform.label}
                      className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-[13px] font-medium ${platform.className}`}
                    >
                      <Icon className="h-4 w-4" />
                      {platform.label}
                    </span>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Features / how */}
          <section id="how" className="container py-20 sm:py-24">
            <div className="mx-auto mb-12 max-w-2xl text-center">
              <p className="mb-3 text-xs font-semibold uppercase tracking-[0.22em] text-violet-300/80">Три шага до совместного вечера</p>
              <h2 className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
                Никаких скачиваний и плагинов
              </h2>
              <p className="mt-4 text-white/50">
                VibeRoom работает в браузере и в Android-приложении. Достаточно ссылки и пары секунд.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              {STEPS.map((step) => {
                const Icon = step.icon;
                return (
                  <div
                    key={step.n}
                    className="group relative overflow-hidden rounded-3xl border border-white/[0.08] bg-white/[0.025] p-6 transition-colors hover:border-violet-400/25 hover:bg-white/[0.04]"
                  >
                    <div className="absolute -right-10 -top-10 h-32 w-32 rounded-full bg-violet-500/10 blur-2xl transition-opacity group-hover:bg-fuchsia-500/20" />
                    <div className="mb-8 flex items-center justify-between">
                      <span className="grid h-11 w-11 place-items-center rounded-2xl border border-white/10 bg-white/[0.05] text-violet-200">
                        <Icon className="h-5 w-5" />
                      </span>
                      <span className="font-mono text-xs tracking-widest text-white/25">{step.n}</span>
                    </div>
                    <h3 className="text-lg font-semibold text-white">{step.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-white/50">{step.text}</p>
                  </div>
                );
              })}
            </div>

            <div className="mt-6 grid gap-4 md:grid-cols-2">
              <div className="flex items-start gap-4 rounded-3xl border border-white/[0.08] bg-gradient-to-br from-violet-500/[0.08] to-transparent p-6">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-violet-500/15 text-violet-200">
                  <Zap className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="font-semibold text-white">Синхронизация до долей секунды</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-white/50">
                    Сервер хранит общую временную шкалу. Если кто-то отстал или буферизуется, плеер сам догонит
                    остальных. Управляет хост — случайные нажатия не собьют просмотр.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-4 rounded-3xl border border-white/[0.08] bg-gradient-to-br from-rose-500/[0.07] to-transparent p-6">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-rose-500/15 text-rose-200">
                  <MessageCircle className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="font-semibold text-white">Чат и список участников</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-white/50">
                    Обсуждайте происходящее на экране здесь же. Пригласите до 20 человек одной ссылкой или коротким
                    кодом комнаты — регистрация не нужна.
                  </p>
                </div>
              </div>
            </div>
          </section>
        </main>

        <footer className="border-t border-white/[0.06]">
          <div className="container flex flex-col items-center justify-between gap-4 py-7 text-xs text-white/35 sm:flex-row">
            <div className="flex items-center gap-2.5">
              <Logo compact />
              <span>VibeRoom — совместный просмотр видео</span>
            </div>
            <div className="flex items-center gap-4">
              <a href="/VibeRoom.apk" download className="inline-flex items-center gap-1.5 transition-colors hover:text-white">
                <Download className="h-3.5 w-3.5" /> Скачать для Android
              </a>
              <span className="text-white/20">•</span>
              <span>Публичные видео. Уважайте авторские права.</span>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}

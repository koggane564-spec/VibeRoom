import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const YTDLP_BIN = process.env.YTDLP_PATH || 'yt-dlp';
const MAX_BUFFER = 64 * 1024 * 1024;

export class YtdlpError extends Error {
  raw: string;
  missingBinary: boolean;

  constructor(raw: string, missingBinary = false) {
    super(raw);
    this.name = 'YtdlpError';
    this.raw = raw;
    this.missingBinary = missingBinary;
  }
}

export interface RunYtdlpOptions {
  extraArgs?: string[];
  timeoutMs?: number;
}

/**
 * Calls `yt-dlp -J` (dump JSON, no download) for a single URL.
 * Cookies are optional: set YTDLP_COOKIES_FILE to a Netscape cookies.txt file
 * when a site (Instagram, VK, etc.) requires a logged-in session.
 */
function resolveCookiesFile(): string | undefined {
  if (process.env.YTDLP_COOKIES_FILE) return process.env.YTDLP_COOKIES_FILE;
  const content = process.env.YTDLP_COOKIES;
  if (!content) return undefined;
  const path = join(tmpdir(), 'viberoom-ytdlp-cookies.txt');
  try {
    writeFileSync(path, content, 'utf-8');
    return path;
  } catch {
    return undefined;
  }
}

export function runYtdlp(url: string, options: RunYtdlpOptions = {}): Promise<Record<string, unknown>> {
  const cookies = resolveCookiesFile();
  const args = [
    '--ignore-config',
    '-J',
    '--no-warnings',
    '--skip-download',
    '--no-progress',
    '--socket-timeout',
    '15',
    '--retries',
    '2',
    '--extractor-retries',
    '1',
    '--js-runtimes',
    'node',
    '--remote-components',
    'ejs:github',
    ...(cookies ? ['--cookies', cookies] : []),
    ...(options.extraArgs ?? []),
    '--',
    url,
  ];

  return new Promise((resolve, reject) => {
    execFile(
      YTDLP_BIN,
      args,
      { timeout: options.timeoutMs ?? 35_000, maxBuffer: MAX_BUFFER, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) {
          const rawErr = String(stderr || '').trim();
          const errCode = (error as NodeJS.ErrnoException).code;
          const missing = errCode === 'ENOENT';
          const raw = missing
            ? 'yt-dlp is not installed or not found in PATH'
            : rawErr || error.message || 'yt-dlp failed';
          reject(new YtdlpError(raw, missing));
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as Record<string, unknown>;
          resolve(parsed);
        } catch {
          reject(new YtdlpError('yt-dlp returned invalid JSON'));
        }
      },
    );
  });
}

/** Turn noisy yt-dlp stderr into a short, user-facing Russian message. */
export function humanizeYtdlpError(error: YtdlpError): string {
  const raw = error.raw || '';
  const lower = raw.toLowerCase();

  if (error.missingBinary) {
    return 'На сервере не установлен yt-dlp. Установите его командой «pip install yt-dlp» и перезапустите сервер.';
  }
  if (lower.includes('no video could be found')) return 'В этом посте нет видео.';
  if (lower.includes('impersonat')) {
    return 'Сайт требует дополнительную защиту. Установите на сервере пакет curl-cffi или попробуйте другую ссылку.';
  }
  if (
    lower.includes('sign in') ||
    lower.includes('log in') ||
    lower.includes('login') ||
    lower.includes('cookies') ||
    lower.includes('logged-in') ||
    lower.includes('empty media response') ||
    lower.includes('authentication') ||
    lower.includes('private video') ||
    lower.includes('members-only') ||
    lower.includes('subscribe to view')
  ) {
    return 'Видео закрыто настройками доступа или требует входа в аккаунт. Работают только публичные ролики.';
  }
  if (
    lower.includes('not found') ||
    lower.includes('404') ||
    lower.includes('does not exist') ||
    lower.includes('deleted') ||
    lower.includes('no longer available') ||
    lower.includes('video unavailable') ||
    lower.includes('is unavailable') ||
    lower.includes('has been removed')
  ) {
    return 'Видео недоступно: возможно, оно удалено или ссылка неверна.';
  }
  if (lower.includes('unsupported url')) {
    return 'Этот сайт пока не поддерживается. Попробуйте прямую ссылку на видеофайл (.mp4, .webm, .m3u8).';
  }
  if (lower.includes('will begin') || lower.includes('not started') || lower.includes('premieres in')) {
    return 'Прямой эфир или премьера ещё не начались.';
  }
  if (lower.includes('timed out') || lower.includes('timeout')) {
    return 'Сайт слишком долго отвечает. Попробуйте ещё раз.';
  }
  if (lower.includes('geo') && (lower.includes('restrict') || lower.includes('block'))) {
    return 'Видео недоступно в вашем регионе.';
  }
  return 'Не удалось найти видео по этой ссылке. Проверьте, что ссылка открывается в браузере.';
}

/** True when yt-dlp clearly says the video/post does not exist or has no video. */
export function isPermanentYtdlpFailure(error: YtdlpError): boolean {
  const lower = (error.raw || '').toLowerCase();
  if (error.missingBinary) return false;
  return (
    lower.includes('no video could be found') ||
    lower.includes('not found') ||
    lower.includes('404') ||
    lower.includes('does not exist') ||
    lower.includes('deleted') ||
    lower.includes('no longer available') ||
    lower.includes('video unavailable') ||
    lower.includes('is unavailable') ||
    lower.includes('has been removed') ||
    lower.includes('unsupported url')
  );
}

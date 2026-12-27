import crypto from 'node:crypto';
import { cacheGet, cacheSet, registerStream, store, type HeaderMap } from './store';
import { humanizeYtdlpError, isPermanentYtdlpFailure, runYtdlp, YtdlpError } from './ytdlp';
import { SOURCE_LABEL } from '../platforms';
import type { VideoInfo, VideoSource } from '../types';

export class ExtractError extends Error {
  code: string;
  status: number;

  constructor(message: string, code = 'EXTRACT_FAILED', status = 422) {
    super(message);
    this.name = 'ExtractError';
    this.code = code;
    this.status = status;
  }
}

type YtInfo = Record<string, any>;

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAGE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const DIRECT_MEDIA: Record<string, { mime: string; hls?: boolean }> = {
  mp4: { mime: 'video/mp4' },
  m4v: { mime: 'video/mp4' },
  webm: { mime: 'video/webm' },
  mov: { mime: 'video/quicktime' },
  ogv: { mime: 'video/ogg' },
  ogg: { mime: 'video/ogg' },
  mkv: { mime: 'video/x-matroska' },
  flv: { mime: 'video/x-flv' },
  ts: { mime: 'video/mp2t' },
  m3u8: { mime: 'application/vnd.apple.mpegurl', hls: true },
};

interface ExtractOptions {
  /** Do not expand a playlist, only extract the single video. */
  noPlaylist?: boolean;
}

// ---------------------------------------------------------------------------
// Input normalization and small helpers
// ---------------------------------------------------------------------------

export function normalizeVideoInput(input: string): string {
  let raw = (input || '').trim();
  if (!raw) throw new ExtractError('Вставьте ссылку на видео', 'EMPTY_URL', 400);
  if (raw.length > 4096) throw new ExtractError('Ссылка слишком длинная', 'URL_TOO_LONG', 400);

  if (raw.includes('<iframe')) {
    const iframeSrc = raw.match(/<iframe[^>]+src=["']([^"']+)["']/i);
    if (iframeSrc) raw = iframeSrc[1];
  }
  raw = raw.replace(/&amp;/gi, '&').replace(/&#0?38;/g, '&').trim();
  if (raw.startsWith('//')) raw = `https:${raw}`;

  const found = raw.match(/https?:\/\/[^\s<>"']+/i);
  if (found) {
    raw = found[0];
  } else if (/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/[^\s]*)?$/i.test(raw)) {
    raw = `https://${raw}`;
  } else {
    throw new ExtractError('Это не похоже на ссылку. Вставьте адрес страницы или видеофайла.', 'INVALID_URL', 400);
  }

  raw = raw.replace(/[),.;!?]+$/g, '');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ExtractError('Не удалось разобрать ссылку. Проверьте её правильность.', 'INVALID_URL', 400);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ExtractError('Поддерживаются только ссылки http и https.', 'INVALID_URL', 400);
  }
  if (isPrivateHost(parsed.hostname)) {
    throw new ExtractError('Ссылки на локальные и внутренние адреса запрещены.', 'PRIVATE_HOST', 400);
  }
  return parsed.toString();
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === '::1' || host === '::' || host === '0.0.0.0') return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^(fc|fd|fe80:)/i.test(host)) return true;
  return false;
}

function normalizeHost(hostname: string): string {
  return hostname.toLowerCase().replace(/^(www|m|mobile|music)\./, '');
}

function isHost(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function extFromUrl(rawUrl: string): string | null {
  try {
    const path = new URL(rawUrl).pathname.toLowerCase();
    const match = path.match(/\.([a-z0-9]{2,5})$/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function num(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : (value as number);
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
}

function cleanTitle(value: unknown, fallback = 'Видео'): string {
  if (typeof value !== 'string') return fallback;
  const title = value.replace(/\s+/g, ' ').trim();
  return title ? title.slice(0, 180) : fallback;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
}

function prettifyFilename(rawUrl: string): string {
  try {
    const path = new URL(rawUrl).pathname;
    const last = path.split('/').filter(Boolean).pop() || '';
    const decoded = decodeURIComponent(last).replace(/\.[a-z0-9]{2,5}$/i, '');
    const pretty = decoded.replace(/[_+]+/g, ' ').replace(/\s+/g, ' ').trim();
    return pretty ? pretty.slice(0, 160) : 'Видео по ссылке';
  } catch {
    return 'Видео по ссылке';
  }
}

function makeVideo(input: Omit<VideoInfo, 'id' | 'controllable'> & { controllable?: boolean }): VideoInfo {
  return {
    ...input,
    id: crypto.randomBytes(8).toString('hex'),
    controllable: input.controllable ?? true,
  };
}

function pickThumbnail(info: YtInfo): string | null {
  if (typeof info.thumbnail === 'string' && info.thumbnail) return info.thumbnail;
  const thumbs = Array.isArray(info.thumbnails) ? (info.thumbnails as YtInfo[]) : [];
  const valid = thumbs.filter((t) => typeof t?.url === 'string' && t.url);
  if (!valid.length) return null;
  const preferred = valid
    .filter((t) => (Number(t.width) || 0) >= 640)
    .sort((a, b) => (Number(a.width) || 0) - (Number(b.width) || 0))[0];
  return (preferred || valid[valid.length - 1]).url as string;
}

function sanitizeHeaders(...maps: Array<unknown>): HeaderMap {
  const allowed = new Set(['user-agent', 'referer', 'origin', 'cookie', 'accept-language']);
  const result: HeaderMap = {};
  for (const map of maps) {
    if (!map || typeof map !== 'object') continue;
    for (const [key, value] of Object.entries(map as Record<string, unknown>)) {
      const lower = key.toLowerCase();
      if (allowed.has(lower) && typeof value === 'string' && value) result[lower] = value;
    }
  }
  if (!result['user-agent']) result['user-agent'] = UA;
  return result;
}

async function fetchJson(url: string, timeoutMs = 8000): Promise<YtInfo | null> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': PAGE_UA, Accept: 'application/json, text/plain, */*' },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as YtInfo;
  } catch {
    return null;
  }
}

async function fetchOpenGraph(url: string): Promise<{ title?: string; image?: string; description?: string }> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': PAGE_UA,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok || !res.body) return {};
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('html')) {
      await res.body.cancel().catch(() => undefined);
      return {};
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let html = '';
    while (html.length < 300_000) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });
      if (html.includes('</head>')) break;
    }
    await reader.cancel().catch(() => undefined);

    const meta: Record<string, string> = {};
    for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
      const key =
        tag.match(/(?:property|name|itemprop)=["']([^"']+)["']/i)?.[1]?.toLowerCase() ||
        tag.match(/(?:content)=["'][^"']*["'][^>]*(?:property|name)=["']([^"']+)["']/i)?.[1]?.toLowerCase();
      const content =
        tag.match(/content=["']([^"']*)["']/i)?.[1] || tag.match(/content=([^\s>]+)/i)?.[1] || '';
      if (key && content) meta[key] = decodeEntities(content);
    }
    const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
    const title = cleanTitle(meta['og:title'] || meta['twitter:title'] || titleTag, '').replace(/\s*[|—–-]\s*VK$/, '') || undefined;
    let image: string | undefined = meta['og:image'] || meta['twitter:image'];
    if (image) {
      try {
        image = new URL(image, url).toString();
      } catch {
        image = undefined;
      }
    }
    return { title, image, description: meta['og:description'] || meta['description'] };
  } catch {
    return {};
  }
}

function toExtractError(error: unknown): ExtractError {
  if (error instanceof ExtractError) return error;
  if (error instanceof YtdlpError) {
    return new ExtractError(humanizeYtdlpError(error), error.missingBinary ? 'YTDLP_MISSING' : 'EXTRACT_FAILED', 422);
  }
  return new ExtractError('Не удалось получить видео по этой ссылке. Попробуйте ещё раз.', 'EXTRACT_FAILED', 422);
}

// ---------------------------------------------------------------------------
// Format selection
// ---------------------------------------------------------------------------

interface PickedFormat {
  url: string;
  hls: boolean;
  mimeType: string;
  headers: HeaderMap;
  height: number;
  tier: number;
  tbr: number;
  size: number;
}

/**
 * Choose one format that a browser can play as a single file/stream:
 * muxed video+audio MP4 first, then WebM, then HLS. Video-only DASH tracks
 * are skipped because the frontend player cannot mux separate audio.
 */
function pickPlayableFormat(info: YtInfo): PickedFormat | null {
  const formats: YtInfo[] = Array.isArray(info.formats) ? info.formats : [];
  const list: YtInfo[] = formats.length ? formats : [info];
  const picked: PickedFormat[] = [];

  for (const f of list) {
    if (!f || typeof f !== 'object') continue;
    const url = typeof f.url === 'string' ? f.url : null;
    if (!url || !/^https?:\/\//i.test(url)) continue;

    const protocol = String(f.protocol || '').toLowerCase();
    const ext = String(f.ext || extFromUrl(url) || 'mp4').toLowerCase();
    const hls = protocol.includes('m3u8') || ext === 'm3u8';
    const isHttp = !protocol || protocol === 'http' || protocol === 'https';
    if (!hls && !isHttp) continue;

    if (String(f.vcodec ?? '').toLowerCase() === 'none') continue;
    if (String(f.acodec ?? '').toLowerCase() === 'none') continue;
    if (f.has_drm === true) continue;
    if (['mhtml', 'json'].includes(ext)) continue;
    if (String(f.format_note || '').toLowerCase().includes('storyboard')) continue;

    let tier: number;
    if (hls) tier = 3;
    else if (['mp4', 'm4v', 'mov'].includes(ext)) tier = 0;
    else if (ext === 'webm') tier = 1;
    else tier = 2;

    const mimeType = hls
      ? 'application/vnd.apple.mpegurl'
      : typeof f.mime_type === 'string' && f.mime_type.startsWith('video/')
        ? f.mime_type.split(';')[0]
        : DIRECT_MEDIA[ext]?.mime || 'video/mp4';

    picked.push({
      url,
      hls,
      mimeType,
      headers: sanitizeHeaders(info.http_headers, f.http_headers),
      height: Number(f.height) || 0,
      tier,
      tbr: Number(f.tbr) || Number(f.abr) || 0,
      size: Number(f.filesize) || Number(f.filesize_approx) || 0,
    });
  }

  if (!picked.length) return null;
  picked.sort((a, b) => a.tier - b.tier || b.height - a.height || b.tbr - a.tbr || b.size - a.size);
  return picked[0];
}

async function extractYtdlpDirect(url: string, source: VideoSource, timeoutMs = 35_000): Promise<VideoInfo> {
  const info = (await runYtdlp(url, { extraArgs: ['--no-playlist'], timeoutMs })) as YtInfo;
  return videoFromYtdlpInfo(info, url, source);
}

function videoFromYtdlpInfo(info: YtInfo, url: string, source: VideoSource): VideoInfo {
  const format = pickPlayableFormat(info);
  if (!format) {
    throw new ExtractError(
      'Видео найдено, но у него нет формата, который можно воспроизвести в браузере.',
      'NO_PLAYABLE_FORMAT',
    );
  }
  const { streamUrl } = registerStream(format.url, format.headers, format.hls ? 'hls' : 'file', format.mimeType);
  return makeVideo({
    webpageUrl: url,
    source,
    kind: 'direct',
    title: cleanTitle(info.title, `${SOURCE_LABEL[source]} видео`),
    author:
      (typeof info.uploader === 'string' && info.uploader) ||
      (typeof info.channel === 'string' && info.channel) ||
      (typeof info.creator === 'string' && info.creator) ||
      null,
    thumbnail: pickThumbnail(info),
    duration: num(info.duration),
    streamUrl,
    mimeType: format.mimeType,
    isHls: format.hls,
    controllable: true,
    isLive: info.is_live === true || info.live_status === 'is_live' ? true : undefined,
  });
}

// ---------------------------------------------------------------------------
// Direct media links
// ---------------------------------------------------------------------------

interface ProbeResult {
  status: number;
  contentType: string;
  finalUrl: string;
}

async function probeOnce(url: string, withRange: boolean): Promise<ProbeResult> {
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'User-Agent': UA,
      Accept: '*/*',
      'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
      ...(withRange ? { Range: 'bytes=0-0' } : {}),
    },
    signal: AbortSignal.timeout(10_000),
  });
  const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const finalUrl = res.url || url;
  await res.body?.cancel().catch(() => undefined);
  return { status: res.status, contentType, finalUrl };
}

async function probeDirect(url: string): Promise<ProbeResult> {
  let result: ProbeResult;
  try {
    result = await probeOnce(url, true);
    if ([405, 416, 501].includes(result.status)) result = await probeOnce(url, false);
  } catch (error) {
    if (error instanceof ExtractError) throw error;
    throw new ExtractError(
      'Не удалось подключиться к видеофайлу. Проверьте ссылку и доступность сервера.',
      'DIRECT_UNAVAILABLE',
    );
  }
  return result;
}

function isPlayableContentType(contentType: string, ext?: string | null): boolean {
  if (!contentType) return Boolean(ext && DIRECT_MEDIA[ext]);
  if (contentType.startsWith('video/') || contentType.startsWith('audio/')) return true;
  if (
    contentType === 'application/vnd.apple.mpegurl' ||
    contentType === 'application/x-mpegurl' ||
    contentType === 'audio/mpegurl' ||
    contentType === 'audio/x-mpegurl'
  ) {
    return true;
  }
  if (contentType === 'application/octet-stream' || contentType === 'binary/octet-stream') return true;
  if (contentType === 'text/plain' && ext === 'm3u8') return true;
  return false;
}

async function extractDirectLink(url: string): Promise<VideoInfo> {
  const initialExt = extFromUrl(url);
  const known = initialExt ? DIRECT_MEDIA[initialExt] : undefined;
  if (!known) throw new ExtractError('Ссылка не похожа на видеофайл.', 'NOT_DIRECT', 400);

  const probe = await probeDirect(url);
  if (probe.status < 200 || probe.status >= 300) {
    throw new ExtractError(
      `Видеофайл недоступен (HTTP ${probe.status}). Возможно, ссылка устарела или закрыта.`,
      'DIRECT_UNAVAILABLE',
      422,
    );
  }
  const finalExt = extFromUrl(probe.finalUrl) || initialExt;
  const finalKnown = finalExt ? DIRECT_MEDIA[finalExt] : undefined;
  if (!isPlayableContentType(probe.contentType, finalExt)) {
    throw new ExtractError(
      'По этой ссылке находится веб-страница, а не видеофайл. Скопируйте прямую ссылку на .mp4, .webm или .m3u8.',
      'NOT_A_MEDIA_FILE',
      422,
    );
  }
  const hls = Boolean(finalKnown?.hls) || probe.contentType.includes('mpegurl');
  const mimeType = hls ? 'application/vnd.apple.mpegurl' : finalKnown?.mime || probe.contentType || 'video/mp4';
  const { streamUrl } = registerStream(
    probe.finalUrl,
    { 'user-agent': UA, 'accept-language': 'ru-RU,ru;q=0.9,en;q=0.8' },
    hls ? 'hls' : 'file',
    mimeType,
  );
  return makeVideo({
    webpageUrl: url,
    source: 'direct',
    kind: 'direct',
    title: prettifyFilename(probe.finalUrl),
    author: null,
    thumbnail: null,
    duration: null,
    streamUrl,
    mimeType,
    isHls: hls,
    controllable: true,
  });
}

// ---------------------------------------------------------------------------
// YouTube (oEmbed + official embed, or direct yt-dlp if oEmbed gives nothing)
// ---------------------------------------------------------------------------

interface ParsedYouTube {
  videoId: string | null;
  playlistId: string | null;
}

function parseYouTube(url: URL): ParsedYouTube {
  const host = normalizeHost(url.hostname);
  const parts = url.pathname.split('/').filter(Boolean);
  let videoId: string | null = null;

  if (host === 'youtu.be') {
    videoId = parts[0] || null;
  } else if (parts[0] === 'watch') {
    videoId = url.searchParams.get('v');
  } else if (parts[0] === 'playlist') {
    videoId = null;
  } else if (['shorts', 'embed', 'live', 'v', 'e'].includes(parts[0])) {
    videoId = parts[1] || null;
  }
  if (videoId && !/^[A-Za-z0-9_-]{11}$/.test(videoId)) videoId = null;

  const rawList = url.searchParams.get('list');
  const playlistId = rawList && /^[A-Za-z0-9_-]{10,}$/.test(rawList) ? rawList : null;
  return { videoId, playlistId };
}

function youtubeItem(videoId: string, title: string, author: string | null, duration: number | null): VideoInfo {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  return makeVideo({
    webpageUrl: watchUrl,
    source: 'youtube',
    kind: 'embed',
    player: 'youtube',
    playerUrl: watchUrl,
    title,
    author,
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    duration,
    controllable: true,
  });
}

async function extractYouTubeSingle(rawUrl: string, videoId?: string): Promise<VideoInfo> {
  const parsedId = videoId || rawUrl.match(/[?&]v=([A-Za-z0-9_-]{11})/)?.[1] || rawUrl.split('/').pop() || '';
  const watchUrl = parsedId ? `https://www.youtube.com/watch?v=${parsedId}` : rawUrl;
  let lastError: unknown = null;
  // Strategy 1: default (web client with challenge solver).
  try {
    return await extractYtdlpDirect(watchUrl, 'youtube', 35_000);
  } catch (error) {
    lastError = error;
  }
  // Strategy 2: mobile web client.
  try {
    const info = await runYtdlp(watchUrl, {
      extraArgs: ['--no-playlist', '--extractor-args', 'youtube:player_client=mweb'],
      timeoutMs: 35_000,
    });
    return videoFromYtdlpInfo(info as YtInfo, watchUrl, 'youtube');
  } catch (error) {
    lastError = error;
  }
  // Strategy 3: tv client.
  try {
    const info = await runYtdlp(watchUrl, {
      extraArgs: ['--no-playlist', '--extractor-args', 'youtube:player_client=tv'],
      timeoutMs: 35_000,
    });
    return videoFromYtdlpInfo(info as YtInfo, watchUrl, 'youtube');
  } catch (error) {
    lastError = error;
  }
  // Last resort: fall back to YouTube's embed so the video still plays.
  // The frontend hides YouTube's controls and overlays our own UI.
  try {
    const oembed = await fetchJson(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
      7000,
    );
    let title = cleanTitle(oembed?.title, '');
    let author: string | null = typeof oembed?.author_name === 'string' ? oembed.author_name : null;
    let thumbnail: string | null = typeof oembed?.thumbnail_url === 'string' ? oembed.thumbnail_url : null;
    let duration: number | null = num(oembed?.duration);
    return makeVideo({
      webpageUrl: rawUrl,
      source: 'youtube',
      kind: 'embed',
      player: 'youtube',
      playerUrl: watchUrl,
      title: title || 'Видео на YouTube',
      author,
      thumbnail: thumbnail || `https://i.ytimg.com/vi/${parsedId}/hqdefault.jpg`,
      duration,
      controllable: true,
    });
  } catch {
    throw toExtractError(lastError);
  }
}

async function extractYouTubePlaylist(
  rawUrl: string,
  playlistId: string,
  fallbackVideoId: string | null,
): Promise<VideoInfo> {
  let info: YtInfo | null = null;
  try {
    info = (await runYtdlp(`https://www.youtube.com/playlist?list=${playlistId}`, {
      extraArgs: ['--flat-playlist', '--playlist-end', '50'],
      timeoutMs: 45_000,
    })) as YtInfo;
  } catch {
    info = null;
  }

  const entries: YtInfo[] = Array.isArray(info?.entries) ? info.entries : [];
  if (entries.length && info?._type !== 'video') {
    const author = (typeof info?.uploader === 'string' && info.uploader) || (typeof info?.channel === 'string' && info.channel) || null;
    const items: VideoInfo[] = [];
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      if (entry.ie_key && !String(entry.ie_key).toLowerCase().includes('youtube')) continue;
      let id = typeof entry.id === 'string' ? entry.id : '';
      if (!/^[A-Za-z0-9_-]{11}$/.test(id) && typeof entry.url === 'string') {
        try {
          const parsed = parseYouTube(new URL(entry.url));
          if (parsed.videoId) id = parsed.videoId;
        } catch {
          // skip
        }
      }
      if (!/^[A-Za-z0-9_-]{11}$/.test(id)) continue;
      items.push(youtubeItem(id, cleanTitle(entry.title, 'Видео на YouTube'), author, num(entry.duration)));
    }
    if (items.length) {
      // Prefer our own player for the first available item, so no YouTube UI appears.
      let directFirst: VideoInfo | null = null;
      let firstIndex = 0;
      for (let i = 0; i < items.length; i += 1) {
        try {
          directFirst = await extractYouTubeSingle(items[i].webpageUrl);
          firstIndex = i;
          break;
        } catch {
          // Try the next item.
        }
      }
      if (!directFirst) {
        throw new ExtractError('Не удалось получить видео из плейлиста YouTube.', 'EXTRACT_FAILED', 422);
      }
      items[firstIndex] = { ...directFirst, id: items[firstIndex].id };
      return {
        ...items[firstIndex],
        webpageUrl: rawUrl,
        playlist: items,
        playlistIndex: firstIndex,
        playlistTitle: cleanTitle(info?.title, 'Плейлист YouTube'),
      };
    }
  }

  if (fallbackVideoId) return extractYouTubeSingle(rawUrl, fallbackVideoId);
  throw new ExtractError(
    'Не удалось загрузить плейлист. Убедитесь, что он публичный, или вставьте ссылку на отдельное видео.',
    'PLAYLIST_FAILED',
  );
}

async function extractYouTube(rawUrl: string, url: URL, options: ExtractOptions): Promise<VideoInfo> {
  const { videoId, playlistId } = parseYouTube(url);
  if (playlistId && !options.noPlaylist) return extractYouTubePlaylist(rawUrl, playlistId, videoId);
  if (videoId) return extractYouTubeSingle(rawUrl, videoId);
  throw new ExtractError(
    'Не удалось найти видео в ссылке YouTube. Проверьте, что ссылка ведёт на видео, Shorts или плейлист.',
    'NO_VIDEO',
  );
}

// ---------------------------------------------------------------------------
// Vimeo and Dailymotion (official embeds via react-player + oEmbed metadata)
// ---------------------------------------------------------------------------

function parseVimeo(url: URL): { id: string; hash: string | null } | null {
  const host = normalizeHost(url.hostname);
  const parts = url.pathname.split('/').filter(Boolean);
  let id: string | null = null;
  let hash: string | null = url.searchParams.get('h');
  if (host === 'player.vimeo.com' && parts[0] === 'video') {
    id = parts[1] || null;
  } else {
    const idx = parts.findIndex((p) => /^\d+$/.test(p));
    if (idx >= 0) {
      id = parts[idx];
      const after = parts[idx + 1];
      if (!hash && after && /^[A-Za-z0-9]{6,24}$/.test(after)) hash = after;
    }
  }
  if (!id || !/^\d+$/.test(id)) return null;
  return { id, hash };
}

async function extractVimeo(rawUrl: string, url: URL): Promise<VideoInfo> {
  const parsed = parseVimeo(url);
  if (!parsed) return extractYtdlpDirect(rawUrl, 'vimeo');

  const oembedUrl = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(rawUrl)}`;
  const meta = await fetchJson(oembedUrl, 8000);
  const playerUrl = `https://player.vimeo.com/video/${parsed.id}${parsed.hash ? `?h=${parsed.hash}` : ''}`;
  return makeVideo({
    webpageUrl: rawUrl,
    source: 'vimeo',
    kind: 'embed',
    player: 'vimeo',
    playerUrl,
    title: cleanTitle(meta?.title, 'Видео Vimeo'),
    author: typeof meta?.author_name === 'string' ? meta.author_name : null,
    thumbnail: typeof meta?.thumbnail_url === 'string' ? meta.thumbnail_url : null,
    duration: num(meta?.duration),
    controllable: true,
  });
}

function parseDailymotion(url: URL): string | null {
  const host = normalizeHost(url.hostname);
  const parts = url.pathname.split('/').filter(Boolean);
  if (host === 'dai.ly') return (parts[0] || '').split('_')[0] || null;
  const idx = parts.indexOf('video');
  if (idx >= 0) return (parts[idx + 1] || '').split('_')[0] || null;
  if (parts[0] === 'embed' && parts[1] === 'video') return (parts[2] || '').split('_')[0] || null;
  return null;
}

async function extractDailymotion(rawUrl: string, url: URL): Promise<VideoInfo> {
  const id = parseDailymotion(url);
  if (!id || !/^[A-Za-z0-9]+$/.test(id)) return extractYtdlpDirect(rawUrl, 'dailymotion');

  const meta = await fetchJson(
    `https://www.dailymotion.com/services/oembed?url=${encodeURIComponent(rawUrl)}&format=json`,
    8000,
  );
  return makeVideo({
    webpageUrl: rawUrl,
    source: 'dailymotion',
    kind: 'embed',
    player: 'dailymotion',
    playerUrl: `https://www.dailymotion.com/video/${id}`,
    title: cleanTitle(meta?.title, 'Видео Dailymotion'),
    author: typeof meta?.author_name === 'string' ? meta.author_name : null,
    thumbnail: typeof meta?.thumbnail_url === 'string' ? meta.thumbnail_url : null,
    duration: num(meta?.duration),
    controllable: true,
  });
}

// ---------------------------------------------------------------------------
// Twitch: VOD/clip → direct HLS/MP4 via yt-dlp; live channel → official player
// ---------------------------------------------------------------------------

type ParsedTwitch =
  | { type: 'vod'; id: string }
  | { type: 'clip'; slug: string; channel?: string }
  | { type: 'live'; channel: string };

const TWITCH_RESERVED = new Set([
  'directory', 'downloads', 'settings', 'login', 'signup', 'search', 'p', 'turbo', 'subscriptions', 'wallet',
  'drops', 'inventory', 'jobs', 'store', 'friends', 'messages', 'popout', 'embed', 'products', 'redeem', 'following',
]);

function parseTwitch(url: URL): ParsedTwitch | null {
  const host = normalizeHost(url.hostname);
  const parts = url.pathname.split('/').filter(Boolean);
  if (host === 'clips.twitch.tv') {
    if (!parts[0]) return null;
    return { type: 'clip', slug: parts[0] };
  }
  if (host === 'player.twitch.tv') {
    const video = url.searchParams.get('video');
    if (video && /^v?\d+$/.test(video)) return { type: 'vod', id: video.replace(/^v/, '') };
    const channel = url.searchParams.get('channel');
    if (channel) return { type: 'live', channel };
    return null;
  }
  if (host !== 'twitch.tv') return null;

  const videoIdx = parts.indexOf('videos');
  if (videoIdx >= 0 && /^\d+$/.test(parts[videoIdx + 1] || '')) return { type: 'vod', id: parts[videoIdx + 1] };
  const clipIdx = parts.indexOf('clip');
  if (clipIdx >= 0 && parts[clipIdx + 1]) {
    return { type: 'clip', slug: parts[clipIdx + 1], channel: clipIdx > 0 ? parts[0] : undefined };
  }
  if (parts.length === 1 && /^[A-Za-z0-9_]{3,30}$/.test(parts[0]) && !TWITCH_RESERVED.has(parts[0].toLowerCase())) {
    return { type: 'live', channel: parts[0] };
  }
  return null;
}

async function extractTwitch(rawUrl: string, url: URL): Promise<VideoInfo> {
  const parsed = parseTwitch(url);
  if (!parsed) {
    throw new ExtractError('Не удалось распознать ссылку Twitch. Поддерживаются каналы, VOD и клипы.', 'NO_VIDEO');
  }
  if (parsed.type === 'live') {
    return makeVideo({
      webpageUrl: rawUrl,
      source: 'twitch',
      kind: 'embed',
      player: 'twitch',
      playerUrl: `https://www.twitch.tv/${parsed.channel}`,
      title: `${parsed.channel} — прямой эфир`,
      author: parsed.channel,
      thumbnail: null,
      duration: null,
      controllable: true,
      isLive: true,
    });
  }

  try {
    return await extractYtdlpDirect(rawUrl, 'twitch', 40_000);
  } catch (error) {
    if (error instanceof YtdlpError) {
      if (isPermanentYtdlpFailure(error)) throw toExtractError(error);
    } else if (error instanceof ExtractError && error.code !== 'NO_PLAYABLE_FORMAT') {
      throw error;
    }
  }

  if (parsed.type === 'vod') {
    return makeVideo({
      webpageUrl: rawUrl,
      source: 'twitch',
      kind: 'embed',
      player: 'twitch',
      playerUrl: `https://www.twitch.tv/videos/${parsed.id}`,
      title: 'Twitch VOD',
      author: null,
      thumbnail: null,
      duration: null,
      controllable: true,
    });
  }
  // react-player v2 cannot play clips.twitch.tv URLs, so use the official clip iframe.
  return makeVideo({
    webpageUrl: rawUrl,
    source: 'twitch',
    kind: 'iframe',
    embedUrl: `https://clips.twitch.tv/embed?clip=${encodeURIComponent(parsed.slug)}&parent=__PARENT__`,
    title: 'Twitch клип',
    author: parsed.channel || null,
    thumbnail: null,
    duration: null,
    controllable: false,
  });
}

// ---------------------------------------------------------------------------
// Rutube and VK: direct via yt-dlp, official iframe as a last resort
// ---------------------------------------------------------------------------

async function extractRutube(rawUrl: string, url: URL): Promise<VideoInfo> {
  try {
    return await extractYtdlpDirect(rawUrl, 'rutube', 35_000);
  } catch (error) {
    if (error instanceof YtdlpError && isPermanentYtdlpFailure(error)) throw toExtractError(error);
  }

  const match = url.pathname.match(/\/(?:video|embed|shorts)\/([a-fA-F0-9]{32})/);
  if (!match) {
    throw new ExtractError('Не удалось найти видео Rutube по этой ссылке.', 'NO_VIDEO');
  }
  const id = match[1];
  const meta = await fetchJson(
    `https://rutube.ru/api/oembed/?url=${encodeURIComponent(`https://rutube.ru/video/${id}/`)}&format=json`,
    7000,
  );
  return makeVideo({
    webpageUrl: rawUrl,
    source: 'rutube',
    kind: 'iframe',
    embedUrl: `https://rutube.ru/play/embed/${id}`,
    title: cleanTitle(meta?.title, 'Видео Rutube'),
    author: typeof meta?.author_name === 'string' ? meta.author_name : null,
    thumbnail: typeof meta?.thumbnail_url === 'string' ? meta.thumbnail_url : null,
    duration: null,
    controllable: false,
  });
}

function parseVk(url: URL): { oid: string; id: string; hash: string | null } | null {
  const host = normalizeHost(url.hostname);
  if (host !== 'vk.com' && host !== 'vkvideo.ru' && host !== 'vk.ru') return null;

  if (url.pathname.includes('video_ext.php')) {
    const oid = url.searchParams.get('oid');
    const id = url.searchParams.get('id');
    if (oid && id && /^-?\d+$/.test(oid) && /^\d+$/.test(id)) {
      return { oid, id, hash: url.searchParams.get('hash') };
    }
  }
  const candidates = [url.pathname, url.searchParams.get('z') || '', url.search || ''];
  for (const value of candidates) {
    const match = decodeURIComponent(value).match(/video(-?\d+)_(\d+)/);
    if (match) return { oid: match[1], id: match[2], hash: url.searchParams.get('hash') };
  }
  return null;
}

async function extractVk(rawUrl: string, url: URL): Promise<VideoInfo> {
  try {
    return await extractYtdlpDirect(rawUrl, 'vk', 35_000);
  } catch (error) {
    if (error instanceof YtdlpError && isPermanentYtdlpFailure(error)) throw toExtractError(error);
  }

  const parsed = parseVk(url);
  if (!parsed) {
    throw new ExtractError('Не удалось найти видео VK по этой ссылке.', 'NO_VIDEO');
  }
  const embedUrl = `https://vk.com/video_ext.php?oid=${parsed.oid}&id=${parsed.id}${parsed.hash ? `&hash=${parsed.hash}` : ''}&hd=2`;
  const og = await fetchOpenGraph(rawUrl);
  return makeVideo({
    webpageUrl: rawUrl,
    source: 'vk',
    kind: 'iframe',
    embedUrl,
    title: og.title || 'Видео VK',
    author: null,
    thumbnail: og.image || null,
    duration: null,
    controllable: false,
  });
}

// ---------------------------------------------------------------------------
// TikTok, Instagram, X: direct via yt-dlp, iframe fallback
// ---------------------------------------------------------------------------

async function extractTikTok(rawUrl: string, url: URL): Promise<VideoInfo> {
  try {
    return await extractYtdlpDirect(rawUrl, 'tiktok', 35_000);
  } catch (error) {
    if (error instanceof YtdlpError && isPermanentYtdlpFailure(error)) throw toExtractError(error);
  }
  const match = url.pathname.match(/\/(?:video|photo)\/(\d+)/);
  if (!match) {
    throw new ExtractError('Не удалось получить видео TikTok. Проверьте ссылку или попробуйте полную версию ссылки.', 'NO_VIDEO');
  }
  return makeVideo({
    webpageUrl: rawUrl,
    source: 'tiktok',
    kind: 'iframe',
    embedUrl: `https://www.tiktok.com/embed/v2/${match[1]}`,
    title: 'Видео TikTok',
    author: null,
    thumbnail: null,
    duration: null,
    controllable: false,
  });
}

async function extractInstagram(rawUrl: string, url: URL): Promise<VideoInfo> {
  try {
    return await extractYtdlpDirect(rawUrl, 'instagram', 35_000);
  } catch (error) {
    if (error instanceof YtdlpError && isPermanentYtdlpFailure(error)) throw toExtractError(error);
  }
  const match = url.pathname.match(/\/(reel|reels|p|tv)\/([A-Za-z0-9_-]+)/);
  if (!match) {
    throw new ExtractError('Не удалось получить видео Instagram. Поддерживаются публичные Reels и видео-посты.', 'NO_VIDEO');
  }
  const type = match[1] === 'reels' ? 'reel' : match[1];
  const og = await fetchOpenGraph(rawUrl);
  return makeVideo({
    webpageUrl: rawUrl,
    source: 'instagram',
    kind: 'iframe',
    embedUrl: `https://www.instagram.com/${type}/${match[2]}/embed/`,
    title: og.title || 'Видео Instagram',
    author: null,
    thumbnail: og.image || null,
    duration: null,
    controllable: false,
  });
}

async function extractTwitter(rawUrl: string, url: URL): Promise<VideoInfo> {
  try {
    return await extractYtdlpDirect(rawUrl, 'twitter', 35_000);
  } catch (error) {
    if (error instanceof YtdlpError && isPermanentYtdlpFailure(error)) throw toExtractError(error);
  }
  const match = url.pathname.match(/\/status(?:es)?\/(\d+)/);
  if (!match) {
    throw new ExtractError('Не удалось найти видео в этом посте X. Проверьте ссылку.', 'NO_VIDEO');
  }
  return makeVideo({
    webpageUrl: rawUrl,
    source: 'twitter',
    kind: 'iframe',
    embedUrl: `https://platform.twitter.com/embed/Tweet.html?id=${match[1]}&dnt=true`,
    title: 'Пост X',
    author: null,
    thumbnail: null,
    duration: null,
    controllable: false,
  });
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

async function extractFromUrl(rawUrl: string, options: ExtractOptions): Promise<VideoInfo> {
  const url = new URL(rawUrl);
  const host = url.hostname.toLowerCase();
  const normalized = normalizeHost(host);

  // 1. Direct media file/HLS link.
  const ext = extFromUrl(rawUrl);
  if (ext && DIRECT_MEDIA[ext]) return extractDirectLink(rawUrl);

  // 2. Platform-specific handlers.
  if (isHost(normalized, 'youtube.com') || normalized === 'youtu.be' || normalized === 'youtube-nocookie.com') {
    return extractYouTube(rawUrl, url, options);
  }
  if (isHost(normalized, 'vimeo.com')) return extractVimeo(rawUrl, url);
  if (normalized === 'dailymotion.com' || normalized === 'dai.ly') return extractDailymotion(rawUrl, url);
  if (normalized === 'twitch.tv' || normalized === 'clips.twitch.tv' || normalized === 'player.twitch.tv') {
    return extractTwitch(rawUrl, url);
  }
  if (normalized === 'rutube.ru') return extractRutube(rawUrl, url);
  if (normalized === 'vk.com' || normalized === 'vkvideo.ru' || normalized === 'vk.ru') return extractVk(rawUrl, url);
  if (normalized === 'tiktok.com') return extractTikTok(rawUrl, url);
  if (normalized === 'instagram.com' || normalized === 'instagr.am') return extractInstagram(rawUrl, url);
  if (normalized === 'twitter.com' || normalized === 'x.com' || normalized === 't.co') return extractTwitter(rawUrl, url);

  // 3. Everything else: yt-dlp's generic extractor knows 1000+ sites.
  try {
    return await extractYtdlpDirect(rawUrl, 'generic', 38_000);
  } catch (error) {
    const ytdlpFailure = toExtractError(error);
    const lower = error instanceof YtdlpError ? error.raw.toLowerCase() : '';
    const hardFailure =
      error instanceof ExtractError ||
      (error instanceof YtdlpError &&
        (isPermanentYtdlpFailure(error) ||
          lower.includes('unsupported url') ||
          lower.includes('no video') ||
          lower.includes('login') ||
          lower.includes('cookies')));

    // Some CDNs serve a video without a file extension. Probe the content type.
    if (!hardFailure) {
      try {
        const probe = await probeDirect(rawUrl);
        if (probe.status >= 200 && probe.status < 300 && isPlayableContentType(probe.contentType, ext)) {
          const hls = probe.contentType.includes('mpegurl');
          const mimeType = hls ? 'application/vnd.apple.mpegurl' : probe.contentType || 'video/mp4';
          const { streamUrl } = registerStream(
            probe.finalUrl,
            { 'user-agent': UA },
            hls ? 'hls' : 'file',
            mimeType,
          );
          return makeVideo({
            webpageUrl: rawUrl,
            source: 'generic',
            kind: 'direct',
            title: prettifyFilename(probe.finalUrl),
            author: null,
            thumbnail: null,
            duration: null,
            streamUrl,
            mimeType,
            isHls: hls,
            controllable: true,
          });
        }
      } catch {
        // Keep the original extraction error.
      }
    }
    throw ytdlpFailure;
  }
}

/**
 * Main entry point: any link in → normalized playable video description out.
 * Results are cached briefly; concurrent identical requests share one yt-dlp run.
 */
export async function extractVideo(input: string, options: ExtractOptions = {}): Promise<VideoInfo> {
  const url = normalizeVideoInput(input);
  const cacheKey = `${url}::${options.noPlaylist ? 'single' : 'all'}`;
  const cached = cacheGet<VideoInfo>(cacheKey);
  if (cached) return cached;

  const existing = store.inflight.get(cacheKey);
  if (existing) return existing as Promise<VideoInfo>;

  const promise = extractFromUrl(url, options)
    .then((video) => {
      cacheSet(cacheKey, video);
      return video;
    })
    .finally(() => {
      store.inflight.delete(cacheKey);
    });

  store.inflight.set(cacheKey, promise as Promise<unknown>);
  return promise;
}

import { NextRequest, NextResponse } from 'next/server';
import { getStream, rewriteHlsManifest, verifyNested } from '@/lib/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PASS_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'last-modified',
  'etag',
];

type RouteContext = { params: Promise<{ token: string }> };

/**
 * Same-origin media proxy.
 *
 *   /api/stream/<token>                       → original file or HLS manifest
 *   /api/stream/<token>?u=<url>&sig=<hmac>    → signed nested HLS resource
 *
 * - Forwards Range requests, so <video> seeking works.
 * - Applies Referer/User-Agent/Cookie captured by yt-dlp (fixes hotlink and
 *   CORS restrictions on TikTok, Instagram, VK, Twitch, etc.).
 * - Rewrites every URI in HLS manifests to signed proxy links.
 */
async function handle(request: NextRequest, context: RouteContext) {
  const { token } = await context.params;
  const entry = getStream(token);
  if (!entry) {
    return new NextResponse('Поток не найден или срок его действия истёк.', { status: 404 });
  }

  const nestedUrl = request.nextUrl.searchParams.get('u');
  const signature = request.nextUrl.searchParams.get('sig') || '';
  let target = entry.url;

  if (nestedUrl) {
    if (!verifyNested(token, nestedUrl, signature)) {
      return new NextResponse('Неверная подпись ресурса.', { status: 403 });
    }
    target = nestedUrl;
  }

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return new NextResponse('Некорректный адрес потока.', { status: 400 });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return new NextResponse('Неподдерживаемый протокол.', { status: 400 });
  }

  const upstreamHeaders: Record<string, string> = {};
  for (const [key, value] of Object.entries(entry.headers)) upstreamHeaders[key] = value;
  upstreamHeaders['accept'] = request.headers.get('accept') || '*/*';
  upstreamHeaders['accept-encoding'] = 'identity';
  const range = request.headers.get('range');
  if (range) upstreamHeaders['range'] = range;

  // Only the top-level HLS manifest and nested *.m3u8 files are rewritten.
  // Segments, keys and init maps must be streamed as binary, not as text.
  const looksLikeManifest = (entry.kind === 'hls' && !nestedUrl) || /\.m3u8(?:$|\?)/i.test(target);

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: 'GET',
      headers: upstreamHeaders,
      redirect: 'follow',
      cache: 'no-store',
      signal: looksLikeManifest ? AbortSignal.timeout(20_000) : request.signal,
    });
  } catch (error) {
    console.error('[stream] upstream fetch failed', target.slice(0, 120), (error as Error)?.name);
    return new NextResponse('Видеосервер источника не отвечает.', { status: 502 });
  }

  if (!upstream.ok && upstream.status !== 206) {
    await upstream.body?.cancel().catch(() => undefined);
    const status =
      upstream.status === 416 ? 416 : upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502;
    return new NextResponse(`Источник вернул ошибку ${upstream.status}.`, { status });
  }

  const contentType = upstream.headers.get('content-type') || '';
  const isManifest =
    looksLikeManifest ||
    contentType.toLowerCase().includes('mpegurl') ||
    /\.m3u8(?:$|\?)/i.test(upstream.url || target);

  if (isManifest) {
    const manifest = await upstream.text();
    const rewritten = rewriteHlsManifest(manifest, upstream.url || target, token);
    return new NextResponse(rewritten, {
      status: 200,
      headers: {
        'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': String(Buffer.byteLength(rewritten)),
      },
    });
  }

  const headers = new Headers();
  for (const name of PASS_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (!headers.has('content-type') && entry.mimeType) headers.set('content-type', entry.mimeType);
  headers.set('cache-control', 'no-store');

  if (request.method === 'HEAD') {
    await upstream.body?.cancel().catch(() => undefined);
    return new NextResponse(null, { status: upstream.status, headers });
  }

  return new NextResponse(upstream.body, { status: upstream.status, headers });
}

export async function GET(request: NextRequest, context: RouteContext) {
  return handle(request, context);
}

export async function HEAD(request: NextRequest, context: RouteContext) {
  return handle(request, context);
}

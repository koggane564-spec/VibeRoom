import { NextRequest, NextResponse } from 'next/server';
import { ExtractError, extractVideo } from '@/lib/server/extract';
import { checkRateLimit } from '@/lib/server/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/extract?url=...   (also accepts POST JSON { "url": "..." })
 *
 * Resolves a public link into a playable video description. The same module
 * is used by the Socket.IO handler for room playback, so this endpoint is
 * also handy for testing extraction on its own.
 */
async function handleExtract(input: string | null, rateKey: string) {
  if (!checkRateLimit(`extract:${rateKey}`, 90, 60_000)) {
    return NextResponse.json(
      { ok: false, error: 'Слишком много запросов. Подождите минуту и попробуйте снова.', code: 'RATE_LIMITED' },
      { status: 429 },
    );
  }
  if (!input || !input.trim()) {
    return NextResponse.json(
      { ok: false, error: 'Укажите ссылку в параметре url.', code: 'EMPTY_URL' },
      { status: 400 },
    );
  }
  try {
    const video = await extractVideo(input);
    return NextResponse.json({ ok: true, video }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof ExtractError) {
      return NextResponse.json(
        { ok: false, error: error.message, code: error.code, debug: String(error) },
        { status: error.status, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    console.error('[extract] unexpected error', error);
    return NextResponse.json(
      { ok: false, error: 'Не удалось обработать ссылку. Попробуйте ещё раз.', code: 'INTERNAL_ERROR' },
      { status: 500 },
    );
  }
}

export async function GET(request: NextRequest) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  return handleExtract(request.nextUrl.searchParams.get('url'), ip);
}

export async function POST(request: NextRequest) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  let body: { url?: unknown } | null = null;
  try {
    body = (await request.json()) as { url?: unknown };
  } catch {
    body = null;
  }
  return handleExtract(typeof body?.url === 'string' ? body.url : null, ip);
}

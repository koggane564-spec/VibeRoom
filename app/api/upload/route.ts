import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UPLOAD_DIR = path.join(os.tmpdir(), 'viberoom-uploads');
const MAX_BYTES = 6 * 1024 * 1024;

const ALLOWED_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.mp4', '.webm', '.mp3', '.wav', '.ogg']);

async function ensureDir() {
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
}

export async function POST(request: NextRequest) {
  try {
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: 'Файл не найден.' }, { status: 400 });
    }
    if (file.size <= 0 || file.size > MAX_BYTES) {
      return NextResponse.json({ ok: false, error: 'Файл слишком большой (макс. 6 МБ).' }, { status: 413 });
    }
    const ext = path.extname(file.name || '').toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      return NextResponse.json({ ok: false, error: 'Неподдерживаемый формат.' }, { status: 415 });
    }
    await ensureDir();
    const name = `${crypto.randomBytes(16).toString('hex')}${ext}`;
    const buf = Buffer.from(await file.arrayBuffer());
    await fs.writeFile(path.join(UPLOAD_DIR, name), buf);
    return NextResponse.json({ ok: true, url: `/api/uploads/${name}` });
  } catch (error) {
    console.error('[upload]', error);
    return NextResponse.json({ ok: false, error: 'Не удалось загрузить файл.' }, { status: 500 });
  }
}

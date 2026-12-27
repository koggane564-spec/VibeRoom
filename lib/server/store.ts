import crypto from 'node:crypto';

export type StreamKind = 'file' | 'hls';
export type HeaderMap = Record<string, string>;

export interface StreamEntry {
  url: string;
  headers: HeaderMap;
  kind: StreamKind;
  mimeType?: string;
  createdAt: number;
}

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

interface GlobalStore {
  streams: Map<string, StreamEntry>;
  cache: Map<string, CacheEntry>;
  inflight: Map<string, Promise<unknown>>;
  secret: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __viberoomStore: GlobalStore | undefined;
}

/**
 * All server-side state lives on globalThis: Next.js may load API routes and
 * server.ts in separate module graphs, but they share one Node.js process.
 */
export const store: GlobalStore =
  globalThis.__viberoomStore ??
  (globalThis.__viberoomStore = {
    streams: new Map(),
    cache: new Map(),
    inflight: new Map(),
    secret: crypto.randomBytes(32).toString('hex'),
  });

export const STREAM_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

function cleanupStreams() {
  const now = Date.now();
  for (const [token, entry] of store.streams) {
    if (now - entry.createdAt > STREAM_TTL_MS) store.streams.delete(token);
  }
}

export function registerStream(
  url: string,
  headers: HeaderMap,
  kind: StreamKind,
  mimeType?: string,
): { token: string; streamUrl: string } {
  cleanupStreams();
  const token = crypto.randomBytes(18).toString('base64url');
  store.streams.set(token, { url, headers, kind, mimeType, createdAt: Date.now() });
  return { token, streamUrl: `/api/stream/${token}` };
}

export function getStream(token: string): StreamEntry | null {
  const entry = store.streams.get(token);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > STREAM_TTL_MS) {
    store.streams.delete(token);
    return null;
  }
  return entry;
}

export function signNested(token: string, url: string): string {
  return crypto.createHmac('sha256', store.secret).update(`${token}\n${url}`).digest('base64url');
}

export function verifyNested(token: string, url: string, signature: string): boolean {
  if (!signature) return false;
  const expected = signNested(token, url);
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function cacheGet<T>(key: string): T | null {
  const hit = store.cache.get(key);
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) {
    store.cache.delete(key);
    return null;
  }
  return hit.value as T;
}

export function cacheSet(key: string, value: unknown, ttlMs = CACHE_TTL_MS) {
  const now = Date.now();
  if (store.cache.size > 500) {
    for (const [k, v] of store.cache) {
      if (v.expiresAt < now) store.cache.delete(k);
    }
  }
  store.cache.set(key, { expiresAt: now + ttlMs, value });
}

/**
 * HLS manifests reference segments, keys and init maps by relative or absolute
 * URLs. Rewrite every URI to go through our signed proxy so that:
 *  - CORS and Referer restrictions of the origin CDN do not matter;
 *  - nested playlists and encryption keys keep working;
 *  - the proxy cannot be abused with arbitrary URLs (each URL is HMAC-signed).
 */
export function rewriteHlsManifest(manifest: string, baseUrl: string, token: string): string {
  const toProxy = (raw: string): string => {
    const uri = raw.trim();
    if (!uri || uri.startsWith('data:') || uri.startsWith('skd:')) return uri;
    let absolute: string;
    try {
      absolute = new URL(uri, baseUrl).toString();
    } catch {
      return uri;
    }
    const sig = signNested(token, absolute);
    return `/api/stream/${token}?u=${encodeURIComponent(absolute)}&sig=${sig}`;
  };

  return manifest
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => `URI="${toProxy(uri)}"`);
      }
      return toProxy(trimmed);
    })
    .join('\n');
}

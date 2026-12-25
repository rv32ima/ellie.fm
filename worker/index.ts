interface R2ObjectMinimal {
  body: ReadableStream;
  size: number;
  httpEtag: string;
  etag?: string;
  httpMetadata?: { contentType?: string };
  writeHttpMetadata(headers: Headers): void;
  text(): Promise<string>;
}

interface R2PutOptionsMinimal {
  httpMetadata?: { contentType?: string };
  onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string };
}

interface R2BucketMinimal {
  get(key: string, options?: { range?: { offset?: number; length?: number; suffix?: number } }): Promise<R2ObjectMinimal | null>;
  head(key: string): Promise<Omit<R2ObjectMinimal, 'body' | 'text'> | null>;
  put(key: string, value: string | ArrayBuffer | ReadableStream, options?: R2PutOptionsMinimal): Promise<R2ObjectMinimal | null>;
}

interface GuestbookEntry {
  id: string;
  name: string;
  site?: string;
  message: string;
  createdAt: number;
}

interface GuestbookRate {
  last: number;
  day: string;
  count: number;
}

interface GuestbookStore {
  entries: GuestbookEntry[];
  rl?: Record<string, GuestbookRate>;
}

const GUESTBOOK_KEY = 'guestbook.json';
const GUESTBOOK_MAX_ENTRIES = 250;
const GUESTBOOK_COOLDOWN_MS = 45_000;
const GUESTBOOK_DAILY_LIMIT = 5;

const SEED_ENTRIES: GuestbookEntry[] = [
  {
    id: 'seed-kitty',
    name: 'kitty',
    site: 'https://catmod.ing',
    message: 'welcome to catmod.ing :3 sign the guestbook or boot ttyS0!',
    createdAt: Date.parse('2026-12-25T05:00:00Z'),
  },
];

function cleanLine(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanMessage(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter((l, i, arr) => l.length > 0 || (i > 0 && arr[i - 1].length > 0));
  return lines.slice(0, 3).join('\n').trim().slice(0, maxLen);
}

function cleanSite(raw: unknown): { ok: true; value?: string } | { ok: false; error: string } {
  const s = cleanLine(raw, 80);
  if (!s) return { ok: true, value: undefined };
  const candidate = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'url must be http or https' };
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return { ok: false, error: 'invalid website hostname' };
    }
    return { ok: true, value: parsed.toString().slice(0, 96) };
  } catch {
    return { ok: false, error: 'invalid website url' };
  }
}

async function hashIP(ip: string, day: string): Promise<string> {
  const buf = new TextEncoder().encode(`catmod-gb:${day}:${ip}`);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .slice(0, 10)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function readGuestbook(bucket: R2BucketMinimal): Promise<{ store: GuestbookStore; etag: string | null }> {
  const obj = await bucket.get(GUESTBOOK_KEY);
  if (!obj) {
    return { store: { entries: [...SEED_ENTRIES], rl: {} }, etag: null };
  }
  try {
    const parsed = JSON.parse(await obj.text()) as Partial<GuestbookStore>;
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [...SEED_ENTRIES];
    const rl = parsed.rl && typeof parsed.rl === 'object' ? parsed.rl : {};
    return { store: { entries, rl }, etag: obj.etag || obj.httpEtag.replace(/^W\//, '').replace(/^"|"$/g, '') };
  } catch {
    return { store: { entries: [...SEED_ENTRIES], rl: {} }, etag: obj.etag || null };
  }
}

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  MEDIA?: R2BucketMinimal;
  LASTFM_API_KEY?: string;
}

interface RawLastFMImage {
  '#text'?: string;
  size?: string;
}

interface RawLastFMTrack {
  name?: string;
  url?: string;
  artist?: { '#text'?: string };
  album?: { '#text'?: string };
  image?: RawLastFMImage[];
  '@attr'?: { nowplaying?: string };
  date?: { uts?: string; '#text'?: string };
}

interface LastFMResponse {
  recenttracks?: {
    track?: RawLastFMTrack | RawLastFMTrack[];
  };
}

const LASTFM_USER = 'kittydigital';
// Last.fm returns this generic placeholder star image when an album has no cover art.
const PLACEHOLDER_HASH = '2a96cbd8b46e442fc41c2b86b821562f';

function pickArt(images?: RawLastFMImage[]): string {
  if (!Array.isArray(images)) return '';
  const order = ['extralarge', 'large', 'medium', 'small'];
  for (const size of order) {
    const found = images.find((img) => img.size === size && img['#text']);
    if (found && found['#text'] && !found['#text'].includes(PLACEHOLDER_HASH)) {
      return found['#text'];
    }
  }
  return '';
}

function normalizeTrack(t: RawLastFMTrack) {
  return {
    name: t.name || 'Unknown Track',
    artist: t.artist?.['#text'] || 'Unknown Artist',
    album: t.album?.['#text'] || '',
    art: pickArt(t.image),
    url: t.url || `https://www.last.fm/user/${LASTFM_USER}`,
    playedAt: t.date?.uts ? Number(t.date.uts) : null,
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/vm/assets/fmo.m4a' && env.MEDIA) {
      const key = 'fmo.m4a';
      if (request.method === 'HEAD') {
        const meta = await env.MEDIA.head(key);
        if (!meta) return new Response('Not Found', { status: 404 });
        const headers = new Headers();
        meta.writeHttpMetadata(headers);
        if (!headers.has('content-type')) headers.set('content-type', 'audio/mp4');
        headers.set('content-length', String(meta.size));
        headers.set('accept-ranges', 'bytes');
        headers.set('etag', meta.httpEtag);
        headers.set('cache-control', 'public, max-age=86400');
        return new Response(null, { status: 200, headers });
      }

      const rangeHeader = request.headers.get('range');
      if (rangeHeader) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (m) {
          const meta = await env.MEDIA.head(key);
          if (!meta) return new Response('Not Found', { status: 404 });
          const size = meta.size;
          let start = m[1] ? Number(m[1]) : 0;
          let end = m[2] ? Number(m[2]) : size - 1;
          if (!m[1] && m[2]) {
            const suffix = Math.min(size, Number(m[2]));
            start = size - suffix;
            end = size - 1;
          }
          if (start >= size || start > end) {
            return new Response(null, {
              status: 416,
              headers: { 'content-range': `bytes */${size}` },
            });
          }
          end = Math.min(end, size - 1);
          const length = end - start + 1;
          const obj = await env.MEDIA.get(key, { range: { offset: start, length } });
          if (!obj) return new Response('Not Found', { status: 404 });
          const headers = new Headers();
          obj.writeHttpMetadata(headers);
          if (!headers.has('content-type')) headers.set('content-type', 'audio/mp4');
          headers.set('accept-ranges', 'bytes');
          headers.set('content-range', `bytes ${start}-${end}/${size}`);
          headers.set('content-length', String(length));
          headers.set('etag', obj.httpEtag);
          headers.set('cache-control', 'public, max-age=86400');
          return new Response(obj.body, { status: 206, headers });
        }
      }

      const obj = await env.MEDIA.get(key);
      if (!obj) return new Response('Not Found', { status: 404 });
      const headers = new Headers();
      obj.writeHttpMetadata(headers);
      if (!headers.has('content-type')) headers.set('content-type', 'audio/mp4');
      headers.set('content-length', String(obj.size));
      headers.set('accept-ranges', 'bytes');
      headers.set('etag', obj.httpEtag);
      headers.set('cache-control', 'public, max-age=86400');
      return new Response(obj.body, { status: 200, headers });
    }

    if (url.pathname === '/api/guestbook') {
      if (!env.MEDIA) {
        return Response.json(
          { error: 'guestbook storage is not configured' },
          { status: 503, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if (request.method === 'GET') {
        const { store } = await readGuestbook(env.MEDIA);
        return Response.json(
          { entries: store.entries, total: store.entries.length },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if (request.method === 'POST') {
        let body: Record<string, unknown>;
        try {
          const raw = await request.text();
          if (raw.length > 2048) {
            return Response.json({ error: 'payload too large' }, { status: 413 });
          }
          body = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return Response.json({ error: 'invalid json' }, { status: 400 });
        }

        // Silent honeypot trap for bots
        if (typeof body.hp === 'string' && body.hp.trim().length > 0) {
          const { store } = await readGuestbook(env.MEDIA);
          return Response.json({ ok: true, entries: store.entries, total: store.entries.length });
        }

        const name = cleanLine(body.name, 24);
        const message = cleanMessage(body.message, 280);
        const siteRes = cleanSite(body.site);
        if (!name) return Response.json({ error: 'name is required' }, { status: 400 });
        if (!message) return Response.json({ error: 'message is required' }, { status: 400 });
        if (!siteRes.ok) return Response.json({ error: siteRes.error }, { status: 400 });

        const now = Date.now();
        const day = new Date(now).toISOString().slice(0, 10);
        const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || 'local';
        const ipKey = await hashIP(ip, day);

        for (let attempt = 0; attempt < 4; attempt++) {
          const { store, etag } = await readGuestbook(env.MEDIA);
          const rl: Record<string, GuestbookRate> = {};
          for (const [k, v] of Object.entries(store.rl || {})) {
            if (v && v.day === day) rl[k] = v;
          }
          const prev = rl[ipKey];
          if (prev) {
            const waitSec = Math.ceil((GUESTBOOK_COOLDOWN_MS - (now - prev.last)) / 1000);
            if (waitSec > 0) {
              return Response.json(
                { error: `slow down a lil :3 wait ${waitSec}s before signing again` },
                { status: 429, headers: { 'Cache-Control': 'no-store' } }
              );
            }
            if (prev.count >= GUESTBOOK_DAILY_LIMIT) {
              return Response.json(
                { error: 'daily signing limit reached (5/day), come back tomorrow :3' },
                { status: 429, headers: { 'Cache-Control': 'no-store' } }
              );
            }
          }

          const entry: GuestbookEntry = {
            id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            name,
            ...(siteRes.value ? { site: siteRes.value } : {}),
            message,
            createdAt: now,
          };

          const nextEntries = [entry, ...store.entries].slice(0, GUESTBOOK_MAX_ENTRIES);
          rl[ipKey] = { last: now, day, count: (prev?.count ?? 0) + 1 };
          const nextStore: GuestbookStore = { entries: nextEntries, rl };

          const putRes = await env.MEDIA.put(GUESTBOOK_KEY, JSON.stringify(nextStore), {
            httpMetadata: { contentType: 'application/json; charset=utf-8' },
            onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
          });

          if (putRes !== null) {
            return Response.json(
              { ok: true, entry, entries: nextEntries, total: nextEntries.length },
              { status: 201, headers: { 'Cache-Control': 'no-store' } }
            );
          }
        }

        return Response.json(
          { error: 'concurrent write conflict, try again!' },
          { status: 409, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      return new Response('Method Not Allowed', { status: 405 });
    }

    if (url.pathname === '/api/now-playing') {
      const apiKey = env.LASTFM_API_KEY;
      if (!apiKey) {
        return Response.json(
          { error: 'LASTFM_API_KEY secret is not configured' },
          { status: 503, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const endpoint =
        `https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks` +
        `&user=${encodeURIComponent(LASTFM_USER)}` +
        `&api_key=${encodeURIComponent(apiKey)}` +
        `&format=json&limit=6`;

      try {
        const upstream = await fetch(endpoint, {
          headers: { 'User-Agent': 'catmod.ing/1.0' },
          cf: { cacheTtl: 20, cacheEverything: true },
        } as RequestInit);

        if (!upstream.ok) {
          return Response.json(
            { error: `last.fm upstream HTTP ${upstream.status}` },
            { status: 502, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        const data = (await upstream.json()) as LastFMResponse;
        const rawList = data.recenttracks?.track;
        const tracks = Array.isArray(rawList) ? rawList : rawList ? [rawList] : [];
        if (tracks.length === 0) {
          return Response.json(
            { user: LASTFM_USER, nowPlaying: false, track: null, recent: [] },
            { headers: { 'Cache-Control': 'public, max-age=20' } }
          );
        }

        const first = tracks[0];
        const nowPlaying = first['@attr']?.nowplaying === 'true';
        const recent = tracks.slice(1, 6).map(normalizeTrack);

        return Response.json(
          {
            user: LASTFM_USER,
            nowPlaying,
            track: normalizeTrack(first),
            recent,
          },
          { headers: { 'Cache-Control': 'public, max-age=20' } }
        );
      } catch (e) {
        return Response.json(
          { error: String(e) },
          { status: 502, headers: { 'Cache-Control': 'no-store' } }
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
};

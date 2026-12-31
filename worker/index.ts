import {
  TURNSTILE_ALLOWED_ACTIONS,
  moderateGuestbookEntry,
  notifyDiscordGuestbook,
  resolveTurnstileHostname,
  verifyTurnstileToken,
  type ModerationRule,
} from './moderation.ts';

interface ExecutionContextMinimal {
  waitUntil(promise: Promise<unknown>): void;
}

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

interface ModeratedGuestbookEntry extends GuestbookEntry {
  moderation: {
    model: string;
    decision: 'review' | 'block';
    reason: string;
    scores: Record<ModerationRule, number> | null;
    error?: string;
    checkedAt: number;
  };
}

interface GuestbookModerationStore {
  pending: ModeratedGuestbookEntry[];
  blocked: ModeratedGuestbookEntry[];
}

const GUESTBOOK_KEY = 'guestbook.json';
const GUESTBOOK_MODERATION_KEY = 'guestbook-moderation.json';
const GUESTBOOK_MAX_ENTRIES = 250;
const GUESTBOOK_MODERATION_MAX = 100;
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

async function readModerationStore(
  bucket: R2BucketMinimal
): Promise<{ store: GuestbookModerationStore; etag: string | null }> {
  const obj = await bucket.get(GUESTBOOK_MODERATION_KEY);
  if (!obj) {
    return { store: { pending: [], blocked: [] }, etag: null };
  }
  try {
    const parsed = JSON.parse(await obj.text()) as Partial<GuestbookModerationStore>;
    const pending = Array.isArray(parsed.pending) ? parsed.pending : [];
    const blocked = Array.isArray(parsed.blocked) ? parsed.blocked : [];
    return {
      store: { pending, blocked },
      etag: obj.etag || obj.httpEtag.replace(/^W\//, '').replace(/^"|"$/g, ''),
    };
  } catch {
    return { store: { pending: [], blocked: [] }, etag: obj.etag || null };
  }
}

function pruneDailyRateLimits(
  rawRl: Record<string, GuestbookRate> | undefined,
  day: string
): Record<string, GuestbookRate> {
  const rl: Record<string, GuestbookRate> = {};
  for (const [k, v] of Object.entries(rawRl || {})) {
    if (v && v.day === day) rl[k] = v;
  }
  return rl;
}

function checkRateLimit(
  prev: GuestbookRate | undefined,
  now: number
): Response | null {
  if (!prev) return null;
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
  return null;
}

async function bumpGuestbookRateLimit(
  bucket: R2BucketMinimal,
  ipKey: string,
  day: string,
  now: number
): Promise<
  | { ok: true; entries: GuestbookEntry[] }
  | { ok: false; response: Response }
> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { store, etag } = await readGuestbook(bucket);
    const rl = pruneDailyRateLimits(store.rl, day);
    const prev = rl[ipKey];
    const limited = checkRateLimit(prev, now);
    if (limited) return { ok: false, response: limited };

    rl[ipKey] = { last: now, day, count: (prev?.count ?? 0) + 1 };
    const putRes = await bucket.put(
      GUESTBOOK_KEY,
      JSON.stringify({ entries: store.entries, rl } satisfies GuestbookStore),
      {
        httpMetadata: { contentType: 'application/json; charset=utf-8' },
        onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
      }
    );
    if (putRes !== null) {
      return { ok: true, entries: store.entries };
    }
  }
  return {
    ok: false,
    response: Response.json(
      { error: 'concurrent write conflict, try again!' },
      { status: 409, headers: { 'Cache-Control': 'no-store' } }
    ),
  };
}

async function appendModeratedEntry(
  bucket: R2BucketMinimal,
  bucketList: 'pending' | 'blocked',
  item: ModeratedGuestbookEntry
): Promise<boolean> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { store, etag } = await readModerationStore(bucket);
    const nextStore: GuestbookModerationStore = {
      pending:
        bucketList === 'pending'
          ? [item, ...store.pending.filter((e) => e.id !== item.id)].slice(0, GUESTBOOK_MODERATION_MAX)
          : store.pending,
      blocked:
        bucketList === 'blocked'
          ? [item, ...store.blocked.filter((e) => e.id !== item.id)].slice(0, GUESTBOOK_MODERATION_MAX)
          : store.blocked,
    };
    const putRes = await bucket.put(GUESTBOOK_MODERATION_KEY, JSON.stringify(nextStore), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
      onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
    });
    if (putRes !== null) return true;
  }
  return false;
}

async function verifyAdminToken(request: Request, expectedToken?: string): Promise<Response | null> {
  const expected = expectedToken?.trim();
  if (!expected) {
    return Response.json(
      { error: 'GUESTBOOK_ADMIN_TOKEN is not configured' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const auth = request.headers.get('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  if (!match) {
    return Response.json(
      { error: 'unauthorized' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const enc = new TextEncoder();
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(match[1])),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ]);
  const a = new Uint8Array(providedHash);
  const b = new Uint8Array(expectedHash);
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  if (diff !== 0) {
    return Response.json(
      { error: 'unauthorized' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  return null;
}

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  MEDIA?: R2BucketMinimal;
  LASTFM_API_KEY?: string;
  TYPESAFE_API_KEY?: string;
  GUESTBOOK_ADMIN_TOKEN?: string;
  DISCORD_WEBHOOK_URL?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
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

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    // Vite bundle + Turnstile script; wasm-unsafe-eval lets go-riscv/ts-net run WebAssembly.
    "script-src 'self' 'wasm-unsafe-eval' https://challenges.cloudflare.com",
    "worker-src 'self'",
    // Guest VDOM <style> surfaces and Preact inline style props.
    "style-src 'self' 'unsafe-inline'",
    // Local badges/assets, safe data images, and Last.fm album art CDNs.
    "img-src 'self' data: https://lastfm.freetls.fastly.net https://*.lst.fm https://*.last.fm https://*.akamaized.net",
    "media-src 'self' blob: data:",
    "font-src 'self' data:",
    // API, Turnstile, Tailscale/custom Headscale controlplane & DERP traffic (HTTPS + WSS only).
    "connect-src 'self' https: wss:",
    'frame-src https://challenges.cloudflare.com',
    "manifest-src 'self'",
  ].join('; '),
};

export function withSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function handleRequest(
  request: Request,
  env: Env,
  ctx?: ExecutionContextMinimal
): Promise<Response> {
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
        const turnstileSiteKey =
          env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY
            ? env.TURNSTILE_SITE_KEY
            : null;
        return Response.json(
          { entries: store.entries, total: store.entries.length, turnstileSiteKey },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if (request.method === 'POST') {
        let body: Record<string, unknown>;
        try {
          const raw = await request.text();
          if (raw.length > 4096) {
            return Response.json({ error: 'payload too large' }, { status: 413 });
          }
          const parsed: unknown = JSON.parse(raw);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return Response.json({ error: 'expected json object' }, { status: 400 });
          }
          body = parsed as Record<string, unknown>;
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
        const ip = (
          request.headers.get('cf-connecting-ip') ||
          request.headers.get('x-forwarded-for')?.split(',')[0] ||
          'local'
        ).trim();
        const ipKey = await hashIP(ip, day);

        // Check rate limits before calling Turnstile or Jev so throttled IPs cannot burn API credits.
        {
          const { store } = await readGuestbook(env.MEDIA);
          const rl = pruneDailyRateLimits(store.rl, day);
          const limited = checkRateLimit(rl[ipKey], now);
          if (limited) return limited;
        }

        // Verify Cloudflare Turnstile before calling Jev so bots cannot burn Jev credits.
        const hasTurnstileSiteKey = Boolean(env.TURNSTILE_SITE_KEY);
        const hasTurnstileSecretKey = Boolean(env.TURNSTILE_SECRET_KEY);
        if (hasTurnstileSiteKey !== hasTurnstileSecretKey) {
          console.warn(
            hasTurnstileSecretKey
              ? 'TURNSTILE_SECRET_KEY is set without TURNSTILE_SITE_KEY'
              : 'TURNSTILE_SITE_KEY is set without TURNSTILE_SECRET_KEY'
          );
          return Response.json(
            { error: 'human check is misconfigured on the server' },
            { status: 503, headers: { 'Cache-Control': 'no-store' } }
          );
        }
        const turnstileEnabled = hasTurnstileSiteKey && hasTurnstileSecretKey;
        if (turnstileEnabled) {
          const expectedHostname = resolveTurnstileHostname(url.hostname);
          if (!expectedHostname) {
            return Response.json(
              { error: 'human check is not available on this host' },
              { status: 403, headers: { 'Cache-Control': 'no-store' } }
            );
          }
          const tsRes = await verifyTurnstileToken(
            body.turnstileToken,
            env.TURNSTILE_SECRET_KEY ?? '',
            ip,
            {
              expectedHostname,
              allowedActions: TURNSTILE_ALLOWED_ACTIONS,
            }
          );
          if (!tsRes.ok) {
            return Response.json(
              { error: tsRes.error },
              { status: tsRes.status, headers: { 'Cache-Control': 'no-store' } }
            );
          }
        }

        const entry: GuestbookEntry = {
          id: `${now.toString(36)}-${crypto.randomUUID()}`,
          name,
          ...(siteRes.value ? { site: siteRes.value } : {}),
          message,
          createdAt: now,
        };

        let modResult: Awaited<ReturnType<typeof moderateGuestbookEntry>> | null = null;
        if (env.TYPESAFE_API_KEY) {
          modResult = await moderateGuestbookEntry(
            { name, site: siteRes.value, message },
            env.TYPESAFE_API_KEY
          );
        } else if (turnstileEnabled) {
          console.warn('TYPESAFE_API_KEY is not configured; holding guestbook entry for manual review');
          modResult = {
            decision: 'review',
            model: 'unconfigured',
            reason: 'moderation_unconfigured',
            scores: null,
            triggered: [],
            error: 'TYPESAFE_API_KEY is not configured',
          };
        } else {
          console.warn('TYPESAFE_API_KEY is not configured; skipping Jev moderation');
        }

        if (modResult && modResult.decision === 'block') {
          const bumped = await bumpGuestbookRateLimit(env.MEDIA, ipKey, day, now);
          if (!bumped.ok) return bumped.response;

          const blockedRecord: ModeratedGuestbookEntry = {
            ...entry,
            moderation: {
              model: modResult.model,
              decision: 'block',
              reason: modResult.reason,
              scores: modResult.scores,
              checkedAt: Date.now(),
            },
          };
          const recordPromise = appendModeratedEntry(env.MEDIA, 'blocked', blockedRecord)
            .then((ok) => {
              if (!ok) console.warn(`failed to record blocked entry ${entry.id} after R2 retries`);
              return ok;
            })
            .catch((err) => {
              console.warn('failed to record blocked entry:', err instanceof Error ? err.message : String(err));
              return false;
            });
          if (ctx) {
            ctx.waitUntil(recordPromise);
          } else {
            await recordPromise;
          }

          if (env.DISCORD_WEBHOOK_URL) {
            const notifyPromise = notifyDiscordGuestbook(env.DISCORD_WEBHOOK_URL, {
              kind: 'blocked',
              id: entry.id,
              name: entry.name,
              site: entry.site,
              message: entry.message,
              reason: modResult.reason,
              model: modResult.model,
              scores: modResult.scores,
            });
            if (ctx) {
              ctx.waitUntil(notifyPromise);
            } else {
              await notifyPromise;
            }
          }

          return Response.json(
            { error: 'that got flagged by the spam/mod filter >.< if this was a mistake, ping kitty!' },
            { status: 422, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        if (modResult && modResult.decision === 'review') {
          const pendingRecord: ModeratedGuestbookEntry = {
            ...entry,
            moderation: {
              model: modResult.model,
              decision: 'review',
              reason: modResult.reason,
              scores: modResult.scores,
              ...(modResult.error ? { error: modResult.error } : {}),
              checkedAt: Date.now(),
            },
          };

          // Reserve the rate-limit slot before queueing the pending entry so a
          // throttled/concurrent request never leaves an orphan pending record or
          // skips the 429 response.
          const bumped = await bumpGuestbookRateLimit(env.MEDIA, ipKey, day, now);
          if (!bumped.ok) return bumped.response;

          const saved = await appendModeratedEntry(env.MEDIA, 'pending', pendingRecord);
          if (!saved) {
            return Response.json(
              { error: 'concurrent write conflict, try again!' },
              { status: 409, headers: { 'Cache-Control': 'no-store' } }
            );
          }

          const currentEntries = bumped.entries;

          if (env.DISCORD_WEBHOOK_URL) {
            const notifyPromise = notifyDiscordGuestbook(env.DISCORD_WEBHOOK_URL, {
              kind: 'review',
              id: entry.id,
              name: entry.name,
              site: entry.site,
              message: entry.message,
              reason: modResult.reason,
              model: modResult.model,
              scores: modResult.scores,
              error: modResult.error,
            });
            if (ctx) {
              ctx.waitUntil(notifyPromise);
            } else {
              await notifyPromise;
            }
          }

          return Response.json(
            {
              ok: true,
              pending: true,
              id: entry.id,
              entries: currentEntries,
              total: currentEntries.length,
            },
            { status: 202, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        for (let attempt = 0; attempt < 4; attempt++) {
          const { store, etag } = await readGuestbook(env.MEDIA);
          const rl = pruneDailyRateLimits(store.rl, day);
          const prev = rl[ipKey];
          const limited = checkRateLimit(prev, now);
          if (limited) return limited;

          const nextEntries = [entry, ...store.entries]
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, GUESTBOOK_MAX_ENTRIES);
          rl[ipKey] = { last: now, day, count: (prev?.count ?? 0) + 1 };
          const nextStore: GuestbookStore = { entries: nextEntries, rl };

          const putRes = await env.MEDIA.put(GUESTBOOK_KEY, JSON.stringify(nextStore), {
            httpMetadata: { contentType: 'application/json; charset=utf-8' },
            onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
          });

          if (putRes !== null) {
            if (env.DISCORD_WEBHOOK_URL) {
              const notifyPromise = notifyDiscordGuestbook(env.DISCORD_WEBHOOK_URL, {
                kind: 'published',
                id: entry.id,
                name: entry.name,
                site: entry.site,
                message: entry.message,
                ...(modResult
                  ? {
                      reason: modResult.reason,
                      model: modResult.model,
                      scores: modResult.scores,
                    }
                  : {}),
              });
              if (ctx) {
                ctx.waitUntil(notifyPromise);
              } else {
                await notifyPromise;
              }
            }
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

    if (url.pathname === '/api/guestbook/moderation') {
      if (!env.MEDIA) {
        return Response.json(
          { error: 'guestbook storage is not configured' },
          { status: 503, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      const authErr = await verifyAdminToken(request, env.GUESTBOOK_ADMIN_TOKEN);
      if (authErr) return authErr;

      if (request.method === 'GET') {
        const { store } = await readModerationStore(env.MEDIA);
        return Response.json(
          {
            pending: store.pending,
            blocked: store.blocked,
            pendingCount: store.pending.length,
            blockedCount: store.blocked.length,
          },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if (request.method === 'POST') {
        let body: Record<string, unknown>;
        try {
          const parsed: unknown = await request.json();
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return Response.json(
              { error: 'expected json object' },
              { status: 400, headers: { 'Cache-Control': 'no-store' } }
            );
          }
          body = parsed as Record<string, unknown>;
        } catch {
          return Response.json(
            { error: 'invalid json' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        const action = typeof body.action === 'string' ? body.action : '';
        const id = typeof body.id === 'string' ? body.id.trim() : '';
        if (!id || (action !== 'approve' && action !== 'reject' && action !== 'delete')) {
          return Response.json(
            { error: 'expected { action: "approve" | "reject" | "delete", id: string }' },
            { status: 400, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        if (action === 'delete') {
          for (let attempt = 0; attempt < 4; attempt++) {
            const { store, etag } = await readGuestbook(env.MEDIA);
            const nextEntries = store.entries.filter((e) => e.id !== id);
            if (nextEntries.length === store.entries.length) {
              return Response.json(
                { error: 'entry not found' },
                { status: 404, headers: { 'Cache-Control': 'no-store' } }
              );
            }
            const putRes = await env.MEDIA.put(
              GUESTBOOK_KEY,
              JSON.stringify({ entries: nextEntries, rl: store.rl } satisfies GuestbookStore),
              {
                httpMetadata: { contentType: 'application/json; charset=utf-8' },
                onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
              }
            );
            if (putRes !== null) {
              return Response.json(
                { ok: true, deleted: id, total: nextEntries.length },
                { headers: { 'Cache-Control': 'no-store' } }
              );
            }
          }
          return Response.json(
            { error: 'concurrent write conflict, try again!' },
            { status: 409, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        if (action === 'reject') {
          for (let attempt = 0; attempt < 4; attempt++) {
            const { store, etag } = await readModerationStore(env.MEDIA);
            const nextPending = store.pending.filter((e) => e.id !== id);
            if (nextPending.length === store.pending.length) {
              return Response.json(
                { error: 'pending entry not found' },
                { status: 404, headers: { 'Cache-Control': 'no-store' } }
              );
            }
            const putRes = await env.MEDIA.put(
              GUESTBOOK_MODERATION_KEY,
              JSON.stringify({ pending: nextPending, blocked: store.blocked } satisfies GuestbookModerationStore),
              {
                httpMetadata: { contentType: 'application/json; charset=utf-8' },
                onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
              }
            );
            if (putRes !== null) {
              return Response.json(
                { ok: true, rejected: id, pendingCount: nextPending.length },
                { headers: { 'Cache-Control': 'no-store' } }
              );
            }
          }
          return Response.json(
            { error: 'concurrent write conflict, try again!' },
            { status: 409, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        // action === 'approve': promote from pending or blocked into guestbook.json first, then remove from moderation store.
        const initialMod = await readModerationStore(env.MEDIA);
        const target =
          initialMod.store.pending.find((e) => e.id === id) ||
          initialMod.store.blocked.find((e) => e.id === id);
        if (!target) {
          return Response.json(
            { error: 'moderated entry not found' },
            { status: 404, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        const cleanEntry: GuestbookEntry = {
          id: target.id,
          name: target.name,
          ...(target.site ? { site: target.site } : {}),
          message: target.message,
          createdAt: target.createdAt,
        };

        let publishedTotal = -1;
        for (let attempt = 0; attempt < 4; attempt++) {
          const { store, etag } = await readGuestbook(env.MEDIA);
          const merged = [cleanEntry, ...store.entries.filter((e) => e.id !== cleanEntry.id)]
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, GUESTBOOK_MAX_ENTRIES);
          const putRes = await env.MEDIA.put(
            GUESTBOOK_KEY,
            JSON.stringify({ entries: merged, rl: store.rl } satisfies GuestbookStore),
            {
              httpMetadata: { contentType: 'application/json; charset=utf-8' },
              onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
            }
          );
          if (putRes !== null) {
            publishedTotal = merged.length;
            break;
          }
        }
        if (publishedTotal < 0) {
          return Response.json(
            { error: 'concurrent write conflict while publishing, try again!' },
            { status: 409, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        let cleaned = false;
        for (let attempt = 0; attempt < 4; attempt++) {
          const { store, etag } = await readModerationStore(env.MEDIA);
          const nextStore: GuestbookModerationStore = {
            pending: store.pending.filter((e) => e.id !== id),
            blocked: store.blocked.filter((e) => e.id !== id),
          };
          const putRes = await env.MEDIA.put(GUESTBOOK_MODERATION_KEY, JSON.stringify(nextStore), {
            httpMetadata: { contentType: 'application/json; charset=utf-8' },
            onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
          });
          if (putRes !== null) {
            cleaned = true;
            break;
          }
        }
        if (!cleaned) {
          console.warn(`approved ${id} but failed to remove it from moderation queue after retries`);
        }

        return Response.json(
          {
            ok: true,
            approved: cleanEntry,
            total: publishedTotal,
            ...(cleaned ? {} : { moderationCleanupPending: true }),
          },
          { headers: { 'Cache-Control': 'no-store' } }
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
      } catch {
        return Response.json(
          { error: 'last.fm upstream request failed' },
          { status: 502, headers: { 'Cache-Control': 'no-store' } }
        );
      }
    }

    return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContextMinimal): Promise<Response> {
    const response = await handleRequest(request, env, ctx);
    return withSecurityHeaders(response);
  },
};

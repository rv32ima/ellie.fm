interface R2ObjectMinimal {
  body: ReadableStream;
  size: number;
  httpEtag: string;
  httpMetadata?: { contentType?: string };
  writeHttpMetadata(headers: Headers): void;
}

interface R2BucketMinimal {
  get(key: string, options?: { range?: { offset?: number; length?: number; suffix?: number } }): Promise<R2ObjectMinimal | null>;
  head(key: string): Promise<Omit<R2ObjectMinimal, 'body'> | null>;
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

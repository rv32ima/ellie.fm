interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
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

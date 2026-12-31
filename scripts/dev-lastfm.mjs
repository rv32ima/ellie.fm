import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLACEHOLDER = '2a96cbd8b46e442fc41c2b86b821562f';
const USER = 'kittydigital';

function readDevVar(name) {
  if (process.env[name]) return process.env[name];
  try {
    const raw = fs.readFileSync(path.join(ROOT_DIR, '.dev.vars'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && m[1] === name) {
        return m[2].replace(/^["']|["']$/g, '').trim();
      }
    }
  } catch {
    // .dev.vars not present
  }
  return '';
}

function pickArt(imgs) {
  if (!Array.isArray(imgs)) return '';
  for (const sz of ['extralarge', 'large', 'medium', 'small']) {
    const f = imgs.find((i) => i.size === sz && i['#text']);
    if (f && !f['#text'].includes(PLACEHOLDER)) return f['#text'];
  }
  return '';
}

function norm(t) {
  return {
    name: t.name || 'Unknown Track',
    artist: t.artist?.['#text'] || 'Unknown Artist',
    album: t.album?.['#text'] || '',
    art: pickArt(t.image),
    url: t.url || `https://www.last.fm/user/${USER}`,
    playedAt: t.date?.uts ? Number(t.date.uts) : null,
  };
}

export function localLastFmPlugin() {
  return {
    name: 'local-lastfm-api',
    configureServer(server) {
      server.middlewares.use('/api/now-playing', async (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        const key = readDevVar('LASTFM_API_KEY');
        if (!key) {
          res.statusCode = 503;
          res.end(JSON.stringify({ error: 'LASTFM_API_KEY not found in .dev.vars' }));
          return;
        }
        try {
          const r = await fetch(
            `https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&user=${USER}&api_key=${encodeURIComponent(key)}&format=json&limit=6`,
            { headers: { 'User-Agent': 'catmod.ing/1.0' } }
          );
          if (!r.ok) {
            res.statusCode = 502;
            res.end(JSON.stringify({ error: `last.fm HTTP ${r.status}` }));
            return;
          }
          const data = await r.json();
          const raw = data.recenttracks?.track;
          const tracks = Array.isArray(raw) ? raw : raw ? [raw] : [];
          if (tracks.length === 0) {
            res.end(JSON.stringify({ user: USER, nowPlaying: false, track: null, recent: [] }));
            return;
          }
          res.end(
            JSON.stringify({
              user: USER,
              nowPlaying: tracks[0]?.['@attr']?.nowplaying === 'true',
              track: norm(tracks[0]),
              recent: tracks.slice(1, 6).map(norm),
            })
          );
        } catch {
          res.statusCode = 502;
          res.end(JSON.stringify({ error: 'last.fm upstream request failed' }));
        }
      });
    },
  };
}

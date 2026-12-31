import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { isSafeHttpUrl } from './netSafety';
import './WinampWindow.css';

interface TrackInfo {
  name: string;
  artist: string;
  album: string;
  art: string;
  url: string;
  playedAt: number | null;
}

interface NowPlayingData {
  user: string;
  nowPlaying: boolean;
  track: TrackInfo | null;
  recent: TrackInfo[];
}

function fmtAgo(uts: number | null): string {
  if (!uts) return 'LIVE';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - uts);
  if (diff < 60) return '0:01';
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60) % 100;
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

const DEFAULT_TRACK_URL = 'https://www.last.fm/user/kittydigital';

const EQ_BANDS = [
  { lbl: '60', h: 72 },
  { lbl: '170', h: 82 },
  { lbl: '310', h: 64 },
  { lbl: '600', h: 48 },
  { lbl: '1K', h: 44 },
  { lbl: '3K', h: 58 },
  { lbl: '6K', h: 74 },
  { lbl: '12K', h: 80 },
  { lbl: '14K', h: 68 },
  { lbl: '16K', h: 62 },
];

export function WinampWindow({ calm }: { calm: boolean }) {
  const [data, setData] = useState<NowPlayingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [showEQ, setShowEQ] = useState(false);
  const [showPL, setShowPL] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(true);
  const [vol, setVol] = useState(76);
  const [bal, setBal] = useState(50);
  const [elapsed, setElapsed] = useState(0);
  const visCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/now-playing');
      const body = await res.json();
      if (!res.ok) {
        setErr(body?.error || `HTTP ${res.status}`);
        setLoading(false);
        return;
      }
      setData(body as NowPlayingData);
      setErr(null);
      setLoading(false);
    } catch (e) {
      setErr(String(e));
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        load();
      }
    }, 30000);
    return () => window.clearInterval(id);
  }, [load]);

  const allTracks: TrackInfo[] = data?.track ? [data.track, ...(data.recent || [])] : [];
  const safeIdx = Math.min(selectedIdx, Math.max(0, allTracks.length - 1));
  const activeTrack = allTracks[safeIdx] ?? null;
  const activeTrackUrl =
    activeTrack && isSafeHttpUrl(activeTrack.url) ? activeTrack.url : DEFAULT_TRACK_URL;
  const isLiveDeck = !!data?.nowPlaying && safeIdx === 0;

  useEffect(() => {
    if (!isLiveDeck) {
      setElapsed(0);
      return;
    }
    const id = window.setInterval(() => setElapsed((e) => (e + 1) % 3600), 1000);
    return () => window.clearInterval(id);
  }, [isLiveDeck, activeTrack?.name]);

  // Classic Winamp VISCOLOR.TXT 19-band spectrum analyzer (green -> yellow -> red + grey peak dots!)
  useEffect(() => {
    const canvas = visCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const BARS = 19;
    const LEVELS = 11;
    const heights = new Float32Array(BARS);
    const peaks = new Float32Array(BARS);
    const peakHold = new Float32Array(BARS);

    const draw = (tSec: number) => {
      const w = canvas.width;
      const h = canvas.height;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);

      // Subtle classic Winamp dark dot-grid background
      ctx.fillStyle = '#0a120a';
      for (let gx = 0; gx < w; gx += 2) {
        for (let gy = 0; gy < h; gy += 2) {
          ctx.fillRect(gx, gy, 1, 1);
        }
      }

      const barW = 3;
      const gap = 2;
      const segH = 1;
      const segGap = 1;
      const volScale = vol / 100;

      for (let i = 0; i < BARS; i++) {
        let target = 0.08;
        if (isLiveDeck && !calm) {
          const bass = Math.exp(-i * 0.14) * (0.55 + 0.45 * Math.sin(tSec * 7.6 + i * 0.35));
          const mid = Math.sin(tSec * 5.2 + i * 0.9) * Math.cos(tSec * 3.1 - i * 0.5) * 0.42 + 0.45;
          const jitter = Math.sin(tSec * 18.0 + i * 6.7) * 0.16;
          target = Math.max(0.1, Math.min(1, (bass * 0.55 + mid * 0.5 + jitter) * volScale));
        } else if (activeTrack) {
          target = (0.14 + 0.09 * Math.sin(i * 0.75)) * volScale;
        }

        heights[i] = heights[i] * 0.5 + target * 0.5;
        const lit = Math.round(heights[i] * LEVELS);

        if (lit >= peaks[i]) {
          peaks[i] = lit;
          peakHold[i] = 9;
        } else if (peakHold[i] > 0) {
          peakHold[i]--;
        } else {
          peaks[i] = Math.max(0, peaks[i] - 0.35);
        }

        const x = 1 + i * (barW + gap);
        for (let s = 0; s < lit; s++) {
          const y = h - (s + 1) * (segH + segGap);
          // Classic VISCOLOR.TXT progression: bright green -> yellow-green -> orange -> red!
          if (s >= 9) {
            ctx.fillStyle = '#ef3010';
          } else if (s >= 7) {
            ctx.fillStyle = '#f59e16';
          } else if (s >= 5) {
            ctx.fillStyle = '#e8e820';
          } else {
            ctx.fillStyle = '#1fe030';
          }
          ctx.fillRect(x, y, barW, segH);
        }

        const pk = Math.floor(peaks[i]);
        if (pk > 0 && isLiveDeck && !calm) {
          const py = h - pk * (segH + segGap);
          ctx.fillStyle = '#9aa0a6';
          ctx.fillRect(x, py, barW, 1);
        }
      }
    };

    if (!isLiveDeck || calm) {
      draw(0);
      return;
    }

    let raf = 0;
    let last = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 45) return;
      last = now;
      draw((now - t0) / 1000);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isLiveDeck, calm, vol, activeTrack]);

  const tickerText = loading
    ? 'loading last.fm/kittydigital...  ***  '
    : err
      ? `err: ${err}  ***  `
      : activeTrack
        ? `${safeIdx + 1}. ${activeTrack.artist} - ${activeTrack.name}  ***  `
        : 'no recent scrobbles  ***  ';

  const shouldScroll = !calm && tickerText.length > 22;
  const seekPct = isLiveDeck ? 10 + ((elapsed * 2.5) % 82) : 92;

  return (
    <div className="wa2-root">
      {/* MAIN.BMP Classic Winamp Deck */}
      <div className="wa2-main">
        <div className="wa2-upper">
          <div className="wa2-lcd-shell">
            <div className="wa2-clutter" aria-hidden="true">
              <span>O</span>
              <span className={isLiveDeck ? 'wa2-clutter-lit' : ''}>A</span>
              <span>I</span>
              <span>D</span>
              <span>V</span>
            </div>
            <div className="wa2-lcd-inner">
              <div className="wa2-lcd-top">
                <span className={`wa2-play-sym ${isLiveDeck ? '' : 'wa2-play-sym-off'}`}>
                  {isLiveDeck ? '▶' : '❚❚'}
                </span>
                <span className={`wa2-digits ${isLiveDeck ? '' : 'wa2-digits-dim'}`}>
                  {isLiveDeck ? fmtClock(elapsed) : '--:--'}
                </span>
              </div>
              <canvas
                ref={visCanvasRef}
                className="wa2-vis"
                width={96}
                height={24}
                aria-hidden="true"
              />
            </div>
          </div>

          <div className="wa2-right">
            <div className="wa2-ticker-box">
              <a
                href={activeTrackUrl}
                target="_blank"
                rel="noreferrer"
                className={`wa2-ticker ${shouldScroll ? 'wa2-ticker-scroll' : ''}`}
                title={tickerText}
              >
                {shouldScroll ? `${tickerText}${tickerText}` : tickerText}
              </a>
            </div>

            <div className="wa2-info-row">
              <span className="wa2-kbps-group">
                <span className="wa2-led-num">192</span>
                <span>kbps</span>
                <span className="wa2-led-num">44</span>
                <span>kHz</span>
              </span>
              <span className="wa2-stereo">
                <span className="wa2-st-off">mono</span>
                <span className="wa2-st-on">stereo</span>
              </span>
            </div>

            <div className="wa2-sliders-row">
              <input
                type="range"
                min={0}
                max={100}
                value={vol}
                className="wa2-vol"
                aria-label="Volume"
                title={`volume ${vol}%`}
                onInput={(e) => setVol(Number((e.target as HTMLInputElement).value))}
              />
              <input
                type="range"
                min={0}
                max={100}
                value={bal}
                className="wa2-bal"
                aria-label="Balance"
                title="balance"
                onInput={(e) => setBal(Number((e.target as HTMLInputElement).value))}
              />
              <span className="wa2-eqpl">
                <button
                  type="button"
                  className="wa2-silver-toggle"
                  onClick={() => setShowEQ((v) => !v)}
                  title="Toggle Equalizer"
                >
                  <span className={`wa2-pip ${showEQ ? 'wa2-pip-on' : ''}`} />
                  EQ
                </button>
                <button
                  type="button"
                  className="wa2-silver-toggle"
                  onClick={() => setShowPL((v) => !v)}
                  title="Toggle Playlist"
                >
                  <span className={`wa2-pip ${showPL ? 'wa2-pip-on' : ''}`} />
                  PL
                </button>
              </span>
            </div>
          </div>
        </div>

        {/* Classic POSBAR seek track */}
        <div className="wa2-posbar" aria-hidden="true">
          <div className="wa2-posbar-thumb" style={{ left: `${seekPct}%` }} />
        </div>

        {/* Classic bright brushed-silver transport controls + Shuffle/Repeat */}
        <div className="wa2-controls-row">
          <div className="wa2-cbuttons">
            <button
              type="button"
              className="wa2-cbtn"
              title="Previous scrobble"
              onClick={() =>
                setSelectedIdx((i) => (allTracks.length ? (i - 1 + allTracks.length) % allTracks.length : 0))
              }
            >
              |◀
            </button>
            <a
              href={activeTrackUrl}
              target="_blank"
              rel="noreferrer"
              className="wa2-cbtn"
              title="Open track on Last.fm"
            >
              ▶
            </a>
            <button
              type="button"
              className="wa2-cbtn"
              title="Pause / inspect"
              onClick={() => setSelectedIdx(safeIdx)}
            >
              ❚❚
            </button>
            <button
              type="button"
              className="wa2-cbtn"
              title="Back to latest scrobble"
              onClick={() => setSelectedIdx(0)}
            >
              ■
            </button>
            <button
              type="button"
              className="wa2-cbtn"
              title="Next scrobble"
              onClick={() =>
                setSelectedIdx((i) => (allTracks.length ? (i + 1) % allTracks.length : 0))
              }
            >
              ▶|
            </button>
            <button
              type="button"
              className="wa2-cbtn wa2-cbtn-eject"
              title="Sync recent tracks from Last.fm"
              onClick={load}
            >
              ⏏
            </button>
          </div>

          <div className="wa2-shufrep">
            <button
              type="button"
              className="wa2-silver-toggle"
              onClick={() => setShuffle((v) => !v)}
              title="Shuffle"
            >
              <span className={`wa2-pip ${shuffle ? 'wa2-pip-on' : ''}`} />
              SHUFFLE
            </button>
            <button
              type="button"
              className="wa2-silver-toggle"
              onClick={() => setRepeat((v) => !v)}
              title="Repeat"
            >
              <span className={`wa2-pip ${repeat ? 'wa2-pip-on' : ''}`} />
              REP
            </button>
            <a
              href="https://www.last.fm/user/kittydigital"
              target="_blank"
              rel="noreferrer"
              className="wa2-bolt"
              title="last.fm/user/kittydigital"
              aria-label="Open Last.fm profile"
            >
              <svg width="9" height="12" viewBox="0 0 9 12" shape-rendering="crispEdges" aria-hidden="true">
                <polygon points="5,0 1,6 4,6 3,12 8,5 5,5" fill="#e6c65c" />
              </svg>
            </a>
          </div>
        </div>
      </div>

      {/* Docked Album Art / Now Playing Companion Strip */}
      <div className="wa2-subwin">
        <div className="wa2-subbar">
          <span>{isLiveDeck ? 'now playing' : 'last scrobble'}</span>
        </div>
        <div className="wa2-art-strip">
          <a
            href={activeTrackUrl}
            target="_blank"
            rel="noreferrer"
            className="wa2-cover-link"
          >
            {activeTrack?.art ? (
              <img src={activeTrack.art} alt="" className="wa2-cover-img" loading="lazy" />
            ) : (
              <span className="wa2-cover-empty">NO<br />ART</span>
            )}
          </a>
          <div className="wa2-track-meta">
            <a
              href={activeTrackUrl}
              target="_blank"
              rel="noreferrer"
              className="wa2-meta-title"
              title={activeTrack?.name || ''}
            >
              {loading ? 'tuning...' : err ? 'offline' : activeTrack?.name || 'no scrobbles'}
            </a>
            <div className="wa2-meta-artist" title={activeTrack?.artist || ''}>
              {err ? err : activeTrack?.artist || ''}
            </div>
            {activeTrack?.album && (
              <div className="wa2-meta-album" title={activeTrack.album}>
                {activeTrack.album}
              </div>
            )}
            <div className="wa2-meta-foot">
              <span>{isLiveDeck ? 'scrobbling live' : activeTrack?.playedAt ? `${fmtAgo(activeTrack.playedAt)} ago` : ''}</span>
              <a href="https://www.last.fm/user/kittydigital" target="_blank" rel="noreferrer">
                kittydigital
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* Optional Classic 10-band Equalizer drawer */}
      {showEQ && (
        <div className="wa2-subwin">
          <div className="wa2-subbar">
            <span>winamp equalizer</span>
          </div>
          <div className="wa2-eq-body">
            <div className="wa2-eq-bars" aria-hidden="true">
              {EQ_BANDS.map((b) => (
                <div key={b.lbl} className="wa2-eq-col">
                  <div className="wa2-eq-bar" style={{ height: `${b.h}%` }} />
                  <span className="wa2-eq-lbl">{b.lbl}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Authentic PLEDIT.TXT Playlist Editor */}
      {showPL && (
        <div className="wa2-subwin">
          <div className="wa2-subbar">
            <span>winamp playlist</span>
          </div>
          <div className="wa2-pl-body">
            <div className="wa2-pl-list" role="listbox" aria-label="Recent scrobbles">
              {allTracks.length ? (
                allTracks.map((r, i) => (
                  <button
                    key={`${r.url}-${i}`}
                    type="button"
                    role="option"
                    aria-selected={i === safeIdx}
                    className={`wa2-pl-row ${i === 0 && data?.nowPlaying ? 'wa2-pl-row-cur' : ''} ${i === safeIdx ? 'wa2-pl-row-sel' : ''}`}
                    onClick={() => setSelectedIdx(i)}
                    onDblClick={() =>
                      window.open(
                        isSafeHttpUrl(r.url) ? r.url : DEFAULT_TRACK_URL,
                        '_blank',
                        'noopener,noreferrer'
                      )
                    }
                    title="Click to load on deck · double-click for Last.fm"
                  >
                    <span className="wa2-pl-idx">{i + 1}.</span>
                    <span className="wa2-pl-name">
                      {r.artist} - {r.name}
                    </span>
                    <span className="wa2-pl-time">
                      {i === 0 && data?.nowPlaying ? 'LIVE' : fmtAgo(r.playedAt)}
                    </span>
                  </button>
                ))
              ) : (
                <div className="wa2-pl-row">
                  <span className="wa2-pl-idx">-</span>
                  <span className="wa2-pl-name">{loading ? 'loading...' : 'no tracks'}</span>
                  <span className="wa2-pl-time" />
                </div>
              )}
            </div>
            <div className="wa2-pl-foot">
              <div className="wa2-pl-btns">
                <button type="button" className="wa2-pl-btn" onClick={load}>SYNC</button>
                <button type="button" className="wa2-pl-btn" onClick={() => setSelectedIdx(0)}>TOP</button>
                <a
                  href="https://www.last.fm/user/kittydigital"
                  target="_blank"
                  rel="noreferrer"
                  className="wa2-pl-btn"
                >
                  LAST.FM
                </a>
              </div>
              <span className="wa2-pl-total">{allTracks.length} TRK</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

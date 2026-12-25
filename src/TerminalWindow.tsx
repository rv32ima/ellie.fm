import { useEffect, useRef, useState } from 'preact/hooks';
import type { Terminal as GhosttyTerm, FitAddon as GhosttyFit } from 'ghostty-web';

export type VMState = 'off' | 'loading' | 'running' | 'paused' | 'halted' | 'error';

export interface VMStats {
  compiledBlocks: number;
  jitPct: number;
  mips: number;
  jitEnabled: boolean;
}

export interface SerialSubscriber {
  write: (chunk: string) => void;
  reset: () => void;
}

interface Props {
  vmState: VMState;
  progress: string;
  stats: VMStats | null;
  tailscaleIP: string;
  bootSeq: number;
  subscribeSerial: (sub: SerialSubscriber) => () => void;
  onBoot: () => void;
  onPauseToggle: () => void;
  onJITToggle: () => void;
  onOpenTailscale: () => void;
  onSend: (text: string) => void;
  onResize: (rows: number, cols: number) => void;
}

let ghosttyModPromise: Promise<typeof import('ghostty-web')> | null = null;
function loadGhosttyMod() {
  if (!ghosttyModPromise) {
    ghosttyModPromise = import('ghostty-web');
  }
  return ghosttyModPromise;
}

export function TerminalWindow({
  vmState,
  progress,
  stats,
  tailscaleIP,
  bootSeq,
  subscribeSerial,
  onBoot,
  onPauseToggle,
  onJITToggle,
  onOpenTailscale,
  onSend,
  onResize,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<GhosttyTerm | null>(null);
  const onSendRef = useRef(onSend);
  onSendRef.current = onSend;
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;
  const subscribeRef = useRef(subscribeSerial);
  subscribeRef.current = subscribeSerial;

  const [termErr, setTermErr] = useState<string | null>(null);
  const active = vmState !== 'off';

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let term: GhosttyTerm | null = null;
    let fit: GhosttyFit | null = null;
    let unsub: (() => void) | null = null;
    let hideTimer: number | null = null;
    let dragCleanup: (() => void) | null = null;

    loadGhosttyMod()
      .then(async ({ Ghostty, Terminal, FitAddon }) => {
        // Fresh WASM instance per terminal/boot: upstream ghostty-web@0.4.0's
        // Zig allocator reuses freed Page memory without zero-filling it, so
        // reusing a Ghostty singleton across reset()/dispose() leaks ghost text
        // and free-list pointers into unwritten scrollback cells!
        const ghostty = await Ghostty.load();
        if (cancelled || !hostRef.current) return;
        hostRef.current.innerHTML = '';

        const isMobile = window.innerWidth < 768;
        term = new Terminal({
          ghostty,
          cols: 80,
          rows: 24,
          fontSize: isMobile ? 10.5 : 13,
          fontFamily:
            "ui-monospace, 'SFMono-Regular', 'SF Mono', Menlo, Monaco, Consolas, 'Courier New', monospace",
          cursorBlink: true,
          cursorStyle: 'block',
          scrollback: 2000,
          smoothScrollDuration: 0,
          theme: {
            background: '#08080b',
            foreground: '#e4e6f0',
            cursor: '#F5A9B8',
            cursorAccent: '#08080b',
            selectionBackground: 'rgba(245, 169, 184, 0.28)',
            black: '#16161e',
            red: '#ff5555',
            green: '#50fa7b',
            yellow: '#f1fa8c',
            blue: '#5bcefa',
            magenta: '#f5a9b8',
            cyan: '#8be9fd',
            white: '#e4e6f0',
            brightBlack: '#565f89',
            brightRed: '#ff6e6e',
            brightGreen: '#69ff94',
            brightYellow: '#ffffa5',
            brightBlue: '#79d8ff',
            brightMagenta: '#ff92df',
            brightCyan: '#a4ffff',
            brightWhite: '#ffffff',
          },
        });

        fit = new FitAddon();
        term.loadAddon(fit);
        term.open(hostRef.current);

        // Work around two upstream ghostty-web@0.4.0 CanvasRenderer bugs:
        // 1) render() checks `t < viewportY` (unfloored) then indexes
        //    `scrollbackLen - Math.floor(viewportY) + t`, so any fractional
        //    viewportY makes row Math.floor(viewportY) call getScrollbackLine(len)
        //    -> null, skipping/cutting off live line 0 and leaving stale pixels.
        // 2) renderScrollbar() fills a 14px opaque background rect over the
        //    rightmost ~2 columns of canvas text (and leaves it blacked out
        //    after fade-out). We pass scrollbarOpacity=0 and draw our own
        //    scrollbar in the 15px right gutter that FitAddon already reserves.
        const renderer = term.renderer;
        if (renderer) {
          const origRender = renderer.render.bind(renderer);
          renderer.render = (buf, forceAll, viewportY, sb) =>
            origRender(buf, forceAll, Math.floor(viewportY || 0), sb, 0);
        }

        fit.fit();
        fit.observeResize();
        termRef.current = term;

        const t = term;

        const syncScrollbar = (reveal: boolean) => {
          const track = trackRef.current;
          const thumb = thumbRef.current;
          if (!track || !thumb) return;
          const sbLen = t.getScrollbackLength();
          if (sbLen <= 0) {
            track.style.opacity = '0';
            track.style.pointerEvents = 'none';
            return;
          }
          const vp = Math.max(0, Math.min(sbLen, Math.floor(t.getViewportY())));
          const total = sbLen + t.rows;
          const trackH = track.clientHeight || 340;
          const thumbH = Math.max(22, Math.round((t.rows / total) * trackH));
          const ratio = vp / sbLen;
          const top = Math.round((trackH - thumbH) * (1 - ratio));
          thumb.style.height = `${thumbH}px`;
          thumb.style.transform = `translateY(${top}px)`;
          track.style.pointerEvents = 'auto';
          if (vp > 0 || reveal) {
            track.style.opacity = vp > 0 ? '0.9' : '0.45';
            if (hideTimer !== null) {
              window.clearTimeout(hideTimer);
              hideTimer = null;
            }
            if (vp === 0) {
              hideTimer = window.setTimeout(() => {
                if (trackRef.current && Math.floor(t.getViewportY()) === 0) {
                  trackRef.current.style.opacity = '0';
                }
              }, 1100);
            }
          }
        };

        // Accumulate fractional wheel deltas (macOS trackpad) and only ever
        // step viewportY by exact integers so viewportY stays integer-aligned.
        let wheelAccum = 0;
        let lastWheelTs = 0;
        t.attachCustomWheelEventHandler((ev) => {
          if (t.wasmTerm?.isAlternateScreen()) return false;
          const cellH = t.renderer?.getMetrics().height || 15;
          let deltaLines: number;
          if (ev.deltaMode === WheelEvent.DOM_DELTA_PIXEL) {
            deltaLines = ev.deltaY / cellH;
          } else if (ev.deltaMode === WheelEvent.DOM_DELTA_LINE) {
            deltaLines = ev.deltaY;
          } else if (ev.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
            deltaLines = ev.deltaY * t.rows;
          } else {
            deltaLines = ev.deltaY / 33;
          }
          if (deltaLines === 0) return true;

          if (
            ev.timeStamp - lastWheelTs > 220 ||
            (wheelAccum !== 0 && Math.sign(deltaLines) !== Math.sign(wheelAccum))
          ) {
            wheelAccum = 0;
          }
          lastWheelTs = ev.timeStamp;
          wheelAccum += deltaLines;

          const steps = Math.trunc(wheelAccum);
          if (steps !== 0) {
            wheelAccum -= steps;
            t.scrollLines(steps);
            syncScrollbar(true);
          }
          const sbLen = t.getScrollbackLength();
          const cur = Math.floor(t.getViewportY());
          if ((cur >= sbLen && wheelAccum < 0) || (cur <= 0 && wheelAccum > 0)) {
            wheelAccum = 0;
          }
          return true;
        });

        // Gutter scrollbar click & drag support (never overlaps canvas text)
        const trackEl = trackRef.current;
        if (trackEl) {
          let dragging = false;
          let dragStartY = 0;
          let dragStartVp = 0;
          const onTrackDown = (ev: MouseEvent) => {
            const sbLen = t.getScrollbackLength();
            if (sbLen <= 0) return;
            ev.preventDefault();
            ev.stopPropagation();
            const rect = trackEl.getBoundingClientRect();
            const relY = ev.clientY - rect.top;
            const total = sbLen + t.rows;
            const thumbH = Math.max(22, (t.rows / total) * rect.height);
            const curVp = Math.floor(t.getViewportY());
            const curTop = (rect.height - thumbH) * (1 - curVp / sbLen);
            if (relY >= curTop && relY <= curTop + thumbH) {
              dragging = true;
              dragStartY = ev.clientY;
              dragStartVp = curVp;
            } else {
              const frac = 1 - Math.max(0, Math.min(1, (relY - thumbH / 2) / Math.max(1, rect.height - thumbH)));
              t.scrollToLine(Math.round(frac * sbLen));
              syncScrollbar(true);
            }
          };
          const onDocMove = (ev: MouseEvent) => {
            if (!dragging) return;
            const sbLen = t.getScrollbackLength();
            if (sbLen <= 0) return;
            const rect = trackEl.getBoundingClientRect();
            const total = sbLen + t.rows;
            const thumbH = Math.max(22, (t.rows / total) * rect.height);
            const dy = ev.clientY - dragStartY;
            const deltaLines = Math.round((-dy / Math.max(1, rect.height - thumbH)) * sbLen);
            t.scrollToLine(Math.max(0, Math.min(sbLen, dragStartVp + deltaLines)));
            syncScrollbar(true);
          };
          const onDocUp = () => {
            dragging = false;
          };
          trackEl.addEventListener('mousedown', onTrackDown);
          window.addEventListener('mousemove', onDocMove);
          window.addEventListener('mouseup', onDocUp);
          dragCleanup = () => {
            trackEl.removeEventListener('mousedown', onTrackDown);
            window.removeEventListener('mousemove', onDocMove);
            window.removeEventListener('mouseup', onDocUp);
          };
        }

        t.onScroll(() => syncScrollbar(true));

        t.onData((data) => {
          onSendRef.current(data);
        });
        t.onResize(({ cols, rows }) => {
          onResizeRef.current(rows, cols);
          syncScrollbar(false);
        });
        onResizeRef.current(t.rows, t.cols);

        unsub = subscribeRef.current({
          write: (chunk) => {
            t.write(chunk);
            syncScrollbar(false);
          },
          reset: () => {
            // Handled via bootSeq remount with a fresh zeroed Ghostty WASM instance.
          },
        });

        t.focus();
      })
      .catch((e) => {
        if (!cancelled) {
          setTermErr(String(e));
        }
      });

    return () => {
      cancelled = true;
      if (hideTimer !== null) window.clearTimeout(hideTimer);
      dragCleanup?.();
      unsub?.();
      try {
        fit?.dispose();
      } catch {}
      try {
        term?.dispose();
      } catch {}
      termRef.current = null;
    };
  }, [active, bootSeq]);

  useEffect(() => {
    if (vmState === 'running') {
      termRef.current?.focus();
    }
  }, [vmState, bootSeq]);

  const statusText =
    vmState === 'loading'
      ? progress || 'loading...'
      : vmState === 'running' && stats
        ? `${stats.jitEnabled ? `jit ${stats.jitPct.toFixed(0)}%` : 'interp'} · ${stats.mips < 0.05 ? 'idle' : `${stats.mips.toFixed(1)} mips`}`
        : vmState;

  return (
    <div className="term-wrap">
      {!active ? (
        <div className="term-splash">
          <div className="term-splash-lines">
            <div>
              go-riscv · linux 6.18 (rv64gc)
              <span className="term-cursor" aria-hidden="true" />
            </div>
            <div className="term-splash-dim">virtiofs /dom · /dev/dom0 · ~10 mb (media lazy-loaded)</div>
            <div className="term-splash-dim">run doom, badapple, or edit this page live via /dom</div>
          </div>
          <div className="launcher-row">
            <button type="button" className="chip-btn chip-primary" onClick={onBoot}>
              power on
            </button>
          </div>
        </div>
      ) : (
        <div
          className="ghostty-stage"
          onClick={() => termRef.current?.focus()}
        >
          {termErr ? (
            <div className="ghostty-err">ghostty init failed: {termErr}</div>
          ) : (
            <>
              <div
                ref={hostRef}
                className="ghostty-host"
                style={{ caretColor: 'transparent', outline: 'none' }}
              />
              <div ref={trackRef} className="ghostty-scrollbar" aria-hidden="true">
                <div ref={thumbRef} className="ghostty-scrollbar-thumb" />
              </div>
            </>
          )}
        </div>
      )}

      {active && (
        <div className="term-mobile-keys" role="toolbar" aria-label="Terminal keys">
          {[
            { label: 'Tab', seq: '\t' },
            { label: '^C', seq: '\x03' },
            { label: '^D', seq: '\x04' },
            { label: 'Esc', seq: '\x1b' },
            { label: '↑', seq: '\x1b[A' },
            { label: '↓', seq: '\x1b[B' },
            { label: 'ls /dom', seq: 'ls /dom\r' },
          ].map((k) => (
            <button
              key={k.label}
              type="button"
              className="term-mkey"
              onClick={() => {
                onSend(k.seq);
                termRef.current?.focus();
              }}
            >
              {k.label}
            </button>
          ))}
        </div>
      )}

      <div className="term-statusbar">
        <span className="term-status-left">
          <span className={`term-status-dot term-status-dot-${vmState}`} />
          <span>rv64gc · {statusText}</span>
        </span>
        <div className="term-status-actions">
          <button
            type="button"
            className={`term-link-btn ${tailscaleIP ? 'term-link-btn-hi' : ''}`}
            onClick={onOpenTailscale}
          >
            {tailscaleIP || 'tailscale'}
          </button>
          {vmState === 'off' || vmState === 'halted' || vmState === 'error' ? (
            <button type="button" className="term-link-btn" onClick={onBoot}>
              boot
            </button>
          ) : (
            <>
              <button type="button" className="term-link-btn" onClick={onJITToggle}>
                {stats?.jitEnabled === false ? 'jit:off' : 'jit:on'}
              </button>
              <button type="button" className="term-link-btn" onClick={onPauseToggle}>
                {vmState === 'paused' ? 'resume' : 'pause'}
              </button>
              <button type="button" className="term-link-btn" onClick={onBoot}>
                reboot
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

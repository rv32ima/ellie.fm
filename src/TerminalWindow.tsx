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

let ghosttyPromise: Promise<typeof import('ghostty-web')> | null = null;
function loadGhostty() {
  if (!ghosttyPromise) {
    ghosttyPromise = import('ghostty-web').then(async (mod) => {
      await mod.init();
      return mod;
    });
  }
  return ghosttyPromise;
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

    loadGhostty()
      .then(({ Terminal, FitAddon }) => {
        if (cancelled || !hostRef.current) return;
        hostRef.current.innerHTML = '';

        term = new Terminal({
          cols: 80,
          rows: 24,
          fontSize: 13,
          fontFamily:
            "ui-monospace, 'SFMono-Regular', 'SF Mono', Menlo, Monaco, Consolas, 'Courier New', monospace",
          cursorBlink: true,
          cursorStyle: 'block',
          scrollback: 2000,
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
        fit.fit();
        fit.observeResize();
        termRef.current = term;

        term.onData((data) => {
          onSendRef.current(data);
        });
        term.onResize(({ cols, rows }) => {
          onResizeRef.current(rows, cols);
        });
        onResizeRef.current(term.rows, term.cols);

        const t = term;
        unsub = subscribeRef.current({
          write: (chunk) => t.write(chunk),
          reset: () => t.reset(),
        });

        term.focus();
      })
      .catch((e) => {
        if (!cancelled) {
          setTermErr(String(e));
        }
      });

    return () => {
      cancelled = true;
      unsub?.();
      try {
        fit?.dispose();
      } catch {}
      try {
        term?.dispose();
      } catch {}
      termRef.current = null;
    };
  }, [active]);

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
            <div className="term-splash-dim">/dom mounted rw via virtiofs · ~8 mb on demand</div>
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
            <div
              ref={hostRef}
              className="ghostty-host"
              style={{ caretColor: 'transparent', outline: 'none' }}
            />
          )}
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

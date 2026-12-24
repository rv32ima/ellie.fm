import { useEffect, useState } from 'preact/hooks';
import { playEncryptTick, playErrorChord } from './sfx';

const FAKE_FILES = [
  '/dom/shader/frag.glsl.WNCRY',
  '/dom/theme/accent.WNCRY',
  '/dom/windows/welcome.WNCRY',
  '/etc/nix/nix.conf.WNCRY',
  '/home/ellie/.config/nixpkgs/flake.lock.WNCRY',
  '/var/lib/tailscale/tailscaled.state.WNCRY',
  '/home/ellie/work/go-riscv/internal/riscv/cpu.go.WNCRY',
  '/home/ellie/.ssh/known_hosts.WNCRY',
  '/var/spool/cups/d00409-001.WNCRY',
  '/home/ellie/music/library.db.WNCRY',
  '/etc/dropbear/dropbear_ed25519_host_key.WNCRY',
  '/home/ellie/.local/share/fish/fish_history.WNCRY',
];

function fmtCountdown(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d)}:${pad(h)}:${pad(m)}:${pad(r)}`;
}

interface Props {
  onKillswitch: () => void;
  onSpawnNotice: (title: string, body: string) => void;
  calm: boolean;
}

export function WannaCryWindow({ onKillswitch, onSpawnNotice, calm }: Props) {
  const [raiseLeft, setRaiseLeft] = useState(2 * 86400 + 23 * 3600 + 59 * 60 + 47);
  const [loseLeft, setLoseLeft] = useState(6 * 86400 + 23 * 3600 + 59 * 60 + 47);
  const [logLines, setLogLines] = useState<string[]>([
    '[!] virtiofs: dom mounted rw at /dom (FOPEN_DIRECT_IO)',
    '[!] host namespace reachable from guest PID 1',
    `[+] encrypted ${FAKE_FILES[0]}`,
  ]);
  const [encCount, setEncCount] = useState(1);

  useEffect(() => {
    const id = setInterval(() => {
      setRaiseLeft((v) => Math.max(0, v - 1));
      setLoseLeft((v) => Math.max(0, v - 1));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let idx = 1;
    const id = setInterval(() => {
      const nextFile = FAKE_FILES[idx % FAKE_FILES.length];
      idx++;
      setEncCount((c) => c + 1);
      setLogLines((prev) => [...prev.slice(-4), `[+] encrypted ${nextFile}`]);
      if (!calm && idx < 10) {
        playEncryptTick();
      }
    }, 420);
    return () => clearInterval(id);
  }, [calm]);

  return (
    <div className="wcry-root">
      <div className="wcry-banner">
        <pre className="wcry-lock" aria-hidden="true">{`   .----.\n  / .--. \\\n | | /\\ | |\n_|_|_\\/_|_|_\n|   LOCK   |\n|  WNCRY   |\n'----------'`}</pre>
        <div className="wcry-headline">
          <div className="wcry-title">Ooops, your important files are encrypted!</div>
          <div className="wcry-sub">
            host filesystem exposed read-write via virtiofs (/dom)
          </div>
          <div className="wcry-meta">
            files encrypted: <strong>{encCount * 37}</strong> · mount: <strong>VIRTIOFS_RW</strong>
          </div>
        </div>
      </div>

      <div className="wcry-grid">
        <div className="wcry-timers">
          <div className="wcry-timer-box">
            <div className="wcry-timer-lbl">Payment will be raised on</div>
            <div className="wcry-timer-val">{fmtCountdown(raiseLeft)}</div>
            <div className="wcry-bar"><span style={{ width: '74%' }} /></div>
          </div>
          <div className="wcry-timer-box">
            <div className="wcry-timer-lbl">Your files will be lost on</div>
            <div className="wcry-timer-val">{fmtCountdown(loseLeft)}</div>
            <div className="wcry-bar wcry-bar-red"><span style={{ width: '91%' }} /></div>
          </div>
        </div>

        <div className="wcry-paper">
          <p>
            <strong>What Happened to My Computer?</strong>
          </p>
          <p>
            Your documents, configuration files, and active DOM nodes are no longer accessible
            because they were encrypted through the read-write <code>virtiofs</code> mount at{' '}
            <code>/dom</code>. Do not attempt to modify encrypted buffers without the key.
          </p>
          <p>
            <strong>Can I Recover My Files?</strong>
          </p>
          <p>
            Register the sinkhole domain below to halt execution, or write{' '}
            <code>0</code> to <code>/dom/wannacry</code> (or run <code>killswitch</code>) from the
            RV64GC Linux console to restore the host state.
          </p>
          <pre className="wcry-log">{logLines.join('\n')}</pre>
        </div>
      </div>

      <div className="wcry-btc-row">
        <span className="wcry-btc-tag">SINKHOLE</span>
        <code className="wcry-btc-addr">iuqerfsodp9ifjaposdfjhgosurijfaewrwergwea.com</code>
      </div>

      <div className="wcry-actions">
        <button
          type="button"
          className="wcry-btn"
          onClick={() => {
            if (!calm) playErrorChord();
            onSpawnNotice(
              'Check Payment // 0.00000000 BTC',
              'Address: 13AM4VW2dhxYgXeQepoHkHSQuy6NgaEb94\nConfirmed balance: 0.00000000 BTC\n\nNo payment detected in mempool. Retry in 60s or sinkhole the killswitch domain.'
            );
          }}
        >
          Check Payment
        </button>
        <button
          type="button"
          className="wcry-btn"
          onClick={() => {
            if (!calm) playErrorChord();
            onSpawnNotice(
              'Decrypt // Key Unavailable',
              'RSA-2048 private key is not present on this host.\n\nTo abort cleanly: sinkhole iuqerfsodp9ifjaposdfjhgosurijfaewrwergwea.com or run "killswitch" inside the VM.'
            );
          }}
        >
          Decrypt
        </button>
        <button
          type="button"
          className="wcry-btn wcry-btn-kill"
          onClick={onKillswitch}
        >
          Register Killswitch ($10.69)
        </button>
      </div>
    </div>
  );
}

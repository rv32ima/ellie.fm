import { useEffect, useRef, useState } from 'preact/hooks';
import { playErrorChord, playKillswitchChime } from './sfx';

/* ==================== 1. Authentic KiwiIRC Recreation ==================== */
interface IrcLine {
  time: string;
  nick: string;
  color: string;
  text: string;
  system?: boolean;
}

function nowHHMM(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

const SCRIPTED_IRC: Omit<IrcLine, 'time'>[] = [
  { nick: '*', color: '#8be9fd', text: 'Now talking on #t4t-net (irc.t4t.net:6697 TLS)', system: true },
  { nick: 'ellie', color: '#f5a9b8', text: 'wait did the riscv guest just overwrite /dom/shader/frag.glsl' },
  { nick: 'luna', color: '#5bcefa', text: 'yeah /dom is mounted rw with FOPEN_DIRECT_IO' },
  { nick: '*', color: '#50fa7b', text: 'virtiofsd (~fuse@100.64.0.1) has joined #t4t-net', system: true },
  { nick: 'kittydigital', color: '#bd93f9', text: 'uh why is cupsd spooling jobs from uid 0 on the local network' },
  { nick: 'luna', color: '#5bcefa', text: 'checking DNS on the beacon domain... NXDOMAIN' },
  { nick: 'luna', color: '#5bcefa', text: 'type "killswitch" here or run it in the vm and i will sinkhole it' },
];

interface ChannelMeta {
  name: string;
  topic: string;
  isQuery?: boolean;
  users: { prefix: string; name: string; color: string }[];
}

const CHANNELS: ChannelMeta[] = [
  {
    name: '#t4t-net',
    topic: 't4t.net // AS215360 · please stop mounting host state rw into guest VMs',
    users: [
      { prefix: '@', name: 'ellie', color: '#f5a9b8' },
      { prefix: '+', name: 'luna', color: '#5bcefa' },
      { prefix: '+', name: 'kittydigital', color: '#bd93f9' },
      { prefix: '', name: 'virtiofsd', color: '#ff5555' },
      { prefix: '', name: 'psychoboost', color: '#50fa7b' },
    ],
  },
  {
    name: '#nix-crimes',
    topic: 'nix flakes, cross-compilation, and questionable overlays',
    users: [
      { prefix: '@', name: 'ellie', color: '#f5a9b8' },
      { prefix: '+', name: 'luna', color: '#5bcefa' },
      { prefix: '', name: 'psychoboost', color: '#50fa7b' },
      { prefix: '', name: 'nixbld', color: '#ffb86c' },
    ],
  },
  {
    name: '#shaders',
    topic: 'WebGL2 GLSL ES 3.00 · live reload via /dom/shader/frag.glsl',
    users: [
      { prefix: '@', name: 'ellie', color: '#f5a9b8' },
      { prefix: '+', name: 'luna', color: '#5bcefa' },
      { prefix: '', name: 'glslc', color: '#bd93f9' },
      { prefix: '', name: 'webgl2', color: '#50fa7b' },
    ],
  },
  {
    name: '#go-riscv',
    topic: 'RV64GC in Go -> WASM2WASM JIT · 246/246 riscv-tests · virtio-net',
    users: [
      { prefix: '@', name: 'ellie', color: '#f5a9b8' },
      { prefix: '+', name: 'luna', color: '#5bcefa' },
      { prefix: '', name: 'virtiofsd', color: '#ff5555' },
      { prefix: '', name: 'clint', color: '#8be9fd' },
    ],
  },
  {
    name: 'luna',
    topic: 'Query with luna (~luna@t4t.net)',
    isQuery: true,
    users: [
      { prefix: '@', name: 'ellie', color: '#f5a9b8' },
      { prefix: '+', name: 'luna', color: '#5bcefa' },
    ],
  },
];

function initialChannelLogs(): Record<string, IrcLine[]> {
  const t = nowHHMM();
  return {
    '#t4t-net': [
      { ...SCRIPTED_IRC[0], time: t },
      { ...SCRIPTED_IRC[1], time: t },
      { ...SCRIPTED_IRC[2], time: t },
    ],
    '#nix-crimes': [
      { time: t, nick: '*', color: '#8be9fd', text: 'Topic: nix flakes, cross-compilation, and questionable overlays', system: true },
      { time: t, nick: 'ellie', color: '#f5a9b8', text: 'cross-compiling dropbear for rv64gc took like 12s on psychoboost' },
      { time: t, nick: 'psychoboost', color: '#50fa7b', text: 'built go-riscv-linux-web-6.18.68 (1.6 MB Image.gz, NO_HZ_IDLE + virtio-net)' },
      { time: t, nick: 'luna', color: '#5bcefa', text: '3.2 MB initramfs w busybox + dropbear + live tabd is honestly pretty clean' },
    ],
    '#shaders': [
      { time: t, nick: '*', color: '#8be9fd', text: 'Topic: WebGL2 GLSL ES 3.00 · live reload via /dom/shader/frag.glsl', system: true },
      { time: t, nick: 'kittydigital', color: '#bd93f9', text: 'writing glsl straight into /dom/shader/frag.glsl from inside linux works w zero reload' },
      { time: t, nick: 'luna', color: '#5bcefa', text: 'FUSE_FLUSH pushes the buffer straight to gl.shaderSource and relinks' },
      { time: t, nick: 'glslc', color: '#50fa7b', text: 'program linked (0 errors) · 60.0 fps' },
    ],
    '#go-riscv': [
      { time: t, nick: '*', color: '#8be9fd', text: 'Topic: RV64GC -> WASM2WASM JIT · 246/246 riscv-tests · virtio-net', system: true },
      { time: t, nick: 'luna', color: '#5bcefa', text: '246/246 riscv-tests green under the wasm2wasm jit, 69.9 MIPS on linux 6.18 awk' },
      { time: t, nick: 'kittydigital', color: '#bd93f9', text: 'wait you bridged tailscale DERP websockets directly into virtio-net eth0?' },
      { time: t, nick: 'virtiofsd', color: '#ff5555', text: 'mounted dom -> /dom (VIRTIO_ID_FS 26, FOPEN_DIRECT_IO)' },
      { time: t, nick: 'clint', color: '#8be9fd', text: 'NO_HZ_IDLE active · sleeping until next timercmp (0.0% idle CPU)' },
    ],
    luna: [
      { time: t, nick: '*', color: '#8be9fd', text: 'Query opened with luna (~luna@t4t.net)', system: true },
      { time: t, nick: 'luna', color: '#5bcefa', text: 'hey, /dom/wannacry just got flipped to 1 from inside the guest vm' },
      { time: t, nick: 'luna', color: '#5bcefa', text: 'type "killswitch" here or run `echo 0 > /dom/wannacry` in the vm to clear it' },
    ],
  };
}

export function KiwiIRCWindow({ onKillswitch }: { onKillswitch: () => void }) {
  const [logs, setLogs] = useState<Record<string, IrcLine[]>>(initialChannelLogs);
  const [unread, setUnread] = useState<Record<string, number>>({
    '#t4t-net': 0,
    '#nix-crimes': 2,
    '#shaders': 1,
    '#go-riscv': 3,
    luna: 1,
  });
  const [draft, setDraft] = useState('');
  const [activeChan, setActiveChan] = useState('#t4t-net');
  const activeChanRef = useRef(activeChan);
  activeChanRef.current = activeChan;
  const onKillswitchRef = useRef(onKillswitch);
  onKillswitchRef.current = onKillswitch;

  const pushToChan = (chan: string, entry: IrcLine) => {
    setLogs((prev) => ({
      ...prev,
      [chan]: [...(prev[chan] || []).slice(-7), entry],
    }));
    if (activeChanRef.current !== chan) {
      setUnread((u) => ({ ...u, [chan]: (u[chan] || 0) + 1 }));
    }
  };

  useEffect(() => {
    let idx = 3;
    const id = setInterval(() => {
      if (idx >= SCRIPTED_IRC.length) {
        clearInterval(id);
        return;
      }
      const next = SCRIPTED_IRC[idx++];
      pushToChan('#t4t-net', { ...next, time: nowHHMM() });
    }, 1350);
    return () => clearInterval(id);
  }, []);

  const selectChan = (name: string) => {
    setActiveChan(name);
    setUnread((u) => ({ ...u, [name]: 0 }));
  };

  const sendMsg = (e: Event) => {
    e.preventDefault();
    const txt = draft.trim();
    if (!txt) return;
    const chan = activeChan;
    setDraft('');
    pushToChan(chan, { time: nowHHMM(), nick: 'ellie', color: '#f5a9b8', text: txt });

    const low = txt.toLowerCase();
    if (low.includes('killswitch') || low === '/killswitch' || low.includes('sinkhole')) {
      pushToChan(chan, {
        time: nowHHMM(),
        nick: 'luna',
        color: '#5bcefa',
        text: 'registering sinkhole domain and resetting /dom now.',
      });
      setTimeout(() => {
        onKillswitchRef.current();
      }, 150);
    } else if (chan === '#nix-crimes') {
      setTimeout(() => {
        pushToChan(chan, {
          time: nowHHMM(),
          nick: 'luna',
          color: '#5bcefa',
          text: 'pin it in flake.lock first, we are not debugging an unpinned fetch tonight',
        });
      }, 340);
    } else if (chan === '#shaders') {
      setTimeout(() => {
        pushToChan(chan, {
          time: nowHHMM(),
          nick: 'luna',
          color: '#5bcefa',
          text: 'you can restore the default shader w `echo kitty > /dom/shader/preset`',
        });
      }, 340);
    } else if (chan === '#go-riscv') {
      setTimeout(() => {
        pushToChan(chan, {
          time: nowHHMM(),
          nick: 'luna',
          color: '#5bcefa',
          text: 'guest is still responsive — `echo 0 > /dom/wannacry` works over ttyS0 or ssh',
        });
      }, 340);
    } else {
      setTimeout(() => {
        pushToChan(chan, {
          time: nowHHMM(),
          nick: 'luna',
          color: '#5bcefa',
          text: 'send "killswitch" when you want me to sinkhole the domain and restore /dom',
        });
      }, 360);
    }
  };

  const chanMeta = CHANNELS.find((c) => c.name === activeChan) ?? CHANNELS[0];
  const lines = logs[activeChan] ?? [];
  const roomChans = CHANNELS.filter((c) => !c.isQuery);
  const queryChans = CHANNELS.filter((c) => c.isQuery);

  return (
    <div className="kiwi-root">
      <div className="kiwi-sidebar">
        <div className="kiwi-net">irc.t4t.net</div>
        {roomChans.map((ch) => (
          <button
            key={ch.name}
            type="button"
            className={`kiwi-chan ${activeChan === ch.name ? 'kiwi-chan-active' : ''}`}
            onClick={() => selectChan(ch.name)}
          >
            <span>{ch.name}</span>
            {(unread[ch.name] || 0) > 0 && <span className="kiwi-unread">{unread[ch.name]}</span>}
          </button>
        ))}
        <div className="kiwi-sec">QUERIES</div>
        {queryChans.map((ch) => (
          <button
            key={ch.name}
            type="button"
            className={`kiwi-chan ${activeChan === ch.name ? 'kiwi-chan-active' : ''}`}
            onClick={() => selectChan(ch.name)}
          >
            <span>{ch.name}</span>
            {(unread[ch.name] || 0) > 0 && <span className="kiwi-unread">{unread[ch.name]}</span>}
          </button>
        ))}
      </div>

      <div className="kiwi-main">
        <div className="kiwi-header">
          <strong className="kiwi-ch-name">{chanMeta.name}</strong>
          <span className="kiwi-topic">{chanMeta.topic}</span>
        </div>

        <div className="kiwi-log">
          {lines.map((l, i) => (
            <div key={i} className={`kiwi-line ${l.system ? 'kiwi-sys' : ''}`}>
              <span className="kiwi-time">{l.time}</span>
              <span className="kiwi-nick" style={{ color: l.color }}>
                {l.system ? l.nick : `<${l.nick}>`}
              </span>
              <span className="kiwi-text">{l.text}</span>
            </div>
          ))}
        </div>

        <form className="kiwi-input-bar" onSubmit={sendMsg}>
          <span className="kiwi-me">ellie</span>
          <input
            type="text"
            className="kiwi-input"
            value={draft}
            placeholder={`Message ${chanMeta.name}...`}
            onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
          />
          <button type="submit" className="kiwi-send">send</button>
        </form>
      </div>

      <div className="kiwi-users">
        <div className="kiwi-users-head">Users ({chanMeta.users.length})</div>
        {chanMeta.users.map((u) => (
          <div key={u.name} className="kiwi-user">
            <span className="kiwi-dot" />
            <span style={{ color: u.color }}>
              {u.prefix}
              {u.name}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ==================== 2. Authentic CUPS Print Queue ==================== */
export function CupsPrintWindow() {
  const [page, setPage] = useState(17);
  const [paused, setPaused] = useState(false);
  const [statusNote, setStatusNote] = useState('Printing — Low on Cyan (2%)');

  useEffect(() => {
    if (paused) return;
    const id = setInterval(() => {
      setPage((p) => (p < 999 ? p + 1 : 999));
    }, 350);
    return () => clearInterval(id);
  }, [paused]);

  const pct = Math.min(100, Math.max(4, Math.round((page / 999) * 100)));

  return (
    <div className="cups-root">
      <div className="cups-head">
        <pre className="cups-icon" aria-hidden="true">{` .----.\n |CUPS|\n[======]\n| o  = |\n'------'`}</pre>
        <div className="cups-info">
          <div className="cups-printer">Brother HL-L2350DW (IPP/AirPrint)</div>
          <div className="cups-status">
            <span className={`cups-led ${paused ? 'cups-led-warn' : 'cups-led-busy'}`} />
            {statusNote}
          </div>
          <div className="cups-prog-wrap">
            <div className="cups-prog-bar" style={{ width: `${pct}%` }} />
          </div>
        </div>
      </div>

      <table className="cups-table">
        <thead>
          <tr>
            <th>Job</th>
            <th>Document</th>
            <th>User</th>
            <th>State</th>
          </tr>
        </thead>
        <tbody>
          <tr className="cups-row-active">
            <td>#409</td>
            <td>recovery_note.pdf</td>
            <td>root</td>
            <td>{paused ? `Paused (${page}/999)` : `Printing ${page}/999`}</td>
          </tr>
          <tr>
            <td>#410</td>
            <td>dom_snapshot.ps</td>
            <td>virtiofsd</td>
            <td>Pending (128p)</td>
          </tr>
          <tr>
            <td>#411</td>
            <td>dmesg_dump.txt</td>
            <td>root</td>
            <td>Held (64p)</td>
          </tr>
        </tbody>
      </table>

      <div className="cups-toner">
        <span>K 82%</span>
        <span className="cups-cyan-low">C 2% LOW</span>
        <span>M 64%</span>
        <span>Y 51%</span>
      </div>

      <div className="cups-actions">
        <button
          type="button"
          className="cups-btn"
          onClick={() => {
            setPaused((p) => {
              const next = !p;
              setStatusNote(next ? 'Paused by user' : 'Printing — Low on Cyan (2%)');
              return next;
            });
          }}
        >
          {paused ? 'Resume' : 'Pause'}
        </button>
        <button
          type="button"
          className="cups-btn cups-btn-danger"
          onClick={() => {
            playErrorChord();
            setStatusNote('cupsd: EACCES — job #409 owned by uid 0');
          }}
        >
          Cancel All Jobs
        </button>
      </div>
    </div>
  );
}

/* ==================== 3. Authentic Sublime Text (UNREGISTERED) ==================== */
export function SublimeLicenseWindow({ onClose }: { onClose: () => void }) {
  const [licensed, setLicensed] = useState(false);

  return (
    <div className="subl-root">
      <div className="subl-body">
        <div className="subl-logo" aria-hidden="true">S</div>
        <div className="subl-copy">
          {licensed ? (
            <>
              <div className="subl-title">License Check</div>
              <p>
                Unable to reach <code>license.sublimehq.com</code> while the host network is
                isolated. Continuing in unregistered evaluation mode.
              </p>
            </>
          ) : (
            <>
              <div className="subl-title">Sublime Text (UNREGISTERED)</div>
              <p>
                Hello! Thanks for trying out Sublime Text. This is an unregistered evaluation
                version, and although the trial is untimed, a license must be purchased for
                continued use. Would you like to purchase a license now?
              </p>
            </>
          )}
        </div>
      </div>

      <div className="subl-actions">
        <button type="button" className="subl-btn" onClick={onClose}>
          {licensed ? 'Close' : 'Cancel'}
        </button>
        {!licensed && (
          <button
            type="button"
            className="subl-btn subl-btn-primary"
            onClick={() => {
              playKillswitchChime();
              setLicensed(true);
            }}
          >
            Purchase
          </button>
        )}
      </div>
    </div>
  );
}

/* ==================== 4. Authentic go-riscv virtiofsd Diagnostic ==================== */
const FUSE_OPS = [
  'FUSE_WRITE  ino=27 (/dom/shader/frag.glsl) 1468B -> 0 OK',
  'FUSE_FLUSH  ino=27 -> WebGL2 program relinked (0 errors)',
  'FUSE_WRITE  ino=11 (/dom/theme/accent) "#ff2a55" -> 0 OK',
  'FUSE_WRITE  ino=4  (/dom/wannacry) "1\\n" -> 0 OK',
  'FUSE_WRITE  ino=31 (/dom/shimeji/count) "14\\n" -> 0 OK',
  'FUSE_LOOKUP parent=40 name="welcome" -> ino=100',
  'FUSE_GETATTR ino=27 -> mode=0100644 FOPEN_DIRECT_IO',
];

export function VirtioFSAlertWindow({ onKillswitch }: { onKillswitch: () => void }) {
  const [trace, setTrace] = useState<string[]>(FUSE_OPS.slice(0, 4));

  useEffect(() => {
    let i = 4;
    const id = setInterval(() => {
      setTrace((prev) => [...prev.slice(-4), FUSE_OPS[i % FUSE_OPS.length]]);
      i++;
    }, 650);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="vfs-root">
      <div className="vfs-top">
        <span className="vfs-badge">VIRTIO_ID_FS (26)</span>
        <span className="vfs-state">LIVE · FOPEN_DIRECT_IO</span>
      </div>

      <div className="vfs-kv">
        <div><span>Mount</span><code>dom -&gt; /dom (rw)</code></div>
        <div><span>Queues</span><code>q0:hiprio · q1:req</code></div>
        <div><span>Guest</span><code>RV64GC Linux 6.18.68</code></div>
        <div><span>Engine</span><code>WASM2WASM JIT</code></div>
      </div>

      <pre className="vfs-trace">{trace.join('\n')}</pre>

      <div className="vfs-actions">
        <button type="button" className="chip-btn chip-primary" onClick={onKillswitch}>
          [ umount /dom &amp;&amp; killswitch ]
        </button>
      </div>
    </div>
  );
}

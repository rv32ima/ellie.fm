import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { AnimatedBadge, Badge, BigAnimatedBadge, BigBadge } from './badge';
import { AsciiCat } from './AsciiCat';
import { PayTransparency } from './PayTransparency';
import { ShaderCanvas, SHADER_PRESETS, WANNACRY_FRAG, type ShaderParams } from './ShaderCanvas';
import { WinampWindow } from './WinampWindow';
import { ShaderEditor } from './ShaderEditor';
import { ShimejiLayer, type BuddyCommand } from './Shimeji';
import {
  TailscaleWindow,
  type TSConnectConfig,
  type TSNetMap,
  type TSState,
} from './TailscaleWindow';
import {
  TerminalWindow,
  type SerialSubscriber,
  type VMState,
  type VMStats,
} from './TerminalWindow';
import {
  CupsPrintWindow,
  KiwiIRCWindow,
  SublimeLicenseWindow,
  VirtioFSAlertWindow,
} from './ChaosWindows';
import { WannaCryWindow } from './WannaCryWindow';
import { VirtioDOMRenderer, type VDOMEventPayload, type VDOMSurface } from './VirtioDOM';
import { Window, type WindowVariant } from './Window';
import {
  playErrorChord,
  playGlitchDrop,
  playKillswitchChime,
  playSoftClick,
  playSynthNote,
} from './sfx';

type LinkProps = {
  children: ComponentChildren;
  href?: string;
};

const Link = ({ children, href }: LinkProps) => {
  return (
    <a
      onClick={() => {
        playSoftClick();
      }}
      href={href}
    >
      {children}
    </a>
  );
};

interface WinState {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  z: number;
  open: boolean;
  minimized: boolean;
  variant?: WindowVariant;
  wcryTag?: boolean;
  dynamicBody?: string;
  vdomSurfaceId?: string;
}

const TS_STORAGE_PREFIX = 'catmod_ts_state:';

function readTSStorage(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(TS_STORAGE_PREFIX)) {
        const v = localStorage.getItem(k);
        if (v !== null) out[k.slice(TS_STORAGE_PREFIX.length)] = v;
      }
    }
  } catch {
    // ignore storage restrictions
  }
  return out;
}

function writeTSStorageKey(key: string, value: string) {
  try {
    localStorage.setItem(TS_STORAGE_PREFIX + key, value);
  } catch {
    // ignore quota/privacy mode
  }
}

function clearTSStorage() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(TS_STORAGE_PREFIX)) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch {
    // ignore
  }
}

function b64ToUtf8(b64: string): string {
  try {
    const bin = atob(b64);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return b64;
  }
}

export function App() {
  const workerRef = useRef<Worker | null>(null);
  const tsWorkerRef = useRef<Worker | null>(null);
  const lastConfiguredTSIPRef = useRef('');
  const nextZRef = useRef(20);
  const nextBuddyCmdRef = useRef(1);
  const nextDynWinRef = useRef(1);
  const wcryTimersRef = useRef<number[]>([]);

  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const [siteTitle, setSiteTitle] = useState('catmod.ing');
  const [accent, setAccent] = useState('#F5A9B8');
  const [bgColor, setBgColor] = useState('#0d0d0f');
  const [clock, setClock] = useState('');

  const [shader, setShader] = useState<ShaderParams>({
    preset: 'kitty',
    glitch: 0.14,
    warp: 0.35,
    scanlines: 0.45,
    speed: 0.35,
    hue: 0,
    wannacry: false,
    calm: prefersReduced,
    customFrag: null,
  });
  const [shaderErr, setShaderErr] = useState<string | null>(null);

  const [windows, setWindows] = useState<WinState[]>(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const h = typeof window !== 'undefined' ? window.innerHeight : 900;
    const pad = Math.max(20, Math.min(44, Math.floor((w - 1100) * 0.12)));

    const welcomeW = 430;
    const linksW = 488;
    const winampW = 332;
    const termW = Math.min(680, Math.max(480, w - winampW - pad * 2 - 24));

    const rightLinksX = Math.max(welcomeW + pad + 24, w - linksW - pad);
    const rightWinampX = Math.max(termW + pad + 24, w - winampW - pad);
    const termY = Math.max(276, Math.min(h - 468, 332));
    const winampY = Math.max(468, h - 280);

    return [
      {
        id: 'welcome',
        title: '~',
        x: pad,
        y: 22,
        width: welcomeW,
        z: 10,
        open: true,
        minimized: false,
      },
      {
        id: 'links',
        title: 'links',
        x: rightLinksX,
        y: 22,
        width: linksW,
        z: 9,
        open: true,
        minimized: false,
      },
      {
        id: 'winamp',
        title: 'WINAMP',
        x: rightWinampX,
        y: winampY,
        width: winampW,
        z: 10,
        open: true,
        minimized: false,
        variant: 'winamp',
      },
      {
        id: 'terminal',
        title: 'ttyS0',
        x: pad,
        y: termY,
        width: termW,
        z: 11,
        open: true,
        minimized: false,
      },
      {
        id: 'shader',
        title: 'shader.glsl',
        x: Math.max(24, Math.floor((w - 420) / 2)),
        y: Math.max(28, Math.floor((h - 460) / 2)),
        width: 420,
        z: 8,
        open: false,
        minimized: false,
      },
      {
        id: 'tailscale',
        title: 'tailscale',
        x: Math.max(24, Math.floor((w - 460) / 2)),
        y: Math.max(28, Math.floor((h - 420) / 2)),
        width: 460,
        z: 12,
        open: false,
        minimized: false,
      },
      {
        id: 'pay',
        title: 'pay_transparency.html',
        x: Math.max(24, Math.floor((w - Math.min(820, w - 32)) / 2)),
        y: 44,
        width: Math.min(820, w - 32),
        z: 13,
        open: false,
        minimized: false,
      },
    ];
  });

  const [activeWinId, setActiveWinId] = useState('terminal');

  const [buddyCount, setBuddyCount] = useState(2);
  const [buddyCmd, setBuddyCmd] = useState<BuddyCommand | null>(null);

  // RV64GC WASM VM state
  const [vmState, setVMState] = useState<VMState>('off');
  const [vmProgress, setVMProgress] = useState('');
  const [vmStats, setVMStats] = useState<VMStats | null>(null);
  const [vmShellReady, setVMShellReady] = useState(false);
  const [vmBootSeq, setVMBootSeq] = useState(0);
  const [vdomSurfaces, setVDOMSurfaces] = useState<Record<string, VDOMSurface>>({});
  const vdomSurfacesRef = useRef<Record<string, VDOMSurface>>({});
  vdomSurfacesRef.current = vdomSurfaces;
  const vdomTxBufRef = useRef<Record<number, string>>({});
  const windowsRef = useRef<WinState[]>(windows);
  windowsRef.current = windows;
  const serialBufRef = useRef('');
  const serialSubRef = useRef<SerialSubscriber | null>(null);
  const termSizeRef = useRef({ rows: 24, cols: 80 });

  // Opt-in in-browser Tailscale WASM worker state (bridged to Linux eth0 via MessageChannel)
  const [tsState, setTSState] = useState<TSState>('Off');
  const [tsProgress, setTSProgress] = useState('');
  const [tsAuthURL, setTSAuthURL] = useState('');
  const [tsNetMap, setTSNetMap] = useState<TSNetMap | null>(null);
  const [tsError, setTSError] = useState('');
  const [tsStats, setTSStats] = useState({ tx: 0, rx: 0 });
  const [tsLogs, setTSLogs] = useState<string[]>([]);
  const [tsHasSavedSession, setTSHasSavedSession] = useState<boolean>(
    () => Object.keys(readTSStorage()).length > 0
  );

  // Apply dynamic theme CSS variables + document.title
  useEffect(() => {
    document.documentElement.style.setProperty('--accent', accent);
    document.documentElement.style.setProperty('--bg', bgColor);
    document.title = siteTitle;
  }, [accent, bgColor, siteTitle]);

  // Taskbar clock
  useEffect(() => {
    const fmt = () => {
      const d = new Date();
      setClock(
        d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    };
    fmt();
    const id = setInterval(fmt, 1000);
    return () => clearInterval(id);
  }, []);

  // Auto-pause WASM VM when tab is hidden so we never burn background battery
  useEffect(() => {
    const onVis = () => {
      if (!workerRef.current) return;
      if (document.visibilityState === 'hidden') {
        workerRef.current.postMessage({ type: 'pause', paused: true });
      } else if (vmState === 'paused') {
        workerRef.current.postMessage({ type: 'pause', paused: false });
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [vmState]);

  const playClick = () => {
    playSoftClick();
  };

  const focusWin = useCallback((id: string) => {
    setActiveWinId(id);
    setWindows((prev) => {
      const target = prev.find((w) => w.id === id);
      if (!target) return prev;
      if (target.open && !target.minimized && target.z === nextZRef.current) {
        return prev;
      }
      const z = ++nextZRef.current;
      return prev.map((w) => (w.id === id ? { ...w, z, open: true, minimized: false } : w));
    });
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      requestAnimationFrame(() => {
        document.getElementById(`win-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
  }, []);

  const moveWin = useCallback((id: string, x: number, y: number) => {
    setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, x, y } : w)));
  }, []);

  const sendVDOMEvent = useCallback((clientID: number, payload: VDOMEventPayload | Record<string, unknown>) => {
    if (!workerRef.current) return;
    workerRef.current.postMessage({
      type: 'vdom_event',
      clientID,
      text: `${JSON.stringify(payload)}\n`,
    });
  }, []);

  const closeWin = useCallback((id: string) => {
    const win = windowsRef.current.find((w) => w.id === id);
    if (win?.vdomSurfaceId) {
      const surf = vdomSurfacesRef.current[win.vdomSurfaceId];
      if (surf) {
        sendVDOMEvent(surf.clientId, {
          event: 'close',
          id: surf.id,
          surfaceId: surf.id,
        });
      }
      setVDOMSurfaces((prev) => {
        if (!(win.vdomSurfaceId! in prev)) return prev;
        const next = { ...prev };
        delete next[win.vdomSurfaceId!];
        return next;
      });
    }
    setWindows((prev) =>
      prev
        .filter((w) => !(w.id === id && (w.dynamicBody !== undefined || w.vdomSurfaceId !== undefined)))
        .map((w) => (w.id === id ? { ...w, open: false } : w))
    );
  }, [sendVDOMEvent]);

  const minimizeWin = useCallback((id: string) => {
    setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, minimized: true } : w)));
  }, []);

  const sendBuddyCmd = useCallback((action: BuddyCommand['action'], count = 0) => {
    setBuddyCmd({ seq: nextBuddyCmdRef.current++, action, count });
  }, []);

  const spawnBuddies = useCallback((count: number) => {
    sendBuddyCmd('add', count);
  }, [sendBuddyCmd]);

  const spawnDynamicWindow = useCallback(
    (
      title: string,
      body: string,
      variant: WindowVariant = 'default',
      opts?: { x?: number; y?: number; width?: number; wcryTag?: boolean }
    ) => {
      const id = `dyn-${nextDynWinRef.current++}`;
      const z = ++nextZRef.current;
      const offset = (nextDynWinRef.current % 7) * 28;
      const wWidth = opts?.width ?? (variant === 'ransom' ? 560 : 380);
      const maxX = Math.max(24, window.innerWidth - wWidth - 20);
      const maxY = Math.max(24, window.innerHeight - 280);
      const x = Math.max(12, Math.min(maxX, opts?.x ?? 110 + offset));
      const y = Math.max(12, Math.min(maxY, opts?.y ?? 70 + offset));
      setActiveWinId(id);
      setWindows((prev) => [
        ...prev,
        {
          id,
          title,
          x,
          y,
          width: wWidth,
          z,
          open: true,
          minimized: false,
          variant,
          wcryTag: opts?.wcryTag,
          dynamicBody: body,
        },
      ]);
    },
    []
  );

  const clearWcryTimers = useCallback(() => {
    for (const tid of wcryTimersRef.current) {
      window.clearTimeout(tid);
    }
    wcryTimersRef.current = [];
  }, []);

  const triggerWannaCry = useCallback(
    (active: boolean) => {
      clearWcryTimers();
      if (active) {
        playGlitchDrop();
        setAccent('#ff2a55');
        setBgColor('#150308');
        setSiteTitle('WANA DECRYPT0R 2.0 // catmod.ing');
        setShader((s) => ({
          ...s,
          wannacry: true,
          glitch: 0.95,
          calm: false,
          customFrag: s.customFrag ?? WANNACRY_FRAG,
        }));
        spawnBuddies(10);

        // Center-stage iconic Wana Decrypt0r 2.0 window!
        const cx = Math.max(24, Math.floor((window.innerWidth - 560) / 2));
        const cy = Math.max(24, Math.floor((window.innerHeight - 460) / 2));
        spawnDynamicWindow('Wana Decrypt0r 2.0 // catmod.ing', '', 'ransom', {
          x: cx,
          y: cy,
          width: 560,
          wcryTag: true,
        });

        // Staggered authentic retro app cascade (KiwiIRC, CUPS, Sublime Text, virtiofsd!)
        const cascade: {
          delay: number;
          title: string;
          variant: WindowVariant;
          width: number;
          dx: number;
          dy: number;
        }[] = [
          {
            delay: 320,
            title: 'KiwiIRC // irc.t4t.net — #t4t-net',
            variant: 'kiwiirc',
            width: 620,
            dx: -260,
            dy: -115,
          },
          {
            delay: 760,
            title: 'CUPS 2.4.11 // Brother HL-L2350DW',
            variant: 'cups',
            width: 390,
            dx: 270,
            dy: -90,
          },
          {
            delay: 1200,
            title: 'Sublime Text (UNREGISTERED)',
            variant: 'sublime',
            width: 410,
            dx: -180,
            dy: 175,
          },
          {
            delay: 1640,
            title: 'go-riscv // virtiofsd monitor',
            variant: 'virtiofs',
            width: 420,
            dx: 230,
            dy: 165,
          },
        ];

        for (const item of cascade) {
          const tid = window.setTimeout(() => {
            playErrorChord();
            spawnDynamicWindow(item.title, '', item.variant, {
              x: cx + item.dx,
              y: cy + item.dy,
              width: item.width,
              wcryTag: true,
            });
          }, item.delay);
          wcryTimersRef.current.push(tid);
        }
      } else {
        playKillswitchChime();
        setAccent('#F5A9B8');
        setBgColor('#0d0d0f');
        setSiteTitle('catmod.ing');
        setShader((s) => ({
          ...s,
          wannacry: false,
          preset: 'kitty',
          customFrag: null,
          glitch: 0.14,
        }));
        sendBuddyCmd('set', 2);
        setWindows((prev) => prev.filter((w) => w.variant !== 'ransom' && !w.wcryTag));
        spawnDynamicWindow(
          'dig iuqerfsodp9ifjaposdfjhgosurijfaewrwergwea.com',
          ';; ->>HEADER<<- opcode: QUERY, status: NOERROR\n;; ANSWER SECTION:\niuqerfsodp9ifjaposdfjhgosurijfaewrwergwea.com. 300 IN A 100.64.0.1\n\nsinkhole active — /dom/wannacry cleared and host state restored.',
          'alert'
        );
      }
    },
    [clearWcryTimers, sendBuddyCmd, spawnBuddies, spawnDynamicWindow]
  );

  // Handle JSON commands emitted by real RV64GC Linux over /dev/ttyS1!
  const handleDOMBridgeLine = useCallback(
    (rawLine: string) => {
      try {
        const msg = JSON.parse(rawLine);
        switch (msg.op) {
          case 'theme':
            if (typeof msg.accent === 'string') setAccent(msg.accent);
            if (typeof msg.bg === 'string') setBgColor(msg.bg);
            break;
          case 'shader':
            if (typeof msg.key === 'string' && typeof msg.val === 'number') {
              setShader((s) => ({ ...s, calm: false, [msg.key]: msg.val }));
            }
            break;
          case 'shader_preset':
            if (['kitty', 'acid', 'crt', 'calm'].includes(msg.preset)) {
              setShader((s) => ({
                ...s,
                preset: msg.preset,
                customFrag: null,
                calm: msg.preset === 'calm',
              }));
            }
            break;
          case 'shader_frag':
            if (typeof msg.b64 === 'string') {
              const frag = b64ToUtf8(msg.b64);
              setShader((s) => ({ ...s, customFrag: frag, calm: false }));
            }
            break;
          case 'shimeji':
            if (msg.action === 'clear') {
              sendBuddyCmd('clear', 0);
            } else if (msg.action === 'set') {
              sendBuddyCmd('set', Number(msg.count) || 0);
            } else if (msg.action === 'multiply') {
              sendBuddyCmd('multiply', 0);
            } else {
              sendBuddyCmd('add', Number(msg.count) || 3);
            }
            break;
          case 'window':
            spawnDynamicWindow(
              String(msg.title || 'linux.txt'),
              b64ToUtf8(String(msg.b64 || '')),
              'default'
            );
            break;
          case 'window_upsert': {
            const winId = String(msg.id || `vfs-${msg.name || 'file'}`);
            const title = String(msg.title || msg.name || 'dom.txt');
            const body = b64ToUtf8(String(msg.b64 || ''));
            const z = ++nextZRef.current;
            setActiveWinId(winId);
            setWindows((prev) => {
              const exists = prev.some((w) => w.id === winId);
              if (exists) {
                return prev.map((w) =>
                  w.id === winId
                    ? { ...w, title, dynamicBody: body, open: true, minimized: false, z }
                    : w
                );
              }
              const offset = (nextDynWinRef.current++ % 7) * 28;
              const maxX = Math.max(60, window.innerWidth - 420);
              const maxY = Math.max(60, window.innerHeight - 280);
              return [
                ...prev,
                {
                  id: winId,
                  title,
                  x: Math.min(maxX, 130 + offset),
                  y: Math.min(maxY, 80 + offset),
                  width: 390,
                  z,
                  open: true,
                  minimized: false,
                  variant: 'default',
                  dynamicBody: body,
                },
              ];
            });
            break;
          }
          case 'window_close': {
            const targetId = String(msg.id || '');
            const targetName = String(msg.name || '');
            setWindows((prev) =>
              prev
                .filter((w) => !(w.dynamicBody !== undefined && (w.id === targetId || w.id === `vfs-${targetName}` || w.title === targetName)))
                .map((w) =>
                  w.id === targetId || w.id === targetName ? { ...w, open: false } : w
                )
            );
            break;
          }
          case 'alert':
            spawnDynamicWindow(
              String(msg.title || 'Alert'),
              b64ToUtf8(String(msg.b64 || '')),
              'alert'
            );
            break;
          case 'title':
            if (typeof msg.title === 'string') setSiteTitle(msg.title);
            break;
          case 'wannacry':
            triggerWannaCry(!!msg.active);
            break;
          case 'calm':
            setAccent('#F5A9B8');
            setBgColor('#0d0d0f');
            setShader((s) => ({
              ...s,
              preset: 'kitty',
              customFrag: null,
              glitch: 0.08,
              wannacry: false,
              calm: true,
            }));
            setWindows((prev) => prev.filter((w) => w.variant !== 'ransom'));
            break;
          case 'complete':
            break;
        }
      } catch {
        // ignore non-JSON noise on ttyS1
      }
    },
    [sendBuddyCmd, spawnDynamicWindow, triggerWannaCry]
  );

  const pairNetChannel = useCallback((vmW: Worker | null, tsW: Worker | null) => {
    if (!vmW || !tsW) return;
    const ch = new MessageChannel();
    vmW.postMessage({ type: 'net_port', port: ch.port1 }, [ch.port1]);
    tsW.postMessage({ type: 'net_port', port: ch.port2 }, [ch.port2]);
  }, []);

  const appendSerial = useCallback((chunk: string) => {
    serialBufRef.current += chunk;
    if (serialBufRef.current.length > 32768) {
      serialBufRef.current = serialBufRef.current.slice(-32768);
    }
    serialSubRef.current?.write(chunk);
    if (serialBufRef.current.includes('root@catmod.ing:')) {
      setVMShellReady(true);
    }
  }, []);

  const subscribeSerial = useCallback((sub: SerialSubscriber) => {
    serialSubRef.current = sub;
    if (serialBufRef.current) {
      sub.write(serialBufRef.current);
    }
    return () => {
      if (serialSubRef.current === sub) {
        serialSubRef.current = null;
      }
    };
  }, []);

  const handleVDOMMessage = useCallback(
    (clientID: number, msgType: number, text: string) => {
      const dispatchLine = (chunk: string) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(chunk);
        } catch {
          return;
        }
        if (!msg || typeof msg !== 'object') return;
        const op = String(msg.op || '');

        if (op === 'mount' || op === 'render') {
          const surfId = String(msg.id || `vdom-${clientID}`);
          const target = String(msg.target || 'window');
          const title = String(msg.title || surfId);
          const width = typeof msg.width === 'number' ? Math.max(180, Math.min(920, msg.width)) : undefined;
          const x = typeof msg.x === 'number' ? msg.x : undefined;
          const y = typeof msg.y === 'number' ? msg.y : undefined;
          const variant = (typeof msg.variant === 'string' ? msg.variant : 'default') as WindowVariant;
          const persist = Boolean(msg.persist);
          const css = typeof msg.css === 'string' ? msg.css : undefined;
          const tree = (msg.tree ?? msg.node ?? null) as VDOMSurface['tree'];

          const nextSurf: VDOMSurface = {
            id: surfId,
            clientId: clientID,
            target,
            title,
            x,
            y,
            width,
            variant,
            persist,
            css,
            tree,
          };

          setVDOMSurfaces((prev) => ({ ...prev, [surfId]: nextSurf }));

          if (target === 'window') {
            const winId = `vdom-${surfId}`;
            setWindows((prev) => {
              const existing = prev.find((w) => w.id === winId);
              if (existing) {
                return prev.map((w) =>
                  w.id === winId
                    ? {
                        ...w,
                        title,
                        width: width ?? w.width,
                        x: x ?? w.x,
                        y: y ?? w.y,
                        variant,
                        open: true,
                        minimized: false,
                      }
                    : w
                );
              }
              const z = ++nextZRef.current;
              setActiveWinId(winId);
              const wWidth = width ?? 380;
              const offset = (nextDynWinRef.current++ % 7) * 26;
              const maxX = Math.max(24, window.innerWidth - wWidth - 20);
              const maxY = Math.max(24, window.innerHeight - 280);
              return [
                ...prev,
                {
                  id: winId,
                  title,
                  x: Math.max(12, Math.min(maxX, x ?? Math.floor((window.innerWidth - wWidth) / 2) + offset - 60)),
                  y: Math.max(12, Math.min(maxY, y ?? 90 + offset)),
                  width: wWidth,
                  z,
                  open: true,
                  minimized: false,
                  variant,
                  vdomSurfaceId: surfId,
                },
              ];
            });
          }
          return;
        }

        if (op === 'unmount') {
          const targetId = typeof msg.id === 'string' && msg.id ? msg.id : null;
          const removeIds = targetId
            ? [targetId]
            : Object.values(vdomSurfacesRef.current)
                .filter((s) => s.clientId === clientID)
                .map((s) => s.id);
          if (removeIds.length > 0) {
            const removeSet = new Set(removeIds);
            setVDOMSurfaces((prev) => {
              const next = { ...prev };
              for (const id of removeIds) delete next[id];
              return next;
            });
            setWindows((prev) =>
              prev.filter((w) => !(w.vdomSurfaceId && removeSet.has(w.vdomSurfaceId)))
            );
          }
          return;
        }

        if (op === 'audio') {
          playSynthNote(
            Number(msg.freq) || 440,
            Number(msg.duration) || 0.14,
            (typeof msg.wave === 'string' ? msg.wave : 'sawtooth') as OscillatorType,
            typeof msg.gain === 'number' ? msg.gain : 0.065
          );
          return;
        }

        if (op === 'query') {
          const reqId = String(msg.reqId || '');
          sendVDOMEvent(clientID, {
            event: 'query',
            reqId,
            viewport: { w: window.innerWidth, h: window.innerHeight },
            windows: windowsRef.current.map((w) => ({
              id: w.id,
              title: w.title,
              x: w.x,
              y: w.y,
              width: w.width,
              open: w.open,
              minimized: w.minimized,
            })),
            surfaces: Object.values(vdomSurfacesRef.current).map((s) => ({
              id: s.id,
              target: s.target,
              title: s.title,
              persist: s.persist,
            })),
          });
          return;
        }

        if (op === 'desktop') {
          const action = String(msg.action || '');
          const winId = String(msg.window || msg.id || '');
          if (action === 'focus' && winId) focusWin(winId);
          else if (action === 'close' && winId) closeWin(winId);
          else if (action === 'minimize' && winId) minimizeWin(winId);
          else if (action === 'open' && winId) focusWin(winId);
          else if (action === 'move' && winId && typeof msg.x === 'number' && typeof msg.y === 'number') {
            moveWin(winId, msg.x, msg.y);
          } else if (action === 'theme') {
            if (typeof msg.accent === 'string') setAccent(msg.accent);
            if (typeof msg.bg === 'string') setBgColor(msg.bg);
          } else if (action === 'title' && typeof msg.title === 'string') {
            setSiteTitle(msg.title);
          } else if (action === 'shader') {
            if (typeof msg.preset === 'string' && ['kitty', 'acid', 'crt', 'calm'].includes(msg.preset)) {
              setShader((s) => ({
                ...s,
                preset: msg.preset as ShaderParams['preset'],
                customFrag: null,
                calm: msg.preset === 'calm',
              }));
            }
            if (typeof msg.key === 'string' && typeof msg.val === 'number') {
              setShader((s) => ({ ...s, calm: false, [msg.key as string]: msg.val as number }));
            }
          } else if (action === 'shimeji') {
            sendBuddyCmd(
              (typeof msg.cmd === 'string' ? msg.cmd : 'add') as BuddyCommand['action'],
              Number(msg.count) || 1
            );
          }
        }
      };

      // msgType === 1 => CLOSE: flush any non-newline-terminated write, then unmount ephemeral surfaces
      if (msgType === 1) {
        const leftover = (vdomTxBufRef.current[clientID] || '').trim();
        delete vdomTxBufRef.current[clientID];
        if (leftover) dispatchLine(leftover);

        const toRemove: string[] = [];
        for (const s of Object.values(vdomSurfacesRef.current)) {
          if (s.clientId === clientID && !s.persist) {
            toRemove.push(s.id);
          }
        }
        if (toRemove.length === 0) return;
        const removeSet = new Set(toRemove);
        setVDOMSurfaces((prev) => {
          const next = { ...prev };
          for (const id of toRemove) delete next[id];
          return next;
        });
        setWindows((prev) =>
          prev.filter((w) => !(w.vdomSurfaceId && removeSet.has(w.vdomSurfaceId)))
        );
        return;
      }

      // Reassemble multi-write (>4096 byte stdio BUFSIZ) JSON lines cleanly per client_id!
      const combined = (vdomTxBufRef.current[clientID] || '') + text;
      const parts = combined.split('\n');
      const tail = parts.pop() || '';
      if (tail.length > 0 && tail.length < 262144) {
        // Also support single complete JSON packet without trailing newline
        try {
          JSON.parse(tail);
          delete vdomTxBufRef.current[clientID];
          parts.push(tail);
        } catch {
          vdomTxBufRef.current[clientID] = tail;
        }
      } else {
        delete vdomTxBufRef.current[clientID];
      }

      for (const line of parts) {
        const trimmed = line.trim();
        if (trimmed) dispatchLine(trimmed);
      }
    },
    [closeWin, focusWin, minimizeWin, moveWin, sendBuddyCmd, sendVDOMEvent]
  );

  const bootVM = useCallback(() => {
    if (workerRef.current) {
      workerRef.current.terminate();
    }
    lastConfiguredTSIPRef.current = '';
    serialBufRef.current = '';
    serialSubRef.current?.reset();
    vdomTxBufRef.current = {};
    setVDOMSurfaces({});
    setWindows((prev) => prev.filter((w) => w.vdomSurfaceId === undefined));
    setVMShellReady(false);
    setVMBootSeq((n) => n + 1);
    setVMProgress('initializing wasm worker...');
    setVMState('loading');

    const w = new Worker('/vm/worker.js');
    workerRef.current = w;
    if (tsWorkerRef.current) {
      pairNetChannel(w, tsWorkerRef.current);
    }
    w.onerror = (ev) => {
      setVMState('error');
      appendSerial(`\r\n[worker error] ${ev.message || 'unknown error'}\r\n`);
    };
    w.onmessage = (ev) => {
      const msg = ev.data;
      switch (msg.type) {
        case 'status':
          setVMState(msg.state);
          break;
        case 'progress': {
          const mb = (msg.loaded / (1024 * 1024)).toFixed(1);
          const tot = msg.total ? ` / ${(msg.total / (1024 * 1024)).toFixed(1)} MB` : '';
          setVMProgress(`loading ${msg.label}: ${mb}${tot}`);
          break;
        }
        case 'serial':
          appendSerial(msg.text);
          break;
        case 'dom':
          handleDOMBridgeLine(msg.line);
          break;
        case 'vdom_tx':
          handleVDOMMessage(msg.clientID, msg.msgType, msg.text);
          break;
        case 'stats':
          setVMStats({
            compiledBlocks: msg.compiledBlocks,
            jitPct: msg.jitPct,
            mips: msg.mips,
            jitEnabled: msg.jitEnabled,
          });
          break;
        case 'error':
          setVMState('error');
          appendSerial(`\r\n[vm error] ${msg.message}\r\n`);
          break;
      }
    };
    w.postMessage({ type: 'boot' });
  }, [appendSerial, handleDOMBridgeLine, handleVDOMMessage, pairNetChannel]);

  const disconnectTailscale = useCallback(() => {
    lastConfiguredTSIPRef.current = '';
    const tsw = tsWorkerRef.current;
    if (tsw) {
      try { tsw.terminate(); } catch {}
      tsWorkerRef.current = null;
    }
    workerRef.current?.postMessage({ type: 'net_port', port: null });
    setTSState('Off');
    setTSAuthURL('');
    setTSNetMap(null);
    setTSError('');
    setTSProgress('');
    setTSStats({ tx: 0, rx: 0 });
  }, []);

  const logoutTailscale = useCallback(() => {
    lastConfiguredTSIPRef.current = '';
    const tsw = tsWorkerRef.current;
    if (tsw) {
      try {
        tsw.postMessage({ type: 'logout' });
      } catch {}
      setTimeout(() => {
        try { tsw.terminate(); } catch {}
      }, 300);
      tsWorkerRef.current = null;
    }
    clearTSStorage();
    setTSHasSavedSession(false);
    workerRef.current?.postMessage({ type: 'net_port', port: null });
    setTSState('Off');
    setTSAuthURL('');
    setTSNetMap(null);
    setTSError('');
    setTSProgress('');
    setTSStats({ tx: 0, rx: 0 });
  }, []);

  const connectTailscale = useCallback(
    (cfg: TSConnectConfig) => {
      if (vmState === 'off' || vmState === 'halted' || vmState === 'error') {
        bootVM();
      }
      if (tsWorkerRef.current) {
        tsWorkerRef.current.terminate();
      }
      lastConfiguredTSIPRef.current = '';
      setTSError('');
      setTSAuthURL('');
      setTSNetMap(null);
      setTSProgress('starting tailscale worker...');
      setTSState('Loading');
      setTSStats({ tx: 0, rx: 0 });
      setTSLogs([]);

      const tsw = new Worker('/vm/ts-worker.js');
      tsWorkerRef.current = tsw;
      if (workerRef.current) {
        pairNetChannel(workerRef.current, tsw);
      }

      tsw.onerror = (ev) => {
        setTSError(ev.message || 'tailscale worker error');
        setTSState('Error');
      };
      tsw.onmessage = (ev) => {
        const msg = ev.data;
        switch (msg.type) {
          case 'state':
            setTSState(msg.state as TSState);
            if (msg.state === 'Running') {
              setTSAuthURL('');
            }
            break;
          case 'state_write':
            if (typeof msg.key === 'string' && typeof msg.value === 'string') {
              writeTSStorageKey(msg.key, msg.value);
              setTSHasSavedSession(true);
            }
            break;
          case 'progress': {
            const mb = (msg.loaded / (1024 * 1024)).toFixed(1);
            const tot = msg.total ? ` / ${(msg.total / (1024 * 1024)).toFixed(1)} MB` : '';
            setTSProgress(`loading ${msg.label}: ${mb}${tot}`);
            break;
          }
          case 'auth_url':
            setTSAuthURL(String(msg.url || ''));
            break;
          case 'netmap':
            setTSNetMap(msg.netmap as TSNetMap);
            break;
          case 'stats':
            setTSStats({ tx: msg.txFrames || 0, rx: msg.rxFrames || 0 });
            break;
          case 'log':
            setTSLogs((prev) => [...prev.slice(-120), String(msg.line || '')]);
            break;
          case 'error':
            setTSError(String(msg.message || 'unknown tailscale error'));
            setTSState('Error');
            break;
        }
      };

      tsw.postMessage({ type: 'connect', config: cfg, initialState: readTSStorage() });
    },
    [bootVM, pairNetChannel, vmState]
  );

  const configureEth0 = useCallback(() => {
    const ip = tsNetMap?.selfIPv4;
    if (!ip || !workerRef.current) return;
    const suffix = tsNetMap?.magicDNSSuffix?.replace(/[^a-zA-Z0-9.-]/g, '') || '';
    const cmd = suffix
      ? `ts-up ${ip} && ip link set eth0 mtu 1280 && echo "search ${suffix}" >> /etc/resolv.conf\n`
      : `ts-up ${ip} && ip link set eth0 mtu 1280\n`;
    workerRef.current.postMessage({ type: 'input', text: cmd });
    lastConfiguredTSIPRef.current = ip;
  }, [tsNetMap]);

  // Auto-run ts-up once both Linux shell prompt AND Tailscale IPv4 are ready!
  useEffect(() => {
    if (
      vmState === 'running' &&
      vmShellReady &&
      tsState === 'Running' &&
      tsNetMap?.selfIPv4 &&
      lastConfiguredTSIPRef.current !== tsNetMap.selfIPv4
    ) {
      configureEth0();
    }
  }, [vmState, vmShellReady, tsState, tsNetMap, configureEth0]);

  // Keep guest /dev/ttyS0 rows/cols synced with Ghostty terminal dimensions via /dev/ttyS1!
  const handleTermResize = useCallback((rows: number, cols: number) => {
    termSizeRef.current = { rows, cols };
    workerRef.current?.postMessage({ type: 'dom_in', line: `R|${rows}|${cols}` });
  }, []);

  useEffect(() => {
    if (vmState === 'running' && vmShellReady) {
      const { rows, cols } = termSizeRef.current;
      workerRef.current?.postMessage({ type: 'dom_in', line: `R|${rows}|${cols}` });
    }
  }, [vmState, vmShellReady]);

  const togglePauseVM = useCallback(() => {
    if (!workerRef.current) return;
    const nextPaused = vmState !== 'paused';
    workerRef.current.postMessage({ type: 'pause', paused: nextPaused });
  }, [vmState]);

  const toggleJITVM = useCallback(() => {
    if (!workerRef.current) return;
    const next = vmStats ? !vmStats.jitEnabled : false;
    workerRef.current.postMessage({ type: 'jit', enabled: next });
  }, [vmStats]);

  const sendVMInput = useCallback((text: string) => {
    workerRef.current?.postMessage({ type: 'input', text });
  }, []);

  // Keep live virtiofs /dom mirror synced with browser UI changes (bidirectional!)
  const winSyncSig = windows
    .map((w) => `${w.id}:${w.open ? 1 : 0}:${w.title}:${w.dynamicBody?.length ?? -1}`)
    .join('|');
  useEffect(() => {
    const w = workerRef.current;
    if (!w || (vmState !== 'running' && vmState !== 'loading' && vmState !== 'paused')) return;
    const payload = {
      title: siteTitle,
      wannacry: shader.wannacry,
      calm: shader.calm,
      accent,
      bg: bgColor,
      shaderPreset: shader.preset,
      shaderGlitch: shader.glitch,
      shaderWarp: shader.warp,
      shaderScanlines: shader.scanlines,
      shaderSpeed: shader.speed,
      shaderHue: shader.hue,
      shaderFrag: shader.customFrag ?? SHADER_PRESETS[shader.preset],
      shimejiCount: buddyCount,
      windows: windows
        .filter((win) => win.open)
        .map((win) => ({
          id: win.id,
          name: win.id.startsWith('vfs-') ? win.id.slice(4) : win.id,
          title: win.title,
          body: win.dynamicBody ?? '',
          builtin: win.dynamicBody === undefined,
        })),
    };
    w.postMessage({ type: 'dom_sync', payload });
  }, [
    vmState,
    siteTitle,
    accent,
    bgColor,
    shader.preset,
    shader.glitch,
    shader.warp,
    shader.scanlines,
    shader.speed,
    shader.hue,
    shader.wannacry,
    shader.calm,
    shader.customFrag,
    buddyCount,
    winSyncSig,
  ]);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      tsWorkerRef.current?.terminate();
    };
  }, []);

  const SocialLink = ({
    type,
    href,
    text,
  }: {
    type: string;
    href: string;
    text?: string;
  }) => {
    const url = URL.parse(href)!;
    const parts = url.pathname.split('/');
    const inner = text ?? parts[parts.length - 1];
    return (
      <div className="entry">
        <span className="entry-key">{type}:</span>{' '}
        <Link href={href}>
          {inner}
        </Link>
      </div>
    );
  };

  const ClickLink = ({ children, href }: LinkProps) => (
    <Link children={children} href={href} />
  );

  const renderWindowBody = (w: WinState) => {
    // Allow any VM /dev/dom0 surface with target "replace:<winId>" to take over a window body!
    const replacement = Object.values(vdomSurfaces).find((s) => s.target === `replace:${w.id}`);
    if (replacement) {
      return <VirtioDOMRenderer surface={replacement} onEvent={sendVDOMEvent} />;
    }

    if (w.vdomSurfaceId) {
      const surf = vdomSurfaces[w.vdomSurfaceId];
      if (!surf) return null;
      return <VirtioDOMRenderer surface={surf} onEvent={sendVDOMEvent} />;
    }

    if (w.id === 'welcome') {
      return (
        <div className="welcome-body">
          <div className="welcome-hero">
            <AsciiCat />
            <div className="welcome-id">
              <h1 className="welcome-name">catmod.ing</h1>
              <div className="welcome-sub">kitty · 23 · seattle, wa</div>
              <p className="welcome-bio">
                catgirl infrastructure witch building low-latency ml infra by day and weird linux / nix /{' '}
                <a href="https://github.com/rv32ima/go-riscv" target="_blank" rel="noreferrer">
                  risc-v
                </a>{' '}
                toys by night. welcome to the kitty den :3
              </p>
            </div>
          </div>
          <p className="welcome-note">
            this whole desktop is live — boot <code>ttyS0</code> if you want to poke around{' '}
            <code>/dom</code>, or pet the cat.
          </p>
          <div className="launcher-row">
            <button
              type="button"
              className="chip-btn chip-primary"
              onClick={() => {
                playClick();
                focusWin('terminal');
              }}
            >
              ttyS0
            </button>
            <button
              type="button"
              className="chip-btn"
              onClick={() => {
                playClick();
                focusWin('shader');
              }}
            >
              shader.glsl
            </button>
            <button
              type="button"
              className="chip-btn"
              onClick={() => {
                playClick();
                spawnBuddies(1);
              }}
            >
              +pet
            </button>
          </div>
        </div>
      );
    }

    if (w.id === 'links') {
      return (
        <div>
          <div className="section">
            <div className="section-title">── [ internet profiles ]</div>
            <div className="section-body">
              <SocialLink type="last.fm" href="https://www.last.fm/user/kittydigital" />
              <SocialLink type="github" href="https://github.com/rv32ima" text="rv32ima" />
            </div>
          </div>

          <div className="section">
            <div className="section-title">── [ links ]</div>
            <div className="section-body">
              <div className="entry">
                <a
                  href="/pay_transparency.html"
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                      return;
                    }
                    e.preventDefault();
                    playClick();
                    focusWin('pay');
                  }}
                >
                  pay transparency document
                </a>
              </div>
              <div className="entry">
                <ClickLink href="https://t4t.net">
                  t4t.net // an experimental autonomous network for trans people
                </ClickLink>
              </div>
            </div>
          </div>

          <div className="section">
            <div className="section-title">── [ badges ]</div>
            <div className="badges">
              <AnimatedBadge badge="fl_jap" />
              <AnimatedBadge badge="fl_usa2" />
              <AnimatedBadge badge="anarchist_copy" />
              <AnimatedBadge badge="best_viewed" />
              <AnimatedBadge badge="eff2" />
              <AnimatedBadge badge="gmail_copy1" />
              <Badge badge="Hhacker" />
              <Badge badge="punk_software" />
              <Badge badge="andro" />
              <Badge badge="javascript" />
              <AnimatedBadge badge="mac_micro" />
            </div>
            <div className="badges big-badges">
              <BigAnimatedBadge badge="trans" />
              <BigAnimatedBadge badge="lesbian" />
              <BigAnimatedBadge badge="powered-by-estrogen" href="https://symphonylabs.cc/" />
              <BigAnimatedBadge badge="powered-by-nixos" href="https://nixos.org/" />
              <BigBadge
                badge="powered-by-blahaj"
                href="https://www.ikea.com/us/en/p/blahaj-soft-toy-shark-90373590/"
              />
              <BigAnimatedBadge badge="acab" />
              <BigAnimatedBadge badge="anarchynow" />
              <BigAnimatedBadge badge="macosmade" />
              <BigAnimatedBadge badge="this_website_gay" />
              <BigAnimatedBadge badge="defund_badge" />
              <BigAnimatedBadge badge="webpassion" />
              <BigAnimatedBadge badge="soulseek" href="https://www.slsknet.org" />
            </div>
          </div>
        </div>
      );
    }

    if (w.id === 'terminal') {
      return (
        <TerminalWindow
          vmState={vmState}
          progress={vmProgress}
          stats={vmStats}
          tailscaleIP={tsState === 'Running' ? (tsNetMap?.selfIPv4 || '') : ''}
          bootSeq={vmBootSeq}
          subscribeSerial={subscribeSerial}
          onBoot={bootVM}
          onPauseToggle={togglePauseVM}
          onJITToggle={toggleJITVM}
          onOpenTailscale={() => {
            playClick();
            focusWin('tailscale');
          }}
          onSend={sendVMInput}
          onResize={handleTermResize}
        />
      );
    }

    if (w.id === 'tailscale') {
      return (
        <TailscaleWindow
          vmState={vmState}
          tsState={tsState}
          progress={tsProgress}
          authURL={tsAuthURL}
          netmap={tsNetMap}
          error={tsError}
          txFrames={tsStats.tx}
          rxFrames={tsStats.rx}
          logs={tsLogs}
          hasSavedSession={tsHasSavedSession}
          onConnect={connectTailscale}
          onDisconnect={disconnectTailscale}
          onLogout={logoutTailscale}
          onRunCommand={(cmd) => {
            focusWin('terminal');
            sendVMInput(cmd);
          }}
          onConfigureEth0={() => {
            focusWin('terminal');
            configureEth0();
          }}
        />
      );
    }

    if (w.id === 'shader') {
      return (
        <ShaderEditor
          params={shader}
          compileErr={shaderErr}
          onChange={(patch) => setShader((s) => ({ ...s, ...patch }))}
        />
      );
    }

    if (w.id === 'pay') {
      return <PayTransparency embedded />;
    }

    if (w.id === 'winamp') {
      return <WinampWindow calm={shader.calm} />;
    }

    const runKillswitch = () => {
      // Trigger immediately in the UI (dom_sync automatically mirrors the reset back to /dom!)
      triggerWannaCry(false);
    };

    if (w.variant === 'ransom') {
      return (
        <WannaCryWindow
          calm={shader.calm}
          onKillswitch={runKillswitch}
          onSpawnNotice={(title, body) => spawnDynamicWindow(title, body, 'alert', { wcryTag: true })}
        />
      );
    }

    if (w.variant === 'kiwiirc') {
      return <KiwiIRCWindow onKillswitch={runKillswitch} />;
    }

    if (w.variant === 'cups') {
      return <CupsPrintWindow />;
    }

    if (w.variant === 'sublime') {
      return <SublimeLicenseWindow onClose={() => closeWin(w.id)} />;
    }

    if (w.variant === 'virtiofs') {
      return <VirtioFSAlertWindow onKillswitch={runKillswitch} />;
    }

    // Dynamic window / alert dialog
    return (
      <div className="dyn-body">
        <pre className="dyn-text">{w.dynamicBody}</pre>
        {w.variant === 'alert' && (
          <div className="launcher-row" style={{ marginTop: '0.75rem' }}>
            <button type="button" className="chip-btn" onClick={() => closeWin(w.id)}>
              [ ok ]
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={`os-root ${shader.wannacry ? 'os-wannacry-active' : ''}`}>
      <ShaderCanvas params={shader} onCompileStatus={setShaderErr} />

      <main className="os-desktop" aria-label="catmod.ing desktop">
        {windows
          .filter((w) => w.open && !w.minimized)
          .map((w) => (
            <Window
              key={w.id}
              id={w.id}
              title={w.title}
              x={w.x}
              y={w.y}
              width={w.width}
              zIndex={w.z}
              active={activeWinId === w.id}
              flush={w.id === 'terminal' || w.id === 'winamp'}
              variant={w.variant}
              onFocus={focusWin}
              onMove={moveWin}
              onMinimize={w.dynamicBody === undefined && w.vdomSurfaceId === undefined ? minimizeWin : undefined}
              onClose={closeWin}
            >
              {renderWindowBody(w)}
            </Window>
          ))}
      </main>

      {Object.values(vdomSurfaces).some((s) => s.target === 'overlay') && (
        <div className="vdom-overlay-layer">
          {Object.values(vdomSurfaces)
            .filter((s) => s.target === 'overlay')
            .map((s) => (
              <div
                key={s.id}
                className="vdom-overlay-item"
                style={{
                  left: s.x !== undefined ? `${s.x}px` : undefined,
                  top: s.y !== undefined ? `${s.y}px` : undefined,
                  width: s.width !== undefined ? `${s.width}px` : undefined,
                }}
              >
                <VirtioDOMRenderer surface={s} onEvent={sendVDOMEvent} />
              </div>
            ))}
        </div>
      )}

      <ShimejiLayer
        command={buddyCmd}
        onCountChange={setBuddyCount}
        calm={shader.calm}
        panic={shader.wannacry}
      />

      <nav className="os-taskbar" aria-label="Desktop taskbar">
        <button
          type="button"
          className="tb-start"
          onClick={() => {
            playClick();
            focusWin('welcome');
          }}
        >
          catmod.ing
        </button>

        <div className="tb-windows">
          {windows.map((w) => (
            <button
              key={w.id}
              type="button"
              className={`tb-pill ${w.open && !w.minimized && activeWinId === w.id ? 'tb-pill-active' : ''}`}
              onClick={() => {
                playClick();
                if (w.open && !w.minimized && activeWinId === w.id && w.dynamicBody === undefined) {
                  minimizeWin(w.id);
                } else {
                  focusWin(w.id);
                }
              }}
            >
              {w.title.split(' // ')[0]}
            </button>
          ))}
        </div>

        <div className="tb-tray">
          <button
            type="button"
            className="tb-pill"
            onClick={() => {
              playClick();
              spawnBuddies(1);
            }}
            title="Spawn a desktop kitty or puppy"
          >
            pets {buddyCount}
          </button>
          <button
            type="button"
            className={`tb-pill ${shader.calm ? 'tb-pill-active' : ''}`}
            onClick={() => {
              clearWcryTimers();
              setShader((s) => ({ ...s, calm: !s.calm, wannacry: false }));
            }}
            title="Toggle reduced motion / calm background"
          >
            {shader.calm ? 'calm' : 'motion'}
          </button>
          <span className="tb-clock" aria-label="Current time">
            {shader.wannacry ? 'ERR:0xWCRY' : clock}
          </span>
        </div>
      </nav>
    </div>
  );
}

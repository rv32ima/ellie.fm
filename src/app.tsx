import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { AnimatedBadge, Badge, BigAnimatedBadge, BigBadge } from './badge';
import { AsciiCat } from './AsciiCat';
import { PayTransparency } from './PayTransparency';
import { PortfolioWindow } from './PortfolioWindow';
import { GuestbookWindow, formatGuestbookText, type GuestbookEntry } from './GuestbookWindow';
import { requestTurnstileToken } from './turnstile';
import { ShaderCanvas, SHADER_PRESETS, type ShaderParams } from './ShaderCanvas';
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
import { VirtioDOMRenderer, type VDOMEventPayload, type VDOMSurface } from './VirtioDOM';
import { pushCpuTelemetry, resetCpuTelemetry } from './cpuTelemetry';
import { isValidIPv4 } from './netSafety';
import { Window, type WindowFrameStyle, type WindowVariant } from './Window';
import { dispatchVDOMCanvasPacket } from './vdomCanvas';
import {
  ctrlVDOMAudio,
  ctrlVDOMMedia,
  playEncryptTick,
  playErrorChord,
  playGlitchDrop,
  playKillswitchChime,
  playSoftClick,
  playSynthNote,
  playVDOMMedia,
  pushVDOMAudioPCM,
  stopAllVDOMAudio,
  stopVDOMMedia,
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
  height?: number;
  resizable?: boolean;
  minWidth?: number;
  minHeight?: number;
  z: number;
  open: boolean;
  minimized: boolean;
  flush?: boolean;
  frameless?: boolean;
  variant?: WindowVariant;
  frameStyle?: WindowFrameStyle;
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

  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const [siteTitle, setSiteTitle] = useState('catmod.ing');
  const [accent, setAccent] = useState('#F5A9B8');
  const [bgColor, setBgColor] = useState('#0d0d0f');
  const [clock, setClock] = useState('');
  const [clockOverride, setClockOverride] = useState<string | null>(null);

  const [shader, setShader] = useState<ShaderParams>({
    preset: 'seattle',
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
      {
        id: 'projects',
        title: 'projects.txt',
        x: Math.max(24, Math.floor((w - Math.min(680, w - 32)) / 2)),
        y: 52,
        width: Math.min(680, w - 32),
        z: 14,
        open: false,
        minimized: false,
      },
      {
        id: 'guestbook',
        title: 'guestbook.txt',
        x: Math.max(24, Math.floor((w - Math.min(540, w - 32)) / 2)),
        y: 56,
        width: Math.min(540, w - 32),
        z: 15,
        open: false,
        minimized: false,
      },
    ];
  });

  const [activeWinId, setActiveWinId] = useState('terminal');

  const [buddyCount, setBuddyCount] = useState(2);
  const [buddyCmd, setBuddyCmd] = useState<BuddyCommand | null>(null);
  const [guestbookText, setGuestbookText] = useState('# catmod.ing guestbook.txt (loading...)\n');
  const [guestbookRev, setGuestbookRev] = useState(0);
  const turnstileSiteKeyRef = useRef<string | null>(
    (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || null
  );
  const turnstileConfigLoadedRef = useRef(false);

  const handleGuestbookEntries = useCallback((entries: GuestbookEntry[]) => {
    setGuestbookText(formatGuestbookText(entries));
  }, []);

  const refreshGuestbookForDOM = useCallback(async () => {
    try {
      const res = await fetch('/api/guestbook', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json().catch(() => ({}))) as {
        entries?: GuestbookEntry[];
        turnstileSiteKey?: string | null;
      };
      if ('turnstileSiteKey' in data) {
        turnstileSiteKeyRef.current = data.turnstileSiteKey || null;
        turnstileConfigLoadedRef.current = true;
      }
      if (Array.isArray(data.entries)) {
        setGuestbookText(formatGuestbookText(data.entries));
      }
    } catch {
      // ignore offline/dev errors
    }
  }, []);

  // RV64GC WASM VM state
  const [vmState, setVMState] = useState<VMState>('off');
  const [vmProgress, setVMProgress] = useState('');
  const [vmStats, setVMStats] = useState<VMStats | null>(null);
  const [vmShellReady, setVMShellReady] = useState(false);
  const [vmBootSeq, setVMBootSeq] = useState(0);
  const [vdomSurfaces, setVDOMSurfaces] = useState<Record<string, VDOMSurface>>({});
  const vdomSurfacesRef = useRef<Record<string, VDOMSurface>>({});
  const osRootRef = useRef<HTMLDivElement | null>(null);
  const osDesktopRef = useRef<HTMLElement | null>(null);
  const xformedWinsRef = useRef<Map<number, Set<string>>>(new Map());

  const clearClientXforms = useCallback((clientID?: number) => {
    const clearIds = (ids: Set<string>) => {
      for (const domId of ids) {
        const el = document.getElementById(domId);
        if (el) {
          el.style.transform = '';
          el.style.filter = '';
          el.style.opacity = '';
          el.style.display = '';
          el.style.boxShadow = '';
          el.style.pointerEvents = '';
          el.style.willChange = '';
          delete el.dataset.vdomGlow;
          delete el.dataset.vdomFilter;
          delete el.dataset.vdomOpacity;
        }
      }
    };
    if (clientID !== undefined) {
      const ids = xformedWinsRef.current.get(clientID);
      if (ids) {
        clearIds(ids);
        xformedWinsRef.current.delete(clientID);
      }
    } else {
      for (const ids of xformedWinsRef.current.values()) clearIds(ids);
      xformedWinsRef.current.clear();
    }
    const stageEl = osDesktopRef.current || osRootRef.current;
    if (stageEl) {
      stageEl.style.transform = '';
      stageEl.style.filter = '';
      stageEl.style.willChange = '';
      delete stageEl.dataset.vdomStageTf;
      delete stageEl.dataset.vdomStageFilter;
    }
  }, []);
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

  const pendingResizeRef = useRef<Record<string, { clientId: number; surfaceId: string; width: number; height: number }>>({});
  const resizeRafRef = useRef<number | null>(null);

  const resizeWin = useCallback(
    (id: string, width: number, height: number) => {
      setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, width, height } : w)));
      const win = windowsRef.current.find((w) => w.id === id);
      if (!win?.vdomSurfaceId) return;
      const surf = vdomSurfacesRef.current[win.vdomSurfaceId];
      if (!surf) return;
      pendingResizeRef.current[id] = { clientId: surf.clientId, surfaceId: surf.localId, width, height };
      if (resizeRafRef.current === null) {
        resizeRafRef.current = requestAnimationFrame(() => {
          resizeRafRef.current = null;
          const entries = Object.values(pendingResizeRef.current);
          pendingResizeRef.current = {};
          for (const e of entries) {
            sendVDOMEvent(e.clientId, {
              event: 'resize',
              id: e.surfaceId,
              surfaceId: e.surfaceId,
              width: e.width,
              height: e.height,
            });
          }
        });
      }
    },
    [sendVDOMEvent]
  );

  const closeWin = useCallback((id: string) => {
    const win = windowsRef.current.find((w) => w.id === id);
    if (win?.vdomSurfaceId) {
      const surf = vdomSurfacesRef.current[win.vdomSurfaceId];
      if (surf) {
        ctrlVDOMAudio(surf.clientId, 0);
        sendVDOMEvent(surf.clientId, {
          event: 'close',
          id: surf.localId,
          surfaceId: surf.localId,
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
      opts?: { x?: number; y?: number; width?: number }
    ) => {
      const id = `dyn-${nextDynWinRef.current++}`;
      const z = ++nextZRef.current;
      const offset = (nextDynWinRef.current % 7) * 28;
      const wWidth = opts?.width ?? 380;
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
          dynamicBody: body,
        },
      ]);
    },
    []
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
          case 'shader_preset': {
            const p = msg.preset === 'kitty' ? 'seattle' : msg.preset;
            if (['seattle', 'bios', 'rv64', 'acid', 'crt', 'calm'].includes(p)) {
              setShader((s) => ({
                ...s,
                preset: p,
                customFrag: null,
                calm: p === 'calm',
              }));
            }
            break;
          }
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
          case 'calm':
            setAccent('#F5A9B8');
            setBgColor('#0d0d0f');
            setClockOverride(null);
            setShader((s) => ({
              ...s,
              preset: 'seattle',
              customFrag: null,
              glitch: 0.08,
              wannacry: false,
              calm: true,
            }));
            break;
          case 'guestbook_sign': {
            const gName = typeof msg.name === 'string' ? msg.name.trim() : '';
            const gMsg = typeof msg.message === 'string' ? msg.message.trim() : '';
            if (gName && gMsg) {
              void (async () => {
                try {
                  if (!turnstileConfigLoadedRef.current && !turnstileSiteKeyRef.current) {
                    await refreshGuestbookForDOM();
                  }
                  const siteKey = turnstileSiteKeyRef.current;
                  let turnstileToken: string | null = null;
                  if (siteKey) {
                    turnstileToken = await requestTurnstileToken(siteKey, 'guestbook_vm');
                    if (!turnstileToken) {
                      void refreshGuestbookForDOM();
                      return;
                    }
                  }
                  const res = await fetch('/api/guestbook', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      name: gName,
                      message: gMsg,
                      ...(turnstileToken ? { turnstileToken } : {}),
                    }),
                  });
                  const data = (await res.json().catch(() => ({}))) as {
                    entries?: GuestbookEntry[];
                  };
                  if (res.ok && Array.isArray(data.entries)) {
                    setGuestbookText(formatGuestbookText(data.entries));
                    setGuestbookRev((r) => r + 1);
                  } else {
                    void refreshGuestbookForDOM();
                  }
                } catch {
                  void refreshGuestbookForDOM();
                }
              })();
            }
            break;
          }
          case 'complete':
            break;
        }
      } catch {
        // ignore non-JSON noise on ttyS1
      }
    },
    [sendBuddyCmd, spawnDynamicWindow, refreshGuestbookForDOM]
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
          const localId = String(msg.id || `vdom-${clientID}`);
          const persist = Boolean(msg.persist);
          const surfId = persist ? localId : `${clientID}:${localId}`;
          const target = String(msg.target || 'window');
          const title = String(msg.title || localId);
          const width = typeof msg.width === 'number' ? Math.max(180, Math.min(1280, msg.width)) : undefined;
          const height = typeof msg.height === 'number' ? Math.max(140, Math.min(1080, msg.height)) : undefined;
          const resizable = typeof msg.resizable === 'boolean' ? msg.resizable : undefined;
          const minWidth = typeof msg.minWidth === 'number' ? Math.max(160, msg.minWidth) : undefined;
          const minHeight = typeof msg.minHeight === 'number' ? Math.max(120, msg.minHeight) : undefined;
          const x = typeof msg.x === 'number' ? msg.x : undefined;
          const y = typeof msg.y === 'number' ? msg.y : undefined;
          const flush = Boolean(msg.flush);
          const frameless = Boolean(msg.frameless);
          const focus = Boolean(msg.focus);
          const variant = (typeof msg.variant === 'string' && ['default', 'alert', 'winamp'].includes(msg.variant)
            ? msg.variant
            : 'default') as WindowVariant;
          const frameStyle: WindowFrameStyle | undefined =
            typeof msg.borderColor === 'string' ||
            typeof msg.background === 'string' ||
            typeof msg.headerBg === 'string' ||
            typeof msg.headerBorder === 'string' ||
            typeof msg.headerColor === 'string'
              ? {
                  borderColor: typeof msg.borderColor === 'string' ? msg.borderColor : undefined,
                  background: typeof msg.background === 'string' ? msg.background : undefined,
                  headerBg: typeof msg.headerBg === 'string' ? msg.headerBg : undefined,
                  headerBorder: typeof msg.headerBorder === 'string' ? msg.headerBorder : undefined,
                  headerColor: typeof msg.headerColor === 'string' ? msg.headerColor : undefined,
                }
              : undefined;
          const css = typeof msg.css === 'string' ? msg.css : undefined;
          const tree = (msg.tree ?? msg.node ?? null) as VDOMSurface['tree'];

          const nextSurf: VDOMSurface = {
            id: surfId,
            localId,
            clientId: clientID,
            target,
            title,
            x,
            y,
            width,
            height,
            resizable,
            minWidth,
            minHeight,
            flush,
            frameless,
            variant,
            frameStyle,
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
                        height: height ?? w.height,
                        resizable: resizable ?? w.resizable,
                        minWidth: minWidth ?? w.minWidth,
                        minHeight: minHeight ?? w.minHeight,
                        x: x ?? w.x,
                        y: y ?? w.y,
                        flush,
                        frameless,
                        variant,
                        frameStyle: frameStyle ?? w.frameStyle,
                        z: focus ? ++nextZRef.current : w.z,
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
              const maxY = Math.max(24, window.innerHeight - (height ?? 280) - 48);
              return [
                ...prev,
                {
                  id: winId,
                  title,
                  x: Math.max(12, Math.min(maxX, x ?? Math.floor((window.innerWidth - wWidth) / 2) + offset - 60)),
                  y: Math.max(12, Math.min(maxY, y ?? 90 + offset)),
                  width: wWidth,
                  height,
                  resizable,
                  minWidth,
                  minHeight,
                  z,
                  open: true,
                  minimized: false,
                  flush,
                  frameless,
                  variant,
                  frameStyle,
                  vdomSurfaceId: surfId,
                },
              ];
            });
          }
          return;
        }

        if (op === 'unmount') {
          const targetId = typeof msg.id === 'string' && msg.id ? msg.id : null;
          const allSurfs = Object.values(vdomSurfacesRef.current);
          let removeIds: string[];
          if (targetId) {
            const scoped = `${clientID}:${targetId}`;
            const ownMatch = allSurfs.filter((s) => s.id === scoped);
            removeIds =
              ownMatch.length > 0
                ? ownMatch.map((s) => s.id)
                : allSurfs.filter((s) => s.id === targetId || s.localId === targetId).map((s) => s.id);
          } else {
            removeIds = allSurfs.filter((s) => s.clientId === clientID).map((s) => s.id);
          }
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
          const action = typeof msg.action === 'string' ? msg.action : '';
          if (action === 'mediaPlay' && typeof msg.url === 'string') {
            playVDOMMedia(clientID, msg.url, (tel) => {
              sendVDOMEvent(clientID, {
                event: 'media',
                id: 'media',
                surfaceId: 'media',
                ...tel,
              });
            });
            return;
          }
          if (action === 'mediaPause' || action === 'mediaResume' || action === 'mediaSeek' || action === 'mediaStop') {
            ctrlVDOMMedia(clientID, action, typeof msg.ms === 'number' ? msg.ms : undefined);
            return;
          }
          const preset = typeof msg.preset === 'string' ? msg.preset : '';
          if (preset === 'glitch') playGlitchDrop();
          else if (preset === 'error') playErrorChord();
          else if (preset === 'tick') playEncryptTick();
          else if (preset === 'chime') playKillswitchChime();
          else if (preset === 'click') playSoftClick();
          else {
            playSynthNote(
              Number(msg.freq) || 440,
              Number(msg.duration) || 0.14,
              (typeof msg.wave === 'string' ? msg.wave : 'sawtooth') as OscillatorType,
              typeof msg.gain === 'number' ? msg.gain : 0.065
            );
          }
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
          const rawWinId = String(msg.window || msg.id || '');
          const scopedWinId = rawWinId ? `vdom-${clientID}:${rawWinId}` : '';
          const winId =
            scopedWinId && windowsRef.current.some((w) => w.id === scopedWinId)
              ? scopedWinId
              : rawWinId;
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
          } else if (action === 'clock') {
            setClockOverride(typeof msg.text === 'string' ? msg.text : null);
          } else if (action === 'shader') {
            setShader((s) => {
              const next = { ...s };
              if (typeof msg.preset === 'string') {
                const p = msg.preset === 'kitty' ? 'seattle' : msg.preset;
                if (['seattle', 'bios', 'rv64', 'acid', 'crt', 'calm'].includes(p)) {
                  next.preset = p as ShaderParams['preset'];
                  next.customFrag = null;
                  next.calm = p === 'calm';
                }
              }
              if ('customFrag' in msg) {
                next.customFrag = typeof msg.customFrag === 'string' ? msg.customFrag : null;
                if (next.customFrag) next.calm = false;
              }
              if (typeof msg.glitch === 'number') next.glitch = msg.glitch;
              if (typeof msg.calm === 'boolean') next.calm = msg.calm;
              if (typeof msg.panic === 'boolean') next.wannacry = msg.panic;
              if (typeof msg.key === 'string' && typeof msg.val === 'number') {
                next.calm = false;
                (next as Record<string, unknown>)[msg.key] = msg.val;
              }
              return next;
            });
          } else if (action === 'shimeji') {
            sendBuddyCmd(
              (typeof msg.cmd === 'string' ? msg.cmd : 'add') as BuddyCommand['action'],
              typeof msg.count === 'number' && Number.isFinite(msg.count) ? msg.count : 1
            );
          } else if (action === 'xform' && Array.isArray(msg.items)) {
            let touched = xformedWinsRef.current.get(clientID);
            if (!touched) {
              touched = new Set();
              xformedWinsRef.current.set(clientID, touched);
            }
            const isMobile = window.innerWidth < 768;
            for (const raw of msg.items as Array<Record<string, unknown>>) {
              const id = String(raw.id || '');
              if (!id) continue;
              const scopedDomId = `win-vdom-${clientID}:${id}`;
              const directDomId = `win-${id}`;
              const el = document.getElementById(scopedDomId) || document.getElementById(directDomId);
              if (!el) continue;
              touched.add(el.id);
              const dx = isMobile ? 0 : (typeof raw.dx === 'number' ? raw.dx : 0);
              const dy = isMobile ? 0 : (typeof raw.dy === 'number' ? raw.dy : 0);
              const rot = isMobile ? 0 : (typeof raw.rot === 'number' ? raw.rot : 0);
              const rawScale = typeof raw.scale === 'number' ? raw.scale : 1;
              const scale = isMobile ? Math.max(0.97, Math.min(1.03, rawScale)) : rawScale;
              const skew = isMobile ? 0 : (typeof raw.skew === 'number' ? raw.skew : 0);
              let tf = `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0)`;
              if (rot !== 0) tf += ` rotate(${rot.toFixed(2)}deg)`;
              if (scale !== 1) tf += ` scale(${scale.toFixed(3)})`;
              if (skew !== 0) tf += ` skewX(${skew.toFixed(2)}deg)`;
              el.style.transform = tf;
              if (!el.style.willChange) el.style.willChange = 'transform';

              const filters: string[] = [];
              if (typeof raw.invert === 'number' && raw.invert > 0) filters.push(`invert(${raw.invert})`);
              if (typeof raw.hue === 'number' && raw.hue !== 0) filters.push(`hue-rotate(${raw.hue.toFixed(0)}deg)`);
              if (typeof raw.sat === 'number' && raw.sat !== 1) filters.push(`saturate(${raw.sat.toFixed(2)})`);
              const nextFilter = filters.length > 0 ? filters.join(' ') : '';
              if ((el.dataset.vdomFilter || '') !== nextFilter) {
                el.dataset.vdomFilter = nextFilter;
                el.style.filter = nextFilter;
              }

              if (typeof raw.glow === 'string') {
                if ((el.dataset.vdomGlow || '') !== raw.glow) {
                  el.dataset.vdomGlow = raw.glow;
                  el.style.boxShadow = raw.glow
                    ? `0 0 0 2px ${raw.glow}, 5px 5px 0 ${raw.glow}66`
                    : '';
                }
              }

              const nextOpacity = typeof raw.opacity === 'number' ? String(raw.opacity) : '';
              if ((el.dataset.vdomOpacity || '') !== nextOpacity) {
                el.dataset.vdomOpacity = nextOpacity;
                if (nextOpacity) {
                  const opNum = Number(nextOpacity);
                  el.style.opacity = nextOpacity;
                  el.style.pointerEvents = opNum <= 0.01 ? 'none' : '';
                  if (isMobile) el.style.display = opNum <= 0.01 ? 'none' : '';
                } else {
                  el.style.opacity = '';
                  el.style.pointerEvents = '';
                  if (isMobile) el.style.display = '';
                }
              }
            }
          } else if (action === 'xformReset') {
            clearClientXforms(clientID);
          } else if (action === 'stageFx') {
            const stageEl = osDesktopRef.current || osRootRef.current;
            if (stageEl) {
              if (msg.reset || window.innerWidth < 768) {
                if (stageEl.dataset.vdomStageTf) {
                  stageEl.style.transform = '';
                  delete stageEl.dataset.vdomStageTf;
                }
                if (stageEl.dataset.vdomStageFilter) {
                  stageEl.style.filter = '';
                  delete stageEl.dataset.vdomStageFilter;
                }
                stageEl.style.willChange = '';
              } else {
                const dx = typeof msg.dx === 'number' ? msg.dx : 0;
                const dy = typeof msg.dy === 'number' ? msg.dy : 0;
                const rot = typeof msg.rot === 'number' ? msg.rot : 0;
                const scale = typeof msg.scale === 'number' ? msg.scale : 1;
                const nextTf =
                  dx !== 0 || dy !== 0 || rot !== 0 || scale !== 1
                    ? `translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0) rotate(${rot.toFixed(2)}deg) scale(${scale.toFixed(3)})`
                    : '';
                if ((stageEl.dataset.vdomStageTf || '') !== nextTf) {
                  stageEl.dataset.vdomStageTf = nextTf;
                  stageEl.style.transform = nextTf;
                  stageEl.style.willChange = nextTf ? 'transform' : '';
                }
                const filters: string[] = [];
                if (typeof msg.invert === 'number' && msg.invert > 0) filters.push(`invert(${msg.invert})`);
                if (typeof msg.hue === 'number' && msg.hue !== 0) filters.push(`hue-rotate(${msg.hue.toFixed(0)}deg)`);
                if (typeof msg.contrast === 'number' && msg.contrast !== 1) filters.push(`contrast(${msg.contrast.toFixed(2)})`);
                if (typeof msg.saturate === 'number' && msg.saturate !== 1) filters.push(`saturate(${msg.saturate.toFixed(2)})`);
                const nextFilter = filters.length > 0 ? filters.join(' ') : '';
                if ((stageEl.dataset.vdomStageFilter || '') !== nextFilter) {
                  stageEl.dataset.vdomStageFilter = nextFilter;
                  stageEl.style.filter = nextFilter;
                }
              }
            }
          }
        }
      };

      // msgType === 1 => CLOSE: flush any non-newline-terminated write, silence PCM/media stream, unmount ephemeral surfaces
      if (msgType === 1) {
        ctrlVDOMAudio(clientID, 0);
        stopVDOMMedia(clientID);
        clearClientXforms(clientID);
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
    [clearClientXforms, closeWin, focusWin, minimizeWin, moveWin, sendBuddyCmd, sendVDOMEvent]
  );

  const handleVDOMBinary = useCallback((clientID: number, buf: ArrayBuffer) => {
    const bytes = new Uint8Array(buf);
    if (bytes.length < 8) return;
    if (bytes[0] !== 0x56 || bytes[1] !== 0x44 || bytes[2] !== 0x42 || bytes[3] !== 0x01) return;
    const kind = bytes[4];
    if (kind === 1) {
      dispatchVDOMCanvasPacket(clientID, bytes);
    } else if (kind === 2 && bytes.length > 16) {
      const sampleRate = bytes[8] | (bytes[9] << 8);
      const channels = bytes[10] || 1;
      pushVDOMAudioPCM(clientID, sampleRate, channels, bytes.subarray(16));
    } else if (kind === 3 && bytes.length >= 9) {
      ctrlVDOMAudio(clientID, bytes[8]);
    }
  }, []);

  const bootVM = useCallback(() => {
    if (workerRef.current) {
      workerRef.current.terminate();
    }
    stopAllVDOMAudio();
    clearClientXforms();
    resetCpuTelemetry();
    lastConfiguredTSIPRef.current = '';
    serialBufRef.current = '';
    serialSubRef.current?.reset();
    vdomTxBufRef.current = {};
    setVDOMSurfaces({});
    setClockOverride(null);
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
        case 'vdom_bin':
          handleVDOMBinary(msg.clientID, msg.buf);
          break;
        case 'stats':
          setVMStats({
            compiledBlocks: msg.compiledBlocks,
            jitPct: msg.jitPct,
            mips: msg.mips,
            jitEnabled: msg.jitEnabled,
          });
          break;
        case 'cpu':
          pushCpuTelemetry(msg);
          break;
        case 'error':
          resetCpuTelemetry();
          setVMState('error');
          appendSerial(`\r\n[vm error] ${msg.message}\r\n`);
          break;
      }
    };
    w.postMessage({ type: 'boot' });
  }, [appendSerial, handleDOMBridgeLine, handleVDOMBinary, handleVDOMMessage, pairNetChannel]);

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
    if (!ip || !isValidIPv4(ip) || !workerRef.current) return;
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
      isValidIPv4(tsNetMap.selfIPv4) &&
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

  useEffect(() => {
    if (vmState === 'loading' || vmState === 'running') {
      void refreshGuestbookForDOM();
    }
  }, [vmState, refreshGuestbookForDOM]);

  // Keep live virtiofs /dom mirror synced with browser UI changes (bidirectional!)
  const winSyncSig = windows
    .map((w) => `${w.id}:${w.open ? 1 : 0}:${w.title}:${w.dynamicBody?.length ?? -1}`)
    .join('|');
  useEffect(() => {
    const w = workerRef.current;
    if (!w || (vmState !== 'running' && vmState !== 'loading' && vmState !== 'paused')) return;
    const payload = {
      title: siteTitle,
      calm: shader.calm,
      guestbook: guestbookText,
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
    guestbookText,
    accent,
    bgColor,
    shader.preset,
    shader.glitch,
    shader.warp,
    shader.scanlines,
    shader.speed,
    shader.hue,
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
                senior ml platform engineer at Pinterest / tvScientific. in my spare time i do nix crimes,
                low-latency linux, and work on wiring{' '}
                <a href="https://github.com/rv32ima/go-riscv" target="_blank" rel="noreferrer">
                  go-riscv
                </a>{' '}
                into this page's dom.
              </p>
            </div>
          </div>
          <p className="welcome-note">
            boot <code>ttyS0</code> to edit <code>/dom</code> or run apps over{' '}
            <code>/dev/dom0</code>.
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
                focusWin('projects');
              }}
            >
              projects
            </button>
            <button
              type="button"
              className="chip-btn"
              onClick={() => {
                playClick();
                focusWin('guestbook');
              }}
            >
              guestbook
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
                  href="#projects"
                  onClick={(e) => {
                    e.preventDefault();
                    playClick();
                    focusWin('projects');
                  }}
                >
                  projects &amp; systems portfolio
                </a>
              </div>
              <div className="entry">
                <a
                  href="#guestbook"
                  onClick={(e) => {
                    e.preventDefault();
                    playClick();
                    focusWin('guestbook');
                  }}
                >
                  guestbook.txt // leave a note :3
                </a>
              </div>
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
          tailscaleIP={
            tsState === 'Running' && isValidIPv4(tsNetMap?.selfIPv4) ? tsNetMap!.selfIPv4 : ''
          }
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

    if (w.id === 'projects') {
      return (
        <PortfolioWindow
          onOpenPay={() => {
            playClick();
            focusWin('pay');
          }}
        />
      );
    }

    if (w.id === 'guestbook') {
      return (
        <GuestbookWindow
          refreshKey={guestbookRev}
          onEntriesChange={handleGuestbookEntries}
        />
      );
    }

    if (w.id === 'winamp') {
      return <WinampWindow calm={shader.calm} />;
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
    <div ref={osRootRef} className={`os-root ${shader.wannacry ? 'os-wannacry-active' : ''}`}>
      <ShaderCanvas params={shader} onCompileStatus={setShaderErr} />

      <main ref={osDesktopRef} className="os-desktop" aria-label="catmod.ing desktop">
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
              height={w.height}
              resizable={w.resizable}
              minWidth={w.minWidth}
              minHeight={w.minHeight}
              zIndex={w.z}
              active={activeWinId === w.id}
              flush={w.flush || w.id === 'terminal' || w.id === 'winamp'}
              frameless={w.frameless}
              variant={w.variant}
              frameStyle={w.frameStyle}
              onFocus={focusWin}
              onMove={moveWin}
              onResize={w.resizable ? resizeWin : undefined}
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
              setClockOverride(null);
              setShader((s) => ({ ...s, calm: !s.calm, wannacry: false }));
            }}
            title="Toggle reduced motion / calm background"
          >
            {shader.calm ? 'calm' : 'motion'}
          </button>
          <span className="tb-clock" aria-label="Current time">
            {clockOverride || clock}
          </span>
        </div>
      </nav>
    </div>
  );
}

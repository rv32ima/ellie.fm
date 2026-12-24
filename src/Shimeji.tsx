import { useEffect, useRef, useState } from 'preact/hooks';

export interface Buddy {
  id: number;
  kind: 'kitty' | 'puppy';
  x: number;
  y: number;
  vx: number;
  vy: number;
  dir: 1 | -1;
  speech: string | null;
  speechUntil: number;
  frame: number;
}

export interface BuddyCommand {
  seq: number;
  action: 'add' | 'set' | 'multiply' | 'clear';
  count: number;
}

const KITTY_RIGHT = [
  ' /\\_/\\\n( ^.^ )>\n /   \\',
  ' /\\_/\\\n( o.o )>\n \\   /',
];
const KITTY_LEFT = [
  ' /\\_/\\\n<(^.^ )\n /   \\',
  ' /\\_/\\\n<(o.o )\n \\   /',
];
const PUPPY_RIGHT = [
  ' /\\__/\\\n( >w< )~\n /   \\',
  ' /\\__/\\\n( ^w^ )~\n \\   /',
];
const PUPPY_LEFT = [
  ' /\\__/\\\n~(>w< )\n /   \\',
  ' /\\__/\\\n~(^w^ )\n \\   /',
];

const KITTY_LINES = ['mrrp! :3', '*purr*', 'nyaa~', 'pet me!!', '^_^', 'trans rights!'];
const PUPPY_LINES = ['awawawa!', 'arf arf!!', '*tail wag*', 'rv64gc!! :3', '>w<', 'good puppy?'];
const PANIC_LINES = [
  'VIRTIOFS BREACH!!',
  'MY ESTROGEN!!',
  'PRINTER PRINTING CATS!!',
  '68 MIPS PANIC!!',
  '0xWCRY AWAWAWA!!',
  'REGISTER KILLSWITCH!!',
  'WHO MOUNTED /DOM RW?!',
];

interface Props {
  command: BuddyCommand | null;
  onCountChange: (count: number) => void;
  calm: boolean;
  panic?: boolean;
}

function makeInitialBuddies(): Buddy[] {
  const floorY = typeof window !== 'undefined' ? window.innerHeight - 92 : 600;
  return [
    {
      id: 1,
      kind: 'kitty',
      x: 120,
      y: floorY,
      vx: 34,
      vy: 0,
      dir: 1,
      speech: null,
      speechUntil: 0,
      frame: 0,
    },
    {
      id: 2,
      kind: 'puppy',
      x: 340,
      y: floorY,
      vx: -30,
      vy: 0,
      dir: -1,
      speech: null,
      speechUntil: 0,
      frame: 1,
    },
  ];
}

export function ShimejiLayer({ command, onCountChange, calm, panic = false }: Props) {
  const [buddies, setBuddies] = useState<Buddy[]>(makeInitialBuddies);
  const nextIdRef = useRef(3);
  const dragRef = useRef<{ id: number; lastX: number; lastY: number } | null>(null);
  const lastReportedCountRef = useRef(buddies.length);

  // Only notify parent App when the integer count changes (never at 60fps!)
  useEffect(() => {
    if (buddies.length !== lastReportedCountRef.current) {
      lastReportedCountRef.current = buddies.length;
      onCountChange(buddies.length);
    }
  }, [buddies.length, onCountChange]);

  // Apply external spawn/set/clear commands from App / virtiofs /dom
  useEffect(() => {
    if (!command) return;
    const floorY = window.innerHeight - 92;
    const maxX = Math.max(120, window.innerWidth - 100);

    const makeExtra = (n: number): Buddy[] => {
      const added: Buddy[] = [];
      for (let i = 0; i < n; i++) {
        const id = nextIdRef.current++;
        const dir: 1 | -1 = Math.random() > 0.5 ? 1 : -1;
        added.push({
          id,
          kind: id % 2 === 0 ? 'puppy' : 'kitty',
          x: 40 + Math.random() * (maxX - 40),
          y: Math.max(40, floorY - 140 - Math.random() * 200),
          vx: dir * (28 + Math.random() * 30),
          vy: -120 - Math.random() * 140,
          dir,
          speech: id % 2 === 0 ? 'awawawa!!' : 'mrrp! :3',
          speechUntil: performance.now() + 1800,
          frame: 0,
        });
      }
      return added;
    };

    setBuddies((prev) => {
      switch (command.action) {
        case 'clear':
          return [];
        case 'set': {
          const target = Math.max(0, Math.min(32, command.count));
          if (target <= prev.length) return prev.slice(0, target);
          return [...prev, ...makeExtra(target - prev.length)];
        }
        case 'multiply': {
          const add = Math.min(Math.max(2, prev.length), Math.max(0, 32 - prev.length));
          return add > 0 ? [...prev, ...makeExtra(add)] : prev;
        }
        case 'add':
        default: {
          const add = Math.min(command.count, Math.max(0, 32 - prev.length));
          return add > 0 ? [...prev, ...makeExtra(add)] : prev;
        }
      }
    });
  }, [command]);

  useEffect(() => {
    if (calm || buddies.length === 0) return;
    let raf = 0;
    let last = performance.now();
    let frameAcc = 0;

    const step = (now: number) => {
      raf = requestAnimationFrame(step);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      frameAcc += dt;
      const flipFrame = frameAcc > 0.28;
      if (flipFrame) frameAcc = 0;

      const floorY = window.innerHeight - 92;
      const maxX = Math.max(80, window.innerWidth - 76);

      setBuddies((prev) =>
        prev.map((b) => {
          if (dragRef.current && dragRef.current.id === b.id) {
            return b;
          }
          let { x, y, vx, vy, dir, frame, speech, speechUntil } = b;

          if (y < floorY || vy < 0) {
            vy += 1200 * dt;
            y += vy * dt;
            x += vx * dt;
            if (y >= floorY) {
              y = floorY;
              vy = 0;
              const spd = (panic ? 72 : 28) + (b.id % 4) * (panic ? 18 : 9);
              vx = dir * spd;
            }
          } else {
            y = floorY;
            x += vx * (panic ? 1.8 : 1) * dt;
            if (Math.random() < (panic ? 0.016 : 0.004)) {
              dir = dir === 1 ? -1 : 1;
              vx = dir * ((panic ? 68 : 26) + (b.id % 4) * 9);
            }
            if (Math.random() < (panic ? 0.015 : 0.002)) {
              vy = (panic ? -380 : -260) - Math.random() * 180;
            }
            if (panic && !speech && Math.random() < 0.006) {
              speech = PANIC_LINES[Math.floor(Math.random() * PANIC_LINES.length)];
              speechUntil = now + 2000;
            }
          }

          if (x < 8) {
            x = 8;
            dir = 1;
            vx = Math.abs(vx) || 32;
          } else if (x > maxX) {
            x = maxX;
            dir = -1;
            vx = -(Math.abs(vx) || 32);
          }

          if (speech && now > speechUntil) {
            speech = null;
          }
          if (flipFrame) {
            frame = (frame + 1) % 2;
          }

          return { ...b, x, y, vx, vy, dir, frame, speech, speechUntil };
        })
      );
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [calm, panic, buddies.length]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const vx = (e.clientX - d.lastX) * 18;
      const vy = (e.clientY - d.lastY) * 18;
      d.lastX = e.clientX;
      d.lastY = e.clientY;
      setBuddies((prev) =>
        prev.map((b) =>
          b.id === d.id
            ? { ...b, x: e.clientX - 30, y: e.clientY - 24, vx, vy, dir: vx >= 0 ? 1 : -1 }
            : b
        )
      );
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  if (buddies.length === 0) return null;

  return (
    <div className="shimeji-layer" aria-hidden="true">
      {buddies.map((b) => {
        const sprite =
          b.kind === 'kitty'
            ? (b.dir === 1 ? KITTY_RIGHT[b.frame] : KITTY_LEFT[b.frame])
            : (b.dir === 1 ? PUPPY_RIGHT[b.frame] : PUPPY_LEFT[b.frame]);
        return (
          <div
            key={b.id}
            className={`shimeji-buddy shimeji-${b.kind}`}
            style={{ transform: `translate3d(${b.x}px, ${b.y}px, 0)` }}
            onPointerDown={(e) => {
              e.preventDefault();
              dragRef.current = { id: b.id, lastX: e.clientX, lastY: e.clientY };
              const lines = panic ? PANIC_LINES : (b.kind === 'kitty' ? KITTY_LINES : PUPPY_LINES);
              const speech = lines[Math.floor(Math.random() * lines.length)];
              setBuddies((prev) =>
                prev.map((item) =>
                  item.id === b.id
                    ? { ...item, speech, speechUntil: performance.now() + 1800 }
                    : item
                )
              );
            }}
          >
            {b.speech && <div className="shimeji-bubble">{b.speech}</div>}
            <pre className="shimeji-art">{sprite}</pre>
          </div>
        );
      })}
    </div>
  );
}

import { useEffect, useState } from 'preact/hooks';

const PALETTE: Record<string, string> = {
  K: '#1d1e2a', // crisp dark outline
  G: '#9ea3b2', // grey tabby base fur
  T: '#5e6372', // darker charcoal tabby stripes (forehead M, cheeks, back, ringed tail)
  L: '#dfe2ec', // soft light muzzle, chest & white paw socks
  P: '#F5A9B8', // pastel pink inner ears, blush & collar
  E: '#5BCEFA', // bright cyan eyes
  D: '#222b45', // pupil / blink / happy eye arc
  Y: '#ffe082', // tiny gold collar bell
  H: '#ff7597', // floating pixel heart when petted
};

type Pose = 'idle' | 'sway' | 'blink' | 'happy';

const SPRITES: Record<Pose, string[]> = {
  idle: [
    '..KK......KK....',
    '.KPKK....KKPK...',
    '.KPPKKKKKKPPK...',
    '.KGGTGTTGTGGK...',
    'KTGGGGTTGGGGTK..',
    'KGGDEGGGGDEGGK..',
    'KTGEEGGGGEEGTK..',
    'KGPGGLLKLLGPGK..',
    '.KGGGGLLGGGGK.KK',
    '..KKPPPPPPKK..KT',
    '..KGGPYPPGGK..KG',
    '.KTGGLGGLGGGKKTK',
    '.KGGGLLLLGGGGTK.',
    '.KTGGLLLLGGGTGK.',
    '..KLLKLLKLLKLLK.',
    '...KK.KK.KK.KK..',
  ],
  sway: [
    '..KK......KK....',
    '.KPKK....KKPK...',
    '.KPPKKKKKKPPK...',
    '.KGGTGTTGTGGK...',
    'KTGGGGTTGGGGTK..',
    'KGGDEGGGGDEGGK..',
    'KTGEEGGGGEEGTK..',
    'KGPGGLLKLLGPGK..',
    '.KGGGGLLGGGGKKK.',
    '..KKPPPPPPKK.KT.',
    '..KGGPYPPGGK.KGK',
    '.KTGGLGGLGGGKKTK',
    '.KGGGLLLLGGGGTK.',
    '.KTGGLLLLGGGTGK.',
    '..KLLKLLKLLKLLK.',
    '...KK.KK.KK.KK..',
  ],
  blink: [
    '..KK......KK....',
    '.KPKK....KKPK...',
    '.KPPKKKKKKPPK...',
    '.KGGTGTTGTGGK...',
    'KTGGGGTTGGGGTK..',
    'KGGGGGGGGGGGGK..',
    'KTGDDGGGGDDGTK..',
    'KGPGGLLKLLGPGK..',
    '.KGGGGLLGGGGK.KK',
    '..KKPPPPPPKK..KT',
    '..KGGPYPPGGK..KG',
    '.KTGGLGGLGGGKKTK',
    '.KGGGLLLLGGGGTK.',
    '.KTGGLLLLGGGTGK.',
    '..KLLKLLKLLKLLK.',
    '...KK.KK.KK.KK..',
  ],
  happy: [
    '..KK.H.H..KK....',
    '.KPKKHHH.KKPK...',
    '.KPPKKHKKKPPK...',
    '.KGGTGTTGTGGK...',
    'KTGGGGTTGGGGTK..',
    'KGGDDGGGGDDGGK..',
    'KTDGGDGGDGGDTK..',
    'KPPGGLLKLLGPPK..',
    '.KGGGGLLGGGGKKK.',
    '..KKPPPPPPKK.KT.',
    '..KGGPYPPGGK.KGK',
    '.KTGGLGGLGGGKKTK',
    '.KGGGLLLLGGGGTK.',
    '.KTGGLLLLGGGTGK.',
    '..KLLKLLKLLKLLK.',
    '...KK.KK.KK.KK..',
  ],
};

const PURRS = ['mrrp~', 'purr :3', 'nya~', '<3'];

export function AsciiCat({
  onPet,
  size = 76,
  happy = false,
}: {
  onPet?: () => void;
  size?: number;
  happy?: boolean;
}) {
  const [pose, setPose] = useState<Pose>('idle');
  const [purr, setPurr] = useState<string | null>(null);
  const [petCount, setPetCount] = useState(0);

  useEffect(() => {
    let tick = 0;
    let blinkTimer: number | null = null;
    const id = window.setInterval(() => {
      tick++;
      setPose((cur) => {
        if (cur === 'happy') return cur;
        if (tick % 3 === 0) {
          blinkTimer = window.setTimeout(() => {
            setPose((p) => (p === 'blink' ? 'idle' : p));
          }, 170);
          return 'blink';
        }
        return cur === 'idle' ? 'sway' : 'idle';
      });
    }, 1150);
    return () => {
      window.clearInterval(id);
      if (blinkTimer !== null) window.clearTimeout(blinkTimer);
    };
  }, []);

  const handlePet = () => {
    const msg = PURRS[petCount % PURRS.length];
    setPetCount((n) => n + 1);
    setPose('happy');
    setPurr(msg);
    onPet?.();
    window.setTimeout(() => {
      setPose('idle');
      setPurr(null);
    }, 950);
  };

  const rows = SPRITES[happy ? 'happy' : pose];

  return (
    <button
      type="button"
      className="pixel-cat-btn"
      onClick={handlePet}
      aria-label="Pet the grey tabby kitty"
      title="pet the kitty"
    >
      {purr && <span className="pixel-cat-purr">{purr}</span>}
      <svg
        className="pixel-cat-svg"
        viewBox="0 0 16 16"
        width={size}
        height={size}
        shape-rendering="crispEdges"
        aria-hidden="true"
      >
        {rows.map((row, y) =>
          [...row].map((ch, x) => {
            const fill = PALETTE[ch];
            if (!fill) return null;
            return <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill={fill} />;
          })
        )}
      </svg>
    </button>
  );
}

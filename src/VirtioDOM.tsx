import { h, type ComponentChild, type JSX } from 'preact';
import { AsciiCat } from './AsciiCat';
import { getVDOMCanvasRef } from './vdomCanvas';
import { isSafeCssValue, isSafePropName, isSafeUrl, isUrlAttributeName, sanitizeCss } from './vdomSanitize';
import type { WindowFrameStyle, WindowVariant } from './Window';

export type VDOMNode =
  | string
  | number
  | boolean
  | null
  | undefined
  | VDOMElement;

export interface VDOMElement {
  t?: string;
  type?: string;
  k?: string | number;
  key?: string | number;
  p?: Record<string, unknown>;
  props?: Record<string, unknown>;
  c?: VDOMNode | VDOMNode[];
  children?: VDOMNode | VDOMNode[];
}

export interface VDOMSurface {
  id: string; // globally unique host key (clientId:localId for ephemeral surfaces)
  localId: string; // guest-chosen surface id
  clientId: number;
  target: string; // 'window' | 'overlay' | 'replace:<winId>'
  title: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  resizable?: boolean;
  minWidth?: number;
  minHeight?: number;
  flush?: boolean;
  frameless?: boolean;
  variant?: WindowVariant;
  frameStyle?: WindowFrameStyle;
  persist: boolean;
  css?: string;
  tree: VDOMNode;
}

export interface VDOMEventPayload {
  event: string;
  id: string;
  surfaceId: string;
  value?: string;
  checked?: boolean;
  key?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  width?: number;
  height?: number;
  form?: Record<string, string>;
}

const ALLOWED_TAGS = new Set([
  // Layout & typography
  'div', 'span', 'p', 'pre', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'em', 'b', 'i', 'u', 's', 'small', 'hr', 'br', 'blockquote',
  'kbd', 'mark', 'time', 'section', 'article', 'header', 'footer', 'nav',
  'main', 'aside', 'figure', 'figcaption', 'marquee',
  // Lists & tables
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
  // Forms & interactive controls
  'button', 'input', 'textarea', 'select', 'option', 'optgroup', 'label',
  'form', 'fieldset', 'legend', 'progress', 'meter', 'details', 'summary',
  'a', 'img', 'canvas',
  // SVG
  'svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline',
  'polygon', 'text', 'tspan', 'defs', 'linearGradient', 'radialGradient', 'stop',
]);

const EVENT_MAP: Record<string, { prop: string; event: string }> = {
  onclick: { prop: 'onClick', event: 'click' },
  ondblclick: { prop: 'onDoubleClick', event: 'dblclick' },
  oninput: { prop: 'onInput', event: 'input' },
  onchange: { prop: 'onChange', event: 'change' },
  onsubmit: { prop: 'onSubmit', event: 'submit' },
  onkeydown: { prop: 'onKeyDown', event: 'keydown' },
  onkeyup: { prop: 'onKeyUp', event: 'keyup' },
  onfocus: { prop: 'onFocus', event: 'focus' },
  onblur: { prop: 'onBlur', event: 'blur' },
  onmouseenter: { prop: 'onMouseEnter', event: 'mouseenter' },
  onmouseleave: { prop: 'onMouseLeave', event: 'mouseleave' },
  onpointerdown: { prop: 'onPointerDown', event: 'pointerdown' },
  onpointerup: { prop: 'onPointerUp', event: 'pointerup' },
};

const focusOnMountRef = (el: HTMLElement | null) => {
  if (el && document.activeElement !== el) {
    queueMicrotask(() => {
      try {
        el.focus({ preventScroll: true });
      } catch {}
    });
  }
};

function Sparkline({
  values = [],
  width = 360,
  height = 36,
  color = '#F5A9B8',
  min,
  max,
}: {
  values?: number[];
  width?: number;
  height?: number;
  color?: string;
  min?: number;
  max?: number;
}) {
  const nums = Array.isArray(values)
    ? values.map((v) => Number(v)).filter((v) => Number.isFinite(v))
    : [];
  const w = Math.max(40, Number(width) || 360);
  const ht = Math.max(16, Number(height) || 36);
  const lo = min !== undefined ? Number(min) : Math.min(0, ...nums);
  const hi = max !== undefined ? Number(max) : Math.max(100, ...nums);
  const span = Math.max(1e-6, hi - lo);

  const pts =
    nums.length === 0
      ? `0,${ht - 2} ${w},${ht - 2}`
      : nums.length === 1
        ? `0,${ht - ((nums[0] - lo) / span) * (ht - 6) - 3} ${w},${ht - ((nums[0] - lo) / span) * (ht - 6) - 3}`
        : nums
            .map((v, idx) => {
              const x = (idx / (nums.length - 1)) * w;
              const y = ht - ((v - lo) / span) * (ht - 6) - 3;
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .join(' ');

  const area = `0,${ht} ${pts} ${w},${ht}`;

  return (
    <svg
      viewBox={`0 0 ${w} ${ht}`}
      preserveAspectRatio="none"
      style={{
        display: 'block',
        width: '100%',
        height: `${ht}px`,
        background: '#09090d',
        border: '1px solid #22222f',
      }}
    >
      <polygon points={area} fill={color} fill-opacity="0.16" />
      <polyline
        points={pts}
        fill="none"
        stroke={color}
        stroke-width="1.6"
        vector-effect="non-scaling-stroke"
      />
    </svg>
  );
}

function MeterBar({
  value = 0,
  max = 100,
  label,
  color = 'var(--accent)',
}: {
  value?: number;
  max?: number;
  label?: string;
  color?: string;
}) {
  const v = Number(value) || 0;
  const m = Math.max(1e-6, Number(max) || 100);
  const pct = Math.max(0, Math.min(100, (v / m) * 100));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
      {label && (
        <div style={{ fontSize: '0.68rem', color: '#9a9eb2', display: 'flex', justifyContent: 'space-between' }}>
          <span>{label}</span>
          <span>{Math.round(pct)}%</span>
        </div>
      )}
      <div
        style={{
          height: '8px',
          background: '#09090d',
          border: '1px solid #272736',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${pct.toFixed(1)}%`,
            height: '100%',
            background: color,
            transition: 'width 0.12s linear',
          }}
        />
      </div>
    </div>
  );
}

function VDOMBadge({
  text = '',
  color = 'var(--accent)',
}: {
  text?: string;
  color?: string;
}) {
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '1px 6px',
        fontSize: '0.66rem',
        border: `1px solid ${color}`,
        color,
        background: '#111118',
        whiteSpace: 'nowrap',
      }}
    >
      {text}
    </span>
  );
}

function wireEventHandler(
  eventName: string,
  spec: unknown,
  surface: VDOMSurface,
  onEvent: (clientId: number, payload: VDOMEventPayload) => void
) {
  let handlerId = '';
  let preventDefault = eventName === 'submit';
  let stopPropagation = false;
  let ignoreRepeat = false;

  if (typeof spec === 'string') {
    handlerId = spec;
  } else if (spec && typeof spec === 'object') {
    const obj = spec as Record<string, unknown>;
    handlerId = String(obj.id ?? '');
    if (typeof obj.preventDefault === 'boolean') preventDefault = obj.preventDefault;
    if (typeof obj.stopPropagation === 'boolean') stopPropagation = obj.stopPropagation;
    if (typeof obj.ignoreRepeat === 'boolean') ignoreRepeat = obj.ignoreRepeat;
  }
  if (!handlerId) return undefined;

  return (e: Event) => {
    if (preventDefault) e.preventDefault();
    if (stopPropagation) e.stopPropagation();
    if (ignoreRepeat && 'repeat' in e && (e as KeyboardEvent).repeat) return;

    const payload: VDOMEventPayload = {
      event: eventName,
      id: handlerId,
      surfaceId: surface.localId,
    };

    const target = e.currentTarget as HTMLElement | null;
    if (target && 'value' in target) {
      payload.value = String((target as HTMLInputElement).value ?? '');
    }
    if (target && 'checked' in target && (target as HTMLInputElement).type === 'checkbox') {
      payload.checked = Boolean((target as HTMLInputElement).checked);
    }
    if (eventName === 'submit' && target instanceof HTMLFormElement) {
      const formObj: Record<string, string> = {};
      const fd = new FormData(target);
      fd.forEach((v, k) => {
        formObj[k] = String(v);
      });
      payload.form = formObj;
    }
    if ('key' in e) {
      const ke = e as KeyboardEvent;
      payload.key = ke.key;
      if (ke.shiftKey) payload.shiftKey = true;
      if (ke.ctrlKey) payload.ctrlKey = true;
      if (ke.metaKey) payload.metaKey = true;
    }
    if ('clientX' in e && target) {
      const me = e as MouseEvent;
      const r = target.getBoundingClientRect();
      payload.x = Math.round(me.clientX - r.left);
      payload.y = Math.round(me.clientY - r.top);
      payload.w = Math.round(r.width);
      payload.h = Math.round(r.height);
    }

    onEvent(surface.clientId, payload);
  };
}

function renderVNode(
  node: VDOMNode,
  surface: VDOMSurface,
  onEvent: (clientId: number, payload: VDOMEventPayload) => void,
  depth = 0
): ComponentChild {
  if (node === null || node === undefined || typeof node === 'boolean') return null;
  if (typeof node === 'string' || typeof node === 'number') return node;
  if (typeof node !== 'object' || depth > 48) return null;

  const rawTag = node.t ?? node.type;
  if (typeof rawTag !== 'string' || !rawTag) return null;

  const rawProps = (node.p ?? node.props ?? {}) as Record<string, unknown>;
  const nodeKey = node.k ?? node.key ?? rawProps.key;

  // Built-in catmod.ing components callable directly from VM VDOM trees
  if (rawTag === 'PixelCat') {
    const clickSpec = rawProps.onClick ?? rawProps.onPet;
    const onPet = clickSpec ? wireEventHandler('click', clickSpec, surface, onEvent) : undefined;
    return (
      <AsciiCat
        key={nodeKey as string | number | undefined}
        size={typeof rawProps.size === 'number' ? rawProps.size : 64}
        happy={Boolean(rawProps.happy)}
        onPet={onPet ? () => onPet(new Event('click')) : undefined}
      />
    );
  }
  if (rawTag === 'Sparkline') {
    return (
      <Sparkline
        key={nodeKey as string | number | undefined}
        values={rawProps.values as number[]}
        width={rawProps.width as number | undefined}
        height={rawProps.height as number | undefined}
        color={rawProps.color as string | undefined}
        min={rawProps.min as number | undefined}
        max={rawProps.max as number | undefined}
      />
    );
  }
  if (rawTag === 'MeterBar') {
    return (
      <MeterBar
        key={nodeKey as string | number | undefined}
        value={rawProps.value as number | undefined}
        max={rawProps.max as number | undefined}
        label={rawProps.label as string | undefined}
        color={rawProps.color as string | undefined}
      />
    );
  }
  if (rawTag === 'Badge') {
    return (
      <VDOMBadge
        key={nodeKey as string | number | undefined}
        text={String(rawProps.text ?? '')}
        color={rawProps.color as string | undefined}
      />
    );
  }

  if (!ALLOWED_TAGS.has(rawTag)) return null;

  const cleanProps: Record<string, unknown> = {};
  if (nodeKey !== undefined) cleanProps.key = nodeKey;

  for (const [k, v] of Object.entries(rawProps)) {
    const kl = k.toLowerCase();
    if (kl === 'key') continue;
    if (kl.startsWith('on')) {
      const evt = EVENT_MAP[kl];
      if (!evt) continue;
      const fn = wireEventHandler(evt.event, v, surface, onEvent);
      if (fn) cleanProps[evt.prop] = fn;
      continue;
    }
    if (kl === 'style') {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const safeStyle: Record<string, unknown> = {};
        for (const [sk, sv] of Object.entries(v as Record<string, unknown>)) {
          if (!/^(?:--[a-zA-Z0-9_-]+|[a-zA-Z][a-zA-Z0-9]*)$/.test(sk)) continue;
          if (typeof sv === 'number') {
            safeStyle[sk] = sv;
          } else if (typeof sv === 'string' && isSafeCssValue(sv)) {
            safeStyle[sk] = sv;
          }
        }
        cleanProps.style = safeStyle as JSX.CSSProperties;
      }
      continue;
    }
    if (!isSafePropName(kl)) continue;
    if (isUrlAttributeName(kl)) {
      if (typeof v !== 'string' || !isSafeUrl(v)) continue;
    }
    cleanProps[k] = v;
  }

  // External links default to opening cleanly in a new tab
  if (rawTag === 'a' && typeof cleanProps.href === 'string' && /^https?:\/\//i.test(cleanProps.href)) {
    cleanProps.target ??= '_blank';
    cleanProps.rel ??= 'noopener noreferrer';
  }

  // Register <canvas data-canvas-id="..."> scoped per clientId so multiple instances never collide
  if (rawTag === 'canvas') {
    const cid = String(rawProps['data-canvas-id'] ?? rawProps.canvasId ?? '');
    if (cid) {
      cleanProps.ref = getVDOMCanvasRef(`${surface.clientId}:${cid}`);
    }
  } else if (rawProps.autoFocus) {
    cleanProps.ref = focusOnMountRef;
  }

  const rawChildren = node.c ?? node.children;
  let renderedChildren: ComponentChild = null;
  if (Array.isArray(rawChildren)) {
    renderedChildren = rawChildren.map((ch) => renderVNode(ch, surface, onEvent, depth + 1));
  } else if (rawChildren !== undefined) {
    renderedChildren = renderVNode(rawChildren, surface, onEvent, depth + 1);
  }

  return h(rawTag, cleanProps, renderedChildren);
}

export function VirtioDOMRenderer({
  surface,
  onEvent,
}: {
  surface: VDOMSurface;
  onEvent: (clientId: number, payload: VDOMEventPayload) => void;
}) {
  return (
    <div className="vdom-surface" data-vdom-id={surface.id}>
      {surface.css && <style>{sanitizeCss(surface.css)}</style>}
      {renderVNode(surface.tree, surface, onEvent, 0)}
    </div>
  );
}

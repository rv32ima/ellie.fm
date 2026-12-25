import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

export type WindowVariant = 'default' | 'alert' | 'winamp';

export interface WindowFrameStyle {
  borderColor?: string;
  background?: string;
  headerBg?: string;
  headerBorder?: string;
  headerColor?: string;
}

export interface WindowProps {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height?: number;
  resizable?: boolean;
  minWidth?: number;
  minHeight?: number;
  zIndex: number;
  active?: boolean;
  flush?: boolean;
  frameless?: boolean;
  variant?: WindowVariant;
  frameStyle?: WindowFrameStyle;
  onFocus: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
  onResize?: (id: string, width: number, height: number) => void;
  onClose?: (id: string) => void;
  onMinimize?: (id: string) => void;
  children: ComponentChildren;
}

export function Window({
  id,
  title,
  x,
  y,
  width,
  height,
  resizable,
  minWidth = 260,
  minHeight = 200,
  zIndex,
  active,
  flush,
  frameless,
  variant = 'default',
  frameStyle,
  onFocus,
  onMove,
  onResize,
  onClose,
  onMinimize,
  children,
}: WindowProps) {
  const dragRef = useRef<{ ox: number; oy: number } | null>(null);
  const resizeRef = useRef<{ sx: number; sy: number; sw: number; sh: number } | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      const r = resizeRef.current;
      if (r && onResize) {
        const maxW = Math.max(minWidth, window.innerWidth - x - 12);
        const maxH = Math.max(minHeight, window.innerHeight - y - 48);
        const nw = Math.round(Math.max(minWidth, Math.min(maxW, r.sw + (e.clientX - r.sx))));
        const nh = Math.round(Math.max(minHeight, Math.min(maxH, r.sh + (e.clientY - r.sy))));
        onResize(id, nw, nh);
        return;
      }
      const d = dragRef.current;
      if (!d) return;
      const nx = Math.max(4, Math.min(window.innerWidth - 120, e.clientX - d.ox));
      const ny = Math.max(4, Math.min(window.innerHeight - 80, e.clientY - d.oy));
      onMove(id, nx, ny);
    };
    const handleUp = () => {
      dragRef.current = null;
      resizeRef.current = null;
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [id, x, y, minWidth, minHeight, onMove, onResize]);

  return (
    <section
      ref={sectionRef}
      id={`win-${id}`}
      className={`os-window os-window-${variant} ${active ? 'os-window-active' : ''} ${resizable ? 'os-window-resizable' : ''} ${frameless ? 'os-window-frameless' : ''}`}
      role="region"
      aria-label={title}
      style={{
        left: `${x}px`,
        top: `${y}px`,
        width: `${width}px`,
        ...(height ? { height: `${height}px` } : {}),
        zIndex,
        ...(frameStyle?.borderColor ? { borderColor: frameStyle.borderColor } : {}),
        ...(frameStyle?.background ? { background: frameStyle.background } : {}),
      }}
      onPointerDown={(e) => {
        onFocus(id);
        if (frameless && window.innerWidth >= 768) {
          const target = e.target as HTMLElement;
          if (!target.closest('button') && target.closest('.os-drag')) {
            dragRef.current = { ox: e.clientX - x, oy: e.clientY - y };
          }
        }
      }}
    >
      {!frameless && (
        <header
          className="os-titlebar"
          style={{
            ...(frameStyle?.headerBg ? { background: frameStyle.headerBg } : {}),
            ...(frameStyle?.headerBorder ? { borderBottomColor: frameStyle.headerBorder } : {}),
            ...(frameStyle?.headerColor ? { color: frameStyle.headerColor } : {}),
          }}
          onPointerDown={(e) => {
            if (window.innerWidth < 768) return;
            if ((e.target as HTMLElement).closest('button')) return;
            onFocus(id);
            dragRef.current = { ox: e.clientX - x, oy: e.clientY - y };
          }}
        >
          <span className="os-title-text">{title}</span>
          <div className="os-title-btns">
            {onMinimize && (
              <button
                type="button"
                className="os-btn"
                aria-label={`Minimize ${title}`}
                onClick={() => onMinimize(id)}
              >
                _
              </button>
            )}
            {onClose && (
              <button
                type="button"
                className="os-btn os-btn-close"
                aria-label={`Close ${title}`}
                onClick={() => onClose(id)}
              >
                x
              </button>
            )}
          </div>
        </header>
      )}
      <div className={`os-window-body ${flush || frameless ? 'os-window-body-flush' : ''}`}>{children}</div>
      {resizable && onResize && (
        <div
          className="os-resize-grip"
          aria-label={`Resize ${title}`}
          onPointerDown={(e) => {
            if (window.innerWidth < 768) return;
            e.preventDefault();
            e.stopPropagation();
            onFocus(id);
            const rect = sectionRef.current?.getBoundingClientRect();
            resizeRef.current = {
              sx: e.clientX,
              sy: e.clientY,
              sw: rect ? rect.width : width,
              sh: rect ? rect.height : (height ?? 360),
            };
          }}
        />
      )}
    </section>
  );
}
